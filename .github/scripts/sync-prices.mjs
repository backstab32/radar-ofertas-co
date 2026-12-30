import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const API_BASE = 'https://api.mercadolibre.com';
const PRODUCTS_PATH = path.resolve(process.cwd(), 'products.json');
const MIN_VALID_PRICE_COP = 1000;
const REQUEST_TIMEOUT_MS = 15000;
const PRODUCT_ID_RE = /^MCO[A-Z]?\d+$/;
const FORBIDDEN_PATTERNS = ['bit.ly', 'tinyurl', 't.co/', 'cutt.ly', 'rb.gy', 'shorturl'];
const ALLOWED_PRODUCT_KEYS = new Set([
  'code',
  'shortName',
  'title',
  'category',
  'filterGroup',
  'priceCop',
  'originalPriceCop',
  'discountPct',
  'rating',
  'reviewsLabel',
  'shippingLabel',
  'sellerBadge',
  'highlight',
  'image',
  'fallbackImage',
  'affiliateUrl',
  'mlProductId',
]);

function hasEnv(name) {
  return typeof process.env[name] === 'string' && process.env[name].trim().length > 0;
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      ...options,
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        ...(options.headers || {}),
      },
    });
    const text = await res.text();
    let json = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      json = null;
    }
    return { ok: res.ok, status: res.status, json };
  } finally {
    clearTimeout(timer);
  }
}

async function obtainAccessToken() {
  if (hasEnv('MELI_ACCESS_TOKEN')) {
    return process.env.MELI_ACCESS_TOKEN.trim();
  }

  const hasClientPair = hasEnv('MELI_CLIENT_ID') && hasEnv('MELI_CLIENT_SECRET');
  if (!hasClientPair) {
    console.log(
      'Mercado Libre API credentials are not configured yet. ' +
        'Set MELI_CLIENT_ID, MELI_CLIENT_SECRET (and optionally MELI_REFRESH_TOKEN) ' +
        'in GitHub Repository Secrets to enable automatic 5-hour price sync. ' +
        'Skipping run safely without modifying products.json.'
    );
    return null;
  }

  const body = new URLSearchParams({
    client_id: process.env.MELI_CLIENT_ID.trim(),
    client_secret: process.env.MELI_CLIENT_SECRET.trim(),
  });

  if (hasEnv('MELI_REFRESH_TOKEN')) {
    body.set('grant_type', 'refresh_token');
    body.set('refresh_token', process.env.MELI_REFRESH_TOKEN.trim());
  } else {
    body.set('grant_type', 'client_credentials');
  }

  const res = await fetchJson(`${API_BASE}/oauth/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });

  if (!res.ok || !res.json?.access_token) {
    throw new Error(`OAuth token request failed with HTTP ${res.status}. Check MELI_* repository secrets.`);
  }

  if (res.json.refresh_token && hasEnv('MELI_REFRESH_TOKEN')) {
    console.log('Notice: OAuth returned a rotated refresh token. Update MELI_REFRESH_TOKEN secret if the current one expires.');
  }

  return res.json.access_token;
}

function extractValidPrices(rawPrice, rawOriginal) {
  const priceNum = Number(rawPrice);
  if (!Number.isFinite(priceNum) || priceNum < MIN_VALID_PRICE_COP) {
    return null;
  }
  const priceCop = Math.round(priceNum);
  const origNum = Number(rawOriginal);
  const originalPriceCop =
    Number.isFinite(origNum) && origNum > priceCop ? Math.round(origNum) : 0;
  const discountPct =
    originalPriceCop > priceCop
      ? Math.round(((originalPriceCop - priceCop) / originalPriceCop) * 100)
      : 0;
  return { priceCop, originalPriceCop, discountPct };
}

async function fetchProductPrice(mlProductId, accessToken) {
  const headers = { Authorization: `Bearer ${accessToken}` };

  if (mlProductId.startsWith('MCOU')) {
    const upRes = await fetchJson(`${API_BASE}/user-products/${mlProductId}`, { headers });
    if (upRes.ok && upRes.json) {
      const candidate = extractValidPrices(
        upRes.json.price ?? upRes.json.buy_box_winner?.price,
        upRes.json.original_price ?? upRes.json.buy_box_winner?.original_price
      );
      if (candidate) return candidate;
    }
    return { skipped: true, reason: `user-product HTTP ${upRes.status}` };
  }

  const prodRes = await fetchJson(`${API_BASE}/products/${mlProductId}`, { headers });
  if (prodRes.ok && prodRes.json) {
    const candidate = extractValidPrices(
      prodRes.json.buy_box_winner?.price ?? prodRes.json.price,
      prodRes.json.buy_box_winner?.original_price ?? prodRes.json.original_price
    );
    if (candidate) return candidate;
  }

  const itemRes = await fetchJson(`${API_BASE}/items/${mlProductId}`, { headers });
  if (itemRes.ok && itemRes.json) {
    const candidate = extractValidPrices(
      itemRes.json.price,
      itemRes.json.original_price
    );
    if (candidate) return candidate;
  }

  return {
    skipped: true,
    reason: `products HTTP ${prodRes.status}, items HTTP ${itemRes.status}`,
  };
}

function validateCatalogBeforeWrite(data, serialized) {
  if (!Array.isArray(data.products) || data.products.length === 0) {
    throw new Error('Validation failed: products array is empty.');
  }
  for (const item of data.products) {
    for (const key of Object.keys(item)) {
      if (!ALLOWED_PRODUCT_KEYS.has(key)) {
        throw new Error(`Validation failed: product #${item.code} has unexpected field (${key}).`);
      }
    }
    if (typeof item.affiliateUrl !== 'string' || !item.affiliateUrl.startsWith('https://meli.la/')) {
      throw new Error(`Validation failed: product #${item.code} has invalid affiliateUrl.`);
    }
    if (!Number.isFinite(item.priceCop) || item.priceCop < MIN_VALID_PRICE_COP) {
      throw new Error(`Validation failed: product #${item.code} has invalid priceCop.`);
    }
  }
  const lower = serialized.toLowerCase();
  for (const pattern of FORBIDDEN_PATTERNS) {
    if (lower.includes(pattern)) {
      throw new Error(`Validation failed: forbidden pattern detected (${pattern}).`);
    }
  }
}

async function main() {
  const accessToken = await obtainAccessToken();
  if (!accessToken) {
    return;
  }

  const rawContent = await readFile(PRODUCTS_PATH, 'utf8');
  const data = JSON.parse(rawContent);
  if (!Array.isArray(data.products)) {
    throw new Error('Invalid products.json structure: missing products array.');
  }

  let checked = 0;
  let updated = 0;
  let unchanged = 0;
  let skipped = 0;
  const changes = [];

  for (const product of data.products) {
    const id = typeof product.mlProductId === 'string' ? product.mlProductId.trim() : '';
    if (!PRODUCT_ID_RE.test(id)) {
      skipped += 1;
      console.log(`Skipped #${product.code} ${product.shortName}: invalid or missing mlProductId.`);
      continue;
    }

    checked += 1;
    let result;
    try {
      result = await fetchProductPrice(id, accessToken);
    } catch (err) {
      skipped += 1;
      console.log(`Skipped #${product.code} ${product.shortName}: ${err.message}`);
      continue;
    }

    if (result.skipped) {
      skipped += 1;
      console.log(`Skipped #${product.code} ${product.shortName} (${id}): ${result.reason}.`);
      continue;
    }

    const oldPrice = Number(product.priceCop) || 0;
    const oldOrig = Number(product.originalPriceCop) || 0;
    const oldDisc = Number(product.discountPct) || 0;

    if (
      result.priceCop === oldPrice &&
      result.originalPriceCop === oldOrig &&
      result.discountPct === oldDisc
    ) {
      unchanged += 1;
      continue;
    }

    product.priceCop = result.priceCop;
    product.originalPriceCop = result.originalPriceCop;
    product.discountPct = result.discountPct;
    updated += 1;
    changes.push(
      `#${product.code} ${product.shortName}: ${oldPrice} -> ${result.priceCop} COP (disc ${oldDisc}% -> ${result.discountPct}%)`
    );
  }

  if (changes.length > 0) {
    const nextContent = `${JSON.stringify(data, null, 2)}\n`;
    validateCatalogBeforeWrite(data, nextContent);
    await writeFile(PRODUCTS_PATH, nextContent, 'utf8');
    console.log('Price updates written to products.json:');
    for (const line of changes) {
      console.log(`  - ${line}`);
    }
  } else {
    console.log('No price changes detected. products.json left untouched.');
  }

  console.log(`Summary: checked=${checked} updated=${updated} unchanged=${unchanged} skipped=${skipped}`);
}

main().catch((err) => {
  console.error(`Price sync failed: ${err.message}`);
  process.exitCode = 1;
});
