// Todos los comentarios del reel (paginados contra Meta, devueltos de una vez). Cache 60 s en el CDN.
import { graphAll, resolveIds, send, fail, checkKey, CONFIG } from './_lib/meta.js';

export default async function handler(req, res) {
  if (!checkKey(req, res)) return;
  try {
    const { mediaIds } = await resolveIds({ needCampaign: false });
    const lists = await Promise.all(mediaIds.map(id => graphAll(`${id}/comments`, {
      fields: 'id,text,timestamp,username,like_count,replies.limit(50){id}',
      limit: 50,
    }, 20000)));
    const seen = new Set();
    const raw = lists.flat().filter(c => !seen.has(c.id) && seen.add(c.id));
    const kw = CONFIG.keyword;
    const comments = raw.map(c => ({
      id: c.id,
      u: c.username || 'usuario',
      t: c.text || '',
      ts: c.timestamp,
      likes: c.like_count || 0,
      rep: c.replies && c.replies.data ? c.replies.data.length : 0,
      kw: (c.text || '').toLowerCase().includes(kw),
    })).sort((a, b) => (a.ts < b.ts ? 1 : -1));
    send(res, 200, {
      updatedAt: new Date().toISOString(),
      keyword: kw.toUpperCase(),
      total: comments.length,
      withKeyword: comments.filter(c => c.kw).length,
      comments,
    }, 60);
  } catch (e) {
    fail(res, e);
  }
}
