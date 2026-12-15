// ============================================================
// NÚCLEO essences — Webhook de Stripe.
//
// Escucha el evento `checkout.session.completed` y, cuando un
// pago se completa, envía automáticamente un correo de
// confirmación al cliente usando Resend.
//
// Variables de entorno requeridas (Vercel → Project Settings →
// Environment Variables):
//   - STRIPE_SECRET_KEY       (ya existente)
//   - STRIPE_WEBHOOK_SECRET   (firma del webhook, empieza con "whsec_")
//   - RESEND_API_KEY          (API key de Resend, empieza con "re_")
//
// IMPORTANTE: Stripe exige verificar la firma sobre el cuerpo
// CRUDO (raw body) de la petición. Por eso NO accedemos a
// `req.body` (eso obligaría a Vercel a parsear el cuerpo);
// en su lugar leemos el stream para obtener el Buffer original.
// ============================================================

const Stripe = require('stripe');
const { Resend } = require('resend');

const stripe = Stripe(process.env.STRIPE_SECRET_KEY);
const resend = new Resend(process.env.RESEND_API_KEY);

const REMITENTE = 'NÚCLEO essences <pedidos@nucleoessences.com>';
const WHATSAPP_URL = 'https://wa.me/528116551406';

// Arma el enlace de WhatsApp con un mensaje prellenado para solicitar
// factura, incluyendo el ID de pago como referencia del pedido.
function enlaceFactura(paymentId) {
  const mensaje =
    'Hola, quisiera solicitar factura para mi pedido' +
    (paymentId ? ' (ID de pago: ' + paymentId + ')' : '') +
    '. Mi RFC es: ____________, razón social: ____________, uso de CFDI: ____________.';
  return WHATSAPP_URL + '?text=' + encodeURIComponent(mensaje);
}

// Lee el cuerpo crudo de la petición sin que Vercel lo parsee.
function leerRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

// Determina si el pedido fue "recolección en tienda" (true) o
// "envío a domicilio" (false), revisando —en este orden—:
//   1) La tarifa de envío elegida (flujo carrito / pago único).
//   2) El custom_field `metodo_entrega` (flujo suscripción).
// Por defecto asume envío a domicilio.
function esRecoleccion(session) {
  // 1) Método de entrega elegido vía shipping_options
  const displayName =
    session.shipping_cost &&
    session.shipping_cost.shipping_rate &&
    typeof session.shipping_cost.shipping_rate === 'object'
      ? session.shipping_cost.shipping_rate.display_name || ''
      : '';
  if (/recoger/i.test(displayName)) return true;
  if (displayName) return false; // había una tarifa de envío real seleccionada

  // 2) Método de entrega elegido vía custom_field (suscripciones)
  const campos = Array.isArray(session.custom_fields) ? session.custom_fields : [];
  const metodo = campos.find((c) => c.key === 'metodo_entrega');
  if (metodo && metodo.dropdown && metodo.dropdown.value === 'recoger') return true;

  return false;
}

// Construye el resumen del pedido a partir de la metadata guardada
// en el checkout. Soporta el flujo carrito (resumen_pedido) y el
// flujo de producto único / suscripción (producto + aroma).
function construirResumen(session) {
  const meta = session.metadata || {};
  if (meta.resumen_pedido) return meta.resumen_pedido;

  const partes = [];
  // Preferimos el nombre legible del plan (p. ej. "Suscripción de Aromas —
  // 500 ml") sobre la clave interna del producto (p. ej. "aromasub500").
  if (meta.plan_nombre) partes.push(String(meta.plan_nombre));
  else if (meta.producto) partes.push(String(meta.producto));
  if (meta.aroma_elegido) partes.push('Aroma: ' + String(meta.aroma_elegido));
  if (meta.tipo_pedido === 'suscripcion_aromas') {
    partes.push('Entrega mensual con envío gratis');
  }
  return partes.length ? partes.join(' | ') : 'Tu pedido';
}

// Obtiene el nombre del cliente. Prioridad:
//   1) customer_details.name (nombre de facturación/cuenta)
//   2) nombre de la dirección de envío (shipping_details.name), que
//      según la versión de API puede venir en session.shipping_details
//      o en session.collected_information.shipping_details.
function obtenerNombre(session) {
  const cd = session.customer_details || {};
  if (cd.name) return cd.name;

  const envio = obtenerShippingDetails(session);
  if (envio && envio.name) return envio.name;

  return '';
}

// Devuelve el objeto shipping_details sin importar la versión de API.
// En API 2025-02-24+ la información recolectada se movió a
// `collected_information.shipping_details`; en versiones previas vivía
// directamente en `session.shipping_details`. Revisamos ambas.
function obtenerShippingDetails(session) {
  if (session.shipping_details) return session.shipping_details;
  if (
    session.collected_information &&
    session.collected_information.shipping_details
  ) {
    return session.collected_information.shipping_details;
  }
  return null;
}

// Convierte un objeto address de Stripe en una cadena legible de una línea.
function formatearDireccion(addr) {
  if (!addr) return '';
  const partes = [
    addr.line1,
    addr.line2,
    addr.postal_code ? 'C.P. ' + addr.postal_code : '',
    addr.city,
    addr.state,
    addr.country,
  ].filter(Boolean);
  return partes.join(', ');
}

// Obtiene la dirección relevante del pedido. Prioridad:
//   1) Dirección de instalación del difusor: custom_field de texto
//      `direccion_instalacion` (su valor está en field.text.value).
//   2) Dirección de envío recolectada (shipping_details.address).
//   3) Dirección de facturación (customer_details.address) como último recurso.
function obtenerDireccion(session) {
  // 1) Dirección de instalación escrita como custom_field de texto.
  const campos = Array.isArray(session.custom_fields) ? session.custom_fields : [];
  const instalacion = campos.find((c) => c.key === 'direccion_instalacion');
  if (instalacion && instalacion.text && instalacion.text.value) {
    return { etiqueta: 'Dirección de instalación', valor: instalacion.text.value };
  }

  // 2) Dirección de envío a domicilio.
  const envio = obtenerShippingDetails(session);
  if (envio && envio.address) {
    const valor = formatearDireccion(envio.address);
    if (valor) return { etiqueta: 'Dirección de envío', valor };
  }

  // 3) Dirección de facturación como respaldo.
  const cd = session.customer_details || {};
  if (cd.address) {
    const valor = formatearDireccion(cd.address);
    if (valor) return { etiqueta: 'Dirección', valor };
  }

  return { etiqueta: 'Dirección', valor: '' };
}

// Datos de envío que el cliente escribió en Stripe (a nombre de quién
// y a qué dirección). Se usan siempre en el correo interno, aunque el
// pedido también traiga dirección de instalación de difusor.
function obtenerEnvio(session) {
  const envio = obtenerShippingDetails(session);
  if (!envio) return { destinatario: '', direccion: '', cp: '' };
  return {
    destinatario: envio.name || '',
    direccion: formatearDireccion(envio.address),
    cp: (envio.address && envio.address.postal_code) || '',
  };
}

// Zona Metropolitana de Monterrey (igual que en create-checkout.js).
function esZonaMonterrey(cp) {
  const n = parseInt(String(cp || '').trim(), 10);
  return (n >= 64000 && n <= 64999) || (n >= 66000 && n <= 66999) || (n >= 67000 && n <= 67499);
}

// Escapa texto para insertarlo de forma segura dentro del HTML.
function escaparHtml(texto) {
  return String(texto)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Construye las filas de datos del cliente (Cliente, Correo, Dirección)
// para el HTML, omitiendo las que no tengan valor.
function filasClienteHtml({ nombre, correo, direccion }) {
  const filas = [];
  const fila = (etiqueta, valor) =>
    `<div style="margin-bottom:6px;"><span style="color:#c9a24b;">${escaparHtml(etiqueta)}:</span> <span style="color:#f5f0e6;">${escaparHtml(valor)}</span></div>`;

  if (nombre) filas.push(fila('Cliente', nombre));
  if (correo) filas.push(fila('Correo', correo));
  if (direccion && direccion.valor) filas.push(fila(direccion.etiqueta, direccion.valor));
  return filas.join('');
}

// Plantilla HTML del correo con la identidad dorado/negro de la marca.
function plantillaCorreo({ resumen, mensajeEntrega, total, nombre, correo, direccion, paymentId, desglose }) {
  const resumenHtml = escaparHtml(resumen).replace(/\s\|\s/g, '<br>');
  const clienteHtml = filasClienteHtml({ nombre, correo, direccion });
  const facturaLink = enlaceFactura(paymentId);
  return `<!DOCTYPE html>
<html lang="es">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"></head>
<body style="margin:0; padding:0; background-color:#0a0a0a; font-family:Georgia, 'Times New Roman', serif; color:#f5f0e6;">
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0a0a0a; padding:32px 16px;">
    <tr>
      <td align="center">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px; background-color:#141414; border:1px solid #c9a24b; border-radius:12px; overflow:hidden;">
          <tr>
            <td style="background-color:#000000; padding:28px 24px; text-align:center; border-bottom:1px solid #c9a24b;">
              <h1 style="margin:0; font-size:24px; letter-spacing:2px; color:#c9a24b;">NÚCLEO essences</h1>
              <p style="margin:8px 0 0; font-size:13px; letter-spacing:3px; color:#8a8a8a; text-transform:uppercase;">Aromatización y fragancias que definen experiencias y transforman tu estilo.</p>
            </td>
          </tr>
          <tr>
            <td style="padding:32px 28px;">
              <h2 style="margin:0 0 16px; font-size:20px; color:#c9a24b;">¡Gracias por tu compra! 🌿</h2>
              <p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:#f5f0e6;">
                Hemos recibido tu pago correctamente. Aquí está el resumen de tu pedido:
              </p>
              ${clienteHtml ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0a0a0a; border:1px solid #2a2a2a; border-radius:8px; margin-bottom:16px;">
                <tr>
                  <td style="padding:18px 20px; font-size:14px; line-height:1.6;">
                    ${clienteHtml}
                  </td>
                </tr>
              </table>` : ''}
              <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#0a0a0a; border:1px solid #2a2a2a; border-radius:8px; margin-bottom:24px;">
                <tr>
                  <td style="padding:18px 20px; font-size:15px; line-height:1.7; color:#f5f0e6;">
                    ${resumenHtml}
                    ${desglose && desglose.length ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:14px; padding-top:10px; border-top:1px solid #2a2a2a; font-size:14px; color:#cfc8bb;">
                      ${desglose.map(([et, val]) => `<tr><td style="padding:3px 0;">${escaparHtml(et)}</td><td style="padding:3px 0; text-align:right;">${escaparHtml(val)}</td></tr>`).join('')}
                    </table>` : ''}
                    ${total ? `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:${desglose && desglose.length ? '8' : '14'}px; padding-top:${desglose && desglose.length ? '8' : '14'}px; border-top:1px solid #2a2a2a; color:#c9a24b; font-size:16px;"><tr><td>Total</td><td style="text-align:right;">${escaparHtml(total)}</td></tr></table>` : ''}
                  </td>
                </tr>
              </table>
              <p style="margin:0 0 24px; font-size:15px; line-height:1.6; color:#f5f0e6;">
                ${escaparHtml(mensajeEntrega)}
              </p>
              <table role="presentation" cellpadding="0" cellspacing="0" style="margin:0 auto 8px;">
                <tr>
                  <td style="border-radius:6px; background-color:#25D366;">
                    <a href="${WHATSAPP_URL}" style="display:inline-block; padding:12px 26px; font-size:14px; color:#0a0a0a; text-decoration:none; font-family:Arial, sans-serif; font-weight:bold;">
                      Escríbenos por WhatsApp
                    </a>
                  </td>
                </tr>
              </table>
              <p style="margin:18px 0 0; font-size:13px; line-height:1.5; text-align:center; color:#8a8a8a;">
                ¿Necesitas factura? <a href="${facturaLink}" style="color:#c9a24b; text-decoration:underline;">Solicítala aquí</a>
              </p>
            </td>
          </tr>
          <tr>
            <td style="background-color:#000000; padding:24px; text-align:center; border-top:1px solid #c9a24b;">
              <p style="margin:0 0 6px; font-size:15px; color:#c9a24b; font-style:italic;">Con aroma, NÚCLEO essences</p>
              <p style="margin:0; font-size:12px; color:#8a8a8a;">
                <a href="${WHATSAPP_URL}" style="color:#c9a24b; text-decoration:none;">${WHATSAPP_URL}</a>
              </p>
            </td>
          </tr>
        </table>
      </td>
    </tr>
  </table>
</body>
</html>`;
}

// Versión en texto plano (fallback para clientes sin HTML).
function plantillaTexto({ resumen, mensajeEntrega, total, nombre, correo, direccion, paymentId, desglose }) {
  return [
    '¡Gracias por tu compra en NÚCLEO essences! 🌿',
    '',
    nombre ? 'Cliente: ' + nombre : '',
    correo ? 'Correo: ' + correo : '',
    direccion && direccion.valor ? direccion.etiqueta + ': ' + direccion.valor : '',
    '',
    'Resumen de tu pedido:',
    resumen,
    '',
    ...(desglose || []).map(([et, val]) => et + ': ' + val),
    total ? 'Total: ' + total : '',
    '',
    mensajeEntrega,
    '',
    '¿Necesitas factura? Solicítala aquí: ' + enlaceFactura(paymentId),
    '',
    'Con aroma, NÚCLEO essences',
    WHATSAPP_URL,
  ]
    .filter(Boolean)
    .join('\n');
}

// Normaliza un teléfono a solo dígitos para armar un enlace wa.me.
// Anteponemos "52" (México) si el número viene sin código de país.
function telefonoParaWhatsApp(telefono) {
  if (!telefono) return '';
  let digitos = String(telefono).replace(/\D/g, '');
  if (!digitos) return '';
  // 10 dígitos = número local mexicano sin lada internacional → anteponer 52.
  if (digitos.length === 10) digitos = '52' + digitos;
  return digitos;
}

// Plantilla del correo INTERNO para el dueño del negocio.
// Diseño simple (HTML básico + texto plano), sin identidad de marca.
function plantillaInterna({
  nombre,
  correo,
  telefono,
  resumen,
  total,
  recoleccion,
  direccion,
  paymentId,
  descuento,
  envioNacional,
  desglose,
  envio,
  alertaEnvio,
}) {
  const waNumero = telefonoParaWhatsApp(telefono);
  const waLink = waNumero ? 'https://wa.me/' + waNumero : '';
  const resumenLineas = String(resumen)
    .split(/\s\|\s/)
    .map((l) => l.trim())
    .filter(Boolean);

  const entregaTexto = recoleccion
    ? 'Cliente eligió RECOLECCIÓN EN TIENDA — no requiere dirección'
    : envioNacional
      ? (/^GRATIS/.test(envioNacional) ? `ENVÍO NACIONAL ${envioNacional}` : `ENVÍO NACIONAL (cotización ${envioNacional})`)
      : 'Envío a domicilio';

  // Cada fila: [etiqueta, valor de texto, (opcional) HTML del valor].
  // Si se provee HTML propio, se usa en el correo HTML (p. ej. el link de WhatsApp).
  const filas = [
    ['Cliente', nombre || '(sin nombre)'],
    ['Correo', correo || '(sin correo)'],
  ];

  // Fila de WhatsApp/Teléfono: se omite si el cliente no dio número.
  if (telefono) {
    const valorTexto = waLink ? `${telefono} (${waLink})` : telefono;
    const valorHtml = waLink
      ? `<a href="${waLink}" style="color:#128C7E; text-decoration:none;">${escaparHtml(telefono)}</a>`
      : escaparHtml(telefono);
    filas.push(['WhatsApp', valorTexto, valorHtml]);
  } else {
    filas.push(['WhatsApp', '(no lo proporcionó)']);
  }

  // Datos de entrega: a nombre de quién y dirección completa.
  if (!recoleccion) {
    const env = envio || {};
    if (env.destinatario && env.destinatario !== nombre) {
      filas.push(['Envío a nombre de', env.destinatario]);
    }
    const dirEnvio = env.direccion || (direccion && direccion.etiqueta !== 'Dirección de instalación' ? direccion.valor : '');
    filas.push(['Dirección de envío', dirEnvio || '(sin dirección)']);
    // Alerta si eligió envío de Monterrey pero su dirección es foránea
    // (o si cambió el código postal entre el carrito y el pago).
    if (alertaEnvio) filas.push(['⚠️ REVISAR ENVÍO', alertaEnvio]);
  }
  if (direccion && direccion.etiqueta === 'Dirección de instalación' && direccion.valor) {
    filas.push(['Dirección de instalación', direccion.valor]);
  }

  filas.push(['Producto(s)', resumenLineas.join(' • ') || resumen]);

  // Filas de descuento: solo aparecen si el cliente usó un código.
  if (descuento) {
    if (descuento.subtotal && !(desglose && desglose.length)) filas.push(['Subtotal (sin descuento)', descuento.subtotal]);
    const valorDescuento =
      `${descuento.codigo}${descuento.porcentaje ? ' — ' + descuento.porcentaje : ''} (-${descuento.monto})`;
    const valorDescuentoHtml =
      `<strong>${escaparHtml(descuento.codigo)}</strong>` +
      (descuento.porcentaje ? ` — ${escaparHtml(descuento.porcentaje)}` : '') +
      ` <span style="color:#b3261e;">(-${escaparHtml(descuento.monto)})</span>`;
    filas.push(['Código de descuento', valorDescuento, valorDescuentoHtml]);
  }

  // Desglose: subtotal de productos y costo de envío (el descuento ya
  // tiene su propia fila arriba con el código usado).
  (desglose || []).forEach(([et, val]) => {
    if (et === 'Descuento') return;
    filas.push([et === 'Subtotal productos' ? 'Subtotal productos' : 'Costo de ' + et.toLowerCase(), val]);
  });

  filas.push(
    ['Total', total || '(sin total)'],
    ['Método de entrega', entregaTexto],
    ['ID de pago (Stripe)', paymentId || '(sin ID)']
  );

  const filasHtml = filas
    .map(
      ([etiqueta, valor, valorHtml]) =>
        `<tr><td style="padding:6px 10px; border:1px solid #ddd; font-weight:bold; background:#f5f5f5; white-space:nowrap;">${escaparHtml(
          etiqueta
        )}</td><td style="padding:6px 10px; border:1px solid #ddd;">${valorHtml || escaparHtml(valor)}</td></tr>`
    )
    .join('');

  const html = `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"></head>
<body style="margin:0; padding:16px; font-family:Arial, Helvetica, sans-serif; color:#222;">
  <h2 style="margin:0 0 12px; font-size:18px;">Nuevo pedido recibido</h2>
  <table cellpadding="0" cellspacing="0" style="border-collapse:collapse; font-size:14px;">
    ${filasHtml}
  </table>
</body></html>`;

  const text = filas.map(([etiqueta, valor]) => `${etiqueta}: ${valor}`).join('\n');

  return { html, text };
}

// Formatea centavos a "$1,234.00 MXN".
function formatearMonto(centavos, currency) {
  const moneda = (currency || 'mxn').toUpperCase();
  const monto = (centavos / 100).toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$${monto} ${moneda}`;
}

// Si el cliente usó un código de descuento en el checkout, regresa
// { codigo, porcentaje, monto, subtotal } para mostrarlo en el correo
// interno. Si no hubo descuento regresa null. Nunca lanza error: si
// algo falla al consultarlo, el correo se manda igual sin esa fila.
async function obtenerDescuento(session) {
  try {
    const montoDescuento = (session.total_details && session.total_details.amount_discount) || 0;
    if (!montoDescuento) return null;

    const conDescuentos = await stripe.checkout.sessions.retrieve(session.id, {
      expand: ['discounts.promotion_code', 'discounts.coupon'],
    });
    const lista = Array.isArray(conDescuentos.discounts) ? conDescuentos.discounts : [];

    const codigos = [];
    const porcentajes = [];
    for (const d of lista) {
      let promo = d.promotion_code;
      if (promo && typeof promo === 'string') {
        try { promo = await stripe.promotionCodes.retrieve(promo); } catch (e) { promo = null; }
      }
      let cupon = d.coupon || (promo && promo.coupon) || null;
      if (cupon && typeof cupon === 'string') {
        try { cupon = await stripe.coupons.retrieve(cupon); } catch (e) { cupon = null; }
      }
      if (promo && promo.code) codigos.push(promo.code);
      else if (cupon && cupon.name) codigos.push(cupon.name);
      if (cupon && cupon.percent_off) porcentajes.push(`${cupon.percent_off}%`);
      else if (cupon && cupon.amount_off) porcentajes.push(formatearMonto(cupon.amount_off, cupon.currency || session.currency));
    }

    return {
      codigo: codigos.join(', ') || '(código no identificado)',
      porcentaje: porcentajes.join(', '),
      monto: formatearMonto(montoDescuento, session.currency),
      subtotal: typeof session.amount_subtotal === 'number' ? formatearMonto(session.amount_subtotal, session.currency) : '',
    };
  } catch (err) {
    console.error('[v0] No se pudo leer el descuento de la sesión:', err.message);
    return null;
  }
}

// Desglose del cobro para los correos: subtotal de productos, descuento,
// envío y total. Solo aplica a pagos únicos (las suscripciones no llevan
// envío). Regresa [] si no hay nada que desglosar.
function construirDesglose(session, { recoleccion, envioNacional }) {
  if (session.mode !== 'payment' || typeof session.amount_subtotal !== 'number') return [];
  const moneda = session.currency;
  const envioCentavos =
    (session.shipping_cost && typeof session.shipping_cost.amount_total === 'number'
      ? session.shipping_cost.amount_total
      : session.total_details && session.total_details.amount_shipping) || 0;
  const descuentoCentavos = (session.total_details && session.total_details.amount_discount) || 0;

  const etiquetaEnvio = recoleccion
    ? 'Recoger en tienda'
    : envioNacional
      ? 'Envío nacional'
      : 'Envío a domicilio';

  const filas = [['Subtotal productos', formatearMonto(session.amount_subtotal, moneda)]];
  if (descuentoCentavos) filas.push(['Descuento', '-' + formatearMonto(descuentoCentavos, moneda)]);
  filas.push([etiquetaEnvio, envioCentavos ? formatearMonto(envioCentavos, moneda) : 'Gratis']);
  return filas;
}

// Formatea el total (viene en centavos) a moneda legible.
function formatearTotal(session) {
  if (typeof session.amount_total !== 'number') return '';
  const moneda = (session.currency || 'mxn').toUpperCase();
  const monto = (session.amount_total / 100).toLocaleString('es-MX', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$${monto} ${moneda}`;
}

module.exports = async (req, res) => {
  if (req.method !== 'POST') {
    res.setHeader('Allow', 'POST');
    res.status(405).json({ error: 'Método no permitido' });
    return;
  }

  const firma = req.headers['stripe-signature'];
  let event;

  try {
    const rawBody = await leerRawBody(req);
    event = stripe.webhooks.constructEvent(
      rawBody,
      firma,
      process.env.STRIPE_WEBHOOK_SECRET
    );
  } catch (err) {
    console.error('[v0] Falló la verificación de la firma del webhook:', err.message);
    res.status(400).json({ error: `Webhook Error: ${err.message}` });
    return;
  }

  // Solo nos interesa el pago completado.
  if (event.type !== 'checkout.session.completed') {
    res.status(200).json({ received: true });
    return;
  }

  try {
    // Recuperamos la sesión completa con la tarifa de envío y los
    // campos personalizados expandidos para poder determinar el
    // método de entrega y el correo del cliente.
    const session = await stripe.checkout.sessions.retrieve(event.data.object.id, {
      expand: [
        'shipping_cost.shipping_rate',
        'custom_fields',
        'customer_details',
      ],
    });

    // Log de diagnóstico: imprime la sesión completa para poder revisar en
    // los logs de Vercel qué estructura de datos realmente llega (nombre,
    // correo, dirección de envío/instalación, custom_fields, etc.).
    console.log('[v0] Sesión completa de Stripe:', JSON.stringify(session, null, 2));

    const email =
      (session.customer_details && session.customer_details.email) ||
      session.customer_email;

    const nombre = obtenerNombre(session);
    const direccion = obtenerDireccion(session);

    if (!email) {
      console.error('[v0] La sesión no tiene correo de cliente; no se envía confirmación.');
      res.status(200).json({ received: true, warning: 'sin email' });
      return;
    }

    const esSuscripcionAromas =
      session.metadata && session.metadata.tipo_pedido === 'suscripcion_aromas';

    const recoleccion = esRecoleccion(session);
    const codigoEnvio = (session.metadata && session.metadata.envio_nacional) || '';
    const tarifaElegida =
      session.shipping_cost && session.shipping_cost.shipping_rate && typeof session.shipping_cost.shipping_rate === 'object'
        ? session.shipping_cost.shipping_rate.display_name || ''
        : '';
    // Envío nacional: con código de cotización, o gratis por compra desde $5,000.
    const envioNacional = codigoEnvio || (/nacional/i.test(tarifaElegida) ? 'GRATIS por compra desde $5,000' : '');
    // ¿Eligió envío local con una dirección foránea?
    const datosEnvio = obtenerEnvio(session);
    let alertaEnvio = '';
    if (!recoleccion && !envioNacional && datosEnvio.cp && !esZonaMonterrey(datosEnvio.cp)) {
      alertaEnvio = 'Eligió envío a domicilio de Monterrey, pero su C.P. (' + datosEnvio.cp + ') es FORÁNEO. Cotiza el envío y cóbrale la diferencia, o contáctalo antes de enviar.';
    } else if (session.metadata && session.metadata.cp_carrito && datosEnvio.cp && session.metadata.cp_carrito !== datosEnvio.cp && !recoleccion) {
      alertaEnvio = 'En el carrito puso el C.P. ' + session.metadata.cp_carrito + ' pero su dirección de envío tiene el C.P. ' + datosEnvio.cp + '. Revisa que el envío corresponda.';
    }
    // Código de bienvenida aplicado desde el carrito: ya se usó, se desactiva
    // en Stripe para que no se pueda volver a usar.
    const promoBienvenida = (session.metadata && session.metadata.promo_bienvenida_id) || '';
    if (promoBienvenida) {
      try {
        await stripe.promotionCodes.update(promoBienvenida, { active: false });
      } catch (e) {
        console.error('[bienvenida] No se pudo desactivar el código:', e);
      }
    }
    if (codigoEnvio) {
      // El código ya se pagó: se marca como usado para que no se reutilice.
      try {
        await require('./_envios').marcarPagado(codigoEnvio.split(' ')[0]);
      } catch (e) {
        console.error('[envios] No se pudo marcar el código como pagado:', e);
      }
    }
    let mensajeEntrega;
    if (esSuscripcionAromas) {
      mensajeEntrega =
        'Tu suscripción quedó activa. En los próximos 3 a 5 días hábiles nos comunicaremos contigo para coordinar tu primera entrega, y a partir de ahí recibirás tu aroma automáticamente cada mes con envío 100% gratuito. Puedes cambiar de aroma o cancelar cuando quieras desde "Gestionar mi suscripción" en nuestro sitio.';
    } else if (envioNacional) {
      mensajeEntrega =
        'Recibimos tu pago con envío nacional incluido. En los próximos 2 a 3 días hábiles prepararemos tu paquete y te enviaremos por WhatsApp o correo tu número de guía para que puedas rastrearlo.';
    } else if (recoleccion) {
      mensajeEntrega =
        'En los próximos 3 a 5 días hábiles nos estaremos comunicando contigo para avisarte que tu pedido ya está listo para recolectar.';
    } else {
      mensajeEntrega =
        'En los próximos 3 a 5 días hábiles nos estaremos comunicando contigo por parte de NÚCLEO essences para coordinar la entrega de tu pedido.';
    }

    const resumen = construirResumen(session);
    const total = formatearTotal(session);
    const desglose = construirDesglose(session, { recoleccion, envioNacional });

    // ID de pago: se calcula aquí (antes del correo al cliente) porque el
    // enlace "¿Necesitas factura?" lo incluye como referencia del pedido.
    const paymentId =
      (typeof session.payment_intent === 'string' && session.payment_intent) ||
      (session.payment_intent && session.payment_intent.id) ||
      session.id;

    const { error } = await resend.emails.send({
      from: REMITENTE,
      to: email,
      subject: '¡Gracias por tu compra en NÚCLEO essences! 🌿',
      html: plantillaCorreo({ resumen, mensajeEntrega, total, nombre, correo: email, direccion, paymentId, desglose }),
      text: plantillaTexto({ resumen, mensajeEntrega, total, nombre, correo: email, direccion, paymentId, desglose }),
    });

    if (error) {
      console.error('[v0] Error enviando el correo con Resend:', error);
      // Respondemos 200 para que Stripe no reintente indefinidamente,
      // pero dejamos el error en los logs para diagnóstico.
      res.status(200).json({ received: true, emailError: true });
      return;
    }

    console.log('[v0] Correo de confirmación enviado a', email);

    // ── Segundo correo: notificación interna al dueño del negocio ──
    const montoAsunto =
      typeof session.amount_total === 'number'
        ? (session.amount_total / 100).toLocaleString('es-MX', {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })
        : '0.00';

    const telefono =
      (session.customer_details && session.customer_details.phone) || '';

    const descuento = await obtenerDescuento(session);

    const interno = plantillaInterna({
      nombre,
      correo: email,
      telefono,
      resumen,
      total,
      recoleccion,
      direccion,
      paymentId,
      descuento,
      envioNacional,
      desglose,
      envio: datosEnvio,
      alertaEnvio,
    });

    const { error: errorInterno } = await resend.emails.send({
      from: REMITENTE,
      to: 'pedro.delavega93@gmail.com',
      subject: `Nuevo pedido: ${nombre || 'Cliente'} - $${montoAsunto} MXN`,
      html: interno.html,
      text: interno.text,
    });

    if (errorInterno) {
      console.error('[v0] Error enviando la notificación interna con Resend:', errorInterno);
    } else {
      console.log('[v0] Notificación interna enviada a pedro.delavega93@gmail.com');
    }

    res.status(200).json({ received: true, emailSent: true });
  } catch (err) {
    console.error('[v0] Error procesando checkout.session.completed:', err);
    res.status(500).json({ error: 'Error procesando el evento' });
  }
};
