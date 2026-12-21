// lib/settings.js (Builder B). Preferences in 'loupe.settings.v1', keys in 'loupe.keys.v1'
// so "Forget keys" never wipes preferences. Keys stay in this browser only.

const ST_SETTINGS_KEY = 'loupe.settings.v1';
const ST_KEYS_KEY = 'loupe.keys.v1';

export const SETTINGS_DEFAULTS = {
  engine: null, // null = auto (pickEngine decides)
  model: { gemini: null, openrouter: null }, // null = engine default
  live: false, // OpenRouter :online (paid)
  currency: 'USD',
  market: 'US',
  theme: 'auto',
  kind: 'watch',
  deal: { platform: 'ebay', fee_pct: null, shipping: 8, roi: 0.5 },
};

function stRead(k) {
  try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; }
}
function stWrite(k, v) {
  try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; }
}

export function loadSettings() {
  const s = stRead(ST_SETTINGS_KEY) || {};
  const d = SETTINGS_DEFAULTS;
  return {
    ...d,
    ...s,
    model: { ...d.model, ...(s.model || {}) },
    deal: { ...d.deal, ...(s.deal || {}) },
  };
}

export function saveSettings(s) {
  const clean = { ...(s || {}) };
  delete clean.keys; // never store keys with preferences
  delete clean.gemini;
  delete clean.openrouter;
  return stWrite(ST_SETTINGS_KEY, clean);
}

export function loadKeys() {
  const k = stRead(ST_KEYS_KEY) || {};
  const out = {};
  if (typeof k.gemini === 'string' && k.gemini.trim()) out.gemini = k.gemini.trim();
  if (typeof k.openrouter === 'string' && k.openrouter.trim()) out.openrouter = k.openrouter.trim();
  return out;
}

/** Merge-save: saveKeys({gemini:''}) removes that key. */
export function saveKeys(k) {
  const cur = loadKeys();
  for (const [name, v] of Object.entries(k || {})) {
    if (name !== 'gemini' && name !== 'openrouter') continue;
    if (typeof v === 'string' && v.trim()) cur[name] = v.trim();
    else delete cur[name];
  }
  return stWrite(ST_KEYS_KEY, cur);
}

export function forgetKeys() {
  try { localStorage.removeItem(ST_KEYS_KEY); } catch {}
}
