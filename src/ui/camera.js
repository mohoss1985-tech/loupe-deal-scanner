// ui/camera.js (Builder C). Live rear-camera viewfinder + file fallback. §8 signatures:
//   canLiveCamera() -> boolean
//   startCamera(videoEl, {onError}) -> Promise<{stop(), capture():Promise<Blob>, torch:{supported, set(on)}, switch()}>
//   fileFallback(inputEl, cb(blobs))
// The camera adds its own glass tools (torch, switch camera) top-right on the stage, live camera only and only when
// supported (torch: Android Chrome; switch: 2+ cameras). main.js needs no hook.

const CAM_MAX = 2560; // v2.5: keep the full frame; the coin and its date are cropped from it before reading
const CAM_FLIP_SVG = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 19H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2h5"/><path d="M13 5h7a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2h-5"/><circle cx="12" cy="12" r="3"/><path d="m18 22-3-3 3-3"/><path d="m6 2 3 3-3 3"/></svg>';
const CAM_TORCH_SVG = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M18 6c0 2-2 2-2 4v10a2 2 0 0 1-2 2h-4a2 2 0 0 1-2-2V10c0-2-2-2-2-4V2h12z"/><path d="M6 6h12"/><path d="M12 12v.01"/></svg>';

function camErr(name, message) {
  return Object.assign(new Error(message), { name });
}

/** True when a live getUserMedia viewfinder can run: Pages build, secure origin, camera API, not inside the Claude artifact runtime. */
export function canLiveCamera() {
  try {
    if (globalThis.TARGET === 'artifact') return false;
    if (typeof window !== 'undefined' && window.claude) return false;
    if (!globalThis.isSecureContext) return false;
    return !!(navigator.mediaDevices && typeof navigator.mediaDevices.getUserMedia === 'function');
  } catch { return false; }
}

async function camOpen(facing) {
  const md = navigator.mediaDevices;
  const want = { facingMode: { ideal: facing }, width: { ideal: 1920 }, height: { ideal: 1080 } };
  try {
    return await md.getUserMedia({ video: want, audio: false });
  } catch (err) {
    // Some desktop webcams reject the size hints: retry with any camera.
    if (err?.name === 'OverconstrainedError' || err?.name === 'ConstraintNotSatisfiedError') {
      return md.getUserMedia({ video: true, audio: false });
    }
    throw err;
  }
}

function camWaitReady(video) {
  if (video.readyState >= 2 && video.videoWidth) return Promise.resolve();
  return new Promise((res, rej) => {
    const t = setTimeout(() => { cleanup(); rej(camErr('NotReadableError', 'The camera did not start.')); }, 8000);
    const ok = () => { if (video.videoWidth) { cleanup(); res(); } };
    const cleanup = () => { clearTimeout(t); video.removeEventListener('loadeddata', ok); video.removeEventListener('loadedmetadata', ok); video.removeEventListener('playing', ok); };
    video.addEventListener('loadeddata', ok);
    video.addEventListener('loadedmetadata', ok);
    video.addEventListener('playing', ok);
  });
}

/** Starts the rear camera on videoEl. Rejects with the DOMException (NotAllowedError, NotFoundError, …) and also calls onError. */
export async function startCamera(videoEl, { onError } = {}) {
  if (!canLiveCamera()) {
    const e = camErr('NotSupportedError', 'Live camera is not available here.');
    onError?.(e);
    throw e;
  }
  let facing = 'environment';
  let stream = null;
  let stopped = false;
  let torchOn = false;
  let torchBtn = null;
  let flipBtn = null;
  let tools = null;
  const stage = videoEl.parentElement;

  const track = () => stream?.getVideoTracks?.()[0] || null;
  const killStream = () => {
    try { stream?.getTracks().forEach((t) => { t.onended = null; t.stop(); }); } catch {}
    stream = null;
  };
  const torchSupported = () => {
    try { return !!track()?.getCapabilities?.().torch; } catch { return false; }
  };

  const torch = {
    supported: false,
    async set(on) {
      const t = track();
      if (!t || !torch.supported) return false;
      try {
        await t.applyConstraints({ advanced: [{ torch: !!on }] });
        torchOn = !!on;
      } catch { torchOn = false; }
      if (torchBtn) {
        torchBtn.setAttribute('aria-pressed', String(torchOn));
        torchBtn.setAttribute('aria-label', torchOn ? 'Torch on' : 'Torch off');
      }
      return torchOn;
    },
  };

  const toolbox = () => {
    if (!tools && stage) {
      tools = document.createElement('div');
      tools.className = 'cam-tools';
      tools.setAttribute('role', 'group');
      tools.setAttribute('aria-label', 'Camera tools');
      stage.appendChild(tools);
    }
    return tools;
  };
  const syncTools = async () => {
    torch.supported = torchSupported();
    if (torch.supported && !torchBtn && toolbox()) {
      torchBtn = document.createElement('button');
      torchBtn.type = 'button';
      torchBtn.className = 'glassbtn cam-torch';
      torchBtn.innerHTML = CAM_TORCH_SVG;
      torchBtn.setAttribute('aria-pressed', 'false');
      torchBtn.setAttribute('aria-label', 'Torch off');
      torchBtn.addEventListener('click', () => torch.set(!torchOn));
      tools.prepend(torchBtn);
    } else if (!torch.supported && torchBtn) {
      torchBtn.remove();
      torchBtn = null;
    }
    let cams = 0;
    try { cams = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'videoinput').length; } catch {}
    if (stopped) return;
    if (cams > 1 && !flipBtn && toolbox()) {
      flipBtn = document.createElement('button');
      flipBtn.type = 'button';
      flipBtn.className = 'glassbtn cam-flip';
      flipBtn.innerHTML = CAM_FLIP_SVG;
      flipBtn.setAttribute('aria-label', 'Switch camera');
      flipBtn.addEventListener('click', () => { flipBtn.disabled = true; handle.switch().catch(() => {}).finally(() => { if (flipBtn) flipBtn.disabled = false; }); });
      tools.appendChild(flipBtn);
    }
  };
  const dropTools = () => { tools?.remove(); tools = torchBtn = flipBtn = null; };

  const attach = async () => {
    stream = await camOpen(facing);
    if (stopped) { killStream(); throw camErr('AbortError', 'Camera stopped.'); }
    const t = track();
    if (t) {
      t.onended = () => { // revoked permission, unplugged webcam, another app took it
        if (stopped) return;
        handle.stop();
        onError?.(camErr('NotReadableError', 'The camera stopped.'));
      };
    }
    videoEl.srcObject = stream;
    videoEl.muted = true;
    videoEl.playsInline = true;
    videoEl.setAttribute('playsinline', '');
    videoEl.classList.toggle('cam-mirror', facing === 'user');
    try { await videoEl.play(); } catch {} // autoplay muted normally succeeds; a gesture retry is wired below
    await camWaitReady(videoEl);
    torchOn = false;
    syncTools();
  };

  // iOS can refuse play() without a gesture: resume on the next tap anywhere.
  const resumeOnTap = () => { if (!stopped && videoEl.paused && stream) videoEl.play().catch(() => {}); };
  const onHide = () => { if (!stopped) handle.stop(); };

  const handle = {
    torch,
    stop() {
      if (stopped) return;
      stopped = true;
      if (torchOn) { try { track()?.applyConstraints({ advanced: [{ torch: false }] }); } catch {} }
      killStream();
      try { videoEl.pause(); } catch {}
      videoEl.srcObject = null;
      dropTools();
      document.removeEventListener('pointerdown', resumeOnTap, true);
      removeEventListener('pagehide', onHide);
    },
    /** Grabs the current frame as a JPEG blob, longest side ≤ 2560px (full resolution for the date crop). */
    async capture() {
      if (stopped || !stream) throw camErr('InvalidStateError', 'The camera is not running.');
      const w = videoEl.videoWidth, h = videoEl.videoHeight;
      if (!w || !h) throw camErr('InvalidStateError', 'The camera has no frame yet.');
      const s = Math.min(1, CAM_MAX / Math.max(w, h));
      const c = document.createElement('canvas');
      c.width = Math.round(w * s);
      c.height = Math.round(h * s);
      const ctx = c.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(videoEl, 0, 0, c.width, c.height);
      const blob = await new Promise((res) => c.toBlob(res, 'image/jpeg', 0.9));
      if (!blob) throw camErr('EncodingError', 'Could not encode the photo.');
      return blob;
    },
    /** Flips between the rear and the front camera. */
    async switch() {
      if (stopped) return;
      facing = facing === 'environment' ? 'user' : 'environment';
      killStream();
      try { await attach(); } catch (err) {
        facing = facing === 'environment' ? 'user' : 'environment';
        try { await attach(); } catch (e2) { handle.stop(); onError?.(e2); throw e2; }
      }
    },
  };

  try {
    await attach();
  } catch (err) {
    stopped = true;
    killStream();
    videoEl.srcObject = null;
    dropTools();
    if (err?.name !== 'AbortError') onError?.(err);
    throw err;
  }
  document.addEventListener('pointerdown', resumeOnTap, true);
  addEventListener('pagehide', onHide);
  return handle;
}

/** Wires a file input (gallery: multiple; capture: camera). cb gets image Files, at most 4 (v1 rule). */
export function fileFallback(inputEl, cb) {
  if (!inputEl) return;
  if (!inputEl.accept) inputEl.accept = 'image/*';
  inputEl.addEventListener('change', () => {
    const files = [...(inputEl.files || [])].filter((f) => !f.type || f.type.startsWith('image/') || /\.(heic|heif|jpe?g|png|webp|gif|avif)$/i.test(f.name || ''));
    inputEl.value = ''; // the same photo can be picked again
    if (files.length) cb(files.slice(0, 4));
  });
}
