// ============================================================
// NÚCLEO essences — AVISO DE GUÍA DE RASTREO (envíos nacionales)
//
// Desde /guias llenas los datos del envío y:
//   · se le manda al cliente un correo con su número de guía, y
//   · se abre WhatsApp con el mensaje listo para su número.
// Además queda un historial de las guías enviadas.
//
// El nombre empieza con "_" para que Vercel no lo cuente como función
// (límite de 12 en el plan Hobby). Se usa desde /api/admin, protegido
// con ADMIN_PASSWORD. Se guarda en la misma base KV (Upstash).
// ============================================================

const crypto = require('crypto');

const KV_URL = process.env.KV_REST_API_URL;
const KV_TOKEN = process.env.KV_REST_API_TOKEN;
const LISTA = 'nucleo-guias';
const REMITENTE = 'NÚCLEO essences <pedidos@nucleoessences.com>';
const CORREO_INTERNO = 'pedro.delavega93@gmail.com';

async function kv(comando) {
  if (!KV_URL || !KV_TOKEN) {
    throw { status: 500, error: 'La base de datos no está conectada (faltan KV_REST_API_URL / KV_REST_API_TOKEN).' };
  }
  const resp = await fetch(KV_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${KV_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(comando),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || data.error) throw new Error('KV: ' + (data.error || resp.status));
  return data.result;
}

const limpiar = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max);
const esc = (s) => String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

function plantillaCorreo(g) {
  const fila = (et, val) => `<tr><td style="padding:6px 0;color:#a89a8c;font-size:13px;">${esc(et)}</td><td style="padding:6px 0;text-align:right;color:#efe6da;font-size:14px;">${val}</td></tr>`;
  return `
<div style="background:#0d0b0a;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:#1a1512;border:1px solid #b8905e;border-radius:12px;padding:32px 26px;color:#efe6da;">
    <div style="text-align:center;">
      <div style="font-family:Georgia,serif;font-size:26px;letter-spacing:4px;">NÚCLEO</div>
      <div style="font-family:Georgia,serif;font-style:italic;color:#b8905e;letter-spacing:5px;font-size:13px;margin-bottom:24px;">essences</div>
      <div style="font-size:34px;line-height:1;margin-bottom:10px;">📦</div>
      <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;margin:0 0 8px;color:#d9bd8e;">¡Tu pedido va en camino!</h1>
      <p style="font-size:14px;color:#a89a8c;margin:0 0 22px;line-height:1.5;">Hola${g.nombre ? ' ' + esc(g.nombre) : ''}, ya enviamos tu pedido. Aquí tienes los datos para rastrearlo.</p>
    </div>
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-top:1px solid #2a2a2a;border-bottom:1px solid #2a2a2a;padding:8px 0;margin-bottom:22px;">
      ${fila('Paquetería', esc(g.paqueteria))}
      ${fila('Número de guía', `<strong style="letter-spacing:1px;color:#d9bd8e;">${esc(g.guia)}</strong>`)}
      ${g.tiempo ? fila('Entrega estimada', esc(g.tiempo)) : ''}
    </table>
    ${g.liga ? `<div style="text-align:center;margin-bottom:22px;"><a href="${esc(g.liga)}" style="display:inline-block;background:#b8905e;color:#111;border-radius:40px;text-decoration:none;padding:13px 28px;font-size:13px;font-weight:bold;letter-spacing:2px;">RASTREAR MI PEDIDO</a></div>` : ''}
    <p style="font-size:13px;color:#a89a8c;line-height:1.6;margin:0 0 6px;">Te recomendamos que haya alguien en el domicilio para recibirlo. Si tienes cualquier duda con tu envío, respóndenos este correo o escríbenos por WhatsApp al 81 1655 1406.</p>
    <p style="font-size:13px;color:#efe6da;margin:18px 0 0;text-align:center;">¡Gracias por tu compra! ✨</p>
  </div>
</div>`;
}

function plantillaTexto(g) {
  return [
    `¡Hola${g.nombre ? ', ' + g.nombre : ''}! Tu pedido de NÚCLEO essences ya va en camino.`,
    '',
    'Paquetería: ' + g.paqueteria,
    'Número de guía: ' + g.guia,
    g.liga ? 'Rastréalo aquí: ' + g.liga : '',
    g.tiempo ? 'Entrega estimada: ' + g.tiempo : '',
    '',
    'Si tienes cualquier duda, escríbenos por WhatsApp al 81 1655 1406.',
    '¡Gracias por tu compra!',
  ].filter((l, i, a) => l !== '' || a[i - 1] !== '').join('\n');
}

// Envía el correo (si hay correo) y guarda el registro.
async function enviar(body) {
  const g = {
    nombre: limpiar(body.nombre, 60),
    correo: limpiar(body.correo, 120).toLowerCase(),
    telefono: limpiar(body.telefono, 20),
    paqueteria: limpiar(body.paqueteria, 40),
    guia: limpiar(body.guia, 60),
    liga: limpiar(body.liga, 400),
    tiempo: limpiar(body.tiempo, 60),
  };
  if (!g.paqueteria) throw { status: 400, error: 'Elige la paquetería.' };
  if (g.guia.length < 4) throw { status: 400, error: 'Escribe el número de guía.' };
  if (g.liga && !/^https?:\/\//i.test(g.liga)) throw { status: 400, error: 'La liga de rastreo debe empezar con https://' };
  if (g.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(g.correo)) throw { status: 400, error: 'Revisa el correo del cliente.' };
  if (!g.correo && !g.telefono) throw { status: 400, error: 'Escribe el WhatsApp o el correo del cliente.' };

  let correoEnviado = false;
  if (g.correo) {
    if (!process.env.RESEND_API_KEY) throw { status: 500, error: 'Falta RESEND_API_KEY para enviar correos.' };
    const { Resend } = require('resend');
    const resend = new Resend(process.env.RESEND_API_KEY);
    const r = await resend.emails.send({
      from: REMITENTE,
      to: g.correo,
      bcc: CORREO_INTERNO, // te llega una copia
      subject: `Tu pedido va en camino 📦 — Guía ${g.guia}`,
      html: plantillaCorreo(g),
      text: plantillaTexto(g),
    });
    if (r && r.error) throw { status: 502, error: 'No se pudo enviar el correo: ' + (r.error.message || 'error de Resend') };
    correoEnviado = true;
  }

  const registro = Object.assign({ id: Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), enviado: new Date().toISOString(), correoEnviado }, g);
  await kv(['LPUSH', LISTA, JSON.stringify(registro)]);
  await kv(['LTRIM', LISTA, '0', '99']);
  return { guia: registro };
}

async function listar() {
  const items = (await kv(['LRANGE', LISTA, '0', '49'])) || [];
  const guias = [];
  items.forEach((v) => { try { guias.push(JSON.parse(v)); } catch (e) {} });
  return { guias };
}

module.exports = { enviar, listar };
