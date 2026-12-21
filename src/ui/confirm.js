// ui/confirm.js (Builder P). "Which one is it?" picker (research/04-ux-audit.md, Screen A).
// confirmCandidates(candidates, {clues, photo, signal}) -> Promise<candidate|null>
//   resolves the chosen catalogue entry, null for "None of these", rejects LoupeError('aborted') on Retake/Escape/abort.
// Plain semantic markup with simple class names: the designer restyles it later.
import { esc, LoupeError } from '../lib/util.js';

function cfDots(score) {
  const n = Math.max(1, Math.min(5, Math.round((score ?? 0) * 5)));
  return '●'.repeat(n) + '○'.repeat(5 - n);
}

function cfYears(c) {
  if (c.min_year == null) return '';
  return c.max_year != null && c.max_year !== c.min_year ? `${c.min_year}–${c.max_year}` : String(c.min_year);
}

export function confirmCandidates(candidates, { clues = {}, photo = null, signal = null, hidden = false } = {}) {
  return new Promise((resolve, reject) => {
    const list = (candidates || []).slice(0, 8);
    const prevFocus = document.activeElement;
    const photoUrl = photo instanceof Blob ? URL.createObjectURL(photo) : null;
    const read = [hidden ? '' : clues.denomination, clues.country, clues.year].filter(Boolean).join(' · ');
    const pre = !hidden && list.length && list[0].score >= 0.9 && (list[1]?.score ?? 0) <= 0.5 ? 0 : -1;
    const close2 = list.length > 1 && Math.abs((list[0].score ?? 0) - (list[1].score ?? 0)) <= 0.1;

    const root = document.createElement('div');
    root.className = 'confirm';
    root.setAttribute('role', 'dialog');
    root.setAttribute('aria-modal', 'true');
    root.setAttribute('aria-labelledby', 'cf-title');
    root.innerHTML = `<div class="confirm-card">
      <header class="confirm-bar">
        <button type="button" class="btn ghost" data-cf="retake">‹ Retake</button>
        <h2 id="cf-title">Which one is it?</h2>
      </header>
      <div class="confirm-photo">
        ${photoUrl ? `<img src="${photoUrl}" alt="Your photo">` : ''}
        <p><b>Your photo</b>${read ? `<small>We read: ${esc(read)}</small>` : ''}</p>
      </div>
      <p class="confirm-lbl" id="cf-lbl">Closest catalogue matches</p>
      <div class="confirm-list" role="radiogroup" aria-labelledby="cf-lbl">
        ${list.map((c, i) => `<label class="confirm-row">
          <input type="radio" name="cf-pick" value="${i}" ${i === pre ? 'checked' : ''}>
          <span class="confirm-imgs">
            ${c.obverse_thumbnail ? `<img src="${esc(c.obverse_thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
            ${c.reverse_thumbnail ? `<img src="${esc(c.reverse_thumbnail)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : ''}
          </span>
          <span class="confirm-text">
            <b>${esc(c.title)}${c.issuer ? `, ${esc(c.issuer)}` : ''}</b>
            <small>${esc([cfYears(c), c.object_type].filter(Boolean).join(' · '))}</small>
            <small class="confirm-match"><span aria-hidden="true">${cfDots(c.score)}</span> ${esc(c.match || '')}${i === pre ? ' · Looks like this one' : ''}</small>
            <small class="confirm-credit">Image: Numista · <a href="${esc(c.url)}" target="_blank" rel="noopener">catalogue entry</a></small>
          </span>
        </label>`).join('')}
      </div>
      ${hidden ? '<p class="confirm-tip">The value is not printed on this side, so check the size and colour, or add a photo of the other side.</p>' : ''}
      ${close2 && !hidden ? '<p class="confirm-tip">Tip: two matches are close. A photo of the other side makes it surer.</p>' : ''}
      <footer class="confirm-foot">
        <button type="button" class="btn ghost" data-cf="none">None of these</button>
        <button type="button" class="btn pri" data-cf="ok" ${pre < 0 ? 'disabled' : ''}>Confirm</button>
      </footer>
      <p class="disc">Catalogue data and images: Numista. Prices are looked up only after you confirm.</p>
    </div>`;
    document.body.appendChild(root);

    const okBtn = root.querySelector('[data-cf=ok]');
    const done = (fn, v) => {
      signal?.removeEventListener?.('abort', onAbort);
      document.removeEventListener('keydown', onKey, true);
      root.remove();
      if (photoUrl) URL.revokeObjectURL(photoUrl);
      try { prevFocus?.focus?.(); } catch {}
      fn(v);
    };
    const onAbort = () => done(reject, new LoupeError('aborted'));
    const onKey = (e) => { if (e.key === 'Escape') { e.preventDefault(); onAbort(); } };
    signal?.addEventListener?.('abort', onAbort, { once: true });
    document.addEventListener('keydown', onKey, true);

    root.querySelectorAll('input[name=cf-pick]').forEach((r) => r.addEventListener('change', () => { okBtn.disabled = false; }));
    root.querySelector('[data-cf=retake]').addEventListener('click', onAbort);
    root.querySelector('[data-cf=none]').addEventListener('click', () => done(resolve, null));
    okBtn.addEventListener('click', () => {
      const v = root.querySelector('input[name=cf-pick]:checked')?.value;
      if (v == null) return;
      done(resolve, list[+v]);
    });
    (root.querySelector('input[name=cf-pick]:checked') || root.querySelector('input[name=cf-pick]') || okBtn).focus();
  });
}
