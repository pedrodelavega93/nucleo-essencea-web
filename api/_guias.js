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
  const yaEntregado = body.yaEntregado === true;
  if (!yaEntregado && g.guia.length < 4) throw { status: 400, error: 'Escribe el número de guía.' };
  if (g.liga && !/^https?:\/\//i.test(g.liga)) throw { status: 400, error: 'La liga de rastreo debe empezar con https://' };
  if (g.correo && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(g.correo)) throw { status: 400, error: 'Revisa el correo del cliente.' };
  if (!g.correo && !g.telefono) throw { status: 400, error: 'Escribe el WhatsApp o el correo del cliente.' };

  let correoEnviado = false;
  if (g.correo && !yaEntregado) {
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
  if (yaEntregado) registro.yaEntregado = true; // envío pasado: solo registro + reseña
  await kv(['LPUSH', LISTA, JSON.stringify(registro)]);
  await kv(['LTRIM', LISTA, '0', '99']);
  if (yaEntregado) {
    const r = await marcarEntregado({ id: registro.id });
    return { guia: registro, resena: r.resena };
  }
  return { guia: registro };
}

async function listar() {
  const items = (await kv(['LRANGE', LISTA, '0', '49'])) || [];
  const guias = [];
  items.forEach((v) => { try { guias.push(JSON.parse(v)); } catch (e) {} });
  const estados = await estadosResena();
  guias.forEach((g) => {
    g.resena = estados[g.id] || null;
    g.resenaProgramada = fechaProgramada(g.enviado);
    g.resenaVencida = new Date(g.enviado).getTime() < Date.now() - MAX_DIAS_ATRAS * 86400000;
  });
  return { guias };
}


// ============================================================
// RESEÑAS DESPUÉS DE LA ENTREGA
//
// A los 7 días hábiles de enviar la guía, el cron diario
// (api/cron-recordatorios.js) le manda al cliente un correo
// pidiéndole una reseña. Si antes de eso tocas "Entregado" en
// /guias, el correo sale en ese momento y ya no se repite.
// El estado se guarda en un hash aparte: id de la guía → JSON.
// ============================================================
const RESENAS = 'nucleo-guias-resena';
const DIAS_HABILES = 7;
const MAX_DIAS_ATRAS = 45; // no se piden reseñas de envíos muy viejos
const LIGA_RESENA = 'https://www.nucleoessences.com/?resena=1#resenas';
const OFFSET_MTY = -6; // Monterrey: UTC-6 todo el año

// Fecha "YYYY-MM-DD" en hora de Monterrey.
function diaMty(fecha) {
  return new Date(new Date(fecha).getTime() + OFFSET_MTY * 3600000).toISOString().slice(0, 10);
}

// Días feriados oficiales (Ley Federal del Trabajo) de un año.
function feriados(anio) {
  const enesimoLunes = (mes, n) => {
    const d = new Date(Date.UTC(anio, mes, 1));
    const primero = (8 - d.getUTCDay()) % 7; // días hasta el primer lunes
    return new Date(Date.UTC(anio, mes, 1 + ((d.getUTCDay() === 1) ? 0 : primero) + 7 * (n - 1))).toISOString().slice(0, 10);
  };
  const f = [
    `${anio}-01-01`, enesimoLunes(1, 1), enesimoLunes(2, 3), `${anio}-05-01`,
    `${anio}-09-16`, enesimoLunes(10, 3), `${anio}-12-25`,
  ];
  if ((anio - 2024) % 6 === 0) f.push(`${anio}-10-01`); // cambio de gobierno federal
  return f;
}

// Fecha (YYYY-MM-DD) que cae N días hábiles después del envío.
function fechaProgramada(enviadoISO, n = DIAS_HABILES) {
  let d = new Date(diaMty(enviadoISO) + 'T12:00:00Z');
  let cuenta = 0;
  while (cuenta < n) {
    d = new Date(d.getTime() + 86400000);
    const dia = d.getUTCDay();
    const iso = d.toISOString().slice(0, 10);
    if (dia === 0 || dia === 6) continue;
    if (feriados(d.getUTCFullYear()).includes(iso)) continue;
    cuenta++;
  }
  return d.toISOString().slice(0, 10);
}

function plantillaResena(g) {
  return `
<div style="background:#0d0b0a;padding:28px 12px;font-family:Arial,Helvetica,sans-serif;">
  <div style="max-width:480px;margin:0 auto;background:#1a1512;border:1px solid #b8905e;border-radius:12px;padding:32px 26px;color:#efe6da;text-align:center;">
    <div style="font-family:Georgia,serif;font-size:26px;letter-spacing:4px;">NÚCLEO</div>
    <div style="font-family:Georgia,serif;font-style:italic;color:#b8905e;letter-spacing:5px;font-size:13px;margin-bottom:24px;">essences</div>
    <div style="font-size:30px;line-height:1;margin-bottom:12px;color:#d9bd8e;">★★★★★</div>
    <h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;margin:0 0 10px;color:#d9bd8e;">¡Tu pedido ya fue entregado!</h1>
    <p style="font-size:14px;color:#efe6da;margin:0 0 10px;line-height:1.6;">Hola${g.nombre ? ' ' + esc(g.nombre.split(' ')[0]) : ''}, esperamos que estés disfrutando tus aromas NÚCLEO essences.</p>
    <p style="font-size:14px;color:#a89a8c;margin:0 0 24px;line-height:1.6;">Nos encantaría saber qué te pareció. Tu reseña nos ayuda muchísimo y a otros clientes a elegir su aroma ideal. Solo te toma un minuto.</p>
    <a href="${LIGA_RESENA}" style="display:inline-block;background:#b8905e;color:#111;border-radius:40px;text-decoration:none;padding:14px 30px;font-size:13px;font-weight:bold;letter-spacing:2px;">DEJAR MI RESEÑA</a>
    <p style="font-size:12px;color:#a89a8c;line-height:1.6;margin:24px 0 0;">Si tu pedido aún no llega o tuviste algún problema, respóndenos este correo o escríbenos por WhatsApp al 81 1655 1406 y lo resolvemos.</p>
    <p style="font-size:13px;color:#efe6da;margin:18px 0 0;">¡Gracias por tu compra! ✨</p>
    <div style="display:none;font-size:1px;color:#1a1512;max-height:0;overflow:hidden;">${esc(g.id || '')}-${Date.now()}</div>
  </div>
</div>`;
}

function textoResena(g) {
  return [
    `¡Hola${g.nombre ? ' ' + g.nombre.split(' ')[0] : ''}! Tu pedido de NÚCLEO essences ya fue entregado.`,
    '',
    'Esperamos que estés disfrutando tus aromas. ¿Nos regalas un minuto para dejarnos tu reseña?',
    LIGA_RESENA,
    '',
    'Si tu pedido aún no llega o tuviste algún problema, escríbenos por WhatsApp al 81 1655 1406.',
    '¡Gracias por tu compra!',
  ].join('\n');
}

async function correoResena(g) {
  if (!process.env.RESEND_API_KEY) throw { status: 500, error: 'Falta RESEND_API_KEY para enviar correos.' };
  const { Resend } = require('resend');
  const resend = new Resend(process.env.RESEND_API_KEY);
  const r = await resend.emails.send({
    from: REMITENTE,
    to: g.correo,
    bcc: CORREO_INTERNO,
    // El nombre en el asunto evita que Gmail junte las copias de varios
    // clientes en una conversación y esconda el contenido repetido.
    subject: `${g.nombre ? g.nombre.split(' ')[0] + ', tu' : 'Tu'} pedido ya fue entregado ✨ ¿Nos dejas tu reseña?`,
    html: plantillaResena(g),
    text: textoResena(g),
  });
  if (r && r.error) throw { status: 502, error: 'No se pudo enviar el correo: ' + (r.error.message || 'error de Resend') };
}

async function todasLasGuias() {
  const items = (await kv(['LRANGE', LISTA, '0', '99'])) || [];
  const guias = [];
  items.forEach((v) => { try { guias.push(JSON.parse(v)); } catch (e) {} });
  return guias;
}

async function estadosResena() {
  const plano = (await kv(['HGETALL', RESENAS])) || [];
  const mapa = {};
  for (let i = 0; i + 1 < plano.length; i += 2) {
    try { mapa[plano[i]] = JSON.parse(plano[i + 1]); } catch (e) {}
  }
  return mapa;
}

// Toque en "Entregado": manda ya el correo de reseña y evita el automático.
async function marcarEntregado(body) {
  const id = limpiar(body.id, 40);
  const g = (await todasLasGuias()).find((x) => x.id === id);
  if (!g) throw { status: 404, error: 'No encontré esa guía.' };
  const estado = { modo: 'entregado', fecha: new Date().toISOString(), correo: false };
  const nuevo = await kv(['HSETNX', RESENAS, id, JSON.stringify(estado)]);
  if (!nuevo) {
    const previo = (await estadosResena())[id] || {};
    return { ya: true, resena: previo };
  }
  if (g.correo) {
    try {
      await correoResena(g);
      estado.correo = true;
      await kv(['HSET', RESENAS, id, JSON.stringify(estado)]);
    } catch (err) {
      await kv(['HDEL', RESENAS, id]);
      throw err;
    }
  }
  return { ya: false, resena: estado };
}

// Lo llama el cron una vez al día (9 am aprox.).
async function recordatoriosResena() {
  const hoy = diaMty(new Date());
  const limite = Date.now() - MAX_DIAS_ATRAS * 86400000;
  const estados = await estadosResena();
  const enviados = [];
  const fallidos = [];
  for (const g of await todasLasGuias()) {
    if (!g.id || !g.correo || estados[g.id]) continue;
    if (new Date(g.enviado).getTime() < limite) continue;
    if (fechaProgramada(g.enviado) > hoy) continue;
    const estado = { modo: 'auto', fecha: new Date().toISOString(), correo: true };
    const nuevo = await kv(['HSETNX', RESENAS, g.id, JSON.stringify(estado)]);
    if (!nuevo) continue;
    try {
      await correoResena(g);
      enviados.push(g.correo);
    } catch (err) {
      await kv(['HDEL', RESENAS, g.id]).catch(() => {});
      fallidos.push({ correo: g.correo, error: err.error || err.message });
    }
  }
  return { enviados: enviados.length, fallidos };
}

module.exports = { enviar, listar, marcarEntregado, recordatoriosResena, fechaProgramada, LIGA_RESENA };
