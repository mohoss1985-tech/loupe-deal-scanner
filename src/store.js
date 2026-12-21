// store.js (Builder A). Collection storage: Claude artifact db when available, localStorage otherwise.
// Rows are Appraisal objects plus {thumb (data URL), deal}. Legacy v1 rows ('loupe-items-v1') are migrated once.

const STORE_KEY = 'loupe.collection.v2';
const STORE_V1_KEY = 'loupe-items-v1';

function storeId() {
  try { return crypto.randomUUID(); } catch { return 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8); }
}

function storeReadLocal() {
  let rows = [];
  try { rows = JSON.parse(localStorage.getItem(STORE_KEY) || '[]'); } catch { rows = []; }
  if (!Array.isArray(rows)) rows = [];
  // one-time v1 migration (v1 used `cur` and asset ids in `img`)
  try {
    const old = JSON.parse(localStorage.getItem(STORE_V1_KEY) || 'null');
    if (Array.isArray(old) && old.length && !localStorage.getItem(STORE_KEY + '.migrated')) {
      for (const o of old) rows.push(storeFromV1(o));
      localStorage.setItem(STORE_KEY + '.migrated', '1');
      localStorage.setItem(STORE_KEY, JSON.stringify(rows));
    }
  } catch {}
  return rows;
}

function storeFromV1(o) {
  return { ...o, id: o.id || storeId(), currency: o.currency || o.cur || 'USD', at: o.at || Date.now(), checks: o.checks || [], deal: o.deal || null };
}

function storeSort(rows) {
  return rows.slice().sort((a, b) => (b.at || 0) - (a.at || 0));
}

function storeClean(a, thumbDataUrl) {
  // drop anything not JSON-friendly; keep every v1 field plus v2 additions
  const row = JSON.parse(JSON.stringify({ ...a }));
  delete row.saved;
  if (thumbDataUrl) row.thumb = thumbDataUrl;
  row.id = row.id || storeId();
  row.saved_at = row.saved_at || Date.now();
  row.at = row.at || Date.now();
  return row;
}

/** -> Promise<{list(), save(appraisal, thumbDataUrl), remove(id), total(currency), onChange(cb), mode}> */
export async function initStore() {
  let rows = storeReadLocal();
  let db = null, uid = null, mode = 'local';
  const subs = new Set();
  const emit = () => subs.forEach((cb) => { try { cb(storeSort(rows)); } catch {} });
  const writeLocal = () => { try { localStorage.setItem(STORE_KEY, JSON.stringify(rows)); return true; } catch { return false; } };

  const c = globalThis.claude;
  if (TARGET === 'artifact' && c?.use) {
    try {
      const [d, u] = await Promise.race([
        Promise.all([c.use('db'), c.use('user')]),
        new Promise((r) => setTimeout(() => r([null, null]), 4000)),
      ]);
      if (d && u) {
        uid = await u.id();
        db = d;
        mode = 'db';
        db.collection('data/users/' + uid + '/scans').orderBy('at', 'desc').onSnapshot(
          (sn) => { rows = sn.docs.map((x) => ({ ...x.data(), id: x.id })); emit(); },
          () => { mode = 'local'; db = null; rows = storeReadLocal(); emit(); },
        );
      }
    } catch { db = null; mode = 'local'; }
  }

  // other tabs on Pages
  if (mode === 'local') {
    addEventListener('storage', (e) => { if (e.key === STORE_KEY) { rows = storeReadLocal(); emit(); } });
  }

  return {
    get mode() { return mode; },
    list() { return storeSort(rows); },
    has(id) { return rows.some((r) => r.id === id); },
    async save(appraisal, thumbDataUrl) {
      const row = storeClean(appraisal, thumbDataUrl);
      if (db && uid) {
        await db.doc('data/users/' + uid + '/scans/' + row.id).set(row);
        if (!rows.some((r) => r.id === row.id)) { rows.push(row); emit(); }
      } else {
        rows = rows.filter((r) => r.id !== row.id);
        rows.push(row);
        if (!writeLocal()) {
          // storage full: retry without the thumbnail
          delete row.thumb;
          if (!writeLocal()) { rows = rows.filter((r) => r.id !== row.id); throw new Error('Storage is full'); }
        }
        emit();
      }
      return row;
    },
    async remove(id) {
      const row = rows.find((r) => r.id === id) || null;
      if (db && uid) {
        await db.doc('data/users/' + uid + '/scans/' + id).delete();
        rows = rows.filter((r) => r.id !== id);
        emit();
      } else {
        rows = rows.filter((r) => r.id !== id);
        writeLocal();
        emit();
      }
      return row;
    },
    /** Sum of value_mid for rows in `currency`. */
    total(currency) {
      return rows.filter((r) => (r.currency || 'USD') === currency).reduce((s, r) => s + (+r.value_mid || 0), 0);
    },
    /** {currency: sum} for every currency in the collection. */
    totals() {
      const t = {};
      for (const r of rows) { const k = r.currency || 'USD'; t[k] = (t[k] || 0) + (+r.value_mid || 0); }
      return t;
    },
    onChange(cb) { subs.add(cb); return () => subs.delete(cb); },
  };
}
