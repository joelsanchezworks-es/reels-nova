// Ayudas comunes para leer la Graph API de Meta con el token guardado en Vercel (META_TOKEN).
// El token nunca sale de aquí: solo se usa en el servidor.
const VERSION = process.env.META_API_VERSION || 'v23.0';
const BASE = `https://graph.facebook.com/${VERSION}`;

export const CONFIG = {
  shortcode: process.env.REEL_SHORTCODE || 'DhC0fKYgzFA',
  campaignId: process.env.META_CAMPAIGN_ID || '120252066093350509', // "Video de Alcance NOVA" (cuenta Joel Sanchez Nova ADS)
  adAccountId: (process.env.META_AD_ACCOUNT_ID || '27875349315419635').replace(/^act_/, ''),
  mediaId: process.env.IG_MEDIA_ID || '',
  keyword: (process.env.KEYWORD || 'NOVA').toLowerCase(),
};

export class MetaError extends Error {
  constructor(msg, status = 500, code) { super(msg); this.status = status; this.code = code; }
}

export async function graph(path, params = {}) {
  // Limpia lo que se suele colar al pegar: espacios, saltos de línea, comillas, 'Bearer ', 'access_token='.
  const token = (process.env.META_TOKEN || '').trim().replace(/^['"`]+|['"`]+$/g, '').replace(/^(bearer\s+|access_token=|META_TOKEN=)/i, '').replace(/\s+/g, '');
  if (!token) throw new MetaError('Falta la variable META_TOKEN en Vercel', 503, 'NO_TOKEN');
  const url = path.startsWith('http') ? new URL(path) : new URL(`${BASE}/${path.replace(/^\//, '')}`);
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== '') url.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v));
  url.searchParams.set('access_token', token);
  const r = await fetch(url);
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.error) {
    const e = j.error || {};
    throw new MetaError(e.message || `Meta respondió ${r.status}`, r.status === 400 ? 502 : r.status, e.code);
  }
  return j;
}

// Recorre todas las páginas de una lista (hasta maxItems).
export async function graphAll(path, params = {}, maxItems = 10000) {
  let out = [];
  let page = await graph(path, params);
  out = out.concat(page.data || []);
  while (page.paging && page.paging.next && out.length < maxItems) {
    page = await graph(page.paging.next);
    out = out.concat(page.data || []);
  }
  return out;
}

// ---- Descubrir la campaña y el reel solo con el token ----
let cache = { at: 0, campaignId: '', mediaId: '' };

async function findCampaign() {
  if (CONFIG.campaignId) return CONFIG.campaignId;
  const accounts = CONFIG.adAccountId
    ? [{ id: `act_${CONFIG.adAccountId}` }]
    : await graphAll('me/adaccounts', { fields: 'id,name', limit: 100 }, 500);
  let best = null;
  for (const acc of accounts) {
    let camps = [];
    try { camps = await graphAll(`${acc.id}/campaigns`, { fields: 'id,name,objective,effective_status,created_time', limit: 100 }, 500); } catch { continue; }
    for (const c of camps) {
      const score = (/thru ?play/i.test(c.name) ? 4 : 0) + (c.objective === 'OUTCOME_ENGAGEMENT' ? 2 : 0) + (c.effective_status === 'ACTIVE' ? 1 : 0);
      if (score >= 4 && (!best || score > best.score || (score === best.score && c.created_time > best.created_time))) best = { ...c, score };
    }
  }
  if (!best) throw new MetaError('No encuentro la campaña ThruPlay con este token. Añade META_CAMPAIGN_ID en Vercel.', 404, 'NO_CAMPAIGN');
  return best.id;
}

async function mediaFromCampaign(campaignId) {
  const ads = await graph(`${campaignId}/ads`, { fields: 'creative{effective_instagram_media_id,instagram_permalink_url}', limit: 50 });
  for (const ad of ads.data || []) {
    const cr = ad.creative || {};
    if (cr.effective_instagram_media_id && (!cr.instagram_permalink_url || cr.instagram_permalink_url.includes(CONFIG.shortcode))) return cr.effective_instagram_media_id;
  }
  for (const ad of ads.data || []) if (ad.creative && ad.creative.effective_instagram_media_id) return ad.creative.effective_instagram_media_id;
  return '';
}

async function findInIgUser(ig) {
  let page = await graph(`${ig}/media`, { fields: 'id,shortcode,permalink', limit: 100 });
  for (let i = 0; i < 5; i++) {
    const hit = (page.data || []).find(m => m.shortcode === CONFIG.shortcode || (m.permalink || '').includes(CONFIG.shortcode));
    if (hit) return hit.id;
    if (!page.paging || !page.paging.next) break;
    page = await graph(page.paging.next);
  }
  return '';
}

// La cuenta de Instagram que publica el anuncio suele ser la misma del reel.
async function mediaFromAdActor(campaignId) {
  const ads = await graph(`${campaignId}/ads`, { fields: 'creative{instagram_user_id,effective_instagram_media_id,source_instagram_media_id}', limit: 25 });
  const seen = new Set();
  // Publicación original de la que se creó el anuncio.
  for (const ad of ads.data || []) { const src = ad.creative && ad.creative.source_instagram_media_id; if (src) return src; }
  for (const ad of ads.data || []) {
    const cr = ad.creative || {};
    let ig = cr.instagram_user_id;
    if (!ig && cr.effective_instagram_media_id) ig = (await graph(cr.effective_instagram_media_id, { fields: 'owner' }).catch(() => ({}))).owner?.id;
    if (!ig || seen.has(ig)) continue;
    seen.add(ig);
    const id = await findInIgUser(ig).catch(() => '');
    if (id) return id;
  }
  return '';
}

async function mediaFromPages() {
  const pages = await graphAll('me/accounts', { fields: 'instagram_business_account', limit: 100 }, 500);
  for (const p of pages) {
    const ig = p.instagram_business_account && p.instagram_business_account.id;
    if (!ig) continue;
    let page = await graph(`${ig}/media`, { fields: 'id,shortcode,permalink', limit: 100 });
    for (let i = 0; i < 5; i++) {
      const hit = (page.data || []).find(m => m.shortcode === CONFIG.shortcode || (m.permalink || '').includes(CONFIG.shortcode));
      if (hit) return hit.id;
      if (!page.paging || !page.paging.next) break;
      page = await graph(page.paging.next);
    }
  }
  return '';
}

export async function resolveIds({ needCampaign = true } = {}) {
  if (Date.now() - cache.at < (cache.organicId ? 6 * 3600e3 : 10 * 60e3) && cache.mediaId && (cache.campaignId || !needCampaign)) return cache;
  let campaignId = '';
  try { campaignId = await findCampaign(); } catch (e) { if (needCampaign || e.code === 'NO_TOKEN') throw e; }
  // El anuncio puede usar una publicación propia (distinta del reel orgánico): se leen las dos.
  const adMediaId = campaignId ? await mediaFromCampaign(campaignId).catch(() => '') : '';
  const organicId = CONFIG.mediaId || (campaignId ? await mediaFromAdActor(campaignId).catch(() => '') : '') || await mediaFromPages().catch(() => '');
  const mediaIds = [...new Set([adMediaId, organicId].filter(Boolean))];
  if (!mediaIds.length) throw new MetaError('No encuentro el reel con este token. Añade IG_MEDIA_ID en Vercel o asigna la cuenta de Instagram al usuario del sistema.', 404, 'NO_MEDIA');
  cache = { at: Date.now(), campaignId, mediaId: mediaIds[0], mediaIds, adMediaId, organicId };
  return cache;
}

export function send(res, status, body, maxAge = 60) {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', status === 200 ? `public, s-maxage=${maxAge}, stale-while-revalidate=600` : 'no-store');
  res.statusCode = status;
  res.end(JSON.stringify(body));
}

export function checkKey(req, res) {
  const key = process.env.PANEL_KEY;
  if (!key) return true;
  const got = new URL(req.url, 'http://x').searchParams.get('k');
  if (got === key) return true;
  send(res, 401, { error: 'Enlace no válido' });
  return false;
}

export function fail(res, e) {
  send(res, e.status || 500, { error: e.message || 'Error', code: e.code || null });
}
