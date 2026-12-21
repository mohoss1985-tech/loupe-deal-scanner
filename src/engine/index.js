// engine/index.js (Builder B). One adapter over every engine.
import { createDemoEngine } from './demo.js';
import { createClaudeEngine, claudeStatus } from './claude.js';
import { createGeminiEngine, geminiStatus, GEMINI_MODELS } from './gemini.js';
import { createOpenrouterEngine, openrouterStatus, openrouterLimits, OPENROUTER_MODELS } from './openrouter.js';

export const ENGINES = ['claude', 'gemini', 'openrouter', 'demo'];

/** Model choices per engine (first = default). Shown in the Settings dropdown. */
export const MODELS = {
  claude: ['default'],
  gemini: GEMINI_MODELS,
  openrouter: OPENROUTER_MODELS,
  demo: ['demo'],
};

/** Engines offered in Settings for this build. Artifact: Claude only. */
export function availableEngines() {
  return TARGET === 'artifact' ? ['claude', 'demo'] : ['demo', 'gemini', 'openrouter'];
}

function ixDemoForced() {
  try { return new URLSearchParams(location.search).get('demo') === '1'; } catch { return false; }
}

/** -> {ready, reason?, limits?:{remaining?}} */
export function engineStatus(id) {
  switch (id) {
    case 'demo': return { ready: true };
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
    case 'claude': return createClaudeEngine(settings);
    case 'gemini': return createGeminiEngine(settings);
    case 'openrouter': return createOpenrouterEngine(settings);
    default: return createDemoEngine(settings);
  }
}

/** ?demo=1 -> demo; artifact + window.claude.use -> claude; else the saved choice if ready; else demo. */
export function pickEngine(settings = {}) {
  if (ixDemoForced()) return createDemoEngine(settings);
  if (TARGET === 'artifact' && globalThis.window?.claude?.use && settings.engine !== 'demo') return createClaudeEngine(settings);
  const id = settings.engine;
  if (id && id !== 'claude' && ENGINES.includes(id) && engineStatus(id).ready) return createEngine(id, settings);
  return createDemoEngine(settings);
}

// Re-exports so UI modules can import every engine factory from one place (dev ES-module mode).
export { createDemoEngine, createClaudeEngine, createGeminiEngine, createOpenrouterEngine };
