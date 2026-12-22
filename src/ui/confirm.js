// ui/confirm.js (Builder P, designed in v2.1). "Which one is it?" picker (research/04-ux-audit.md, Screen A).
// confirmYear({options, zoom, confidence, suspect}) -> Promise<year|null> (v2.5, below).
// confirmCandidates(candidates, {clues, photo, signal, hidden, why, canFlip}) -> Promise<candidate|null|{flip:Blob}>
//   resolves the chosen catalogue entry, null for "None of these", {flip: photo} when the user photographs the other
//   side (v2.3: the main action while the value is not printed), rejects LoupeError('aborted') on Retake/Escape/abort.
//   The server already removed every entry that conflicts with a clue (metal, outline, year), so all rows can be it.
// Layout: a compare strip (your photo beside the selected catalogue pictures), a radiogroup of matches with
// 5-dot strength + word, a clear "None of these" row, and a sticky Confirm. Always on the dark camera glass.
import { esc, LoupeError } from '../lib/util.js';
import { uiIcon } from './hud.js';

function cfDots(score) {
  const n = Math.max(1, Math.min(5, Math.round((score ?? 0) * 5)));
  return `<span class="cf-dots" aria-hidden="true">${[0, 1, 2, 3, 4].map((i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`;
}

function cfYears(c) {
  if (c.min_year == null) return '';
  return c.max_year != null && c.max_year !== c.min_year ? `${c.min_year}–${c.max_year}` : String(c.min_year);
}

function cfImgs(c, size) {
  const im = (src, side) => src
    ? `<img src="${esc(src)}" alt="${side}" width="${size}" height="${size}" loading="lazy" referrerpolicy="no-referrer">`
    : `<span class="cf-noimg" aria-hidden="true">${uiIcon('image')}</span>`;
  return im(c.obverse_thumbnail, 'Obverse') + im(c.reverse_thumbnail, 'Reverse');
}

export function confirmCandidates(candidates, { clues = {}, photo = null, signal = null, hidden = false, why = '', canFlip = false } = {}) {
  return new Promise((resolve, reject) => {
    const list = (candidates || []).slice(0, 8);
    const prevFocus = document.activeElement;
    const photoUrl = photo instanceof Blob ? URL.createObjectURL(photo) : (typeof photo === 'string' ? photo : null);
    const read = [hidden ? '' : clues.denomination, clues.country, clues.year].filter(Boolean).join(', ');
    const flip = !!canFlip && hidden;
    const pre = !hidden && list.length && list[0].score >= 0.9 && (list[1]?.score ?? 0) <= 0.5 ? 0 : -1;
    const close2 = list.length > 1 && Math.abs((list[0].score ?? 0) - (list[1].score ?? 0)) <= 0.1;

    const root = document.createElement('div');
    root.className = 'confirm';
    root.innerHTML = `<div class="confirm-card" role="dialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-desc">
      <header class="confirm-bar">
        <button type="button" class="btn ghost cf-back" data-cf="retake">${uiIcon('chevron-left')}Retake</button>
        <h2 id="cf-title">Which one is it?</h2>
      </header>
      <div class="confirm-scroll">
        <p class="cf-desc" id="cf-desc">Pick the catalogue entry that matches your piece. Prices are looked up only after you confirm.</p>
        <div class="cf-compare" aria-live="polite">
          <figure class="cf-yours">
            ${photoUrl ? `<img src="${photoUrl}" alt="Your photo">` : `<span class="cf-noimg">${uiIcon('camera')}</span>`}
            <figcaption>Your photo${read ? `<small>We read: ${esc(read)}</small>` : ''}</figcaption>
          </figure>
          <figure class="cf-pick" data-pick>
            <div class="cf-pick-imgs" data-pick-imgs><span class="cf-empty">Pick a match below to compare</span></div>
            <figcaption data-pick-cap>Catalogue<small>Nothing picked yet</small></figcaption>
          </figure>
        </div>
        ${hidden ? `<p class="confirm-tip">${uiIcon('triangle-alert')}<span>The value isn't printed on this side${why ? ` (we see: ${esc(why)})` : ''}. ${flip ? `${list.length > 1 ? `It is one of these ${list.length}. ` : ''}Flip the coin and photograph the value side: Loupe combines both photos for the exact one.` : 'Compare the size and colour, or retake with the other side.'}</span></p>` : ''}
        ${close2 && !hidden ? `<p class="confirm-tip">${uiIcon('triangle-alert')}<span>Two matches are close. A photo of the other side makes it surer.</span></p>` : ''}
        <p class="confirm-lbl" id="cf-lbl">${hidden ? 'Possible catalogue entries' : 'Closest catalogue matches'}</p>
        <div class="confirm-list" role="radiogroup" aria-labelledby="cf-lbl">
          ${list.map((c, i) => `<label class="confirm-row">
            <input class="vh" type="radio" name="cf-pick" value="${i}" ${i === pre ? 'checked' : ''}>
            <span class="confirm-imgs">${cfImgs(c, 52)}</span>
            <span class="confirm-text">
              <b>${esc(c.title)}</b>
              <small>${esc([c.issuer, cfYears(c), c.object_type].filter(Boolean).join(', '))}</small>
              <span class="confirm-match">${cfDots(c.score)}<span>${esc(c.match || '')}${i === pre ? ', looks like this one' : ''}</span></span>
            </span>
            <span class="cf-radio" aria-hidden="true"></span>
          </label>`).join('')}
          <button type="button" class="confirm-none" data-cf="none">
            <span class="cf-none-i" aria-hidden="true">${uiIcon('x', 'b')}</span>
            <span><b>None of these</b><small>Show what the photo says, with no price</small></span>
          </button>
        </div>
        <p class="cf-credit">Catalogue data and pictures: <a href="https://en.numista.com/" target="_blank" rel="noopener">Numista</a> (CC BY-NC-SA).</p>
      </div>
      <footer class="confirm-foot${flip ? ' two' : ''}">
        ${flip ? `<button type="button" class="btn pri cf-flip" data-cf="flip">${uiIcon('camera')}Flip the coin</button>
        <input class="vh" type="file" accept="image/*" capture="environment" data-cf-file tabindex="-1" aria-hidden="true">` : ''}
        <button type="button" class="btn ${flip ? 'ghost' : 'pri'} cf-ok" data-cf="ok" ${pre < 0 ? 'disabled' : ''}>Confirm match</button>
      </footer>
    </div>`;
    document.body.appendChild(root);
    document.body.classList.add('has-dialog');

    const card = root.querySelector('.confirm-card');
    const okBtn = root.querySelector('[data-cf=ok]');
    const pickImgs = root.querySelector('[data-pick-imgs]');
    const pickCap = root.querySelector('[data-pick-cap]');
    const showPick = () => {
      const v = root.querySelector('input[name=cf-pick]:checked')?.value;
      if (v == null) return;
      const c = list[+v];
      pickImgs.innerHTML = cfImgs(c, 120);
      pickCap.innerHTML = `${esc(c.title)}<small>${esc([c.issuer, cfYears(c)].filter(Boolean).join(', '))} · <a href="${esc(c.url)}" target="_blank" rel="noopener">Numista entry</a></small>`;
      okBtn.disabled = false;
    };
    const done = (fn, v) => {
      signal?.removeEventListener?.('abort', onAbort);
      document.removeEventListener('keydown', onKey, true);
      root.remove();
      document.body.classList.remove('has-dialog');
      if (photoUrl && photo instanceof Blob) URL.revokeObjectURL(photoUrl);
      try { prevFocus?.focus?.(); } catch {}
      fn(v);
    };
    const onAbort = () => done(reject, new LoupeError('aborted'));
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); onAbort(); return; }
      if (e.key !== 'Tab') return;
      // keep Tab inside the dialog (the radiogroup is one tab stop: the checked radio, else the first)
      const radios = [...card.querySelectorAll('input[name=cf-pick]')];
      const radioStop = radios.find((x) => x.checked) || radios[0];
      const f = [...card.querySelectorAll('button:not([disabled]),a[href],input[name=cf-pick]')]
        .filter((el) => el.name !== 'cf-pick' || el === radioStop);
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    document.addEventListener('keydown', onKey, true);

    root.querySelectorAll('input[name=cf-pick]').forEach((r) => r.addEventListener('change', showPick));
    root.querySelector('[data-cf=retake]').addEventListener('click', onAbort);
    root.querySelector('[data-cf=none]').addEventListener('click', () => done(resolve, null));
    const fileIn = root.querySelector('[data-cf-file]');
    root.querySelector('[data-cf=flip]')?.addEventListener('click', () => fileIn?.click());
    fileIn?.addEventListener('change', () => { const f = fileIn.files?.[0]; if (f) done(resolve, { flip: f }); });
    okBtn.addEventListener('click', () => {
      const v = root.querySelector('input[name=cf-pick]:checked')?.value;
      if (v == null) return;
      done(resolve, list[+v]);
    });
    showPick();
    (root.querySelector('[data-cf=flip]') || root.querySelector('input[name=cf-pick]:checked') || root.querySelector('input[name=cf-pick]') || root.querySelector('[data-cf=none]')).focus();
  });
}

/**
 * v2.5 "Which year is it?" chips. The reader was not sure of the date (e.g. 2008 or 2003: a worn 8 looks like a 3).
 * confirmYear({options, zoom, read}) -> Promise<string|null>   year the user tapped, or null for "Not sure".
 * zoom: the close-up of the date (Blob) so the user can read it with their own eyes. Rejects LoupeError('aborted').
 */
export function confirmYear({ options = [], zoom = null, confidence = null, suspect = null, signal = null } = {}) {
  return new Promise((resolve, reject) => {
    const opts = options.filter((y) => /^\d{4}$/.test(y)).slice(0, 4);
    const prevFocus = document.activeElement;
    const zoomUrl = zoom instanceof Blob ? URL.createObjectURL(zoom) : null;
    const root = document.createElement('div');
    root.className = 'confirm';
    root.innerHTML = `<div class="confirm-card cf-year" role="dialog" aria-modal="true" aria-labelledby="cy-title" aria-describedby="cy-desc">
      <header class="confirm-bar">
        <button type="button" class="btn ghost cf-back" data-cy="retake">${uiIcon('chevron-left')}Retake</button>
        <h2 id="cy-title">Which year is it?</h2>
      </header>
      <div class="confirm-scroll">
        <p class="cf-desc" id="cy-desc">The date is hard to read${confidence != null ? ` (${Math.round(confidence * 100)} % sure)` : ''}: ${esc(opts.join(' or '))}? ${suspect === 'sets_only' ? ' The first reading is a year that was only struck for collector sets, not for circulation.' : ''} Look at the coin and tap the year stamped on it. The price depends on it, so Loupe won't guess.</p>
        ${zoomUrl ? `<figure class="cy-zoom"><img src="${zoomUrl}" alt="Close-up of the date on your coin"><figcaption>Close-up from your photo</figcaption></figure>` : ''}
        <div class="cy-chips" role="group" aria-label="Year">
          ${opts.map((y) => `<button type="button" class="btn cy-chip" data-year="${esc(y)}">${esc(y)}</button>`).join('')}
          <button type="button" class="btn ghost cy-chip" data-cy="other">Other</button>
        </div>
        <form class="cy-other" data-cy-form hidden>
          <label class="askbox"><span class="vh">Year on the coin</span><input name="year" inputmode="numeric" maxlength="4" pattern="\\d{4}" placeholder="Year on the coin" autocomplete="off"></label>
          <button class="btn pri" type="submit">Use this year</button>
        </form>
      </div>
      <footer class="confirm-foot">
        <button type="button" class="btn ghost" data-cy="unsure">Not sure, keep both</button>
      </footer>
    </div>`;
    document.body.appendChild(root);
    document.body.classList.add('has-dialog');
    const done = (fn, v) => {
      signal?.removeEventListener?.('abort', onAbort);
      document.removeEventListener('keydown', onKey, true);
      root.remove();
      document.body.classList.remove('has-dialog');
      if (zoomUrl) URL.revokeObjectURL(zoomUrl);
      try { prevFocus?.focus?.(); } catch {}
      fn(v);
    };
    const onAbort = () => done(reject, new LoupeError('aborted'));
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onAbort(); } };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    document.addEventListener('keydown', onKey, true);
    root.querySelector('[data-cy=retake]').addEventListener('click', onAbort);
    root.querySelector('[data-cy=unsure]').addEventListener('click', () => done(resolve, null));
    root.querySelectorAll('[data-year]').forEach((b) => b.addEventListener('click', () => done(resolve, b.dataset.year)));
    const form = root.querySelector('[data-cy-form]');
    root.querySelector('[data-cy=other]').addEventListener('click', () => { form.hidden = false; form.querySelector('input').focus(); });
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const y = String(form.querySelector('input').value || '').match(/^\s*(1[5-9]\d\d|20\d\d)\s*$/)?.[1];
      if (y) done(resolve, y); else form.querySelector('input').setAttribute('aria-invalid', 'true');
    });
    (root.querySelector('[data-year]') || root.querySelector('[data-cy=unsure]')).focus();
  });
}
