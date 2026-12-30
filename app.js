(() => {
  const FORBIDDEN_SHORTENERS = [
    "bit.ly",
    "tinyurl.com",
    "t.co",
    "cutt.ly",
    "rb.gy",
    "shorturl.at",
    "is.gd",
    "ow.ly",
    "goo.gl"
  ];

  const CATEGORY_ORDER = [
    "Todos",
    "Hogar",
    "Belleza",
    "Fitness",
    "Vehículos",
    "Herramientas",
    "Oficina"
  ];

  const state = {
    config: null,
    products: [],
    activeCategory: "Todos",
    query: "",
    focusCode: null
  };

  const els = {
    brandName: document.getElementById("brand-name"),
    brandTagline: document.getElementById("brand-tagline"),
    channelsSection: document.getElementById("channels-section"),
    waBtn: document.getElementById("whatsapp-btn"),
    tgBtn: document.getElementById("telegram-btn"),
    warningBanner: document.getElementById("shortener-warning"),
    focusBar: document.getElementById("focus-bar"),
    focusLabel: document.getElementById("focus-label"),
    showAllBtn: document.getElementById("show-all-btn"),
    categoryBar: document.getElementById("category-bar"),
    searchInput: document.getElementById("search-input"),
    list: document.getElementById("product-list"),
    toast: document.getElementById("toast")
  };

  function formatCop(value) {
    if (typeof value !== "number" || Number.isNaN(value) || value <= 0) return "";
    return "$" + value.toLocaleString("es-CO");
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function isSafeHttpsUrl(raw) {
    if (typeof raw !== "string") return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    try {
      const parsed = new URL(trimmed);
      return parsed.protocol === "https:";
    } catch {
      return false;
    }
  }

  function isSafeImageSrc(raw) {
    if (typeof raw !== "string") return false;
    const trimmed = raw.trim();
    if (!trimmed) return false;
    if (trimmed.startsWith("./") && !trimmed.includes("..")) return true;
    return isSafeHttpsUrl(trimmed);
  }

  function detectForbiddenShorteners(products) {
    const flagged = [];
    for (const p of products) {
      const target = String(p.affiliateUrl || "").toLowerCase();
      for (const domain of FORBIDDEN_SHORTENERS) {
        if (target.includes("//" + domain) || target.includes("." + domain)) {
          flagged.push(`#${p.code} (${domain})`);
          break;
        }
      }
    }
    if (flagged.length > 0 && els.warningBanner) {
      const msg =
        "ALERTA ANTI-BANEO: Se detectaron acortadores prohibidos en " +
        flagged.join(", ") +
        ". Usa únicamente enlaces oficiales intactos del Linkbuilder.";
      console.warn(msg);
      els.warningBanner.textContent = msg;
      els.warningBanner.hidden = false;
    }
  }

  function showToast(msg) {
    if (!els.toast) return;
    els.toast.textContent = msg;
    els.toast.hidden = false;
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => {
      els.toast.hidden = true;
    }, 2000);
  }

  function applyConfig(cfg) {
    if (!cfg) return;
    if (cfg.brand) {
      document.title = `${cfg.brand} — Acceso Directo`;
      if (els.brandName) els.brandName.textContent = cfg.brand;
    }
    if (cfg.tagline && els.brandTagline) {
      els.brandTagline.textContent = cfg.tagline;
    }

    const hasWa = isSafeHttpsUrl(cfg.whatsappUrl);
    const hasTg = isSafeHttpsUrl(cfg.telegramUrl);

    if (els.waBtn) {
      els.waBtn.hidden = !hasWa;
      if (hasWa) els.waBtn.href = cfg.whatsappUrl;
    }
    if (els.tgBtn) {
      els.tgBtn.hidden = !hasTg;
      if (hasTg) els.tgBtn.href = cfg.telegramUrl;
    }
    if (els.channelsSection) {
      els.channelsSection.hidden = !(hasWa || hasTg);
    }
  }

  function renderCategoryBar() {
    if (!els.categoryBar) return;
    const present = new Set(state.products.map((p) => p.filterGroup || p.category).filter(Boolean));
    const cats = CATEGORY_ORDER.filter((c) => c === "Todos" || present.has(c));
    els.categoryBar.hidden = Boolean(state.focusCode);
    els.categoryBar.innerHTML = cats
      .map((cat) => {
        const active = cat === state.activeCategory ? " active" : "";
        return `<button type="button" class="pill${active}" data-cat="${escapeHtml(cat)}">${escapeHtml(cat)}</button>`;
      })
      .join("");

    els.categoryBar.querySelectorAll(".pill").forEach((btn) => {
      btn.addEventListener("click", () => {
        state.activeCategory = btn.dataset.cat;
        state.focusCode = null;
        render();
      });
    });
  }

  function getFiltered() {
    if (state.focusCode) {
      return state.products.filter((p) => p.code === state.focusCode);
    }
    const q = state.query.trim().toLowerCase().replace(/^#/, "");
    return state.products.filter((p) => {
      const grp = p.filterGroup || p.category || "";
      if (state.activeCategory !== "Todos" && grp !== state.activeCategory) {
        return false;
      }
      if (!q) return true;
      const hay = [
        p.code,
        p.shortName,
        p.title,
        p.category,
        grp,
        p.sellerBadge,
        p.mlProductId
      ]
        .join(" ")
        .toLowerCase();
      return hay.includes(q);
    });
  }

  function cardHtml(p, isFocus) {
    const rawUrl = String(p.affiliateUrl || "");
    const validLink = isSafeHttpsUrl(rawUrl);
    const href = validLink ? escapeHtml(rawUrl) : "#";
    const rel = validLink ? 'target="_blank" rel="noopener noreferrer sponsored nofollow"' : "";
    const ctaText = !validLink
      ? "Enlace no disponible"
      : isFocus
      ? "Ir directo a la oferta →"
      : "Ver oferta →";
    const ctaClass = validLink ? "cta-btn" : "cta-btn is-pending";

    const imgSrc = isSafeImageSrc(p.image)
      ? escapeHtml(p.image)
      : isSafeImageSrc(p.fallbackImage)
      ? escapeHtml(p.fallbackImage)
      : "";
    const fallbackAttr = isSafeImageSrc(p.fallbackImage)
      ? `data-fallback="${escapeHtml(p.fallbackImage)}"`
      : "";

    const oldPrice =
      p.originalPriceCop && p.originalPriceCop > p.priceCop
        ? `<span class="price-old">${escapeHtml(formatCop(p.originalPriceCop))}</span>`
        : "";
    const offPill =
      p.discountPct && p.discountPct > 0
        ? `<span class="off-pill">-${escapeHtml(p.discountPct)}%</span>`
        : "";

    return `
      <article class="card${isFocus ? " is-focus" : ""}" id="p-${escapeHtml(p.code)}">
        <a class="card-link-img" href="${href}" ${rel} aria-label="Abrir ${escapeHtml(p.shortName || p.title)}">
          <img src="${imgSrc}" ${fallbackAttr} alt="${escapeHtml(p.shortName || p.title)}" loading="${isFocus ? "eager" : "lazy"}" referrerpolicy="no-referrer" />
          <span class="code-chip">#${escapeHtml(p.code)}</span>
        </a>
        <div class="card-content">
          <div class="card-meta">
            ${p.rating ? `<span class="rating">★ ${escapeHtml(p.rating)}</span>` : ""}
            ${p.shippingLabel ? `<span class="ship-pill">${escapeHtml(p.shippingLabel)}</span>` : ""}
            ${p.sellerBadge ? `<span>${escapeHtml(p.sellerBadge)}</span>` : ""}
          </div>
          <h2 class="card-title">
            <a href="${href}" ${rel}>${escapeHtml(isFocus ? p.title : p.shortName || p.title)}</a>
          </h2>
          <div class="card-action-row">
            <div class="price-box">
              <span class="price-now">${escapeHtml(formatCop(p.priceCop))} COP</span>
              ${oldPrice}
              ${offPill}
            </div>
            <a class="${ctaClass}" href="${href}" ${rel}${!validLink ? ' aria-disabled="true"' : ""}>${ctaText}</a>
          </div>
        </div>
      </article>
    `;
  }

  function render() {
    renderCategoryBar();
    const items = getFiltered();
    const isFocus = Boolean(state.focusCode && items.length === 1);

    if (els.focusBar) els.focusBar.hidden = !isFocus;
    if (isFocus && els.focusLabel) {
      els.focusLabel.textContent = `Producto #${items[0].code} del video`;
    }

    if (items.length === 0) {
      els.list.innerHTML = `
        <div class="empty-state">
          No encontramos "<strong>${escapeHtml(state.query)}</strong>". Prueba con códigos <code>01</code>–<code>15</code> o cambia la categoría.
        </div>
      `;
      return;
    }

    els.list.innerHTML = items.map((p) => cardHtml(p, isFocus)).join("");

    els.list.querySelectorAll("img[data-fallback]").forEach((img) => {
      img.addEventListener(
        "error",
        () => {
          const fb = img.dataset.fallback;
          if (fb && img.getAttribute("src") !== fb) {
            img.setAttribute("src", fb);
          }
        },
        { once: true }
      );
    });

    els.list.querySelectorAll('a[aria-disabled="true"]').forEach((a) => {
      a.addEventListener("click", (e) => {
        e.preventDefault();
        showToast("Enlace en actualización");
      });
    });
  }

  function bindEvents() {
    if (els.searchInput) {
      els.searchInput.addEventListener("input", (e) => {
        state.focusCode = null;
        state.query = e.target.value;
        render();
      });
    }

    if (els.showAllBtn) {
      els.showAllBtn.addEventListener("click", () => {
        state.focusCode = null;
        state.activeCategory = "Todos";
        state.query = "";
        if (els.searchInput) els.searchInput.value = "";
        render();
      });
    }
  }

  async function init() {
    const params = new URLSearchParams(window.location.search);
    const pParam = (params.get("p") || "").trim().replace(/^#/, "");
    const qParam = (params.get("q") || "").trim();

    bindEvents();

    try {
      const res = await fetch("./products.json", { cache: "no-store" });
      if (!res.ok) throw new Error("HTTP " + res.status);
      const data = await res.json();
      state.config = data.config || {};
      state.products = Array.isArray(data.products) ? data.products : [];

      if (pParam) {
        const norm = pParam.padStart(2, "0");
        if (state.products.some((p) => p.code === norm || p.code === pParam)) {
          state.focusCode = norm;
        }
      } else if (qParam) {
        const norm = qParam.replace(/^#/, "").padStart(2, "0");
        if (state.products.some((p) => p.code === norm)) {
          state.focusCode = norm;
        } else {
          state.query = qParam;
          if (els.searchInput) els.searchInput.value = qParam;
        }
      }

      applyConfig(state.config);
      detectForbiddenShorteners(state.products);
      render();
    } catch (err) {
      console.error(err);
      els.list.innerHTML = `
        <div class="empty-state">
          No se pudo cargar el catálogo en este momento. Intenta recargar la página.
        </div>
      `;
    }
  }

  init();
})();
