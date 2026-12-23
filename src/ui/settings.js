// ui/settings.js (Builder A). Engine picker, keys with Test, deal assumptions, market, theme, session stats (§4.6).
import { esc } from '../lib/util.js';
import { FEES } from '../lib/deal.js';
import { loadSettings, saveSettings, loadKeys, saveKeys, forgetKeys } from '../lib/settings.js';
import { sessionStats } from '../lib/stats.js';
import { MODELS, engineStatus, engineLimits, availableEngines, createGeminiEngine, createOpenrouterEngine } from '../engine/index.js';
import { uiIcon, uiDay } from './hud.js';

/** Shown in Settings so a cached old build can be spotted (audit P0-4). Keep in step with index.html meta. */
export const LOUPE_VERSION = '2.7.0';

const SET_CURRENCIES = ['USD', 'EUR', 'GBP', 'CHF', 'CAD', 'AUD', 'JPY', 'AED', 'MAD'];
const SET_MARKETS = [['Global', 'Global'], ['Europe', 'Europe'], ['US', 'United States'], ['UK', 'United Kingdom'], ['Middle East', 'Middle East'], ['Asia', 'Asia']];
const SET_ENGINE_INFO = {
  precise: { label: 'Precise (catalogue)', sub: 'Real catalogue entries and prices (Numista), no key needed. You confirm the match.' },
  claude: { label: 'Claude', sub: 'Built into this Claude page. Photos go to Claude.' },
  demo: { label: 'Demo', sub: 'Sample results, no network, no key.' },
  gemini: { label: 'Gemini', sub: 'Your Google AI Studio key. Live Google Search prices.', keyUrl: 'https://aistudio.google.com/apikey', keyName: 'Gemini key' },
  openrouter: { label: 'OpenRouter', sub: 'Your OpenRouter key. Free vision models.', keyUrl: 'https://openrouter.ai/keys', keyName: 'OpenRouter key' },
};

function setModels(id) {
  const m = typeof MODELS === 'undefined' ? null : MODELS?.[id];
  const list = Array.isArray(m) ? m : (m && typeof m === 'object' ? (m.list || m.options || Object.values(m)) : []);
  return list.map((x) => (typeof x === 'string' ? { id: x, label: x } : { id: x.id || x.model || x.value, label: x.label || x.name || x.id }))
    .filter((x) => x.id);
}

async function setStatus(id) {
  try { return (await (typeof engineStatus === 'function' ? engineStatus(id) : null)) || { ready: id === 'demo' }; } catch { return { ready: false }; }
}

function setEngineCreator(id) {
  if (id === 'gemini' && typeof createGeminiEngine === 'function') return createGeminiEngine;
  if (id === 'openrouter' && typeof createOpenrouterEngine === 'function') return createOpenrouterEngine;
  return null;
}

function setSecs(ms) { return ms == null ? '—' : (ms / 1000).toFixed(1) + ' s'; }

/** renderSettings(rootEl, {onChange(settings), currentEngine}) */
export function renderSettings(rootEl, { onChange = () => {}, currentEngine = null } = {}) {
  const s = loadSettings();
  const keys = loadKeys();
  const artifact = TARGET === 'artifact';
  const engines = availableEngines();
  const chosen = engines.includes(s.engine) ? s.engine : (engines.includes(currentEngine) ? currentEngine : engines[0]);
  const st = sessionStats();
  const plat = FEES.platforms;

  rootEl.innerHTML = `<div class="page-in">
    <div class="pagebar"><a class="btn ghost backbtn" href="#camera">${uiIcon('chevron-left')}Camera</a></div>
    <h1 class="page-h1">Settings</h1>

    <section class="set-sec" aria-labelledby="st-eng"><h2 id="st-eng">Engine</h2>
      <fieldset class="radios"><legend class="vh">Which engine reads your photos</legend>
      ${engines.map((id) => `<label><input type="radio" name="engine" value="${id}" ${id === chosen ? 'checked' : ''}>
        <span class="rl"><b>${esc(SET_ENGINE_INFO[id]?.label || id)}</b><small>${esc(SET_ENGINE_INFO[id]?.sub || '')}</small></span>
        <span class="st muted" data-status="${id}"></span></label>`).join('')}
      </fieldset>
      ${artifact ? '<p class="muted" style="margin-top:8px">Inside Claude, scans use Claude, with no key. Open the GitHub Pages version to use your own Gemini or OpenRouter key.</p>' : ''}
      <div data-keybox></div>
    </section>

    <section class="set-sec" aria-labelledby="st-deal"><h2 id="st-deal">Deal assumptions</h2>
      <div class="grid2 wide">
        <div class="field"><label for="st-plat">Sell on</label><select id="st-plat">${Object.entries(plat).map(([k, v]) => `<option value="${k}" ${s.deal.platform === k ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
        <div class="field"><label for="st-fee">Seller fee %</label><input id="st-fee" inputmode="decimal" placeholder="Auto by category" value="${s.deal.fee_pct ?? ''}"></div>
        <div class="field"><label for="st-ship">Shipping (${esc(s.currency)})</label><input id="st-ship" inputmode="decimal" value="${s.deal.shipping ?? 8}"></div>
        <div class="field"><label for="st-roi">Target return %</label><input id="st-roi" inputmode="decimal" value="${Math.round((s.deal.roi ?? 0.5) * 100)}"></div>
      </div>
      <details class="fold"><summary><h3>How fees are counted</h3>${uiIcon('chevron-down')}</summary><div class="fold-in"><p class="muted">Fees checked ${esc(uiDay(FEES.checked))}: eBay 15 % on watches up to $1,000 (then 6.5 %), 13.25 % on coins and notes, plus a $0.30–0.40 order fee. Chrono24 6.5 %, Catawiki 12.5 %. Pay up to = what you'd net after fees and shipping, divided by (1 + target return).</p></div></details>
    </section>

    <section class="set-sec" aria-labelledby="st-mkt"><h2 id="st-mkt">Market</h2>
      <div class="grid2">
        <div class="field"><label for="st-cur">Show prices in</label><select id="st-cur">${SET_CURRENCIES.map((c) => `<option ${s.currency === c ? 'selected' : ''}>${c}</option>`).join('')}</select></div>
        <div class="field"><label for="st-mk">Market</label><select id="st-mk">${SET_MARKETS.map(([v, l]) => `<option value="${esc(v)}" ${s.market === v ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>
      </div>
      <div class="field" style="margin-top:16px"><span class="lbl" id="st-th">Theme</span>
        <div class="segl" role="group" aria-labelledby="st-th">${['auto', 'light', 'dark'].map((t) => `<button type="button" data-theme="${t}" aria-pressed="${s.theme === t}">${t[0].toUpperCase() + t.slice(1)}</button>`).join('')}</div>
        <p class="muted">Light also makes the result easier to read in bright sun. The camera stays dark.</p></div>
    </section>

    <section class="set-sec" aria-labelledby="st-ses"><h2 id="st-ses">This session</h2>
      ${st.scans ? `<div class="stats">
        <div><small>Scans</small><b>${st.scans}</b></div>
        <div><small>First answer (median)</small><b>${setSecs(st.first_ms)}</b></div>
        <div><small>Verdict (median)</small><b>${setSecs(st.verdict_ms)}</b></div>
        <div><small>With an asking price</small><b>${st.priced_pct ?? 0} %</b></div>
      </div>
      <p class="muted" style="margin-top:10px">${st.counts.BUY} buy, ${st.counts.NEGOTIATE} negotiate, ${st.counts.PASS} pass, ${st.counts.CANT_TELL} can't tell</p>`
      : '<p class="muted">No scans yet in this session. Timings and verdict counts show here after your first scan.</p>'}
      <p class="muted" style="margin-top:8px">Counted on this device only. Nothing is tracked.</p>
    </section>

    <section class="set-sec"><h2>About the estimates</h2>
      <p class="muted">Loupe reads photos with the engine you pick. The Precise engine prices coins and banknotes from the Numista catalogue, only after you confirm the match. AI engines estimate resale from public listings when they can search, or from the model's own knowledge when they can't (marked "Model estimate"). It is not a certified appraisal: authenticate anything valuable with a specialist before buying or selling.</p>
    </section>
    <p class="version" data-version>Loupe ${esc(LOUPE_VERSION)}, ${artifact ? 'inside Claude' : 'GitHub Pages'}, engine: ${esc(SET_ENGINE_INFO[currentEngine]?.label || currentEngine || '—')}</p>
  </div>`;

  const $ = (sel) => rootEl.querySelector(sel);
  const save = () => { saveSettings(s); onChange(loadSettings()); };

  // engine statuses
  engines.forEach(async (id) => {
    const el = rootEl.querySelector(`[data-status="${id}"]`);
    if (!el) return;
    const r = await setStatus(id);
    el.textContent = r.ready ? 'Ready' : (id === 'gemini' || id === 'openrouter' ? (keys[id] ? '' : 'Needs a key') : '');
    el.style.color = r.ready ? 'var(--ok-t)' : '';
  });

  function keyBox(id) {
    const box = $('[data-keybox]');
    const info = SET_ENGINE_INFO[id];
    if (!info?.keyName) {
      box.innerHTML = artifact ? '' : `<p class="muted" style="margin-top:12px">${id === 'demo' ? 'Demo uses three sample pieces and a photo of six watches with scripted results, so you can see every screen without a key.' : ''}</p>
        ${Object.keys(loadKeys()).length ? `<button type="button" class="btn" data-forget style="margin-top:12px">${uiIcon('trash')}Forget keys</button>` : ''}`;
      wireForget();
      return;
    }
    const models = setModels(id);
    const k = loadKeys()[id] || '';
    box.innerHTML = `
      <div class="field" style="margin-top:16px"><label for="st-key">${esc(info.keyName)}</label>
        <div class="keyrow"><input id="st-key" class="input" type="password" autocomplete="off" spellcheck="false" value="${esc(k)}" placeholder="Paste your key">
        <button type="button" class="btn" data-test>Test key</button></div>
        <p class="testline" data-testline aria-live="polite"></p>
        <p class="muted"><a href="${info.keyUrl}" target="_blank" rel="noopener">Get a free key ${uiIcon('external')}</a></p></div>
      ${models.length ? `<div class="field" style="margin-top:12px"><label for="st-model">Model</label><select id="st-model"><option value="">Recommended</option>${models.map((m) => `<option value="${esc(m.id)}" ${s.model?.[id] === m.id ? 'selected' : ''}>${esc(m.label)}</option>`).join('')}</select></div>` : ''}
      ${id === 'openrouter' ? `<label class="toggle" style="margin-top:8px"><span><b>Live prices (paid)</b><small>Adds web search. Uses OpenRouter credits.</small></span><input type="checkbox" id="st-live" ${s.live ? 'checked' : ''}></label>
        <p class="muted" data-left></p>` : ''}
      <button type="button" class="btn" data-forget style="margin-top:12px">${uiIcon('trash')}Forget keys</button>
      <p class="muted" style="margin-top:8px">${uiIcon('key')} Stays in this browser only. Anyone using this device can read it.</p>`;
    const input = $('#st-key');
    const line = $('[data-testline]');
    input.addEventListener('change', () => { saveKeys({ [id]: input.value }); onChange(loadSettings()); refreshStatus(id); });
    $('[data-test]').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      if (!input.value.trim()) { line.className = 'testline bad'; line.textContent = 'Paste a key first.'; input.focus(); return; }
      saveKeys({ [id]: input.value });
      line.className = 'testline wait'; line.textContent = 'Testing…'; btn.disabled = true;
      try {
        const mk = setEngineCreator(id);
        if (!mk) throw new Error('This engine is not available in this build.');
        const r = await mk(loadSettings()).test();
        if (r?.ok) { line.className = 'testline ok'; line.innerHTML = `${uiIcon('check', 'b')}Key works${r.model ? ' · ' + esc(r.model) : ''}`; }
        else { line.className = 'testline bad'; line.innerHTML = `${uiIcon('x', 'b')}${esc(typeof r?.error === 'string' && r.error ? r.error : 'Key rejected. Check it and test again.')}`; }
      } catch (err) {
        line.className = 'testline bad';
        line.innerHTML = `${uiIcon('x', 'b')}${esc(err?.code === 'bad_key' ? 'Key rejected. Check it and test again.' : err?.code === 'network' || err?.code === 'cors' ? "Couldn't reach the engine. Check your connection." : (err?.message || 'Test failed. Try again.'))}`;
      } finally { btn.disabled = false; onChange(loadSettings()); refreshStatus(id); }
    });
    const ms = $('#st-model');
    if (ms) ms.addEventListener('change', () => { s.model = { ...s.model, [id]: ms.value || null }; save(); });
    const lv = $('#st-live');
    if (lv) lv.addEventListener('change', () => { s.live = lv.checked; save(); });
    wireForget();
    if (id === 'openrouter' && loadKeys().openrouter) Promise.resolve(engineLimits('openrouter')).then((r) => {
      const el = $('[data-left]');
      const left = r?.remaining ?? r?.limits?.remaining;
      if (el && left != null) el.textContent = `Free requests left today: ${left}`;
    }).catch(() => {});
  }

  function wireForget() {
    const f = $('[data-forget]');
    if (!f) return;
    f.addEventListener('click', () => {
      forgetKeys();
      document.dispatchEvent(new CustomEvent('loupe:toast', { detail: { text: 'Keys removed from this browser' } }));
      onChange(loadSettings());
      keyBox(currentId());
      engines.forEach(refreshStatus);
    });
  }

  async function refreshStatus(id) {
    const el = rootEl.querySelector(`[data-status="${id}"]`);
    if (!el) return;
    const r = await setStatus(id);
    const has = !!loadKeys()[id];
    el.textContent = r.ready ? 'Ready' : ((id === 'gemini' || id === 'openrouter') && !has ? 'Needs a key' : '');
    el.style.color = r.ready ? 'var(--ok-t)' : '';
  }

  const currentId = () => rootEl.querySelector('input[name=engine]:checked')?.value || 'demo';
  rootEl.querySelectorAll('input[name=engine]').forEach((r) => r.addEventListener('change', () => {
    s.engine = r.value; save(); keyBox(r.value);
  }));
  keyBox(chosen);

  // deal
  const num = (v) => { const n = parseFloat(String(v).replace(',', '.')); return Number.isFinite(n) ? n : null; };
  $('#st-plat').addEventListener('change', (e) => { s.deal.platform = e.target.value; save(); });
  $('#st-fee').addEventListener('change', (e) => { s.deal.fee_pct = num(e.target.value); save(); });
  $('#st-ship').addEventListener('change', (e) => { s.deal.shipping = num(e.target.value) ?? 8; e.target.value = s.deal.shipping; save(); });
  $('#st-roi').addEventListener('change', (e) => { const n = num(e.target.value); s.deal.roi = n == null ? 0.5 : n / 100; e.target.value = Math.round(s.deal.roi * 100); save(); });
  // market
  $('#st-cur').addEventListener('change', (e) => { s.currency = e.target.value; save(); });
  $('#st-mk').addEventListener('change', (e) => { s.market = e.target.value; save(); });
  rootEl.querySelectorAll('[data-theme]').forEach((b) => b.addEventListener('click', () => {
    s.theme = b.dataset.theme; save();
    rootEl.querySelectorAll('[data-theme]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  }));
}
