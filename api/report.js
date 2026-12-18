// Métricas de la campaña (Meta Ads) y del reel (Instagram). Cache 5 min en el CDN de Vercel.
import { graph, graphAll, resolveIds, send, fail, checkKey, CONFIG } from './_lib/meta.js';

const num = v => (v === undefined || v === null || v === '' ? null : Number(v));
const act = (list, type) => {
  if (!Array.isArray(list)) return null;
  const hit = type ? list.find(a => a.action_type === type) : list[0];
  return hit ? Number(hit.value) : null;
};

const INSIGHT_FIELDS = [
  'spend', 'impressions', 'reach', 'frequency', 'cpm', 'actions',
  'video_play_actions', 'video_thruplay_watched_actions', 'cost_per_thruplay',
  'video_p25_watched_actions', 'video_p50_watched_actions', 'video_p75_watched_actions',
  'video_p100_watched_actions', 'video_avg_time_watched_actions',
].join(',');

export default async function handler(req, res) {
  if (!checkKey(req, res)) return;
  try {
    const { campaignId, mediaId, mediaIds, adMediaId, organicId } = await resolveIds();

    const [camp, adsets, total, daily, media, mediaIns] = await Promise.all([
      graph(campaignId, { fields: 'name,effective_status,objective,daily_budget,lifetime_budget,start_time,stop_time,account_id' }),
      graphAll(`${campaignId}/adsets`, { fields: 'daily_budget,lifetime_budget,effective_status', limit: 50 }, 200).catch(() => []),
      graph(`${campaignId}/insights`, { fields: INSIGHT_FIELDS, date_preset: 'maximum' }),
      graphAll(`${campaignId}/insights`, { fields: 'spend,video_thruplay_watched_actions,impressions', date_preset: 'maximum', time_increment: 1, limit: 100 }, 400),
      Promise.all(mediaIds.map(id => graph(id, { fields: 'like_count,comments_count,permalink,timestamp,thumbnail_url,media_url' }).catch(() => ({})))).then(ms => {
        const m = { ...(ms.find((x, i) => mediaIds[i] === organicId) || ms[0]) };
        m.media_url = m.media_url || (ms.find(x => x.media_url) || {}).media_url;
        m.thumbnail_url = m.thumbnail_url || (ms.find(x => x.thumbnail_url) || {}).thumbnail_url;
        m.like_count = ms.reduce((a, x) => a + (x.like_count || 0), 0);
        m.comments_count = ms.reduce((a, x) => a + (x.comments_count || 0), 0);
        return m;
      }),
      // Compartidos, guardados y vistas necesitan el permiso instagram_manage_insights; si falta, se muestran con "—".
      graph(`${organicId || mediaId}/insights`, { metric: 'views,reach,saved,shares,total_interactions' }).catch(() => ({ data: [] })),
    ]);

    const acct = await graph(`act_${camp.account_id}`, { fields: 'currency' }).catch(() => ({}));
    const t = (total.data && total.data[0]) || {};
    const ins = {};
    for (const m of mediaIns.data || []) ins[m.name] = m.values && m.values[0] ? Number(m.values[0].value) : (m.total_value ? Number(m.total_value.value) : null);

    const activeAdsets = adsets.filter(a => a.effective_status === 'ACTIVE');
    const dailyBudgetCents = num(camp.daily_budget) ?? (activeAdsets.length ? activeAdsets.reduce((s, a) => s + (Number(a.daily_budget) || 0), 0) : null);
    const lifetimeBudgetCents = num(camp.lifetime_budget) ?? (adsets.some(a => a.lifetime_budget > 0) ? adsets.reduce((s, a) => s + (Number(a.lifetime_budget) || 0), 0) : null);

    const body = {
      updatedAt: new Date().toISOString(),
      keyword: CONFIG.keyword.toUpperCase(),
      campaign: {
        name: camp.name,
        status: camp.effective_status,
        objective: camp.objective,
        currency: acct.currency || 'EUR',
        startTime: camp.start_time || null,
        stopTime: camp.stop_time || null,
        dailyBudget: dailyBudgetCents ? dailyBudgetCents / 100 : null,
        lifetimeBudget: lifetimeBudgetCents ? lifetimeBudgetCents / 100 : null,
      },
      totals: {
        spend: num(t.spend) ?? 0,
        impressions: num(t.impressions) ?? 0,
        reach: num(t.reach) ?? 0,
        frequency: num(t.frequency),
        cpm: num(t.cpm),
        plays: act(t.video_play_actions),
        views3s: act(t.actions, 'video_view'),
        thruplays: act(t.video_thruplay_watched_actions) ?? 0,
        adComments: act(t.actions, 'comment') ?? 0,
        adLikes: act(t.actions, 'post_reaction') ?? act(t.actions, 'like') ?? 0,
        adSaves: act(t.actions, 'onsite_conversion.post_save') ?? 0,
        adShares: act(t.actions, 'post') ?? 0,
        costPerThruplay: act(t.cost_per_thruplay),
        p25: act(t.video_p25_watched_actions),
        p50: act(t.video_p50_watched_actions),
        p75: act(t.video_p75_watched_actions),
        p100: act(t.video_p100_watched_actions),
        avgWatchSeconds: act(t.video_avg_time_watched_actions),
      },
      daily: daily.map(d => ({
        date: d.date_start,
        spend: num(d.spend) ?? 0,
        thruplays: act(d.video_thruplay_watched_actions) ?? 0,
        impressions: num(d.impressions) ?? 0,
      })),
      reel: {
        videoUrl: media.media_url || null,
        thumbnail: media.thumbnail_url || null,
        permalink: `https://www.instagram.com/reel/${CONFIG.shortcode}/`,
        shortcode: CONFIG.shortcode,
        // Cifras del reel justo antes de lanzar la campaña (si se conocen), para calcular lo nuevo.
        baseline: {
          likes: Number(process.env.BASE_LIKES || 85),
          saved: Number(process.env.BASE_SAVED || 125),
          views: process.env.BASE_VIEWS ? Number(process.env.BASE_VIEWS) : null,
        },
        sources: { ad: !!adMediaId, organic: !!organicId && organicId !== adMediaId },
        timestamp: media.timestamp || null,
        likes: num(media.like_count),
        comments: num(media.comments_count),
        views: ins.views ?? null,
        reach: ins.reach ?? null,
        saved: ins.saved ?? null,
        shares: ins.shares ?? null,
      },
    };
    send(res, 200, body, 120);
  } catch (e) {
    fail(res, e);
  }
}
