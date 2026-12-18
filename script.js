// ============================================================
// NÚCLEO essences — comportamiento del sitio
// ============================================================

// URL del webhook de Zapier para el correo de recuperación de carrito
// abandonado. REEMPLAZAR con la URL real de tu "Catch Hook" en Zapier.
const ABANDONED_CART_WEBHOOK = 'https://hook.us2.make.com/95k56of8z8yv179ea7dtp54pnc0h3s9y';

// ---------- Pago "A Plazos" (difusores equipo) ----------
// Disponible solo para estos modelos, y solo cuando el carrito contiene
// ÚNICAMENTE artículos de esta lista (para no mezclar el ajuste de precio
// con productos que no lo llevan, como aromas o perfumes).
const MSI_ELIGIBLE_PRODUCTS = ['a300', 'a1000', 'a3000', 'a5000'];

// % extra que cobra Stripe por ofrecer meses sin intereses en México,
// según el plazo — se suma a la comisión normal de cobro con tarjeta.
const MSI_FEES = { 3: 0.05, 6: 0.075, 12: 0.125 };

// Comisión estándar de Stripe por cualquier cobro con tarjeta en México.
const CARD_FEE_PCT = 0.036;
const CARD_FEE_FIXED = 3;

// Calcula el precio final "A Plazos" para que, después de que Stripe
// descuente ambas comisiones, a NÚCLEO le quede neto el mismo precio de
// contado — el cliente que elige plazos es quien absorbe el costo del
// financiamiento, no el negocio.
function calcularPrecioAPlazos(precioContado, meses) {
  const feeMsi = MSI_FEES[meses] || 0;
  const denominador = 1 - CARD_FEE_PCT - feeMsi;
  const bruto = (precioContado + CARD_FEE_FIXED) / denominador;
  // Se redondea a peso completo — así el total que se muestra aquí es
  // idéntico, centavo por centavo, al que realmente se cobra en Stripe
  // (api/create-checkout.js aplica el mismo redondeo).
  return Math.round(bruto);
}

// ============================================================
// PRECIOS ESPECIALES — Buen Fin (13–17 nov) extendido como
// "Luz verde extendida" hasta el lunes 30 de noviembre (hora de Monterrey)
// Misma tabla que api/_buenfin.js: si cambias un precio aquí, cámbialo
// también allá (el servidor es el que cobra; esto solo lo muestra).
// ============================================================
const BUEN_FIN = {
  start: Date.parse('2026-11-13T00:00:00-06:00'),
  end: Date.parse('2026-12-01T00:00:00-06:00'),
  prices: {
    perfume100: { unit: 549, packs: [[3, 1499], [2, 1049]] },
    aerosol250: { unit: 549, packs: [[2, 1049]] },
    aceite250: { unit: 849 },
    aceite1l: { unit: 1849 },
    a60: { unit: 1099, packs: [[2, 2099]] },
    a1000: { unit: 8499 },
    carpro: { unit: 1299 },
  },
  combos: {
    combohogar: { name: 'Combo Hogar (A60 + Spray 250 ml)', unit: 1549, regular: 1799 },
    comboaroma: { name: 'Combo Aroma (Perfume 100 ml + Spray 250 ml)', unit: 1099, regular: 1200 },
  },
  active: false,
  // Vista previa solo en URLs de prueba de Vercel: agrega ?buenfin=preview
  preview: false,
};

(function initBuenFinFlag() {
  try {
    const params = new URLSearchParams(window.location.search);
    const enVercel = window.location.hostname.endsWith('.vercel.app');
    if (enVercel && params.get('buenfin') === 'preview') sessionStorage.setItem('nucleo_bf_preview', '1');
    BUEN_FIN.preview = enVercel && sessionStorage.getItem('nucleo_bf_preview') === '1';
  } catch (e) {}
  const now = Date.now();
  BUEN_FIN.active = BUEN_FIN.preview || (now >= BUEN_FIN.start && now < BUEN_FIN.end);
})();

// Regalo: por cada 3 perfumes de 100 ml, 2 perfumeros de 10 ml (aroma sorpresa).
function perfumerosRegalo(items) {
  if (!BUEN_FIN.active) return 0;
  const n = items.reduce((s, it) => s + (it.productKey === 'perfume100' ? it.quantity : 0), 0);
  return Math.floor(n / 3) * 2;
}

function bfGroupTotal(key, qty) {
  const p = BUEN_FIN.prices[key];
  if (!p) return null;
  let restantes = qty;
  let total = 0;
  (p.packs || []).forEach(([piezas, precio]) => {
    const n = Math.floor(restantes / piezas);
    total += n * precio;
    restantes -= n * piezas;
  });
  return total + restantes * p.unit;
}

// --- Nav flotante: aparece después del hero ---
const topnav = document.querySelector('.topnav');
const hero = document.querySelector('.hero');
if (topnav && hero) {
  const io = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        topnav.classList.toggle('show', !entry.isIntersecting);
      });
    },
    { threshold: 0.05 }
  );
  io.observe(hero);
}

// --- Dropdown "NÚCLEO BUSINESS" en el nav superior ---
document.querySelectorAll('[data-nav-dropdown]').forEach((dd) => {
  const toggle = dd.querySelector('.nav-dropdown-toggle, .pill-dropdown-toggle');
  if (!toggle) return;

  const syncHeroOverflow = () => {
    const heroEl = dd.closest('.hero');
    if (!heroEl) return;
    const algunoAbierto = !!heroEl.querySelector('[data-nav-dropdown].open');
    heroEl.classList.toggle('has-open-dropdown', algunoAbierto);
  };

  toggle.addEventListener('click', (e) => {
    e.preventDefault();
    const abierto = dd.classList.toggle('open');
    toggle.setAttribute('aria-expanded', abierto ? 'true' : 'false');
    syncHeroOverflow();
  });

  dd.querySelectorAll('.nav-dropdown-menu a').forEach((link) => {
    link.addEventListener('click', () => {
      dd.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      syncHeroOverflow();
    });
  });

  document.addEventListener('click', (e) => {
    if (!dd.contains(e.target)) {
      dd.classList.remove('open');
      toggle.setAttribute('aria-expanded', 'false');
      syncHeroOverflow();
    }
  });
});

// --- Revelado suave de secciones al hacer scroll ---
const revealEls = document.querySelectorAll('.reveal');
if (revealEls.length) {
  const revealIO = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('in');
          revealIO.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.14 }
  );
  revealEls.forEach((el) => revealIO.observe(el));
}

// --- Modal de video ("Ver funcionamiento") ---
const modal = document.getElementById('videoModal');
const modalVideo = document.getElementById('modalVideo');
const modalLabel = document.getElementById('modalLabel');
const modalClose = document.getElementById('modalClose');

// --- Música ambiental flotante ---
// Se pausa automáticamente al abrir cualquier video de producto, y
// retoma justo donde iba al cerrar ese video (si el usuario la había
// activado). Empieza siempre apagada — los navegadores bloquean el
// autoplay con sonido, así que no tendría sentido intentarlo solo.
const musicBtn = document.getElementById('musicFloat');
const ambientAudio = document.getElementById('ambientAudio');
let musicWasPlaying = false; // para saber si retomarla tras cerrar un video

if (musicBtn && ambientAudio) {
  const iconOn = musicBtn.querySelector('.music-icon-on');
  const iconOff = musicBtn.querySelector('.music-icon-off');

  musicBtn.addEventListener('click', () => {
    if (ambientAudio.paused) {
      ambientAudio.play().catch(() => {
        /* si por alguna razón el navegador la bloquea, no pasa nada */
      });
      musicBtn.classList.add('playing');
      musicBtn.setAttribute('aria-pressed', 'true');
      iconOn.style.display = '';
      iconOff.style.display = 'none';
    } else {
      ambientAudio.pause();
      musicBtn.classList.remove('playing');
      musicBtn.setAttribute('aria-pressed', 'false');
      iconOn.style.display = 'none';
      iconOff.style.display = '';
    }
  });
}

function openVideo(src, poster, label) {
  // Pausamos la música ambiental (si estaba sonando) mientras se ve el video.
  if (ambientAudio && !ambientAudio.paused) {
    musicWasPlaying = true;
    ambientAudio.pause();
  } else {
    musicWasPlaying = false;
  }

  modalVideo.setAttribute('poster', poster || '');
  modalVideo.querySelector('source').setAttribute('src', src);
  modalVideo.load();
  modalLabel.textContent = label || '';
  modal.classList.add('open');
  modalVideo.play().catch(() => {
    /* autoplay bloqueado por el navegador: el usuario puede darle play manualmente */
  });
  document.body.style.overflow = 'hidden';
}

function closeVideo() {
  modal.classList.remove('open');
  modalVideo.pause();
  modalVideo.currentTime = 0;
  document.body.style.overflow = '';

  // Retomamos la música ambiental justo donde iba, si estaba sonando
  // antes de abrir el video.
  if (musicWasPlaying && ambientAudio) {
    ambientAudio.play().catch(() => {});
  }
}

document.querySelectorAll('[data-video]').forEach((btn) => {
  btn.addEventListener('click', () => {
    openVideo(btn.dataset.video, btn.dataset.poster, btn.dataset.label);
  });
});

modalClose.addEventListener('click', closeVideo);
modal.addEventListener('click', (e) => {
  if (e.target === modal) closeVideo();
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modal.classList.contains('open')) closeVideo();
});

// --- Selección de aromas del cliente (para autollenar el checkout) ---
const selectedAromas = { perfumes: '', ambientales: '', carpro: '', 'aromas-sub': '' };

// --- Selector de aroma de regalo (CAR PRO) ---
// Puede haber más de una instancia de este picker en la página (la del
// apartado principal de difusores y la del modal rápido "Elige tu difusor"),
// así que se sincronizan entre sí: elegir un aroma en cualquiera de las dos
// actualiza el estado y el texto en ambas.
const carproPickers = document.querySelectorAll('[data-mini-picker="carpro"]');
const carproHints = document.querySelectorAll('[data-mini-picker-hint="carpro"]');
if (carproPickers.length && carproHints.length) {
  const syncCarproPicker = (aroma) => {
    carproPickers.forEach((picker) => {
      picker.querySelectorAll('.mini-chip').forEach((c) => {
        c.classList.toggle('selected', c.dataset.aroma === aroma);
      });
    });
    carproHints.forEach((hint) => {
      hint.textContent = 'Aroma seleccionado: ' + aroma + ' ✓ (ya quedará prellenado en tu pago)';
    });
  };
  carproPickers.forEach((picker) => {
    picker.querySelectorAll('.mini-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        selectedAromas.carpro = chip.dataset.aroma;
        syncCarproPicker(chip.dataset.aroma);
      });
    });
  });
}

// --- Banner de pago exitoso + botón "Gestionar mi suscripción" ---
(function initSuccessBanner() {
  const params = new URLSearchParams(window.location.search);
  if (params.get('pago') !== 'exitoso') return;

  // Compra completada: limpiamos el carrito guardado y avisamos al webhook
  // que la compra sí se completó (evita el correo de recordatorio).
  if (typeof window.clearNucleoCart === 'function') window.clearNucleoCart();
  try {
    const savedEmail = localStorage.getItem('nucleo_cart_email');
    if (savedEmail) {
      fetch(ABANDONED_CART_WEBHOOK, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ type: 'cart_completed', email: savedEmail, timestamp: new Date().toISOString() }),
      }).catch(() => {});
    }
    localStorage.removeItem('nucleo_cart_email');
  } catch (e) {}

  const banner = document.getElementById('successBanner');
  const bannerText = document.getElementById('successBannerText');
  const manageBtn = document.getElementById('manageSubBtn');
  const closeBtn = document.getElementById('successBannerClose');
  if (!banner) return;

  banner.classList.add('show');
  closeBtn.addEventListener('click', () => banner.classList.remove('show'));

  const sessionId = params.get('session_id');
  if (params.get('sub') === '1' && sessionId) {
    bannerText.textContent = '¡Tu suscripción quedó activa!';
    manageBtn.style.display = 'inline-block';
    manageBtn.addEventListener('click', async () => {
      manageBtn.textContent = 'Abriendo…';
      try {
        const resp = await fetch('/api/create-portal', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ checkoutSessionId: sessionId }),
        });
        const data = await resp.json();
        if (data.url) {
          window.location.href = data.url;
          return;
        }
        throw new Error(data.error || 'Sin URL de portal');
      } catch (err) {
        console.error('No se pudo abrir el portal:', err);
        manageBtn.textContent = 'Gestionar mi suscripción →';
        alert('No se pudo abrir el portal de gestión. Escríbenos por WhatsApp para ayudarte con tu suscripción.');
      }
    });
  }
})();

// --- Botón flotante "subir arriba" ---
const scrollTopBtn = document.getElementById('scrollTopBtn');
if (scrollTopBtn) {
  window.addEventListener('scroll', () => {
    scrollTopBtn.classList.toggle('show', window.scrollY > window.innerHeight * 0.6);
  });
  scrollTopBtn.addEventListener('click', () => {
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}

// --- Botón flotante "bajar al final" ---
const scrollBottomBtn = document.getElementById('scrollBottomBtn');
if (scrollBottomBtn) {
  scrollBottomBtn.addEventListener('click', () => {
    window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
  });
}

// --- Checkout dinámico con aroma prellenado ---
async function goToCheckout(btn) {
  const productKey = btn.dataset.product;
  const catalogSource = btn.dataset.aromaFrom;
  const aroma = catalogSource ? selectedAromas[catalogSource] : '';

  if (btn.classList.contains('aroma-sub-cta') && !(aroma && aroma.trim())) {
    const hint = document.getElementById('aromaSubHint');
    if (hint) {
      hint.textContent = 'Primero elige tu aroma inicial en el catálogo ☝️';
      hint.classList.remove('selected');
    }
    openCatalog('aromas-sub');
    return;
  }

  const originalText = btn.textContent;
  btn.textContent = 'Abriendo pago…';
  btn.style.pointerEvents = 'none';

  try {
    const resp = await fetch('/api/create-checkout', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ productKey, aroma, envioCode: window.nucleoEnvioCode ? window.nucleoEnvioCode() : '', cp: window.nucleoCP ? window.nucleoCP() : '' }),
    });
    const data = await resp.json();
    if (data.url) {
      window.location.href = data.url;
      return;
    }
    throw new Error(data.error || 'Sin URL de pago');
  } catch (err) {
    console.error('No se pudo abrir el checkout de Stripe:', err);
    alert(
      'No pudimos abrir el pago en este momento.\n\n' +
      'Detalle: ' + (err && err.message ? err.message : 'error desconocido') +
      '\n\nPor favor inténtalo de nuevo en unos segundos.'
    );
  } finally {
    btn.textContent = originalText;
    btn.style.pointerEvents = '';
  }
}

document.querySelectorAll('[data-product]:not([data-add-to-cart]):not(.catalog-size)').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.preventDefault();
    goToCheckout(btn);
  });
});

// --- Modal de catálogo (perfumes / aromas ambientales) ---
const catalogModal = document.getElementById('catalogModal');
const catalogClose = document.getElementById('catalogModalClose');
const catalogInput = document.getElementById('catalogSearchInput');
const catalogResults = document.getElementById('catalogResults');
const catalogCount = document.getElementById('catalogResultsCount');
const catalogTitle = document.getElementById('catalogModalTitle');
const catalogSub = document.getElementById('catalogModalSub');
const catalogGenderFilter = document.getElementById('catalogGenderFilter');
let currentGenderFilter = 'todos';
const catalogGroupFilter = document.getElementById('catalogGroupFilter');
let currentGroupFilter = 'todos';

const catalogFeatured = document.getElementById('catalogFeatured');
const catalogFeaturedChips = document.getElementById('catalogFeaturedChips');
const catalogBuy = document.getElementById('catalogBuy');
const catalogBuyLabel = document.getElementById('catalogBuyLabel');
const catalogBuyAroma = document.getElementById('catalogBuyAroma');
const catalogBuySizes = document.getElementById('catalogBuySizes');
const catalogBuyAdd = document.getElementById('catalogBuyAdd');

/* Contextos de compra directa desde el catálogo: cada uno define su tipo
   de catálogo (aromas ambientales o perfumes), sus tamaños y precios, y si
   debe mostrar el atajo de "más pedidos". Los precios están centralizados
   aquí — cambiarlos aquí actualiza el catálogo y el carrito. */
const BUY_CONTEXTS = {
  aceite: {
    title: 'Elige tu aceite ambiental',
    sub: 'Escoge un aroma (o búscalo), elige la presentación y añádelo al carrito.',
    label: 'Aroma elegido:',
    catalogType: 'ambientales',
    showFeatured: true,
    sizes: [
      { productKey: 'aceite250', label: '250 ml', price: 900 },
      { productKey: 'aceite500', label: '500 ml', price: 1300 },
      { productKey: 'aceite1l', label: '1 litro', price: 2000 },
    ],
  },
  homespray: {
    title: 'Elige tu home spray',
    sub: 'Escoge un aroma (o búscalo) y añádelo al carrito.',
    label: 'Aroma elegido:',
    catalogType: 'ambientales',
    showFeatured: true,
    sizes: [
      { productKey: 'aerosol250', label: '250 ml', price: 600 },
    ],
  },
  perfume: {
    title: 'Elige tu perfume',
    sub: 'Busca por nombre o marca, elige la presentación y añádelo al carrito.',
    label: 'Perfume elegido:',
    catalogType: 'perfumes',
    showFeatured: false,
    sizes: [
      { productKey: 'perfume30', label: '30 ml', price: 280 },
      { productKey: 'perfume100', label: '100 ml', price: 600 },
    ],
  },
};
let currentBuyContext = '';

function renderBuySizes() {
  const ctx = BUY_CONTEXTS[currentBuyContext];
  if (!ctx || !catalogBuySizes) return;
  catalogBuySizes.innerHTML = ctx.sizes.map((s) => {
    const bf = BUEN_FIN.active && BUEN_FIN.prices[s.productKey];
    const precio = bf
      ? '<em class="bf-tag">Precio especial</em> <s class="bf-old">$' + s.price.toLocaleString('es-MX') + '</s> <b class="bf-new">$' + bf.unit.toLocaleString('es-MX') + '</b> MXN'
      : '$' + s.price.toLocaleString('es-MX') + ' MXN';
    return '<button type="button" class="catalog-size" data-product="' + s.productKey + '" data-size-label="' + s.label + '">' +
      s.label + '<span>' + precio + '</span>' +
    '</button>';
  }).join('');
}

const FEATURED_AROMAS = [
  'Palacio de Hierro',
  'Metropolitan',
  'Hotel Xcaret',
  'Santal 33',
  'Berries/Muy Mucho',
  'Pink Peony',
  'Green Tea & Bergamot',
];

/* Aromas que se muestran arriba del todo en el catálogo de aromas
   ambientales (modo "explorar", no el de comprar aceite), bajo el
   encabezado "Los más pedidos". */
const MAS_PEDIDOS_AMBIENTALES = [
  'Palacio de Hierro',
  'Santal 33',
  'Metropolitan',
  'Hotel Wynn Las Vegas',
  'Hotel Xcaret',
  'Berries/Muy Mucho',
  'Innova Sport',
  'Green Tea & Bergamot',
];

let currentCatalogData = [];
let currentCatalogType = 'perfumes';

/* ---------- "De tu perfume favorito" ----------
   En los catálogos de aroma ambiental (aceite, home spray, suscripción de
   aromas, aroma de regalo de difusores, renta) el cliente puede cambiar a la
   pestaña de perfumes: cualquier perfume del catálogo se prepara como aceite
   o spray, al mismo precio. El aroma elegido se guarda como
   "Nombre (perfume)" para que en el pedido se sepa que es de perfume. */
const catalogSourceTabs = document.getElementById('catalogSourceTabs');
const catalogPerfumePlus = document.getElementById('catalogPerfumePlus');
const catalogDisclaimerEl = document.querySelector('#catalogModal .catalog-disclaimer');
const SUFIJO_PERFUME = ' (perfume)';
let aromaBaseType = '';      // tipo ambiental original ('ambientales' o 'aromas-sub'); '' si no hay pestañas
let aromaSource = 'ambientales';

function valorAroma(name) {
  return aromaBaseType && aromaSource === 'perfumes' ? name + SUFIJO_PERFUME : name;
}

function setAromaSource(src) {
  if (!aromaBaseType) return;
  aromaSource = src;
  const esPerfume = src === 'perfumes';
  currentCatalogType = esPerfume ? 'perfumes' : aromaBaseType;
  currentCatalogData = esPerfume ? (window.PERFUMES_DATA || []) : (window.AMBIENTALES_DATA || []);
  if (catalogSourceTabs) {
    catalogSourceTabs.querySelectorAll('.catalog-source-tab').forEach((t) => {
      t.classList.toggle('selected', t.dataset.source === src);
      t.setAttribute('aria-selected', t.dataset.source === src ? 'true' : 'false');
    });
  }
  if (catalogPerfumePlus) catalogPerfumePlus.style.display = esPerfume ? 'block' : 'none';
  currentGenderFilter = 'todos';
  currentGroupFilter = 'todos';
  if (catalogGenderFilter) {
    catalogGenderFilter.style.display = esPerfume ? 'flex' : 'none';
    catalogGenderFilter.querySelectorAll('.catalog-gender-chip').forEach((c) => c.classList.toggle('selected', c.dataset.gender === 'todos'));
  }
  if (catalogGroupFilter) {
    catalogGroupFilter.style.display = (!esPerfume && aromaBaseType === 'ambientales') ? 'flex' : 'none';
    catalogGroupFilter.querySelectorAll('.catalog-gender-chip').forEach((c) => c.classList.toggle('selected', c.dataset.group === 'todos'));
  }
  if (catalogFeatured) {
    const ctx = BUY_CONTEXTS[currentBuyContext];
    catalogFeatured.style.display = (!esPerfume && catalogBuyMode && ctx && ctx.showFeatured && !buyAroma) ? 'block' : 'none';
  }
  if (catalogInput) {
    catalogInput.placeholder = esPerfume ? 'Busca tu perfume por nombre o marca...' : 'Buscar por nombre o marca...';
  }
  if (catalogResults) catalogResults.scrollTop = 0;
  filterCatalog(catalogInput ? catalogInput.value : '');
}

if (catalogSourceTabs) {
  catalogSourceTabs.querySelectorAll('.catalog-source-tab').forEach((t) => {
    t.addEventListener('click', () => setAromaSource(t.dataset.source));
  });
}
let catalogOnSelect = null;
let catalogBuyMode = false;
let buyAroma = '';
let buyProductKey = '';

function selectAromaFromCatalog(type, name) {
  selectedAromas[type] = name;
  document.querySelectorAll('[data-catalog="' + type + '"]').forEach((btn) => {
    btn.textContent = 'Aroma elegido: ' + name + ' (cambiar) →';
  });
  if (type === 'aromas-sub') {
    const hint = document.getElementById('aromaSubHint');
    if (hint) {
      hint.textContent = 'Aroma inicial: ' + name + ' ✓ — ya puedes suscribirte.';
      hint.classList.add('selected');
    }
  }
}

function renderCatalogRows(data, opts) {
  const showMasPedidos = opts && opts.showMasPedidos;
  if (!data.length) {
    catalogResults.innerHTML = '<div class="catalog-empty">Sin resultados — prueba con otro nombre o marca.</div>';
    catalogCount.textContent = '';
    return;
  }
  catalogCount.textContent = data.length + (currentCatalogType === 'perfumes' ? ' perfumes' : ' aromas');

  const rowHtml = (item) => {
    const safeName = item.name.replace(/"/g, '&quot;');
    if (currentCatalogType === 'perfumes') {
      return '<div class="catalog-row" data-name="' + safeName + '"><span class="cr-name">' + item.name + '</span><span class="cr-meta">' + item.brand + ' · ' + item.gender + '</span></div>';
    }
    const meta = item.accords ? item.accords : item.category;
    return '<div class="catalog-row" data-name="' + safeName + '"><span class="cr-name">' + item.name + '</span><span class="cr-meta">' + meta + '</span></div>';
  };

  let html = '';
  let mainData = data;
  if (showMasPedidos) {
    const featuredItems = MAS_PEDIDOS_AMBIENTALES.map((n) => data.find((d) => d.name === n)).filter(Boolean);
    if (featuredItems.length) {
      html += '<div class="catalog-section-label">Los más pedidos</div>';
      html += featuredItems.map(rowHtml).join('');
      html += '<div class="catalog-section-label">Todos los aromas</div>';
      const featuredNames = featuredItems.map((it) => it.name);
      mainData = data.filter((d) => !featuredNames.includes(d.name));
    }
  }
  html += mainData.map(rowHtml).join('');
  catalogResults.innerHTML = html;
  catalogResults.querySelectorAll('.catalog-row').forEach((row) => {
    row.addEventListener('click', () => {
      const name = valorAroma(row.dataset.name);
      if (catalogBuyMode) {
        setBuyAroma(name);
      } else if (typeof catalogOnSelect === 'function') {
        const cb = catalogOnSelect;
        closeCatalog();
        cb(name);
      } else {
        selectAromaFromCatalog(aromaBaseType || currentCatalogType, name);
        closeCatalog();
      }
    });
  });
}

function setBuyAroma(name) {
  buyAroma = name;
  catalogBuyAroma.textContent = name;
  catalogBuy.style.display = 'block';
  // Al elegir un aroma, escondemos "Los más pedidos" para dejarle más
  // espacio vertical a la lista de resultados (que ya quedó reducida por
  // el panel de tamaños/precio que aparece abajo) — así no se pierde de
  // vista con listas largas como la de aceites (136 aromas).
  catalogFeatured.style.display = 'none';
  catalogFeaturedChips.querySelectorAll('.catalog-featured-chip').forEach((c) => {
    c.classList.toggle('selected', c.dataset.aroma === name);
  });
  // Al ocultar "Los más pedidos" el listado gana espacio arriba — regresamos
  // el scroll de resultados al inicio para aprovecharlo desde el primer
  // aroma, en vez de dejarlo donde haya quedado desplazado.
  if (catalogResults) catalogResults.scrollTop = 0;
  updateBuyAddState();
  // Sube automáticamente hasta el panel de tamaños/precio, para que el
  // cliente no tenga que bajar manualmente en catálogos largos (aromas o
  // perfumes) para encontrar el botón de añadir al carrito.
  requestAnimationFrame(() => {
    catalogBuy.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

function updateBuyAddState() {
  catalogBuyAdd.disabled = !(buyAroma && buyProductKey);
}

function renderFeaturedChips() {
  catalogFeaturedChips.innerHTML = FEATURED_AROMAS.map((name) => {
    const safe = name.replace(/"/g, '&quot;');
    return '<button type="button" class="catalog-featured-chip" data-aroma="' + safe + '">' + name + '</button>';
  }).join('');
  catalogFeaturedChips.querySelectorAll('.catalog-featured-chip').forEach((chip) => {
    chip.addEventListener('click', () => setBuyAroma(chip.dataset.aroma));
  });
}

if (catalogBuySizes) {
  catalogBuySizes.addEventListener('click', (e) => {
    const btn = e.target.closest('.catalog-size');
    if (!btn) return;
    catalogBuySizes.querySelectorAll('.catalog-size').forEach((b) => b.classList.remove('selected'));
    btn.classList.add('selected');
    buyProductKey = btn.dataset.product;
    updateBuyAddState();
  });
}

if (catalogBuyAdd) {
  catalogBuyAdd.addEventListener('click', () => {
    if (!buyAroma || !buyProductKey) return;
    if (typeof window.addOilToCart === 'function') {
      window.addOilToCart({ productKey: buyProductKey, aroma: buyAroma });
    }
    closeCatalog();
  });
}

function filterCatalog(query) {
  const q = query.trim().toLowerCase();
  let data = currentCatalogData;

  if (currentCatalogType === 'perfumes' && currentGenderFilter !== 'todos') {
    data = data.filter((item) => item.gender === currentGenderFilter);
  }
  if (currentCatalogType === 'ambientales' && currentGroupFilter !== 'todos') {
    data = data.filter((item) => Array.isArray(item.grupos) && item.grupos.includes(currentGroupFilter));
  }

  if (q) {
    data = data.filter((item) => {
      if (currentCatalogType === 'perfumes') {
        return item.name.toLowerCase().includes(q) || item.brand.toLowerCase().includes(q);
      }
      return item.name.toLowerCase().includes(q) || (item.accords && item.accords.toLowerCase().includes(q));
    });
  }

  const showMasPedidos = !q && currentGroupFilter === 'todos' && currentCatalogType === 'ambientales' && !catalogBuyMode;
  renderCatalogRows(data, { showMasPedidos });
}

function openCatalog(type, onSelect, options) {
  const opts = options || {};
  catalogOnSelect = typeof onSelect === 'function' ? onSelect : null;
  catalogBuyMode = opts.buy === true;
  currentBuyContext = catalogBuyMode
    ? (opts.buyContext || (type === 'perfumes' ? 'perfume' : 'aceite'))
    : '';
  const buyCtx = catalogBuyMode ? BUY_CONTEXTS[currentBuyContext] : null;
  const effectiveType = buyCtx ? buyCtx.catalogType : type;

  currentCatalogType = effectiveType;
  currentCatalogData = effectiveType === 'perfumes' ? (window.PERFUMES_DATA || []) : (window.AMBIENTALES_DATA || []);

  // Pestañas "Aromas ambientales / De tu perfume favorito": solo en
  // catálogos de aroma ambiental.
  aromaBaseType = effectiveType === 'perfumes' ? '' : effectiveType;
  aromaSource = 'ambientales';
  if (catalogSourceTabs) {
    catalogSourceTabs.style.display = aromaBaseType ? 'flex' : 'none';
    catalogSourceTabs.querySelectorAll('.catalog-source-tab').forEach((t) => t.classList.toggle('selected', t.dataset.source === 'ambientales'));
  }
  if (catalogPerfumePlus) catalogPerfumePlus.style.display = 'none';
  if (catalogInput) catalogInput.placeholder = 'Buscar por nombre o marca...';

  currentGenderFilter = 'todos';
  if (catalogGenderFilter) {
    catalogGenderFilter.style.display = effectiveType === 'perfumes' ? 'flex' : 'none';
    catalogGenderFilter.querySelectorAll('.catalog-gender-chip').forEach((chip) => {
      chip.classList.toggle('selected', chip.dataset.gender === 'todos');
    });
  }

  currentGroupFilter = 'todos';
  if (catalogGroupFilter) {
    catalogGroupFilter.style.display = effectiveType === 'ambientales' ? 'flex' : 'none';
    catalogGroupFilter.querySelectorAll('.catalog-gender-chip').forEach((chip) => {
      chip.classList.toggle('selected', chip.dataset.group === 'todos');
    });
  }

  buyAroma = '';
  buyProductKey = '';

  if (catalogBuyMode && buyCtx) {
    catalogTitle.textContent = buyCtx.title;
    catalogSub.textContent = buyCtx.sub;
    catalogBuyLabel.textContent = buyCtx.label;
    if (buyCtx.showFeatured) {
      renderFeaturedChips();
      catalogFeatured.style.display = 'block';
    } else {
      catalogFeatured.style.display = 'none';
    }
    renderBuySizes();
    catalogBuy.style.display = 'none';
    catalogBuyAroma.textContent = '—';
    updateBuyAddState();
  } else {
    catalogTitle.textContent = type === 'perfumes' ? 'Catálogo de perfumes' : 'Catálogo de aromas ambientales';
    catalogSub.textContent = type === 'perfumes'
      ? 'Busca por nombre o marca y toca el que quieras — se elegirá automáticamente.'
      : 'Busca tu aroma favorito y toca el que quieras — se elegirá automáticamente.';
    catalogFeatured.style.display = 'none';
    catalogBuy.style.display = 'none';
  }

  catalogInput.value = '';
  renderCatalogRows(currentCatalogData, { showMasPedidos: effectiveType === 'ambientales' && !catalogBuyMode });
  catalogModal.classList.add('open');
  document.body.classList.add('catalog-open');
  document.body.style.overflow = 'hidden';
  setTimeout(() => catalogInput.focus(), 50);
}

function closeCatalog() {
  catalogModal.classList.remove('open');
  document.body.classList.remove('catalog-open');
  document.body.style.overflow = '';
  catalogOnSelect = null;
  catalogBuyMode = false;
  buyAroma = '';
  buyProductKey = '';
  aromaBaseType = '';
  aromaSource = 'ambientales';
}

document.querySelectorAll('[data-catalog]').forEach((btn) => {
  btn.addEventListener('click', () =>
    openCatalog(btn.dataset.catalog, null, {
      buy: btn.dataset.catalogMode === 'buy',
      buyContext: btn.dataset.buyContext || '',
    })
  );
});
catalogClose.addEventListener('click', closeCatalog);

/* Flechas flotantes para saltar rápido al inicio/final de catálogos largos
   (aromas ambientales y perfumes pueden tener cientos de resultados). El
   contenedor que realmente scrollea cambia según el tamaño de pantalla:
   en móvil es el modal completo, en desktop es solo la lista de resultados. */
function getCatalogScrollTarget() {
  const inner = document.querySelector('.catalog-modal-inner');
  if (inner && inner.scrollHeight > inner.clientHeight + 4) return inner;
  return catalogResults;
}
const catalogScrollTop = document.getElementById('catalogScrollTop');
const catalogScrollBottom = document.getElementById('catalogScrollBottom');
if (catalogScrollTop) {
  catalogScrollTop.addEventListener('click', () => {
    getCatalogScrollTarget().scrollTo({ top: 0, behavior: 'smooth' });
  });
}
if (catalogScrollBottom) {
  catalogScrollBottom.addEventListener('click', () => {
    const el = getCatalogScrollTarget();
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  });
}
catalogModal.addEventListener('click', (e) => {
  if (e.target === catalogModal) closeCatalog();
});
catalogInput.addEventListener('input', () => filterCatalog(catalogInput.value));
if (catalogGenderFilter) {
  catalogGenderFilter.querySelectorAll('.catalog-gender-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      currentGenderFilter = chip.dataset.gender;
      catalogGenderFilter.querySelectorAll('.catalog-gender-chip').forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      filterCatalog(catalogInput.value);
    });
  });
}
if (catalogGroupFilter) {
  catalogGroupFilter.querySelectorAll('.catalog-gender-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      currentGroupFilter = chip.dataset.group;
      catalogGroupFilter.querySelectorAll('.catalog-gender-chip').forEach((c) => c.classList.remove('selected'));
      chip.classList.add('selected');
      // Al elegir una familia específica (Frescos, Florales, Dulces...) le
      // damos todo el espacio vertical a esa lista filtrada, escondiendo
      // "Los más pedidos" — que solo tiene sentido cuando se está viendo
      // "Todos". Al volver a "Todos" reaparece.
      if (catalogFeatured) {
        catalogFeatured.style.display = (currentGroupFilter === 'todos' && catalogBuyMode) ? 'block' : 'none';
      }
      if (catalogResults) catalogResults.scrollTop = 0;
      filterCatalog(catalogInput.value);
    });
  });
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && catalogModal.classList.contains('open')) closeCatalog();
  if (e.key === 'Escape' && difusoresModal && difusoresModal.classList.contains('open')) closeDifusoresModal();
});

/* ============ MODAL RÁPIDO DE DIFUSORES ============ */
const difusoresModal = document.getElementById('difusoresModal');
const difusoresModalClose = document.getElementById('difusoresModalClose');
const conservaDifusorBtn = document.getElementById('conservaDifusorBtn');
const difusoresVerEspecs = document.getElementById('difusoresVerEspecs');

function openDifusoresModal() {
  difusoresModal.classList.add('open');
  document.body.classList.add('catalog-open');
  document.body.style.overflow = 'hidden';
}
function closeDifusoresModal() {
  difusoresModal.classList.remove('open');
  document.body.classList.remove('catalog-open');
  document.body.style.overflow = '';
}
if (conservaDifusorBtn) conservaDifusorBtn.addEventListener('click', openDifusoresModal);
if (difusoresModalClose) difusoresModalClose.addEventListener('click', closeDifusoresModal);
if (difusoresModal) {
  difusoresModal.addEventListener('click', (e) => {
    if (e.target === difusoresModal) closeDifusoresModal();
  });
}
if (difusoresVerEspecs) {
  difusoresVerEspecs.addEventListener('click', () => closeDifusoresModal());
}

function getDifusoresScrollTarget() {
  const inner = difusoresModal.querySelector('.catalog-modal-inner');
  if (inner && inner.scrollHeight > inner.clientHeight + 4) return inner;
  return difusoresModal.querySelector('.difusor-quick-list');
}
const difusoresScrollTop = document.getElementById('difusoresScrollTop');
const difusoresScrollBottom = document.getElementById('difusoresScrollBottom');
if (difusoresScrollTop) {
  difusoresScrollTop.addEventListener('click', () => {
    getDifusoresScrollTarget().scrollTo({ top: 0, behavior: 'smooth' });
  });
}
if (difusoresScrollBottom) {
  difusoresScrollBottom.addEventListener('click', () => {
    const el = getDifusoresScrollTarget();
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  });
}


/* ============ GESTIONAR SUSCRIPCIÓN (lista + cambio de aroma) ============ */
(function () {
  const openBtn = document.getElementById('manageSubFloat');
  const modal = document.getElementById('subModal');
  const closeBtn = document.getElementById('subModalClose');
  const cancelBtn = document.getElementById('subCancelBtn');
  const continueBtn = document.getElementById('subContinueBtn');
  const input = document.getElementById('subEmailInput');
  const errorMsg = document.getElementById('subError');
  const stepEmail = document.getElementById('subStepEmail');
  const stepOtp = document.getElementById('subStepOtp');
  const stepList = document.getElementById('subStepList');
  const listEmail = document.getElementById('subListEmail');
  const listEl = document.getElementById('subList');
  const portalLink = document.getElementById('subPortalLink');
  const backBtn = document.getElementById('subBackBtn');
  const idTabs = document.getElementById('subIdentifierTabs');
  const otpInput = document.getElementById('subOtpInput');
  const otpError = document.getElementById('subOtpError');
  const otpHint = document.getElementById('subOtpHint');
  const otpContinueBtn = document.getElementById('subOtpContinueBtn');
  const otpResendBtn = document.getElementById('subOtpResendBtn');
  const otpBackBtn = document.getElementById('subOtpBackBtn');
  if (!openBtn || !modal) return;

  // Modo de búsqueda actual: 'email' o 'phone'.
  let identifierMode = 'email';
  let identifierValue = ''; // el correo o teléfono que escribió, para reenviar el código
  // customerId de Stripe obtenido tras verificar el código — se usa
  // para las acciones posteriores (cambiar aroma, abrir portal).
  let currentCustomerId = '';
  let currentLabel = ''; // correo o teléfono, solo para mostrarlo en pantalla

  if (idTabs) {
    idTabs.querySelectorAll('.sub-id-tab').forEach((tab) => {
      tab.addEventListener('click', () => {
        identifierMode = tab.dataset.mode;
        idTabs.querySelectorAll('.sub-id-tab').forEach((t) => t.classList.remove('selected'));
        tab.classList.add('selected');
        errorMsg.textContent = '';
        input.value = '';
        if (identifierMode === 'phone') {
          input.type = 'tel';
          input.placeholder = '81 1234 5678';
          input.setAttribute('inputmode', 'tel');
          input.setAttribute('autocomplete', 'tel');
        } else {
          input.type = 'email';
          input.placeholder = 'tu@correo.com';
          input.setAttribute('inputmode', 'email');
          input.setAttribute('autocomplete', 'email');
        }
        setTimeout(() => input.focus(), 30);
      });
    });
  }

  function showStep(which) {
    stepEmail.style.display = which === 'email' ? 'block' : 'none';
    stepOtp.style.display = which === 'otp' ? 'block' : 'none';
    stepList.style.display = which === 'list' ? 'block' : 'none';
  }

  function openModal() {
    errorMsg.textContent = '';
    input.value = '';
    currentCustomerId = '';
    currentLabel = '';
    identifierValue = '';
    showStep('email');
    modal.classList.add('open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => input.focus(), 50);
  }
  function closeModal() {
    modal.classList.remove('open');
    document.body.style.overflow = '';
  }

  openBtn.addEventListener('click', openModal);
  closeBtn.addEventListener('click', closeModal);
  cancelBtn.addEventListener('click', closeModal);
  backBtn.addEventListener('click', () => { showStep('email'); setTimeout(() => input.focus(), 50); });
  modal.addEventListener('click', (e) => { if (e.target === modal) closeModal(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modal.classList.contains('open')) closeModal();
  });

  const esc = (s) => String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  function identifierBody() {
    return identifierMode === 'email' ? { email: identifierValue } : { phone: identifierValue };
  }

  // ---- Paso 1: pedir el código ----
  async function submitIdentifier() {
    const valor = input.value.trim();
    errorMsg.textContent = '';

    if (identifierMode === 'email') {
      if (!valor || !valor.includes('@')) {
        errorMsg.textContent = 'Ingresa un correo válido.';
        return;
      }
    } else {
      const digitos = valor.replace(/[^\d]/g, '');
      if (digitos.length < 10) {
        errorMsg.textContent = 'Ingresa un número de WhatsApp válido (10 dígitos).';
        return;
      }
    }

    identifierValue = valor;
    continueBtn.disabled = true;
    continueBtn.textContent = 'Enviando...';
    try {
      const resp = await fetch('/api/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(identifierBody()),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        otpHint.textContent = 'Te enviamos un código de 6 dígitos a ' + (data.emailMasked || 'tu correo') + '.';
        otpError.textContent = '';
        otpInput.value = '';
        showStep('otp');
        setTimeout(() => otpInput.focus(), 50);
      } else {
        errorMsg.textContent = data.error || 'No se pudo enviar el código.';
      }
    } catch (err) {
      errorMsg.textContent = 'Error de conexión. Intenta de nuevo.';
    } finally {
      continueBtn.disabled = false;
      continueBtn.textContent = 'Enviar código';
    }
  }

  // ---- Paso 2: verificar el código ----
  async function submitOtp() {
    const codigo = otpInput.value.trim();
    otpError.textContent = '';
    if (!codigo || codigo.length !== 6) {
      otpError.textContent = 'Ingresa el código de 6 dígitos completo.';
      return;
    }

    otpContinueBtn.disabled = true;
    otpContinueBtn.textContent = 'Verificando...';
    try {
      const body = Object.assign({ code: codigo }, identifierBody());
      const resp = await fetch('/api/verify-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await resp.json();
      if (resp.ok && Array.isArray(data.subscriptions) && data.subscriptions.length) {
        currentLabel = identifierMode === 'email' ? (data.email || identifierValue) : identifierValue;
        renderList(data.subscriptions);
        showStep('list');
      } else {
        otpError.textContent = data.error || 'Código incorrecto.';
      }
    } catch (err) {
      otpError.textContent = 'Error de conexión. Intenta de nuevo.';
    } finally {
      otpContinueBtn.disabled = false;
      otpContinueBtn.textContent = 'Entrar';
    }
  }

  otpResendBtn.addEventListener('click', async () => {
    otpError.textContent = '';
    otpResendBtn.disabled = true;
    const original = otpResendBtn.textContent;
    otpResendBtn.textContent = 'Reenviando...';
    try {
      const resp = await fetch('/api/request-otp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(identifierBody()),
      });
      const data = await resp.json();
      if (resp.ok && data.ok) {
        otpHint.textContent = 'Te reenviamos el código a ' + (data.emailMasked || 'tu correo') + '.';
      } else {
        otpError.textContent = data.error || 'No se pudo reenviar el código.';
      }
    } catch (err) {
      otpError.textContent = 'Error de conexión. Intenta de nuevo.';
    } finally {
      otpResendBtn.disabled = false;
      otpResendBtn.textContent = original;
    }
  });

  otpBackBtn.addEventListener('click', () => {
    showStep('email');
    setTimeout(() => input.focus(), 50);
  });

  function renderList(subs) {
    listEmail.textContent = currentLabel;
    // Usamos el customerId de la primera suscripción como identidad
    // de sesión para el portal y los cambios de aroma.
    currentCustomerId = subs[0] && subs[0].customerId ? subs[0].customerId : '';

    if (!subs.length) {
      listEl.innerHTML = '<div class="sub-list-empty">No encontramos suscripciones activas con este dato.</div>';
      return;
    }
    listEl.innerHTML = subs.map((s, i) => {
      const tamano = s.tamano ? ' · ' + esc(s.tamano) : '';
      const aromaActual = s.aroma ? esc(s.aroma) : 'Sin aroma definido';

      let aromaBloque = '';
      if (s.puedeCambiar) {
        aromaBloque =
          '<div class="sub-card-aroma">' +
            '<button type="button" class="sub-choose-aroma" data-choose="' + i + '">Cambiar aroma (elegir del catálogo)</button>' +
            '<button type="button" class="sub-save-aroma" data-save="' + i + '" disabled>Guardar</button>' +
          '</div>' +
          '<p class="sub-card-msg" data-msg="' + i + '"></p>';
      } else {
        aromaBloque =
          '<div class="sub-card-locked">Ya no es posible cambiar el aroma para tu próxima entrega ' +
          '(se requiere al menos 5 días de anticipación). Podrás cambiarlo de nuevo a partir del ' +
          esc(s.cambiarDesdeLabel || s.proximaFechaLabel) + '.</div>';
      }

      return (
        '<div class="sub-card" data-card="' + i + '" data-sub-id="' + esc(s.id) + '">' +
          '<div class="sub-card-head">' +
            '<span class="sub-card-title">' + esc(s.etiqueta) + tamano + '</span>' +
            '<span class="sub-card-badge">' + esc(s.estado === 'active' ? 'Activa' : s.estado) + '</span>' +
          '</div>' +
          '<div class="sub-card-row">Aroma actual: <strong data-aroma-actual="' + i + '">' + aromaActual + '</strong></div>' +
          '<div class="sub-card-row">Próxima entrega: <strong>' + esc(s.proximaFechaLabel) + '</strong></div>' +
          aromaBloque +
        '</div>'
      );
    }).join('');

    const pendiente = {};

    listEl.querySelectorAll('[data-choose]').forEach((btn) => {
      const i = btn.dataset.choose;
      const card = listEl.querySelector('[data-card="' + i + '"]');
      const saveBtn = listEl.querySelector('[data-save="' + i + '"]');
      const msg = listEl.querySelector('[data-msg="' + i + '"]');
      btn.addEventListener('click', () => {
        openCatalog('ambientales', (name) => {
          pendiente[i] = name;
          btn.textContent = 'Nuevo aroma: ' + name + ' (cambiar)';
          saveBtn.disabled = false;
          if (msg) { msg.textContent = ''; msg.className = 'sub-card-msg'; }
        });
      });

      saveBtn.addEventListener('click', async () => {
        const nuevo = pendiente[i];
        if (!nuevo) return;
        const subId = card.dataset.subId;
        saveBtn.disabled = true;
        saveBtn.textContent = 'Guardando...';
        if (msg) { msg.textContent = ''; msg.className = 'sub-card-msg'; }
        try {
          const resp = await fetch('/api/update-aroma', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ customerId: currentCustomerId, subscriptionId: subId, aroma: nuevo }),
          });
          const data = await resp.json();
          if (resp.ok && data.ok) {
            const actualEl = listEl.querySelector('[data-aroma-actual="' + i + '"]');
            if (actualEl) actualEl.textContent = data.aromaNuevo;
            if (msg) { msg.textContent = '¡Listo! Tu próxima entrega llegará con ' + data.aromaNuevo + '. Te enviamos un correo de confirmación si tienes uno registrado.'; msg.className = 'sub-card-msg ok'; }
            btn.textContent = 'Cambiar aroma (elegir del catálogo)';
            delete pendiente[i];
          } else {
            if (msg) { msg.textContent = data.error || 'No se pudo cambiar el aroma.'; msg.className = 'sub-card-msg err'; }
            saveBtn.disabled = false;
          }
        } catch (err) {
          if (msg) { msg.textContent = 'Error de conexión. Intenta de nuevo.'; msg.className = 'sub-card-msg err'; }
          saveBtn.disabled = false;
        } finally {
          saveBtn.textContent = 'Guardar';
        }
      });
    });
  }

  portalLink.addEventListener('click', async () => {
    if (!currentCustomerId) return;
    const original = portalLink.textContent;
    portalLink.textContent = 'Abriendo portal...';
    portalLink.disabled = true;
    try {
      const resp = await fetch('/api/create-portal-session', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ customerId: currentCustomerId }),
      });
      const data = await resp.json();
      if (resp.ok && data.url) {
        window.location.href = data.url;
        return;
      }
      portalLink.textContent = data.error || 'No se pudo abrir el portal.';
    } catch (err) {
      portalLink.textContent = 'Error de conexión. Intenta de nuevo.';
    } finally {
      setTimeout(() => { portalLink.textContent = original; portalLink.disabled = false; }, 2500);
    }
  });

  continueBtn.addEventListener('click', submitIdentifier);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing) submitIdentifier();
  });
  otpContinueBtn.addEventListener('click', submitOtp);
  otpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.nativeEvent?.isComposing) submitOtp();
  });
})();


/* ============================================================
   CARRITO DE COMPRA (varios productos en un solo pago Stripe)
   ============================================================ */
(function initCart() {
  const PRODUCT_INFO = {
    a60:        { name: 'Difusor A60',      price: 1499 },
    a300:       { name: 'Difusor A300',     price: 3999 },
    a1000:      { name: 'Difusor A1000',    price: 8999 },
    a3000:      { name: 'Difusor A3000',    price: 11999 },
    a5000:      { name: 'Difusor A5000',    price: 16999 },
    carpro:     { name: 'CAR PRO',          price: 1599 },
    aerosol250: { name: 'Home Spray 250 ml', price: 600 },
    perfume30:  { name: 'Perfume 30 ml',    price: 280 },
    perfume100: { name: 'Perfume 100 ml',   price: 600 },
    aceite250:  { name: 'Aceite 250 ml',    price: 900 },
    aceite500:  { name: 'Aceite 500 ml',    price: 1300 },
    aceite1l:   { name: 'Aceite 1 litro',   price: 2000 },
    // Combos especiales (solo mientras haya precios especiales)
    combohogar: { name: BUEN_FIN.combos.combohogar.name, price: BUEN_FIN.combos.combohogar.regular, combo: true },
    comboaroma: { name: BUEN_FIN.combos.comboaroma.name, price: BUEN_FIN.combos.comboaroma.regular, combo: true },
  };

  // Calcula lo que cuesta cada renglón del carrito. Durante el Buen Fin
  // suma las piezas de cada producto (aunque tengan aromas distintos)
  // para aplicar los paquetes — igual que api/create-checkout.js.
  function cartPricing(items) {
    const piezas = {};
    if (BUEN_FIN.active) {
      items.forEach((it) => {
        if (BUEN_FIN.prices[it.productKey]) piezas[it.productKey] = (piezas[it.productKey] || 0) + it.quantity;
      });
    }
    const montos = {};
    Object.keys(piezas).forEach((key) => {
      const total = bfGroupTotal(key, piezas[key]);
      const base = Math.floor(total / piezas[key]);
      const resto = total - base * piezas[key];
      montos[key] = Array.from({ length: piezas[key] }, (_, i) => base + (i < resto ? 1 : 0));
    });
    let total = 0;
    let totalRegular = 0;
    const lines = items.map((it) => {
      const info = PRODUCT_INFO[it.productKey] || { price: it.price };
      const regular = info.price * it.quantity;
      let linea = regular;
      if (info.combo) {
        linea = BUEN_FIN.combos[it.productKey].unit * it.quantity;
      } else if (montos[it.productKey]) {
        linea = montos[it.productKey].splice(0, it.quantity).reduce((s, m) => s + m, 0);
      }
      total += linea;
      totalRegular += regular;
      return { linea, regular };
    });
    return { lines, total, totalRegular };
  }

  const CART_STORAGE_KEY = 'nucleo_cart';
  const CART_EMAIL_KEY = 'nucleo_cart_email';

  const selectedColors = {};

  // Estado del carrito: se recupera de localStorage si existe, así el
  // carrito sobrevive si el cliente cierra el checkout de Stripe y vuelve.
  let cart = [];
  try {
    const raw = localStorage.getItem(CART_STORAGE_KEY);
    if (raw) cart = JSON.parse(raw) || [];
  } catch (e) { cart = []; }
  // Quita del carrito guardado productos que ya no se venden (p. ej. el
  // perfume de 60 ml).
  cart = cart.filter((it) => it && (PRODUCT_INFO[it.productKey]
    || (typeof BUEN_FIN !== 'undefined' && BUEN_FIN.combos && BUEN_FIN.combos[it.productKey])));

  function persistCart() {
    try { localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(cart)); } catch (e) {}
  }

  const money = (n) => '$' + Math.round(n).toLocaleString('es-MX') + ' MXN';

  // Estado del plan de pago elegido ("contado" o "plazos" + meses). Se
  // reinicia a "contado" cada vez que el carrito deja de ser elegible.
  let paymentPlan = { type: 'contado', months: 3 };

  function carritoElegiblePlazos() {
    return cart.length > 0 && cart.every((it) => MSI_ELIGIBLE_PRODUCTS.includes(it.productKey));
  }

  const fab = document.getElementById('cartFab');
  const countEl = document.getElementById('cartCount');
  const drawer = document.getElementById('cartDrawer');
  const drawerClose = document.getElementById('cartDrawerClose');
  const itemsEl = document.getElementById('cartItems');
  const emptyEl = document.getElementById('cartEmpty');
  const footEl = document.getElementById('cartFoot');
  const totalEl = document.getElementById('cartTotal');
  const payBtn = document.getElementById('cartPayBtn');
  const toastEl = document.getElementById('toast');
  const cartEmailInput = document.getElementById('cartEmailInput');
  const cartPlanEl = document.getElementById('cartPlan');
  const cartPlanContadoInput = document.getElementById('cartPlanContado');
  const cartPlanPlazosInput = document.getElementById('cartPlanPlazos');
  const cartPlanDetailEl = document.getElementById('cartPlanDetail');
  const cartPlanMesesSelect = document.getElementById('cartPlanMeses');
  const cartPlanSummaryEl = document.getElementById('cartPlanSummary');

  if (!fab || !drawer) return;

  if (cartPlanContadoInput) {
    cartPlanContadoInput.addEventListener('change', () => {
      paymentPlan = { type: 'contado', months: paymentPlan.months };
      renderCart();
    });
  }
  if (cartPlanPlazosInput) {
    cartPlanPlazosInput.addEventListener('change', () => {
      paymentPlan = { type: 'plazos', months: parseInt(cartPlanMesesSelect.value, 10) };
      renderCart();
    });
  }
  if (cartPlanMesesSelect) {
    cartPlanMesesSelect.addEventListener('change', () => {
      paymentPlan = { type: 'plazos', months: parseInt(cartPlanMesesSelect.value, 10) };
      renderCart();
    });
  }

  let toastTimer;
  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2600);
  }

  document.querySelectorAll('[data-color-picker]').forEach((picker) => {
    const key = picker.dataset.colorPicker;
    picker.querySelectorAll('.color-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        picker.querySelectorAll('.color-chip').forEach((c) => {
          c.classList.remove('selected');
          c.setAttribute('aria-pressed', 'false');
        });
        chip.classList.add('selected');
        chip.setAttribute('aria-pressed', 'true');
        selectedColors[key] = chip.dataset.color;
      });
    });
  });

  document.querySelectorAll('[data-qty]').forEach((group) => {
    const input = group.querySelector('.qty-input');
    const dec = group.querySelector('[data-qty-dec]');
    const inc = group.querySelector('[data-qty-inc]');
    const clamp = () => {
      let v = parseInt(input.value, 10);
      if (isNaN(v) || v < 1) v = 1;
      input.value = v;
    };
    dec.addEventListener('click', () => { input.value = Math.max(1, (parseInt(input.value, 10) || 1) - 1); });
    inc.addEventListener('click', () => { input.value = (parseInt(input.value, 10) || 1) + 1; });
    input.addEventListener('change', clamp);
    input.addEventListener('blur', clamp);
  });

  function addToCart(btn) {
    const key = btn.dataset.product;
    const info = PRODUCT_INFO[key];
    if (!info) return;

    const colorFrom = btn.dataset.colorFrom;
    let color = '';
    if (colorFrom) {
      color = selectedColors[colorFrom] || '';
      if (!color) {
        showToast('Elige un color (Blanco o Negro) antes de agregar.');
        return;
      }
    }

    if (info.combo && !BUEN_FIN.active) {
      showToast('Los combos especiales ya no están disponibles.');
      return;
    }

    const aromaFrom = btn.dataset.aromaFrom;
    let aroma = '';
    if (aromaFrom) {
      // Los combos piden más de un aroma: data-aroma-from="perfumes,ambientales"
      // con sus etiquetas en data-aroma-labels="Perfume,Spray".
      const fuentes = aromaFrom.split(',');
      const etiquetas = (btn.dataset.aromaLabels || '').split(',');
      const partes = [];
      for (let i = 0; i < fuentes.length; i++) {
        const valor = (selectedAromas[fuentes[i]] || '').trim();
        if (!valor) {
          showToast(etiquetas[i]
            ? 'Elige primero el aroma del ' + etiquetas[i].toLowerCase() + '.'
            : 'Elige primero el aroma del catálogo para este producto.');
          return;
        }
        partes.push(etiquetas[i] ? etiquetas[i] + ': ' + valor : valor);
      }
      aroma = partes.join(' · ');
    }

    const group = btn.closest('.feature-copy, .card, .feature, .size-price-row') || document;
    const qtyInput = btn.parentElement.querySelector('.qty-input')
      || (btn.closest('[data-qty]') ? btn.closest('[data-qty]').querySelector('.qty-input') : null)
      || group.querySelector('.qty-input');
    const qty = qtyInput ? Math.max(1, parseInt(qtyInput.value, 10) || 1) : 1;

    if (qtyInput) qtyInput.value = 1;

    // Varias piezas de un producto con aroma (perfume, spray, aceite):
    // preguntamos si van todas del mismo aroma o una distinta para cada una.
    if (qty > 1 && aromaFrom && aromaFrom.indexOf(',') === -1 && MULTI_AROMA[key]) {
      askAromaMode({ key, info, color, aroma, qty, source: aromaFrom });
      return;
    }

    pushCartItem(key, info, color, aroma, qty);
    renderCart();
    showToast(info.name + ' agregado al carrito');
    bumpFab();
  }

  function pushCartItem(key, info, color, aroma, qty) {
    const existing = cart.find((it) => it.productKey === key && it.color === color && it.aroma === aroma);
    if (existing) {
      existing.quantity += qty;
    } else {
      cart.push({ productKey: key, name: info.name, price: info.price, quantity: qty, color, aroma });
    }
  }

  function bumpFab() {
    fab.classList.add('bump');
    setTimeout(() => fab.classList.remove('bump'), 400);
  }

  // Productos que se pueden pedir con un aroma distinto por pieza.
  const MULTI_AROMA = {
    perfume30: 'perfume', perfume60: 'perfume', perfume100: 'perfume',
    aerosol250: 'spray', aceite250: 'aceite', aceite500: 'aceite', aceite1l: 'aceite',
  };

  let aromaChoiceEl = null;
  function askAromaMode(ctx) {
    const noun = MULTI_AROMA[ctx.key];
    const plural = noun === 'aceite' ? 'aceites' : noun + 's';
    if (!aromaChoiceEl) {
      aromaChoiceEl = document.createElement('div');
      aromaChoiceEl.className = 'aroma-choice';
      aromaChoiceEl.setAttribute('role', 'dialog');
      aromaChoiceEl.setAttribute('aria-modal', 'true');
      aromaChoiceEl.innerHTML =
        '<div class="aroma-choice-box">' +
          '<p class="aroma-choice-eyebrow"></p>' +
          '<h4 class="serif aroma-choice-title"></h4>' +
          '<button type="button" class="aroma-choice-btn primary" data-choice="same"></button>' +
          '<button type="button" class="aroma-choice-btn" data-choice="each"></button>' +
          '<button type="button" class="aroma-choice-cancel" data-choice="cancel">Cancelar</button>' +
        '</div>';
      document.body.appendChild(aromaChoiceEl);
    }
    aromaChoiceEl.querySelector('.aroma-choice-eyebrow').textContent = ctx.qty + ' × ' + ctx.info.name;
    aromaChoiceEl.querySelector('.aroma-choice-title').textContent = '¿Cómo quieres el aroma de tus ' + ctx.qty + ' ' + plural + '?';
    aromaChoiceEl.querySelector('[data-choice="same"]').textContent = 'Los ' + ctx.qty + ' de ' + ctx.aroma;
    aromaChoiceEl.querySelector('[data-choice="each"]').textContent = 'Un aroma distinto para cada uno';
    aromaChoiceEl.onclick = (e) => {
      const b = e.target.closest('[data-choice]');
      if (!b && e.target !== aromaChoiceEl) return;
      const choice = b ? b.dataset.choice : 'cancel';
      aromaChoiceEl.classList.remove('open');
      if (choice === 'same') {
        pushCartItem(ctx.key, ctx.info, ctx.color, ctx.aroma, ctx.qty);
        renderCart();
        showToast(ctx.qty + ' × ' + ctx.info.name + ' agregados al carrito');
        bumpFab();
      } else if (choice === 'each') {
        pickAromaSequence(ctx, noun);
      }
    };
    aromaChoiceEl.classList.add('open');
  }

  function pickAromaSequence(ctx, noun) {
    let added = 1;
    pushCartItem(ctx.key, ctx.info, ctx.color, ctx.aroma, 1);
    renderCart();
    bumpFab();
    const next = () => {
      if (added >= ctx.qty) {
        showToast(ctx.qty + ' × ' + ctx.info.name + ' agregados al carrito');
        return;
      }
      openCatalog(ctx.source, (name) => {
        pushCartItem(ctx.key, ctx.info, ctx.color, name, 1);
        added++;
        renderCart();
        bumpFab();
        setTimeout(next, 200);
      });
      catalogTitle.textContent = 'Aroma del ' + noun + ' ' + (added + 1) + ' de ' + ctx.qty;
      catalogSub.textContent = 'Ya agregamos ' + added + ' al carrito (' + ctx.aroma + (added > 1 ? ' y otros' : '') + '). Toca el aroma del siguiente.';
    };
    next();
  }

  document.querySelectorAll('[data-add-to-cart]').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      addToCart(btn);
    });
  });

  function changeQty(index, delta) {
    const item = cart[index];
    if (!item) return;
    item.quantity += delta;
    if (item.quantity < 1) cart.splice(index, 1);
    renderCart();
  }
  function removeItem(index) {
    cart.splice(index, 1);
    renderCart();
  }

  function renderCart() {
    persistCart();

    const totalUnits = cart.reduce((s, it) => s + it.quantity, 0);
    countEl.textContent = totalUnits;
    countEl.style.display = totalUnits > 0 ? 'grid' : 'none';

    if (!cart.length) {
      itemsEl.innerHTML = '';
      emptyEl.style.display = 'block';
      footEl.style.display = 'none';
      return;
    }
    emptyEl.style.display = 'none';
    footEl.style.display = 'block';

    const pricing = cartPricing(cart);

    itemsEl.innerHTML = cart.map((it, i) => {
      const variantes = [];
      if (it.color) variantes.push('Color: ' + it.color);
      if (it.aroma) variantes.push('Aroma: ' + it.aroma);
      const meta = variantes.length ? '<div class="ci-meta">' + variantes.join(' · ') + '</div>' : '';
      const p = pricing.lines[i];
      const precioHtml = p.linea < p.regular
        ? '<s class="bf-old">' + money(p.regular) + '</s> ' + money(p.linea) +
          (it.quantity > 1 ? ' (' + it.quantity + ' piezas)' : '') + ' <span class="bf-tag">Precio especial</span>'
        : money(it.price) + ' c/u';
      return (
        '<div class="cart-item" data-index="' + i + '">' +
          '<div class="ci-info">' +
            '<div class="ci-name serif">' + it.name + '</div>' +
            meta +
            '<div class="ci-price">' + precioHtml + '</div>' +
          '</div>' +
          '<div class="ci-controls">' +
            '<div class="ci-qty">' +
              '<button type="button" class="qty-btn" data-ci-dec aria-label="Quitar uno">−</button>' +
              '<span class="ci-qty-val">' + it.quantity + '</span>' +
              '<button type="button" class="qty-btn" data-ci-inc aria-label="Agregar uno">+</button>' +
            '</div>' +
            '<button type="button" class="ci-remove" data-ci-remove aria-label="Eliminar del carrito">Eliminar</button>' +
          '</div>' +
        '</div>'
      );
    }).join('');

    // Regalo de perfumeros (por cada 3 perfumes de 100 ml)
    const regalo = perfumerosRegalo(cart);
    if (regalo) {
      itemsEl.insertAdjacentHTML('beforeend',
        '<div class="cart-item cart-gift"><div class="ci-info">' +
          '<div class="ci-name serif">' + regalo + ' perfumeros de 10 ml</div>' +
          '<div class="ci-meta">Aroma sorpresa · por cada 3 perfumes de 100 ml</div>' +
          '<div class="ci-price"><span class="bf-tag">De regalo</span></div>' +
        '</div></div>');
    } else if (BUEN_FIN.active) {
      const n = cart.reduce((s, it) => s + (it.productKey === 'perfume100' ? it.quantity : 0), 0);
      if (n > 0) {
        const faltan = 3 - (n % 3);
        itemsEl.insertAdjacentHTML('beforeend',
          '<div class="cart-gift-hint">Agrega ' + faltan + ' perfume' + (faltan > 1 ? 's' : '') +
          ' de 100 ml más y llévate 2 perfumeros de 10 ml de regalo.</div>');
      }
    }

    const totalContado = pricing.total;

    // Ahorro Buen Fin (solo se muestra si hay descuento en el carrito)
    let ahorroEl = document.getElementById('cartBfSavings');
    if (!ahorroEl && totalEl && totalEl.parentElement) {
      ahorroEl = document.createElement('div');
      ahorroEl.id = 'cartBfSavings';
      ahorroEl.className = 'bf-cart-savings';
      totalEl.parentElement.parentElement.insertBefore(ahorroEl, totalEl.parentElement);
    }
    if (ahorroEl) {
      const ahorro = pricing.totalRegular - pricing.total;
      ahorroEl.style.display = ahorro > 0 ? 'block' : 'none';
      ahorroEl.textContent = 'Ahorro con precios especiales: −' + money(ahorro);
    }

    // ---- Plan de pago (Contado / A Plazos) ----
    const elegible = carritoElegiblePlazos();
    if (!elegible && paymentPlan.type === 'plazos') paymentPlan = { type: 'contado', months: 3 };
    cartPlanEl.style.display = elegible ? 'block' : 'none';
    cartPlanContadoInput.checked = paymentPlan.type === 'contado';
    cartPlanPlazosInput.checked = paymentPlan.type === 'plazos';
    cartPlanDetailEl.style.display = paymentPlan.type === 'plazos' ? 'block' : 'none';
    cartPlanMesesSelect.value = String(paymentPlan.months);

    if (paymentPlan.type === 'plazos') {
      const meses = paymentPlan.months;
      const totalPlazos = calcularPrecioAPlazos(totalContado, meses);
      const mensualidad = totalPlazos / meses;
      cartPlanSummaryEl.textContent =
        meses + ' pagos de ' + money(mensualidad) + ' — Total ' + money(totalPlazos);
      totalEl.textContent = money(totalPlazos);
    } else {
      cartPlanSummaryEl.textContent = '';
      totalEl.textContent = money(totalContado);
    }

    // Barra de envío gratis (se calcula en index.html con el descuento).
    window.nucleoCartContado = totalContado;
    // Subtotal por producto (lo usa el código de bienvenida, que solo aplica
    // a perfumes, home sprays y aceites).
    window.nucleoCartPorProducto = cart.reduce((m, it) => {
      m[it.productKey] = (m[it.productKey] || 0) + (Number(it.price) || 0) * (Number(it.quantity) || 0);
      return m;
    }, {});
    if (window.nucleoActualizarEnvioGratis) window.nucleoActualizarEnvioGratis(totalContado);

    itemsEl.querySelectorAll('.cart-item[data-index]').forEach((row) => {
      const i = parseInt(row.dataset.index, 10);
      row.querySelector('[data-ci-dec]').addEventListener('click', () => changeQty(i, -1));
      row.querySelector('[data-ci-inc]').addEventListener('click', () => changeQty(i, 1));
      row.querySelector('[data-ci-remove]').addEventListener('click', () => removeItem(i));
    });
  }

  function openDrawer() {
    drawer.classList.add('open');
    document.body.style.overflow = 'hidden';
  }
  function closeDrawer() {
    drawer.classList.remove('open');
    document.body.style.overflow = '';
  }
  fab.addEventListener('click', openDrawer);
  drawerClose.addEventListener('click', closeDrawer);
  drawer.addEventListener('click', (e) => { if (e.target === drawer) closeDrawer(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && drawer.classList.contains('open')) closeDrawer();
  });

  // --- Recuperación de carrito abandonado: captura de correo opcional ---
  if (cartEmailInput) {
    try {
      const savedEmail = localStorage.getItem(CART_EMAIL_KEY);
      if (savedEmail) cartEmailInput.value = savedEmail;
    } catch (e) {}

    let emailTimer;
    cartEmailInput.addEventListener('input', () => {
      clearTimeout(emailTimer);
      emailTimer = setTimeout(() => {
        const email = cartEmailInput.value.trim();
        if (!email || !email.includes('@')) return;
        try { localStorage.setItem(CART_EMAIL_KEY, email); } catch (e) {}
        fetch(ABANDONED_CART_WEBHOOK, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            type: 'cart_started',
            email,
            cart: cart.map((it) => ({ name: it.name, quantity: it.quantity, aroma: it.aroma, color: it.color })),
            total: cartPricing(cart).total,
            timestamp: new Date().toISOString(),
          }),
        }).catch(() => {});
      }, 800);
    });
  }

  payBtn.addEventListener('click', async () => {
    if (!cart.length) return;
    // El código postal define qué envíos se ofrecen (salvo que traiga
    // un código de envío cotizado).
    const cpCarrito = window.nucleoCP ? window.nucleoCP() : '';
    const traeCodigoEnvio = window.nucleoEnvioCode && window.nucleoEnvioCode();
    if (!/^\d{5}$/.test(cpCarrito) && !traeCodigoEnvio) {
      if (window.nucleoCPFalta) window.nucleoCPFalta();
      return;
    }
    const original = payBtn.innerHTML;
    payBtn.textContent = 'Abriendo pago…';
    payBtn.disabled = true;
    try {
      const resp = await fetch('/api/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: cart.map((it) => ({
            productKey: it.productKey,
            quantity: it.quantity,
            color: it.color,
            aroma: it.aroma,
            name: it.name,
          })),
          perfumerosRegalo: perfumerosRegalo(cart),
          paymentPlan: paymentPlan.type === 'plazos'
            ? { type: 'plazos', months: paymentPlan.months }
            : { type: 'contado' },
          buenfinPreview: BUEN_FIN.preview,
          // Código de envío nacional cotizado (si el cliente lo aplicó).
          envioCode: window.nucleoEnvioCode ? window.nucleoEnvioCode() : '',
          // Código de descuento aplicado en el carrito (si hay).
          promoCode: window.nucleoPromoCode ? window.nucleoPromoCode() : '',
          // Código postal de entrega (define las tarifas de envío).
          cp: cpCarrito,
        }),
      });
      const data = await resp.json();
      if (data.url) {
        window.location.href = data.url;
        return;
      }
      if (/código de envío/i.test(data.error || '') && window.nucleoEnvioCodeInvalido) {
        window.nucleoEnvioCodeInvalido();
      }
      if (/código de descuento|Buen Fin no se aceptan/i.test(data.error || '') && window.nucleoPromoCodeInvalido) {
        window.nucleoPromoCodeInvalido(data.error);
      }
      throw new Error(data.error || 'Sin URL de pago');
    } catch (err) {
      console.error('No se pudo abrir el checkout del carrito:', err);
      // Avisos de envío (código postal fuera de Monterrey, etc.): se muestran
      // en el carrito, junto al código postal, en lugar de una alerta.
      if (err && /código postal/i.test(err.message || '') && window.nucleoCPError) {
        window.nucleoCPError(err.message);
        return;
      }
      alert(
        'No pudimos abrir el pago en este momento.\n\n' +
        'Detalle: ' + (err && err.message ? err.message : 'error desconocido') +
        '\n\nPor favor inténtalo de nuevo en unos segundos.'
      );
    } finally {
      payBtn.innerHTML = original;
      payBtn.disabled = false;
    }
  });

  window.addOilToCart = function ({ productKey, aroma }) {
    const info = PRODUCT_INFO[productKey];
    if (!info) return;
    const aromaVal = (aroma || '').trim();
    const existing = cart.find(
      (it) => it.productKey === productKey && it.color === '' && it.aroma === aromaVal
    );
    if (existing) {
      existing.quantity += 1;
    } else {
      cart.push({ productKey, name: info.name, price: info.price, quantity: 1, color: '', aroma: aromaVal });
    }
    renderCart();
    showToast(info.name + (aromaVal ? ' · ' + aromaVal : '') + ' agregado al carrito');
    fab.classList.add('bump');
    setTimeout(() => fab.classList.remove('bump'), 400);
  };

  window.clearNucleoCart = function () {
    cart = [];
    persistCart();
    renderCart();
  };

  // Si el Buen Fin ya terminó, quitamos del carrito guardado los combos
  // (ya no se pueden comprar) y avisamos al cliente.
  if (!BUEN_FIN.active && cart.some((it) => PRODUCT_INFO[it.productKey] && PRODUCT_INFO[it.productKey].combo)) {
    cart = cart.filter((it) => !(PRODUCT_INFO[it.productKey] && PRODUCT_INFO[it.productKey].combo));
    setTimeout(() => showToast('Los precios especiales terminaron: quitamos los combos de tu carrito.'), 800);
  }

  // Si el servidor dice algo distinto a la fecha del teléfono del
  // cliente (reloj mal configurado), manda la hora del servidor.
  window.addEventListener('nucleo:buenfin', renderCart);

  renderCart();
})();


/* ============ EVENTOS — COTIZADOR PASO A PASO ============ */
(function () {
  const wizard = document.getElementById('eventWizard');
  if (!wizard) return;

  /* Precios centralizados — editar solo aquí para actualizar todo el cotizador */
  const EVENT_PRICING = {
    essential: { label: 'Essential', price: 4000, hourExtra: 200, hoursIncluded: 4, maxM2: 150 },
    signature: { label: 'Signature', price: 5000, hourExtra: 250, hoursIncluded: 6, maxM2: 350 },
    premium: { label: 'Premium', price: 6500, hourExtra: 300, hoursIncluded: 8, maxM2: 700 },
    experience: { label: 'Experience', price: null, hourExtra: null, hoursIncluded: null, maxM2: Infinity },
  };
  const money = (n) => '$' + n.toLocaleString('es-MX');

  const TOTAL_STEPS = 7;
  let currentStep = 1;
  let wizardInicializado = false;

  const progressLabel = document.getElementById('wizardProgressLabel');
  const progressFill = document.getElementById('wizardProgressFill');
  const steps = Array.from(wizard.querySelectorAll('.wizard-step'));
  const backBtn = document.getElementById('wizardBackBtn');
  const nextBtn = document.getElementById('wizardNextBtn');
  const nav = document.getElementById('wizardNav');

  function showStep(n) {
    steps.forEach((s) => s.classList.toggle('active', Number(s.dataset.step) === n));
    currentStep = n;
    if (n <= TOTAL_STEPS) {
      progressLabel.textContent = `Paso ${n} / ${TOTAL_STEPS}`;
      progressFill.style.width = `${(n / TOTAL_STEPS) * 100}%`;
    } else {
      progressLabel.textContent = 'Tu propuesta';
      progressFill.style.width = '100%';
    }
    backBtn.style.visibility = n === 1 ? 'hidden' : 'visible';
    nav.style.display = n > TOTAL_STEPS ? 'none' : 'flex';
    nextBtn.textContent = n === TOTAL_STEPS ? 'Ver mi propuesta' : 'Siguiente';
    if (n > TOTAL_STEPS) computeResult();
    // Cambiar de paso puede cambiar mucho la altura de la página (un paso
    // alto seguido de uno corto, por ejemplo) — sin esto, el navegador
    // reacomoda solo el scroll y la página "cae" hacia lo que quede
    // debajo del wizard (como los paquetes). Fijamos el scroll al inicio
    // del wizard en cada cambio, para que siempre se vea el paso nuevo.
    // (Se omite en la primera carga de la página para no saltar solos al
    // wizard antes de que el visitante haya interactuado con él.)
    if (wizardInicializado) {
      requestAnimationFrame(() => {
        wizard.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });
    }
    wizardInicializado = true;
  }

  backBtn.addEventListener('click', () => { if (currentStep > 1) showStep(currentStep - 1); });
  nextBtn.addEventListener('click', () => { showStep(currentStep + 1); });

  function setupSingleSelect(containerId) {
    const el = document.getElementById(containerId);
    if (!el) return { get: () => '' };
    let value = '';
    el.querySelectorAll('.event-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        const already = chip.classList.contains('selected');
        el.querySelectorAll('.event-chip').forEach((c) => c.classList.remove('selected'));
        if (!already) { chip.classList.add('selected'); value = chip.dataset.value; }
        else { value = ''; }
        el.dispatchEvent(new CustomEvent('changed'));
      });
    });
    return { get: () => value };
  }

  const eventType = setupSingleSelect('eventTypeChips');
  const areasSel = setupSingleSelect('eventAreasChips');
  const duration = setupSingleSelect('eventDurationChips');
  const startMoment = setupSingleSelect('eventStartChips');
  const spaceType = setupSingleSelect('eventSpaceChips');

  /* Duración personalizada */
  const durationCustomInput = document.getElementById('eventDurationCustom');
  const durationChipsEl = document.getElementById('eventDurationChips');
  durationChipsEl.addEventListener('changed', () => {
    const selected = durationChipsEl.querySelector('.event-chip.selected');
    durationCustomInput.style.display = selected && selected.dataset.value === 'Personalizado' ? 'block' : 'none';
  });

  /* Nota de áreas */
  const areasNote = document.getElementById('areasNote');
  document.getElementById('eventAreasChips').addEventListener('changed', () => {
    const v = areasSel.get();
    if (v === 'Tres o más espacios') {
      areasNote.textContent = 'Tu evento requiere una evaluación personalizada para garantizar una cobertura aromática uniforme.';
      areasNote.classList.add('show');
    } else if (v === 'Varias áreas / diferentes ambientes') {
      areasNote.textContent = 'Por la distribución de tu evento, lo llevaremos directo a cotización personalizada — evaluaremos contigo la cantidad de equipos necesaria.';
      areasNote.classList.add('show');
    } else if (v === 'No estoy seguro') {
      areasNote.textContent = 'No te preocupes — nuestro equipo revisará contigo la distribución del espacio antes de confirmar tu propuesta.';
      areasNote.classList.add('show');
    } else {
      areasNote.classList.remove('show');
    }
  });

  /* Nota de tipo de espacio */
  const spaceNote = document.getElementById('spaceNote');
  const OPEN_SPACES = ['Terraza', 'Jardín', 'Interior + exterior', 'Otro'];
  document.getElementById('eventSpaceChips').addEventListener('changed', () => {
    spaceNote.classList.toggle('show', OPEN_SPACES.includes(spaceType.get()));
  });

  /* Personalidad aromática */
  let vibeValue = '';
  let selectedEventAromas = [];
  const vibeCards = document.querySelectorAll('#eventVibeCards .vibe-card');
  const vibeAromaPanel = document.getElementById('vibeAromaPanel');
  const vibeAromaList = document.getElementById('vibeAromaList');
  const vibeAromaHint = document.getElementById('vibeAromaHint');

  function renderVibeAromaList(sensacion) {
    if (!vibeAromaList) return;
    const data = window.SENSACIONES_DATA && window.SENSACIONES_DATA[sensacion];
    if (!data) {
      vibeAromaPanel.style.display = 'none';
      return;
    }
    vibeAromaHint.textContent = data.hint
      ? data.hint + ' Selecciona 2–3 aromas de esta sección — nos ayudará a definir el ideal para tu evento.'
      : 'Selecciona 2–3 aromas de esta sección — nos ayudará a definir el ideal para tu evento.';
    vibeAromaList.innerHTML = data.aromas.map((a) => {
      const safeName = a.name.replace(/"/g, '&quot;');
      return '<div class="vibe-aroma-row" data-name="' + safeName + '">' +
        '<span class="var-name">' + a.name + '</span>' +
        '<span class="var-notes">' + a.notes + '</span>' +
      '</div>';
    }).join('');
    vibeAromaList.querySelectorAll('.vibe-aroma-row').forEach((row) => {
      row.classList.toggle('selected', selectedEventAromas.includes(row.dataset.name));
      row.addEventListener('click', () => {
        const name = row.dataset.name;
        const idx = selectedEventAromas.indexOf(name);
        if (idx === -1) {
          selectedEventAromas.push(name);
          row.classList.add('selected');
        } else {
          selectedEventAromas.splice(idx, 1);
          row.classList.remove('selected');
        }
      });
    });
    vibeAromaPanel.style.display = 'block';
  }

  vibeCards.forEach((card) => {
    card.addEventListener('click', () => {
      const already = card.classList.contains('selected');
      vibeCards.forEach((c) => c.classList.remove('selected'));
      vibeValue = already ? '' : card.dataset.value;
      if (!already) card.classList.add('selected');

      selectedEventAromas = [];
      if (vibeValue) {
        renderVibeAromaList(vibeValue);
        requestAnimationFrame(() => {
          vibeAromaPanel.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        });
      } else if (vibeAromaPanel) {
        vibeAromaPanel.style.display = 'none';
      }
    });
  });

  function recommendPackage(m2, areas) {
    if (areas === 'Varias áreas / diferentes ambientes') return 'experience';
    if (!m2 || m2 <= 0) return null;
    if (m2 <= EVENT_PRICING.essential.maxM2) return 'essential';
    if (m2 <= EVENT_PRICING.signature.maxM2) return 'signature';
    if (m2 <= EVENT_PRICING.premium.maxM2) return 'premium';
    return 'experience';
  }

  function computeResult() {
    const m2 = parseFloat(document.getElementById('eventM2').value) || 0;
    const areas = areasSel.get();
    const key = recommendPackage(m2, areas);
    const pkg = key ? EVENT_PRICING[key] : null;

    const nameEl = document.getElementById('wizardResultPkgName');
    const priceEl = document.getElementById('wizardResultPrice');
    const descEl = document.getElementById('wizardResultDesc');

    if (!key) {
      nameEl.textContent = 'Necesitamos un poco más de información';
      priceEl.textContent = 'Cotización personalizada';
      descEl.textContent = 'Con los m² de tu espacio podemos darte una referencia de inversión más precisa. De cualquier forma, con gusto preparamos tu propuesta por WhatsApp.';
    } else if (key === 'experience') {
      nameEl.textContent = 'Evento Experience';
      priceEl.textContent = 'Cotización personalizada';
      descEl.textContent = 'Por las dimensiones y/o distribución de tu evento, diseñamos una propuesta completamente a la medida — equipo, cobertura y logística incluidos.';
    } else {
      nameEl.textContent = `Evento ${pkg.label}`;
      priceEl.textContent = `Desde ${money(pkg.price)} MXN`;
      descEl.textContent = `Esta estimación considera el servicio de aromatización, equipo, aceite aromático, instalación, montaje y desmontaje dentro de nuestra zona de cobertura. Incluye hasta ${pkg.hoursIncluded} horas de servicio; hora adicional ${money(pkg.hourExtra)} MXN. La propuesta final puede variar de acuerdo con la distribución del espacio y requerimientos específicos.`;
    }

    const durationValue = duration.get() === 'Personalizado'
      ? (durationCustomInput.value.trim() || 'Personalizado (sin especificar)')
      : duration.get();
    const city = document.getElementById('eventCity').value.trim();

    const summaryLines = [
      eventType.get() ? `Tipo de evento: ${eventType.get()}` : null,
      m2 ? `Espacio: ${m2} m²${city ? ' · ' + city : ''}` : (city || null),
      areas ? `Áreas: ${areas}` : null,
      spaceType.get() ? `Tipo de espacio: ${spaceType.get()}` : null,
      durationValue ? `Duración: ${durationValue}` : null,
      startMoment.get() ? `Inicio del aroma: ${startMoment.get()}` : null,
      vibeValue ? `Personalidad aromática: ${vibeValue}` : null,
      selectedEventAromas.length ? `Aromas de interés: ${selectedEventAromas.join(', ')}` : null,
    ].filter(Boolean);
    document.getElementById('wizardSummary').innerHTML = summaryLines.map((l) => `<div>${l}</div>`).join('');
  }

  const quoteBtn = document.getElementById('eventQuoteBtn');
  quoteBtn.addEventListener('click', () => {
    const m2 = document.getElementById('eventM2').value.trim();
    const city = document.getElementById('eventCity').value.trim();
    const venue = document.getElementById('eventVenue').value.trim();
    const date = document.getElementById('eventDate').value;
    const name = document.getElementById('eventName').value.trim();
    const phone = document.getElementById('eventPhone').value.trim();
    const durationValue = duration.get() === 'Personalizado'
      ? (durationCustomInput.value.trim() || 'Personalizado (sin especificar)')
      : duration.get();
    const pkgName = document.getElementById('wizardResultPkgName').textContent.trim();
    const pkgPrice = document.getElementById('wizardResultPrice').textContent.trim();

    const lines = [
      'Hola! Quiero cotizar el servicio de aromatización para mi evento con NÚCLEO essences.',
      eventType.get() ? `Evento: ${eventType.get()}` : null,
      date ? `Fecha: ${date}` : null,
      city ? `Ubicación: ${city}` : null,
      venue ? `Recinto: ${venue}` : null,
      m2 ? `Espacio: ${m2} m²` : null,
      areasSel.get() ? `Áreas: ${areasSel.get()}` : null,
      spaceType.get() ? `Tipo de espacio: ${spaceType.get()}` : null,
      durationValue ? `Duración: ${durationValue}` : null,
      startMoment.get() ? `Inicio del aroma: ${startMoment.get()}` : null,
      vibeValue ? `Perfil aromático: ${vibeValue}` : null,
      selectedEventAromas.length ? `Aromas de interés: ${selectedEventAromas.join(', ')}` : null,
      `Paquete recomendado: ${pkgName}`,
      `Estimación: ${pkgPrice}`,
      name ? `Nombre: ${name}` : null,
      phone ? `WhatsApp: ${phone}` : null,
    ].filter(Boolean);

    const text = encodeURIComponent(lines.join('\n'));
    window.open(`https://wa.me/528116551406?text=${text}`, '_blank', 'noopener');
  });

  const weddingCta = document.getElementById('weddingScentCta');
  if (weddingCta) {
    weddingCta.addEventListener('click', () => {
      const bodaChip = document.querySelector('#eventTypeChips .event-chip[data-value="Boda"]');
      if (bodaChip && !bodaChip.classList.contains('selected')) bodaChip.click();
      showStep(1);
      wizard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  showStep(1);
})();

/* ============ MENÚ MÓVIL (hamburguesa) ============ */
(function () {
  const fab = document.getElementById('navMenuFab');
  const panel = document.getElementById('navMenuPanel');
  if (!fab || !panel) return;

  function closeMenu() {
    panel.classList.remove('open');
    fab.classList.remove('open');
    fab.setAttribute('aria-expanded', 'false');
  }
  function toggleMenu() {
    const isOpen = panel.classList.toggle('open');
    fab.classList.toggle('open', isOpen);
    fab.setAttribute('aria-expanded', String(isOpen));
  }

  fab.addEventListener('click', (e) => {
    e.stopPropagation();
    toggleMenu();
  });

  panel.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', closeMenu);
  });

  document.addEventListener('click', (e) => {
    if (panel.classList.contains('open') && !panel.contains(e.target) && e.target !== fab) {
      closeMenu();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') closeMenu();
  });
})();

// ============================================================
// POP-UP DE BIENVENIDA — registro + código personal (10%)
// Aparece una sola vez por navegador: a los 7 segundos o cuando
// el visitante baja ~35% de la página (lo que pase primero).
// Pide nombre, correo y WhatsApp; /api/create-checkout (action
// welcome_code) genera un
// código único de un solo uso y lo guardamos aquí para mostrarlo
// de nuevo si reabre el pop-up. Al cerrarlo queda el botón "10%".
// ============================================================
(function () {
  const SHOWN_KEY = 'nucleo_welcome_popup_shown';
  const BADGE_HIDDEN_KEY = 'nucleo_welcome_badge_hidden';
  const CODE_KEY = 'nucleo_welcome_code';
  const overlay = document.getElementById('welcomePopupOverlay');
  // Durante el Buen Fin no se ofrece el código de bienvenida (no se
  // pueden usar códigos de descuento esos días).
  if (!overlay || BUEN_FIN.active) return;

  const $ = (id) => document.getElementById(id);
  const closeBtn = $('welcomePopupClose');
  const form = $('welcomeForm');
  const nameIn = $('welcomeName');
  const emailIn = $('welcomeEmail');
  const phoneIn = $('welcomePhone');
  const errorEl = $('welcomeError');
  const submitBtn = $('welcomeSubmit');
  const success = $('welcomeSuccess');
  const hello = $('welcomeHello');
  const codeBtn = $('welcomePopupCode');
  const codeText = $('welcomeCodeText');
  const copyLabel = $('welcomePopupCopyLabel');
  const cta = $('welcomePopupCta');
  const badge = $('welcomeBadge');
  const badgeClose = $('welcomeBadgeClose');

  const get = (k) => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const set = (k, v) => { try { localStorage.setItem(k, v); } catch (e) {} };

  function showCode(code, nombre) {
    codeText.textContent = code;
    hello.textContent = (nombre ? '¡Listo, ' + nombre + '! ' : '¡Listo! ') + 'Este es tu código personal:';
    form.hidden = true;
    success.hidden = false;
  }

  const saved = get(CODE_KEY);
  if (saved) {
    try { const d = JSON.parse(saved); if (d.code) showCode(d.code, d.nombre); } catch (e) {}
  }

  function showBadge() {
    if (badge && get(BADGE_HIDDEN_KEY) !== '1') badge.hidden = false;
  }
  function openPopup() {
    overlay.classList.add('is-open');
    if (badge) badge.hidden = true;
    set(SHOWN_KEY, '1');
    cleanupTriggers();
  }
  function closePopup() {
    overlay.classList.remove('is-open');
    set(SHOWN_KEY, '1');
    showBadge();
  }

  // --- Disparadores automáticos (solo la primera visita) ---
  let timer = null;
  function onScroll() {
    const max = document.documentElement.scrollHeight - window.innerHeight;
    if (max > 0 && window.scrollY / max > 0.35) openPopup();
  }
  function cleanupTriggers() {
    if (timer) clearTimeout(timer);
    window.removeEventListener('scroll', onScroll);
  }
  if (get(SHOWN_KEY) === '1') {
    showBadge();
  } else {
    timer = setTimeout(openPopup, 7000);
    window.addEventListener('scroll', onScroll, { passive: true });
  }

  // --- Registro ---
  function showError(msg) {
    errorEl.textContent = msg;
    errorEl.hidden = !msg;
  }
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    [nameIn, emailIn, phoneIn].forEach((i) => i.classList.remove('invalid'));
    const nombre = nameIn.value.trim();
    const correo = emailIn.value.trim();
    const telefono = phoneIn.value.replace(/[^\d]/g, '');
    if (!nombre) { nameIn.classList.add('invalid'); return showError('Escribe tu nombre.'); }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(correo)) { emailIn.classList.add('invalid'); return showError('Revisa tu correo, parece incompleto.'); }
    if (telefono.length < 10) { phoneIn.classList.add('invalid'); return showError('Escribe tu WhatsApp a 10 dígitos.'); }

    showError('');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Generando tu código…';
    try {
      const r = await fetch('/api/create-checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'welcome_code', nombre, correo, telefono }),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok || !data.code) throw new Error(data.error || 'No pudimos generar tu código. Intenta de nuevo.');
      set(CODE_KEY, JSON.stringify({ code: data.code, nombre }));
      showCode(data.code, nombre);
    } catch (err) {
      showError(err.message);
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Obtener mi 10%';
    }
  });

  // --- Copiar código ---
  codeBtn.addEventListener('click', async () => {
    const code = codeText.textContent;
    let ok = false;
    try { await navigator.clipboard.writeText(code); ok = true; } catch (e) {
      const t = document.createElement('textarea');
      t.value = code; document.body.appendChild(t); t.select();
      try { ok = document.execCommand('copy'); } catch (err) {}
      t.remove();
    }
    copyLabel.textContent = ok ? '¡Copiado!' : 'Mantén presionado para copiar';
    codeBtn.classList.toggle('copied', ok);
  });

  // --- Cerrar ---
  if (closeBtn) closeBtn.addEventListener('click', closePopup);
  if (cta) cta.addEventListener('click', closePopup);
  document.querySelectorAll('[data-welcome-nav]').forEach((a) => a.addEventListener('click', closePopup));
  overlay.addEventListener('click', (e) => { if (e.target === overlay) closePopup(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && overlay.classList.contains('is-open')) closePopup();
  });

  // --- Reabrir desde la tira o el botón flotante ---
  document.querySelectorAll('[data-open-welcome]').forEach((el) => el.addEventListener('click', openPopup));
  if (badgeClose) {
    badgeClose.addEventListener('click', () => {
      badge.hidden = true;
      set(BADGE_HIDDEN_KEY, '1');
    });
  }
})();

// ============================================================
// BUEN FIN — muestra precios, combos y aviso solo del 13 al 17 nov
// ============================================================
(function initBuenFinDisplay() {
  const fmt = (n) => '$' + n.toLocaleString('es-MX');

  // Aviso en la tira de anuncios (se agrega antes de que empiece a rotar).
  const track = document.querySelector('#announceBar .announce-track');
  if (track && BUEN_FIN.active) {
    // Sin códigos de descuento durante el Buen Fin: quitamos el aviso del 10%.
    track.querySelectorAll('[data-open-welcome]').forEach((m) => m.remove());
    track.querySelectorAll('.announce-msg').forEach((m) => m.classList.remove('is-active'));
    const a = document.createElement('a');
    a.className = 'announce-msg is-active bf-announce';
    a.href = '#buen-fin';
    a.innerHTML = '<strong>LUZ VERDE EXTENDIDA</strong> · Precios especiales hasta el 30 de noviembre';
    track.insertBefore(a, track.firstChild);
  }

  function apply() {
    const on = BUEN_FIN.active;

    // Sección de combos + enlaces del menú
    document.querySelectorAll('[data-buenfin-only]').forEach((el) => { el.hidden = !on; });

    // Aviso del carrito: sin código de bienvenida durante el Buen Fin.
    document.querySelectorAll('.cart-discount-note').forEach((el) => {
      if (el.dataset.bfOriginal === undefined) el.dataset.bfOriginal = el.innerHTML;
      el.innerHTML = on
        ? 'Ya tienes aplicados los precios especiales; no se pueden usar códigos de descuento hasta el 30 de noviembre.'
        : el.dataset.bfOriginal;
    });

    // Sello "Buen Fin" sobre la foto de cada producto con descuento
    document.querySelectorAll('.bf-badge-auto').forEach((n) => n.remove());

    // Precios de cada producto (tarjetas, filas de tamaños y modal rápido)
    Object.keys(BUEN_FIN.prices).forEach((key) => {
      const bf = BUEN_FIN.prices[key];
      document.querySelectorAll('.bf-packs[data-for="' + key + '"]').forEach((n) => n.remove());
      document.querySelectorAll('[data-add-to-cart][data-product="' + key + '"]').forEach((btn) => {
        const box = btn.closest('.size-price-row, .difusor-quick-row, .card-body, .feature-copy');
        if (!box) return;
        const priceEl = box.querySelector('.dq-price, .price');
        if (!priceEl) return;
        if (priceEl.dataset.bfOriginal === undefined) priceEl.dataset.bfOriginal = priceEl.innerHTML;
        // Las filas de tamaños con precio Buen Fin se acomodan en dos
        // líneas (precio arriba, cantidad y botón abajo) para que el
        // control de cantidad no se salga de la pantalla en el celular.
        const fila = priceEl.closest('.size-price-row');
        if (fila) fila.classList.toggle('bf-row', on);
        if (!on) {
          priceEl.innerHTML = priceEl.dataset.bfOriginal;
          priceEl.classList.remove('bf-price');
          return;
        }
        // Etiqueta "PRECIO BUEN FIN" + precio normal tachado + precio nuevo
        // destacado. Conserva el "MXN" original de cada lugar.
        const regular = (priceEl.dataset.bfOriginal.match(/\$[\d,]+/) || [''])[0];
        priceEl.innerHTML = '<span class="bf-label">Precio especial</span><span class="bf-break"></span>' +
          priceEl.dataset.bfOriginal.replace(regular,
            '<s class="bf-old">' + regular + '</s> <span class="bf-new">' + fmt(bf.unit) + '</span>');
        priceEl.classList.add('bf-price');

        const media = (btn.closest('.card, .feature') || document.createElement('div'))
          .querySelector('.card-media, .feature-media');
        if (media && !media.querySelector('.bf-badge-auto')) {
          const sello = document.createElement('span');
          sello.className = 'bf-badge bf-badge-auto';
          sello.textContent = 'Luz verde';
          media.appendChild(sello);
        }
        if (bf.packs && bf.packs.length) {
          const note = document.createElement('div');
          note.className = 'bf-packs';
          note.dataset.for = key;
          note.textContent = 'Paquetes: ' + bf.packs.slice().reverse()
            .map(([n, precio]) => n + ' por ' + fmt(precio)).join(' · ') +
            (key === 'perfume100' ? ' · ¡3 perfumes + 2 perfumeros de 10 ml de regalo!' : '');
          // En las filas de tamaños el aviso va debajo de la fila completa.
          const row = priceEl.closest('.size-price-row');
          if (row) row.insertAdjacentElement('afterend', note);
          else priceEl.insertAdjacentElement('afterend', note);
        }
      });
    });

    if (on) scheduleBuenFinPopup();
  }

  // ---- Anuncio que aparece a los pocos segundos de entrar ----
  // Una vez por visita (sesión del navegador). Se cierra con la ✕,
  // tocando fuera, con Esc o con cualquiera de sus botones.
  const POPUP_KEY = 'nucleo_bf_popup_shown';
  let popupTimer = null;
  function scheduleBuenFinPopup() {
    const overlay = document.getElementById('bfPopupOverlay');
    if (!overlay || popupTimer) return;
    let visto = null;
    try { visto = sessionStorage.getItem(POPUP_KEY); } catch (e) {}
    if (visto === '1') return;
    popupTimer = setTimeout(() => {
      if (!BUEN_FIN.active) return;
      overlay.classList.add('is-open');
      try { sessionStorage.setItem(POPUP_KEY, '1'); } catch (e) {}
    }, 2500);
  }
  (function bindPopup() {
    const overlay = document.getElementById('bfPopupOverlay');
    if (!overlay) return;
    const close = () => overlay.classList.remove('is-open');
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    overlay.querySelectorAll('[data-bf-close]').forEach((el) => el.addEventListener('click', close));
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && overlay.classList.contains('is-open')) close();
    });
  })();

  apply();

  // Confirma con la hora del servidor (la del teléfono puede estar mal).
  fetch('/api/create-checkout', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'buenfin_status', buenfinPreview: BUEN_FIN.preview }),
  })
    .then((r) => r.json())
    .then((data) => {
      if (typeof data.active === 'boolean' && data.active !== BUEN_FIN.active) {
        BUEN_FIN.active = data.active;
        apply();
        window.dispatchEvent(new Event('nucleo:buenfin'));
      }
    })
    .catch(() => {});
})();

// ============================================================
// TIRA DE ANUNCIOS — rota los mensajes cada 4.5 s con fade
// ============================================================
(function () {
  const msgs = document.querySelectorAll('#announceBar .announce-msg');
  if (msgs.length < 2) return;
  let i = 0;
  let paused = false;
  const bar = document.getElementById('announceBar');
  bar.addEventListener('mouseenter', () => { paused = true; });
  bar.addEventListener('mouseleave', () => { paused = false; });
  setInterval(() => {
    if (paused || document.hidden) return;
    msgs[i].classList.remove('is-active');
    i = (i + 1) % msgs.length;
    msgs[i].classList.add('is-active');
  }, 4500);
})();
