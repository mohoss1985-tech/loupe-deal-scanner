// lib/run.js (Builder B). Shared two-call staging used by the real engines:
// call 1 (identify + originality + condition) -> stages identify/originality/condition,
// call 2 (prices) -> stage resale. Verdict is computed later by main.js (computeDeal).
import { LoupeError } from './util.js';
import { normalize, stagePartial } from './schema.js';

export async function runTwoCall({ engine, opts = {}, onStage = () => {}, identify, price }) {
  const signal = opts.signal;
  const check = () => { if (signal?.aborted) throw new LoupeError('aborted'); };
  const nopts = { currency: opts.currency || 'USD', engine, ask: opts.ask ?? null, kind: opts.kind };
  check();
  const raw1 = (await identify()) || {};
  check();
  const a1 = normalize(raw1, nopts);
  if (!a1.name) throw new LoupeError('bad_output');
  onStage('identify', stagePartial(a1, 'identify'));
  onStage('originality', stagePartial(a1, 'originality'));
  onStage('condition', stagePartial(a1, 'condition'));
  const raw2 = (await price(a1)) || {};
  check();
  const merged = normalize({ ...raw1, ...raw2, id: a1.id, at: a1.at, category: raw1.category ?? raw2.category }, nopts);
  onStage('resale', stagePartial(merged, 'resale'));
  return merged;
}
