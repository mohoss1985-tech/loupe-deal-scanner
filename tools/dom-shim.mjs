// tools/dom-shim.mjs (v2.7). Just enough browser for the engines to run in Node: Image, canvas, object URLs, FileReader.
// Pictures are cropped and scaled by ffmpeg, so tools/multi-eval.mjs sends the same crops the page would send.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export function installDom() {
  const dir = mkdtempSync(join(tmpdir(), 'loupe-dom-'));
  let n = 0;
  const urls = new Map();
  URL.createObjectURL = (b) => { const u = 'shim:' + ++n; urls.set(u, b); return u; };
  URL.revokeObjectURL = (u) => urls.delete(u);
  globalThis.Image = class {
    set src(u) {
      (async () => {
        this.file = join(dir, `i${++n}`);
        writeFileSync(this.file, Buffer.from(await urls.get(u).arrayBuffer()));
        const [w, h] = execFileSync('ffprobe', ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height', '-of', 'csv=p=0', this.file]).toString().trim().split(',').map(Number);
        this.naturalWidth = this.width = w; this.naturalHeight = this.height = h;
        this.onload?.();
      })().catch((e) => this.onerror?.(e));
    }
  };
  globalThis.document = {
    createElement() {
      const c = { width: 0, height: 0 };
      c.getContext = () => ({ drawImage(im, ...a) { c.op = a.length > 4 ? { im, a } : { im, a: [0, 0, im.width, im.height, ...a] }; } });
      c.toBlob = (cb) => {
        const [sx, sy, sw, sh] = c.op.a, im = c.op.im, out = join(dir, `o${++n}.jpg`);
        const w = Math.min(sw, im.width - sx), h = Math.min(sh, im.height - sy);
        execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', im.file, '-vf', `crop=${w}:${h}:${sx}:${sy}:exact=1,scale=${c.width}:${c.height}:flags=lanczos`, '-frames:v', '1', '-q:v', '3', out]);
        cb(new Blob([readFileSync(out)], { type: 'image/jpeg' }));
      };
      return c;
    },
  };
  globalThis.FileReader = class {
    readAsDataURL(b) { b.arrayBuffer().then((x) => { this.result = `data:${b.type};base64,` + Buffer.from(x).toString('base64'); this.onload(); }); }
  };
  return () => rmSync(dir, { recursive: true, force: true });
}
