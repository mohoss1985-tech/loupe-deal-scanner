// engine/index.js (Builder B). One adapter over every engine.
import { createDemoEngine } from './demo.js';
import { createClaudeEngine, claudeStatus } from './claude.js';
import { createGeminiEngine, geminiStatus, GEMINI_MODELS } from './gemini.js';
import { createOpenrouterEngine, openrouterStatus, openrouterLimits, OPENROUTER_MODELS } from './openrouter.js';
import { createPreciseEngine, preciseStatus } from './precise.js';

export const ENGINES = ['precise', 'claude', 'gemini', 'openrouter', 'demo'];

/** Model choices per engine (first = default). Shown in the Settings dropdown. */
export const MODELS = {
  precise: ['catalogue'],
  claude: ['default'],
  gemini: GEMINI_MODELS,
  openrouter: OPENROUTER_MODELS,
  demo: ['demo'],
};

/** Engines offered in Settings for this build. Artifact: Claude only (it cannot reach the Worker). Pages: precise first (default). */
export function availableEngines() {
  return TARGET === 'artifact' ? ['claude', 'demo'] : ['precise', 'demo', 'gemini', 'openrouter'];
}

function ixDemoForced() {
  try { return new URLSearchParams(location.search).get('demo') === '1'; } catch { return false; }
}

/** -> {ready, reason?, limits?:{remaining?}} */
export function engineStatus(id) {
  switch (id) {
    case 'demo': return { ready: true };
    case 'precise': return preciseStatus();
    case 'claude': return TARGET === 'artifact' ? claudeStatus() : { ready: false, reason: 'Claude runs only inside the Claude artifact.' };
    case 'gemini': return geminiStatus();
    case 'openrouter': return openrouterStatus();
    default: return { ready: false, reason: 'Unknown engine.' };
  }
}

/** Async refresh of an engine's limits (OpenRouter free requests left). */
export async function engineLimits(id) {
  if (id === 'openrouter') { try { return await openrouterLimits(); } catch { return null; } }
  return null;
}

export function createEngine(id, settings = {}) {
  switch (id) {
    case 'precise': return createPreciseEngine(settings);
    case 'claude': return createClaudeEngine(settings);
    case 'gemini': return createGeminiEngine(settings);
    case 'openrouter': return createOpenrouterEngine(settings);
    default: return createDemoEngine(settings);
  }
}

/** ?demo=1 -> demo; artifact + window.claude.use -> claude; else the saved choice if ready;
 * else precise on Pages (the default), demo in the artifact. */
export function pickEngine(settings = {}) {
  if (ixDemoForced()) return createDemoEngine(settings);
  if (TARGET === 'artifact' && globalThis.window?.claude?.use && settings.engine !== 'demo') return createClaudeEngine(settings);
  const id = settings.engine;
  if (id && id !== 'claude' && ENGINES.includes(id) && engineStatus(id).ready) return createEngine(id, settings);
  if (TARGET !== 'artifact' && preciseStatus().ready) return createPreciseEngine(settings);
  return createDemoEngine(settings);
}

// Re-exports so UI modules can import every engine factory from one place (dev ES-module mode).
export { createDemoEngine, createClaudeEngine, createGeminiEngine, createOpenrouterEngine, createPreciseEngine };
