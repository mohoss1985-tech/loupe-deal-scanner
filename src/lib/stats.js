// lib/stats.js (Builder B). Local-only session metrics and feedback log. No tracking, nothing leaves the browser.

const STATS_SESSION_KEY = 'loupe.session.v1';
const STATS_FEEDBACK_KEY = 'loupe.feedback.v1';

function statsLoad() {
  try { return JSON.parse(sessionStorage.getItem(STATS_SESSION_KEY) || '[]'); } catch { return []; }
}

/** t_first / t_verdict in ms from Scan; verdict string or null; priced = ask was entered. */
export function recordScan({ t_first = null, t_verdict = null, verdict = null, priced = false } = {}) {
  const list = statsLoad();
  list.push({ t_first, t_verdict, verdict, priced: !!priced, at: Date.now() });
  try { sessionStorage.setItem(STATS_SESSION_KEY, JSON.stringify(list.slice(-200))); } catch {}
}

function statsMedian(a) {
  const v = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
  if (!v.length) return null;
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
}

/** -> {scans, first_ms, verdict_ms (medians), priced_pct, counts:{BUY,NEGOTIATE,PASS,CANT_TELL,none}} */
export function sessionStats() {
  const list = statsLoad();
  const counts = { BUY: 0, NEGOTIATE: 0, PASS: 0, CANT_TELL: 0, none: 0 };
  for (const s of list) counts[s.verdict in counts ? s.verdict : 'none']++;
  return {
    scans: list.length,
    first_ms: statsMedian(list.map((s) => s.t_first)),
    verdict_ms: statsMedian(list.map((s) => s.t_verdict)),
    priced_pct: list.length ? Math.round((100 * list.filter((s) => s.priced).length) / list.length) : null,
    counts,
  };
}

/** "Report wrong ID": keeps the last 100 notes in localStorage. */
export function logFeedback(id, note) {
  let list = [];
  try { list = JSON.parse(localStorage.getItem(STATS_FEEDBACK_KEY) || '[]'); } catch {}
  list.push({ id, note: String(note ?? '').slice(0, 500), at: Date.now() });
  try { localStorage.setItem(STATS_FEEDBACK_KEY, JSON.stringify(list.slice(-100))); } catch {}
  return list.length;
}
