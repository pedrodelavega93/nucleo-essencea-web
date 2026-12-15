// ============================================================
// NÚCLEO essences — crea una sesión de pago de Stripe.
//
// Soporta DOS flujos:
//   1) Producto único / suscripción:  body = { productKey, aroma }
//      (se usa para los planes de suscripción y compras directas)
//   2) Carrito de compra única:        body = { items: [ ... ] }
//      donde cada item = { productKey, quantity, color, aroma, name }
//
// Se ejecuta en el servidor (Vercel Serverless Function).
// Requiere la variable de entorno STRIPE_SECRET_KEY configurada
// en Vercel (Project Settings → Environment Variables) — NUNCA
// se debe escribir la clave secreta directamente en este archivo.
// ============================================================

const Stripe = require('stripe');
const stripe = Stripe(process.env.STRIPE_SECRET_KEY);

// Catálogo de perfumes (marca y género) — se usa para completar
// automáticamente esos datos en el resumen del pedido a partir del
// nombre del aroma que eligió el cliente.
const { buscarAroma } = require('./_aroma-catalog');
// Código de bienvenida del pop-up (va aquí para no pasar el límite
// de 12 funciones del plan Hobby de Vercel).
const welcomeCode = require('./_welcome-code');
// Precios especiales (Buen Fin extendido hasta el 30 nov). Ver api/_buenfin.js.
const buenFin = require('./_buenfin');
// Reseñas de clientes (parte pública). Va aquí por el mismo límite de
// 12 funciones. Ver api/_reviews.js.
const reviews = require('./_reviews');
// Códigos de envío nacional cotizado. Ver api/_envios.js.
const envios = require('./_envios');

// Si el cliente trae un código de envío nacional válido, el pago de
// Stripe muestra SOLO esa tarifa (monto cotizado). Si no, las normales.
// ---------- CÓDIGO POSTAL DE ENTREGA ----------
// Stripe no puede ocultar tarifas según la dirección, así que el carrito
// pide el código postal ANTES de pagar y aquí solo se ofrecen las tarifas
// que corresponden a esa zona.
// Zona Metropolitana de Monterrey: C.P. 64000–64999 (Monterrey),
// 66000–66999 (San Pedro, San Nicolás, Santa Catarina, Escobedo, Apodaca,
// García) y 67000–67499 (Guadalupe, Juárez, Cadereyta).
function cpValido(cp) { return /^\d{5}$/.test(String(cp || '').trim()); }
function esZonaMonterrey(cp) {
  const n = parseInt(String(cp).trim(), 10);
  return (n >= 64000 && n <= 64999) || (n >= 66000 && n <= 66999) || (n >= 67000 && n <= 67499);
}

async function opcionesDeEnvio(body, netoCentavos) {
  const cp = String((body && body.cp) || '').trim();
  const recoger = tarifa('Recoger en: Abi Corpus Hair Studio (José Peón y Contreras 2125-A, Contry Sol, Guadalupe)', 0, 2, 5);

  // Código de envío cotizado (y la compra no llega a $5,000): solo ese envío.
  if (body && body.envioCode && !(netoCentavos >= ENVIO_GRATIS_NACIONAL)) {
    const envio = await envios.buscar(body.envioCode);
    return { opciones: envios.opcionStripe(envio), envio, cp };
  }

  if (!cpValido(cp)) {
    throw { status: 400, error: 'Escribe en el carrito el código postal a donde enviaremos tu pedido (5 dígitos).' };
  }

  if (esZonaMonterrey(cp)) {
    // Monterrey: envío local ($100 o gratis desde $3,000) o recoger.
    const todas = buildShippingOptions(netoCentavos);
    return { opciones: todas.filter((o) => !/nacional/i.test(o.shipping_rate_data.display_name)), envio: null, cp };
  }

  // Fuera de Monterrey
  if (netoCentavos >= ENVIO_GRATIS_NACIONAL) {
    return {
      opciones: [tarifa('Envío nacional (fuera de Monterrey) — GRATIS por compra desde $5,000', 0, 3, 7), recoger],
      envio: null,
      cp,
    };
  }
  throw {
    status: 400,
    error: 'Tu código postal (' + cp + ') está fuera de la Zona Metropolitana de Monterrey. Cotiza tu envío por WhatsApp con el botón del carrito y aplica tu código de envío para pagar. El envío nacional es gratis en compras desde $5,000.',
  };
}

// Describe el aroma elegido. Los combos mandan varios aromas en un solo
// texto ("Perfume: X · Spray: Y"); cada uno se busca en el catálogo.
function describirAroma(aroma) {
  const partes = String(aroma).split(' · ');
  return partes.map((parte) => {
    const m = parte.match(/^([^:]{1,20}):\s*(.+)$/);
    const etiqueta = m ? m[1] + ' — ' : '';
    const nombre = m ? m[2] : parte;
    const info = buscarAroma(nombre);
    return 'Aroma ' + etiqueta + (info ? `${nombre} — ${info.marca} — ${info.genero}` : nombre);
  }).join(', ');
}

// ------------------------------------------------------------
// Cada "price_..." es el Price ID real de Stripe (Dashboard →
// Product catalog → el producto → sección "Pricing" → el ID que
// empieza con "price_").
// mode: 'payment' para pago único, 'subscription' para renta mensual.
// ------------------------------------------------------------
// Productos que implican instalación física de un difusor y por lo tanto
// requieren pedir la dirección de instalación (además de la de facturación).
// Los perfumes, aerosoles y aceites NO se incluyen aquí.
const DIFUSOR_KEYS = ['a60', 'a300', 'a1000', 'a3000', 'a5000', 'carpro'];

// ---------- Pago "A Plazos" (solo A300, A1000, A3000, A5000) ----------
// Mismas constantes que en script.js — deben coincidir para que el precio
// mostrado en el carrito sea idéntico al que realmente se cobra en Stripe.
const MSI_ELIGIBLE_PRODUCTS = ['a300', 'a1000', 'a3000', 'a5000'];
const MSI_FEES = { 3: 0.05, 6: 0.075, 12: 0.125 };
const CARD_FEE_PCT = 0.036;
const CARD_FEE_FIXED_CENTS = 300; // $3 MXN, en centavos

const PRODUCTS = {
  perfume30:  { price: 'price_1Tv3HPB3WyWa7QbIkGZYMj9D',  mode: 'payment' },
  perfume60:  { price: 'price_1Tv3HlB3WyWa7QbIAcw4YoAz',  mode: 'payment' },
  perfume100: { price: 'price_1Tv3HyB3WyWa7QbILGlyxXhC', mode: 'payment' },
  aerosol250: { price: 'price_1Tv3GXB3WyWa7QbI0f144C2n',    mode: 'payment' },
  aceite250:  { price: 'price_1Tv3IZB3WyWa7QbI7tGML2Gm',  mode: 'payment' },
  aceite500:  { price: 'price_1Tv3K1B3WyWa7QbILWSjSq8X',  mode: 'payment' },
  aceite1l:   { price: 'price_1Tv3KWB3WyWa7QbIzTlhYuNC',   mode: 'payment' },
  // A60 y CAR PRO: el precio vigente se define aquí con "amount" (centavos
  // MXN) y tiene prioridad sobre el precio guardado en Stripe. Del Price
  // de Stripe solo se toman el nombre y la foto del producto.
  // Precios desde dic 2026: A60 $1,499 · CAR PRO $1,599.
  a60:        { price: 'price_1Tv398B3WyWa7QbIucxCNSDA', mode: 'payment', amount: 149900 },
  a300:       { price: 'price_1TvARuB3WyWa7QbI6Z86y3hi',       mode: 'payment' },
  a1000:      { price: 'price_1TvAUFB3WyWa7QbIPrrvWx5C',      mode: 'payment' },
  a3000:      { price: 'price_1TvAWYB3WyWa7QbITt7KyO7O',      mode: 'payment' },
  a5000:      { price: 'price_1TvAXmB3WyWa7QbI2zUc9Hp9',      mode: 'payment' },
  carpro:     { price: 'price_1TvAZFB3WyWa7QbIBlc2cVVN',     mode: 'payment', amount: 159900 },
  esencia:    { price: 'price_1Tv9vlB3WyWa7QbIZL61UoVI',    mode: 'subscription', label: 'Renta de Difusores — Esencia' },
  aura:       { price: 'price_1Tv9yfB3WyWa7QbILG8VV0D1',       mode: 'subscription', label: 'Renta de Difusores — Aura' },
  sublime:    { price: 'price_1Tv9zNB3WyWa7QbIMywDaXBB',    mode: 'subscription', label: 'Renta de Difusores — Sublime' },

  // Suscripción de Aromas: aceite ambiental mensual con envío gratuito.
  // No usan un Price ID pre-creado; el precio recurrente se define en línea
  // con price_data (recurring), así no hace falta configurar nada en el
  // Dashboard. El monto (unit_amount) está en centavos MXN.
  aromasub250: { mode: 'subscription', aromaSub: true, amount: 90000,  size: '250 ml', label: 'Suscripción de Aromas — 250 ml' },
  aromasub500: { mode: 'subscription', aromaSub: true, amount: 130000, size: '500 ml', label: 'Suscripción de Aromas — 500 ml' },
  aromasub1l:  { mode: 'subscription', aromaSub: true, amount: 200000, size: '1 litro', label: 'Suscripción de Aromas — 1 litro' },
};

// Opciones de envío / recolección para pagos únicos (Stripe no las
// permite en modo suscripción). El cliente elige aquí su método de entrega.
// ---------- ENVÍO GRATIS ----------
// Se calcula con el total de productos YA CON DESCUENTO (en centavos):
//   · Zona Metropolitana de Monterrey: gratis desde $3,000
//   · Envío nacional (fuera de Monterrey): gratis desde $5,000
// Abajo de $5,000 el envío nacional se sigue cotizando por WhatsApp.
const ENVIO_GRATIS_MTY = 300000;      // $3,000 MXN
const ENVIO_GRATIS_NACIONAL = 500000; // $5,000 MXN

function tarifa(nombre, centavos, min, max) {
  return {
    shipping_rate_data: {
      type: 'fixed_amount',
      fixed_amount: { amount: centavos, currency: 'mxn' },
      display_name: nombre,
      delivery_estimate: {
        minimum: { unit: 'business_day', value: min },
        maximum: { unit: 'business_day', value: max },
      },
    },
  };
}

function buildShippingOptions(netoCentavos) {
  const neto = netoCentavos || 0;
  const opciones = [
    neto >= ENVIO_GRATIS_MTY
      ? tarifa('Envío a domicilio (Zona Metropolitana de Monterrey) — GRATIS por compra desde $3,000', 0, 2, 5)
      : tarifa('Envío a domicilio (Zona Metropolitana de Monterrey)', 10000, 2, 5), // $100 MXN
    tarifa('Recoger en: Abi Corpus Hair Studio (José Peón y Contreras 2125-A, Contry Sol, Guadalupe)', 0, 2, 5),
  ];
  if (neto >= ENVIO_GRATIS_NACIONAL) {
    opciones.push(tarifa('Envío nacional (fuera de Monterrey) — GRATIS por compra desde $5,000', 0, 3, 7));
  }
  return opciones;
}

// ---------- CÓDIGO DE DESCUENTO (se aplica desde el carrito) ----------
// El código se valida aquí, antes de abrir Stripe, para saber el total ya
// con descuento y decidir si el envío es gratis. Busca el código en Stripe
// (Dashboard → Productos → Cupones → Códigos promocionales).
async function buscarPromo(code) {
  const c = String(code || '').trim();
  if (!c) return null;
  const lista = await stripe.promotionCodes.list({ code: c, active: true, limit: 1 });
  const pc = lista.data && lista.data[0];
  if (!pc) throw { status: 400, error: 'Ese código de descuento no existe o ya no está activo.' };
  if (pc.expires_at && pc.expires_at * 1000 < Date.now()) throw { status: 400, error: 'Ese código de descuento ya venció.' };
  if (pc.max_redemptions && pc.times_redeemed >= pc.max_redemptions) throw { status: 400, error: 'Ese código de descuento ya fue usado.' };
  let coupon = pc.coupon || (pc.promotion && pc.promotion.coupon);
  if (typeof coupon === 'string') coupon = await stripe.coupons.retrieve(coupon);
  if (!coupon || coupon.valid === false) throw { status: 400, error: 'Ese código de descuento ya no es válido.' };
  return {
    id: pc.id,
    code: pc.code,
    couponId: coupon.id,
    percent_off: coupon.percent_off || 0,
    amount_off: !coupon.currency || coupon.currency === 'mxn' ? coupon.amount_off || 0 : 0,
    minimo: (pc.restrictions && pc.restrictions.minimum_amount) || 0,
  };
}

// ---------- CÓDIGO DE BIENVENIDA (10% primera compra) ----------
// Solo aplica a perfumes, home sprays (aerosol) y aceites para difusor.
// No aplica a difusores, CAR PRO, renta ni suscripciones.
const PRODUCTOS_BIENVENIDA = ['perfume30', 'perfume60', 'perfume100', 'aerosol250', 'aceite250', 'aceite500', 'aceite1l'];
let cuponBienvenidaCache = null;
async function cuponBienvenida() {
  if (process.env.WELCOME_COUPON_ID) return process.env.WELCOME_COUPON_ID;
  if (cuponBienvenidaCache) return cuponBienvenidaCache;
  const lista = await stripe.promotionCodes.list({ code: 'BIENVENIDO10', limit: 1 });
  const pc = lista.data && lista.data[0];
  const c = pc && (pc.coupon || (pc.promotion && pc.promotion.coupon));
  cuponBienvenidaCache = c ? (typeof c === 'string' ? c : c.id) : '__sin_cupon__';
  return cuponBienvenidaCache;
}
async function esCodigoBienvenida(promo) {
  return !!promo && promo.couponId === (await cuponBienvenida());
}

function descuentoDe(promo, subtotalCentavos) {
  if (!promo) return 0;
  if (promo.minimo && subtotalCentavos < promo.minimo) {
    throw { status: 400, error: 'Ese código pide una compra mínima de $' + (promo.minimo / 100).toLocaleString('es-MX') + ' MXN.' };
  }
  if (promo.percent_off) return Math.round(subtotalCentavos * promo.percent_off / 100);
  return Math.min(promo.amount_off, subtotalCentavos);
}

module.exports = async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    res.status(200).end();
    return;
  }

  // ---------- Reseñas (lectura pública por GET) ----------
  //   /api/create-checkout?reviews=1            → reseñas publicadas
  //   /api/create-checkout?review_photo=<id>    → foto de una reseña
  if (req.method === 'GET') {
    const q = req.query || {};
    try {
      if (q.review_photo) {
        return await reviews.enviarFoto(res, String(q.review_photo));
      }
      if (q.reviews) {
        const data = await reviews.listarPublicas();
        // Caché de 1 minuto: una reseña aprobada tarda hasta 1 min en aparecer.
        // (el navegador siempre pregunta de nuevo; solo el CDN de Vercel guarda copia)
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Vercel-CDN-Cache-Control', 'max-age=60, stale-while-revalidate=300');
        res.status(200).json(data);
        return;
      }
    } catch (err) {
      console.error('[reviews] Error:', err);
      res.status(500).json({ error: 'No se pudieron cargar las reseñas.' });
      return;
    }
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  // ---------- Reseñas: un cliente envía una reseña nueva ----------
  if (req.body && req.body.action === 'review_submit') {
    try {
      const r = await reviews.enviar(req, req.body);
      res.status(200).json(r);
    } catch (err) {
      if (err && err.status) {
        res.status(err.status).json({ error: err.error });
      } else {
        console.error('[reviews] Error al guardar:', err);
        res.status(500).json({ error: 'No se pudo enviar tu reseña. Intenta de nuevo.' });
      }
    }
    return;
  }

  // ---------- Carrito: validar un código de descuento ----------
  if (req.body && req.body.action === 'promo_check') {
    try {
      if (buenFin.isActive(req, req.body)) {
        res.status(400).json({ error: 'Durante el Buen Fin no se aceptan códigos de descuento: ya tienes los precios especiales.' });
        return;
      }
      const promo = await buscarPromo(req.body.code);
      if (!promo) { res.status(400).json({ error: 'Escribe tu código.' }); return; }
      const soloEn = (await esCodigoBienvenida(promo)) ? PRODUCTOS_BIENVENIDA : null;
      res.status(200).json({ code: promo.code, percent_off: promo.percent_off, amount_off: promo.amount_off, minimo: promo.minimo, soloEn });
    } catch (err) {
      if (err && err.status) res.status(err.status).json({ error: err.error });
      else { console.error('[promo] Error:', err); res.status(500).json({ error: 'No se pudo revisar el código. Intenta de nuevo.' }); }
    }
    return;
  }

  // ---------- Envío nacional: el carrito valida un código de cotización ----------
  if (req.body && req.body.action === 'envio_check') {
    try {
      res.status(200).json(await envios.validar(req.body));
    } catch (err) {
      if (err && err.status) res.status(err.status).json({ error: err.error });
      else { console.error('[envios] Error:', err); res.status(500).json({ error: 'No se pudo revisar el código. Intenta de nuevo.' }); }
    }
    return;
  }

  if (req.body && req.body.action === 'welcome_code') {
    return welcomeCode(req, res);
  }

  // La página pregunta si el Buen Fin está activo (según la hora del
  // servidor) para mostrar los precios y los combos.
  if (req.body && req.body.action === 'buenfin_status') {
    res.status(200).json({
      active: buenFin.isActive(req, req.body),
      start: buenFin.START,
      end: buenFin.END,
    });
    return;
  }

  try {
    const body = req.body || {};
    const origin = req.headers.origin || ('https://' + req.headers.host);

    // ========================================================
    // FLUJO 1 — CARRITO DE COMPRA ÚNICA (varios productos)
    // ========================================================
    if (Array.isArray(body.items) && body.items.length) {
      const lineItems = [];
      const resumenPartes = [];
      let hayDifusor = false;
      const esBuenFin = buenFin.isActive(req, body);
      // Cada renglón del carrito ya validado; los precios se asignan
      // después, cuando ya sabemos cuántas piezas hay de cada producto
      // (para aplicar los paquetes de 2 y 3 piezas del Buen Fin).
      const renglones = [];

      for (const item of body.items) {
        const qty = Math.max(1, parseInt(item.quantity, 10) || 1);

        // ---- Combos Buen Fin (sin Price en Stripe) ----
        const combo = buenFin.COMBOS[item.productKey];
        if (combo) {
          if (!esBuenFin) {
            res.status(400).json({ error: 'Los combos especiales ya no están disponibles. Quítalo del carrito para continuar.' });
            return;
          }
          if (combo.incluyeDifusor) hayDifusor = true;
          const variantes = [];
          if (item.color) variantes.push('Color del A60: ' + String(item.color));
          if (item.aroma) variantes.push(describirAroma(item.aroma));
          const productData = {
            name: (combo.name + ' · Precio especial' + (variantes.length ? ' — ' + variantes.join(', ') : '')).slice(0, 250),
          };
          if (variantes.length) productData.description = variantes.join(', ');
          renglones.push({ item, qty, variantes, productData, regularCents: combo.unit * 100, fijo: true });
          continue;
        }

        const product = PRODUCTS[item.productKey];
        if (!product) {
          res.status(400).json({ error: 'Producto no reconocido en el carrito: ' + item.productKey });
          return;
        }
        // Stripe NO permite mezclar suscripciones con pagos únicos en un
        // mismo checkout — el carrito solo admite productos de pago único.
        if (product.mode !== 'payment') {
          res.status(400).json({ error: 'El plan de suscripción no puede agregarse al carrito. Solicítalo por separado.' });
          return;
        }
        if (product.price.includes('PENDIENTE')) {
          res.status(500).json({ error: 'Falta configurar el Price ID de Stripe para "' + item.productKey + '".' });
          return;
        }

        if (DIFUSOR_KEYS.includes(item.productKey)) hayDifusor = true;

        // Variantes elegidas por el cliente (color y/o aroma). Para el
        // aroma, buscamos su marca y género en el catálogo para que
        // queden reflejados tanto en Stripe como en el correo interno.
        const variantes = [];
        if (item.color) variantes.push('Color: ' + String(item.color));
        if (item.aroma) {
          const info = buscarAroma(item.aroma);
          variantes.push(
            info
              ? `Aroma: ${item.aroma} — ${info.marca} — ${info.genero}`
              : 'Aroma: ' + String(item.aroma)
          );
        }

        // Recuperamos el Price real de Stripe para reutilizar su monto,
        // moneda, nombre e imagen (Stripe sigue siendo la fuente de verdad
        // del precio; el cliente nunca lo define). Con esos datos armamos un
        // "price_data" cuyo product_data.name incluye el color/aroma, para
        // que la variante SÍ se muestre en la página de pago de Stripe
        // (usar solo el Price ID existente muestra únicamente el nombre base).
        const priceObj = await stripe.prices.retrieve(product.price, {
          expand: ['product'],
        });

        const nombreBase =
          (priceObj.product && priceObj.product.name) ||
          (item.name ? String(item.name) : item.productKey);
        const nombreConVariante =
          nombreBase + (variantes.length ? ' — ' + variantes.join(', ') : '');

        const productData = { name: nombreConVariante.slice(0, 250) };
        if (variantes.length) productData.description = variantes.join(', ');
        if (priceObj.product && Array.isArray(priceObj.product.images) && priceObj.product.images.length) {
          productData.images = priceObj.product.images;
        }

        renglones.push({ item, qty, variantes, productData, regularCents: product.amount || priceObj.unit_amount, fijo: false });
      }

      // ---- Precios: normales de Stripe, o Buen Fin si está activo ----
      // Durante el Buen Fin se suman las piezas de cada producto (aunque
      // tengan aromas distintos) para aplicar los paquetes, y el total se
      // reparte entre las piezas en pesos completos.
      const montosBF = {};
      if (esBuenFin) {
        const piezas = {};
        renglones.forEach((r) => {
          if (!r.fijo && buenFin.PRICES[r.item.productKey]) {
            piezas[r.item.productKey] = (piezas[r.item.productKey] || 0) + r.qty;
          }
        });
        Object.keys(piezas).forEach((key) => {
          montosBF[key] = buenFin.unitAmounts(buenFin.groupTotal(key, piezas[key]), piezas[key]);
        });
      }

      for (const r of renglones) {
        const key = r.item.productKey;
        let unitCents = r.regularCents;
        let quantity = r.qty;
        const productData = r.productData;
        let sufijoCantidad = '';

        if (montosBF[key]) {
          const montos = montosBF[key].splice(0, r.qty); // pesos por pieza
          const suma = montos.reduce((s, m) => s + m, 0);
          if (montos.every((m) => m === montos[0])) {
            unitCents = montos[0] * 100;
          } else {
            // Las piezas de un paquete no siempre cuestan lo mismo
            // (p. ej. 500 + 500 + 499): se cobra como un solo renglón.
            unitCents = suma * 100;
            quantity = 1;
            sufijoCantidad = ' (x' + r.qty + ')';
          }
          productData.name = (productData.name + ' · Precio especial' + sufijoCantidad).slice(0, 250);
        }

        lineItems.push({
          quantity,
          price_data: {
            currency: 'mxn',
            unit_amount: unitCents,
            product_data: productData,
          },
        });

        // Resumen legible que viaja en la metadata para los correos de aviso.
        const nombre = r.item.name ? String(r.item.name) : key;
        resumenPartes.push(
          nombre + (r.variantes.length ? ' (' + r.variantes.join(', ') + ')' : '') + ' x' + r.qty
        );
      }

      // ---------- Descuento y total neto (para el envío gratis) ----------
      const subtotalCentavos = lineItems.reduce((s, li) => s + li.price_data.unit_amount * li.quantity, 0);
      const promo = body.promoCode ? await buscarPromo(body.promoCode) : null;
      if (promo && esBuenFin) {
        res.status(400).json({ error: 'Durante el Buen Fin no se aceptan códigos de descuento: ya tienes los precios especiales. Quita el código del carrito para continuar.' });
        return;
      }
      // Código de bienvenida: el 10% se aplica aquí, solo a perfumes, home
      // sprays y aceites (Stripe no puede limitarlo por producto en este
      // carrito). Al pagar, el webhook desactiva el código para que no se
      // vuelva a usar.
      const bienvenida = await esCodigoBienvenida(promo);
      let descuentoCentavos = 0;
      if (bienvenida) {
        const elegibles = lineItems.filter((li, i) => renglones[i] && PRODUCTOS_BIENVENIDA.includes(renglones[i].item.productKey));
        if (!elegibles.length) {
          res.status(400).json({ error: 'Tu código de descuento de bienvenida aplica solo en perfumes, home sprays y aceites para difusor. Agrega alguno de esos productos o quita el código.' });
          return;
        }
        const subElegible = elegibles.reduce((s, li) => s + li.price_data.unit_amount * li.quantity, 0);
        if (promo.minimo && subElegible < promo.minimo) {
          throw { status: 400, error: 'Ese código pide una compra mínima de $' + (promo.minimo / 100).toLocaleString('es-MX') + ' MXN en perfumes, home sprays o aceites.' };
        }
        elegibles.forEach((li) => {
          const antes = li.price_data.unit_amount;
          const nuevo = promo.percent_off
            ? Math.round(antes * (100 - promo.percent_off) / 100)
            : Math.max(0, antes - Math.round(promo.amount_off * antes / subElegible));
          descuentoCentavos += (antes - nuevo) * li.quantity;
          li.price_data.unit_amount = nuevo;
          const etiqueta = promo.percent_off ? promo.percent_off + '% bienvenida' : 'descuento de bienvenida';
          li.price_data.product_data.name = (li.price_data.product_data.name + ' · ' + etiqueta).slice(0, 250);
        });
      } else {
        descuentoCentavos = descuentoDe(promo, subtotalCentavos);
      }
      const netoCentavos = subtotalCentavos - descuentoCentavos;

      // ---------- Pago "A Plazos" (solo si TODO el carrito es elegible) ----------
      // Validamos en el servidor, sin confiar en lo que mande el navegador —
      // así nadie puede forzar el precio a plazos sobre productos que no
      // deben llevarlo (perfumes, aceites, etc.).
      const paymentPlan = body.paymentPlan || { type: 'contado' };
      let esPlazos = false;
      let mesesPlazos = null;

      if (paymentPlan.type === 'plazos') {
        mesesPlazos = parseInt(paymentPlan.months, 10);
        const feeMsi = MSI_FEES[mesesPlazos];
        const todosElegibles = body.items.every((it) => MSI_ELIGIBLE_PRODUCTS.includes(it.productKey));

        if (!feeMsi) {
          res.status(400).json({ error: 'El plazo a meses elegido no es válido.' });
          return;
        }
        if (!todosElegibles) {
          res.status(400).json({ error: 'El pago a plazos solo está disponible cuando el carrito contiene únicamente difusores A300, A1000, A3000 o A5000.' });
          return;
        }

        // Ajustamos el precio total (no cada línea por separado) para que el
        // costo fijo de $3 MXN de Stripe se aplique una sola vez por
        // transacción, y luego repartimos el ajuste proporcionalmente entre
        // las líneas del carrito.
        const totalContadoCents = lineItems.reduce(
          (s, li) => s + li.price_data.unit_amount * li.quantity, 0
        );
        const denominador = 1 - CARD_FEE_PCT - feeMsi;
        let totalPlazosCents = Math.round((totalContadoCents + CARD_FEE_FIXED_CENTS) / denominador);
        // Redondeo a peso completo — debe coincidir exactamente con el
        // mismo redondeo que hace calcularPrecioAPlazos() en script.js,
        // para que el total que el cliente vio en el carrito sea idéntico
        // al que realmente se le cobra aquí (sin diferencia de centavos).
        totalPlazosCents = Math.round(totalPlazosCents / 100) * 100;
        const factor = totalPlazosCents / totalContadoCents;

        lineItems.forEach((li) => {
          li.price_data.unit_amount = Math.round(li.price_data.unit_amount * factor);
        });

        esPlazos = true;
      }

      // Regalo: 2 perfumeros de 10 ml por cada 3 perfumes de 100 ml.
      const regalo = esBuenFin ? buenFin.perfumerosRegalo(body.items) : 0;
      if (regalo) resumenPartes.unshift('REGALO: ' + regalo + ' perfumeros de 10 ml (aroma sorpresa)');

      // Envío: tarifas normales, o solo el envío nacional si trae código.
      const envioCarrito = await opcionesDeEnvio(body, netoCentavos);

      const sessionConfig = {
        mode: 'payment',
        line_items: lineItems,
        shipping_address_collection: { allowed_countries: ['MX'] },
        phone_number_collection: { enabled: true },
        shipping_options: envioCarrito.opciones,
        success_url: origin + '/?pago=exitoso',
        cancel_url: origin + '/?pago=cancelado',
      };

      // Código de descuento: si el cliente lo aplicó en el carrito, va aquí.
      // Si no, solo se permite escribirlo en Stripe cuando el envío NO es
      // gratis (si no, un código puesto al final bajaría el total debajo de
      // los $3,000 / $5,000 con el envío gratis ya otorgado). Durante el Buen
      // Fin no se aceptan códigos.
      // Los códigos se aplican SOLO desde el carrito (así se respeta en qué
      // productos aplica el código de bienvenida y el envío gratis).
      if (promo && !bienvenida) {
        sessionConfig.discounts = [{ promotion_code: promo.id }];
      } else {
        sessionConfig.allow_promotion_codes = false;
      }

      // Activa Meses Sin Intereses de Stripe únicamente en esta sesión — el
      // precio ya viene ajustado arriba para que a NÚCLEO le quede el mismo
      // neto sin importar el plazo que elija el cliente.
      if (esPlazos) {
        sessionConfig.payment_method_options = {
          card: { installments: { enabled: true } },
        };
      }

      const customFields = [];

      // Dirección de instalación solo si el carrito incluye algún difusor.
      if (hayDifusor) {
        customFields.push({
          key: 'direccion_instalacion',
          label: { type: 'custom', custom: 'Dirección de instalación del difusor' },
          type: 'text',
          optional: false,
          text: { minimum_length: 10, maximum_length: 200 },
        });
      }

      if (customFields.length) sessionConfig.custom_fields = customFields;

      // Mensaje sobre el botón de pago: método de entrega + (si aplica) instalación.
      const mensajes = [];
      if (regalo) {
        mensajes.push('Tu pedido incluye ' + regalo + ' perfumeros de 10 ml de regalo (aroma sorpresa).');
      }
      if (envioCarrito.envio) {
        mensajes.push('Tu envío nacional cotizado (' + envioCarrito.envio.code + ', $' + envioCarrito.envio.monto + ' MXN) ya está incluido en el total. Escribe arriba la dirección completa a donde enviaremos tu pedido.');
      } else {
        mensajes.push(
          'Elige tu método de entrega arriba. Si seleccionas "Recoger en Abi Corpus Hair Studio", te avisaremos por correo o WhatsApp cuando tu pedido esté listo para recoger. ¿Estás fuera de Monterrey? Cotiza tu envío nacional por WhatsApp al 81 1655 1406 antes de pagar.'
        );
      }
      if (hayDifusor) {
        mensajes.push('En la dirección de instalación del difusor incluye calle, número, colonia y código postal.');
      }
      if (esPlazos) {
        mensajes.push(
          `El precio ya incluye el costo de administración por financiamiento con tarjeta de crédito. Selecciona el plan a ${mesesPlazos} meses cuando tu tarjeta lo muestre como opción.`
        );
      }
      sessionConfig.custom_text = { submit: { message: mensajes.join(' ') } };

      // Metadata para el correo de aviso de pedido (Zapier: Stripe → Gmail).
      sessionConfig.metadata = {
        tipo_pedido: 'carrito',
        resumen_pedido: resumenPartes.join(' | ').slice(0, 500),
        requiere_instalacion: hayDifusor ? 'si' : 'no',
        campo_instalacion_key: hayDifusor ? 'direccion_instalacion' : '',
        plan_pago: esPlazos ? ('plazos_' + mesesPlazos + 'm') : 'contado',
        precio_buen_fin: esBuenFin ? 'si' : 'no',
        regalo_perfumeros: String(regalo),
        codigo_descuento: promo ? promo.code : '',
        promo_bienvenida_id: bienvenida ? promo.id : '',
        cp_carrito: envioCarrito.cp || '',
        descuento_bienvenida: bienvenida ? '$' + (descuentoCentavos / 100).toFixed(2) + ' MXN' : '',
        envio_nacional: envioCarrito.envio ? envioCarrito.envio.code + ' — $' + envioCarrito.envio.monto + ' MXN' : '',
      };

      const session = await stripe.checkout.sessions.create(sessionConfig);
      res.status(200).json({ url: session.url });
      return;
    }

    // ========================================================
    // FLUJO 2 — PRODUCTO ÚNICO / SUSCRIPCIÓN (comportamiento previo)
    // ========================================================
    const { productKey, aroma } = body;
    const product = PRODUCTS[productKey];

    if (!product) {
      res.status(400).json({ error: 'Producto no reconocido: ' + productKey });
      return;
    }
    if (!product.aromaSub && product.price && product.price.includes('PENDIENTE')) {
      res.status(500).json({ error: 'Falta configurar el Price ID de Stripe para "' + productKey + '" en api/create-checkout.js' });
      return;
    }

    // La Suscripción de Aromas define su precio recurrente en línea (no usa
    // un Price ID pre-creado). El nombre incluye el aroma inicial elegido.
    let lineItem;
    if (product.aromaSub) {
      const nombreProducto =
        (product.label || 'Suscripción de Aromas') + (aroma ? ' — ' + String(aroma) : '');
      lineItem = {
        quantity: 1,
        price_data: {
          currency: 'mxn',
          unit_amount: product.amount,
          recurring: { interval: 'month' },
          product_data: {
            name: nombreProducto.slice(0, 250),
            description: 'Aceite ambiental mensual con envío 100% gratuito incluido.',
          },
        },
      };
    } else {
      if (product.amount) {
        // Precio definido en este archivo (ver A60 / CAR PRO arriba).
        const priceObj = await stripe.prices.retrieve(product.price, { expand: ['product'] });
        const productData = { name: (priceObj.product && priceObj.product.name) || productKey };
        if (priceObj.product && Array.isArray(priceObj.product.images) && priceObj.product.images.length) {
          productData.images = priceObj.product.images;
        }
        lineItem = {
          quantity: 1,
          price_data: { currency: 'mxn', unit_amount: product.amount, product_data: productData },
        };
      } else {
        lineItem = { price: product.price, quantity: 1 };
      }
    }

    const sessionConfig = {
      mode: product.mode,
      line_items: [lineItem],
      shipping_address_collection: { allowed_countries: ['MX'] },
      phone_number_collection: { enabled: true },
      // El código de bienvenida no aplica a renta ni a suscripciones.
      allow_promotion_codes: false,
      success_url: product.mode === 'subscription'
        ? origin + '/?pago=exitoso&sub=1&session_id={CHECKOUT_SESSION_ID}'
        : origin + '/?pago=exitoso',
      cancel_url: origin + '/?pago=cancelado',
    };

    // Stripe no permite "shipping_options" (tarifas de envío) en modo
    // suscripción — solo en pagos únicos. Para los planes de renta mensual
    // se sigue pidiendo la dirección (arriba) y el método de entrega se
    // ofrece como campo desplegable (custom_field) más abajo.
    let envioUnico = null;
    if (product.mode === 'payment') {
      const unitario = lineItem.price_data
        ? lineItem.price_data.unit_amount
        : (await stripe.prices.retrieve(product.price)).unit_amount;
      envioUnico = await opcionesDeEnvio(body, unitario);
      sessionConfig.shipping_options = envioUnico.opciones;
    }

    // Construimos los custom_fields de forma incremental para no
    // sobreescribir ninguno. Stripe admite hasta 3 custom_fields.
    const customFields = [];

    // 1) Aroma elegido (se conserva tal cual estaba)
    if (aroma && String(aroma).trim()) {
      customFields.push({
        key: 'aroma_elegido',
        label: { type: 'custom', custom: '¿Qué aroma elegiste del catálogo?' },
        type: 'text',
        text: { default_value: String(aroma).slice(0, 140) },
      });
    }

    // 2) Dirección de instalación del difusor — solo para difusores y
    //    planes de RENTA de difusores (implican instalación física).
    //    La Suscripción de Aromas NO instala equipo, así que se excluye.
    const requiereInstalacion =
      (product.mode === 'subscription' && !product.aromaSub) ||
      DIFUSOR_KEYS.includes(productKey);

    if (requiereInstalacion) {
      customFields.push({
        // NOTA: la "key" de un custom_field de Stripe debe ser una cadena
        // alfanumérica válida (no una variable de entorno). Este es el
        // identificador con el que el dato aparece en el objeto session.
        key: 'direccion_instalacion',
        label: {
          type: 'custom',
          // Stripe limita este label a 50 caracteres.
          custom: 'Dirección de instalación del difusor',
        },
        type: 'text',
        optional: false,
        text: {
          minimum_length: 10,
          maximum_length: 200,
        },
      });
    }

    // 3) Método de entrega — solo para la RENTA de difusores (suscripción),
    //    donde Stripe no permite shipping_options. La Suscripción de Aromas
    //    NO ofrece recolección en tienda: siempre es envío a domicilio gratis,
    //    por eso se omite este campo para ella.
    if (product.mode === 'subscription' && !product.aromaSub) {
      customFields.push({
        key: 'metodo_entrega',
        label: { type: 'custom', custom: 'Método de entrega' },
        type: 'dropdown',
        dropdown: {
          options: [
            { label: 'Envío a domicilio', value: 'envio' },
            { label: 'Recoger en Abi Corpus Hair Studio', value: 'recoger' },
          ],
        },
      });
    }

    if (customFields.length) {
      sessionConfig.custom_fields = customFields;
    }

    // Stripe no permite un "placeholder" por campo, así que las aclaraciones
    // se muestran como mensaje sobre el botón de pago.
    const mensajes = [];
    if (product.aromaSub) {
      mensajes.push('Tu aceite ambiental llega a domicilio cada mes con envío 100% gratuito. Puedes cambiar de aroma o cancelar cuando quieras desde "Gestionar mi suscripción".');
    } else if (product.mode === 'subscription') {
      mensajes.push('Elige tu método de entrega. Si seleccionas "Recoger en Abi Corpus Hair Studio", te avisaremos por correo o WhatsApp cuando tu equipo esté listo para recoger.');
    }
    if (requiereInstalacion) {
      mensajes.push('En la dirección de instalación del difusor incluye calle, número, colonia y código postal.');
    }
    if (mensajes.length) {
      sessionConfig.custom_text = { submit: { message: mensajes.join(' ') } };
    }

    // Metadata para que Zapier (Stripe → Gmail) pueda identificar el pedido
    // y saber que este checkout incluye una dirección de instalación. El
    // valor que el cliente escriba queda en session.custom_fields
    // (campo "direccion_instalacion") del evento checkout.session.completed,
    // que Zapier puede leer y agregar al correo de aviso de pedido.
    sessionConfig.metadata = {
      producto: productKey,
      aroma_elegido: aroma ? String(aroma).slice(0, 200) : '',
      requiere_instalacion: requiereInstalacion ? 'si' : 'no',
      campo_instalacion_key: requiereInstalacion ? 'direccion_instalacion' : '',
      // Tipo de pedido para que el webhook y la gestión sepan qué es esto.
      tipo_pedido: product.aromaSub
        ? 'suscripcion_aromas'
        : product.mode === 'subscription'
          ? 'suscripcion_renta'
          : 'producto',
      tamano: product.size || '',
      plan_nombre: product.label || String(productKey),
      envio_gratis: product.aromaSub ? 'si' : 'no',
      envio_nacional: envioUnico && envioUnico.envio ? envioUnico.envio.code + ' — $' + envioUnico.envio.monto + ' MXN' : '',
    };

    // En suscripciones, propagamos también la metadata a la suscripción
    // creada para que el dato viaje a los eventos posteriores.
    if (product.mode === 'subscription') {
      sessionConfig.subscription_data = { metadata: sessionConfig.metadata };
    }

    const session = await stripe.checkout.sessions.create(sessionConfig);
    res.status(200).json({ url: session.url });
  } catch (err) {
    if (err && err.status && err.error) {
      // Errores "esperados" (p. ej. código de envío vencido): mensaje claro.
      res.status(err.status).json({ error: err.error });
      return;
    }
    console.error('Error creando sesión de Stripe:', err);
    // Devolvemos el mensaje real de Stripe para poder diagnosticar fallos
    // (por ejemplo, un Price ID de suscripción mal configurado).
    res.status(500).json({ error: err.message || 'No se pudo crear la sesión de pago' });
  }
};