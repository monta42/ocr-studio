import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DATA_DIR, HOME, readJSON, run, writeJSON } from './util.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

export const DEFAULT_SETTINGS = {
  claudePath: '',
  ocrPath: '',
  // The provider and model the OCR built-in agent runs with, picked from the
  // ones configured in ~/.opencodereview/config.json. Empty = OCR's default.
  ocrProvider: '',
  ocrModel: '',
  opencodePath: '',
  // provider/model as opencode names it, e.g. anthropic/claude-sonnet-4-5.
  // Empty uses opencode's own default model.
  opencodeModel: '',
  // opencode --variant (provider-specific reasoning effort). Empty = default.
  opencodeVariant: '',
  // Which agent asks, fixes and checks findings: 'claude' or 'opencode'.
  agent: 'claude',
  model: 'sonnet',
  effort: 'medium',
  concurrency: 3,
  filesPerBatch: 4,
  editor: 'auto',
  recentRepos: [],
};

export function loadSettings() {
  return { ...DEFAULT_SETTINGS, ...readJSON(SETTINGS_FILE, {}) };
}

export function saveSettings(patch) {
  const next = { ...loadSettings(), ...patch };
  next.concurrency = Math.min(8, Math.max(1, Number(next.concurrency) || 3));
  next.filesPerBatch = Math.min(12, Math.max(1, Number(next.filesPerBatch) || 4));
  if (typeof next.editor !== 'string' || next.editor.length > 40) next.editor = 'auto';
  if (!['claude', 'opencode'].includes(next.agent)) next.agent = 'claude';
  for (const k of ['claudePath', 'ocrPath', 'opencodePath', 'opencodeModel', 'opencodeVariant', 'ocrProvider', 'ocrModel']) next[k] = String(next[k] || '').trim().slice(0, 300);
  if (next.ocrProvider && !OCR_PROVIDER_RE.test(next.ocrProvider)) throw Object.assign(new Error('Invalid OCR provider'), { status: 400 });
  if (next.ocrModel && !OCR_MODEL_RE.test(next.ocrModel)) throw Object.assign(new Error('Invalid OCR model'), { status: 400 });
  if (!next.ocrProvider) next.ocrModel = '';
  if (next.opencodeModel && !/^\w[\w.-]*\/\S+$/.test(next.opencodeModel)) throw Object.assign(new Error('opencode model must look like provider/model'), { status: 400 });
  if (next.opencodeVariant && !/^\w[\w-]{0,39}$/.test(next.opencodeVariant)) throw Object.assign(new Error('Invalid opencode variant'), { status: 400 });
  writeJSON(SETTINGS_FILE, next);
  return next;
}

export function rememberRepo(repo) {
  const s = loadSettings();
  const recent = [repo, ...s.recentRepos.filter((r) => r !== repo)].slice(0, 12);
  saveSettings({ recentRepos: recent });
}

function compareVersions(a, b) {
  const pa = a.split(/[^0-9]+/).filter(Boolean).map(Number);
  const pb = b.split(/[^0-9]+/).filter(Boolean).map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d;
  }
  return 0;
}

// A `claude` on PATH can be a stale x86_64 build that no longer runs on Apple
// silicon without Rosetta, so every candidate is executed before it is trusted.
function claudeCandidates() {
  const list = [];
  const s = loadSettings();
  if (s.claudePath) list.push(s.claudePath);
  if (process.env.CLAUDE_PATH) list.push(process.env.CLAUDE_PATH);
  const desktop = path.join(HOME, 'Library/Application Support/Claude/claude-code');
  try {
    const versions = fs.readdirSync(desktop).sort(compareVersions).reverse();
    for (const v of versions) {
      const vdir = path.join(desktop, v);
      for (const sub of fs.readdirSync(vdir)) {
        list.push(path.join(vdir, sub, 'claude.app/Contents/MacOS/claude'));
      }
      list.push(path.join(vdir, 'claude'));
    }
  } catch {}
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, 'claude'));
  }
  list.push(path.join(HOME, '.local/bin/claude'), path.join(HOME, '.claude/local/claude'), '/opt/homebrew/bin/claude');
  return [...new Set(list)].filter((p) => {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

function opencodeCandidates() {
  const s = loadSettings();
  const list = [];
  if (s.opencodePath) list.push(s.opencodePath);
  if (process.env.OPENCODE_PATH) list.push(process.env.OPENCODE_PATH);
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (dir) list.push(path.join(dir, 'opencode'));
  }
  list.push(path.join(HOME, '.opencode/bin/opencode'), path.join(HOME, '.local/bin/opencode'), '/opt/homebrew/bin/opencode', '/usr/local/bin/opencode');
  return [...new Set(list)].filter((p) => {
    try {
      fs.accessSync(p, fs.constants.X_OK);
      return fs.statSync(p).isFile();
    } catch {
      return false;
    }
  });
}

export const OCR_PROVIDER_RE = /^[\w.@-]{1,80}$/;
export const OCR_MODEL_RE = /^[\w.:@/+-]{1,200}$/;
const BUNDLED_OCR = path.join(ROOT, 'node_modules/.bin/ocr');

// Every ocr binary on this machine: the one installed with OCR Studio, and
// host installs on PATH, in the usual bin folders and npm's global prefix.
// Copies that resolve to the same file are listed once.
function ocrCandidates() {
  const list = [BUNDLED_OCR];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) if (dir) list.push(path.join(dir, 'ocr'));
  list.push(path.join(HOME, '.local/bin/ocr'), path.join(HOME, '.npm-global/bin/ocr'), '/opt/homebrew/bin/ocr', '/usr/local/bin/ocr', '/usr/bin/ocr');
  if (process.env.npm_config_prefix) list.push(path.join(process.env.npm_config_prefix, 'bin/ocr'));
  const seen = new Set();
  const out = [];
  for (const p of list) {
    let real;
    try {
      real = fs.realpathSync(p);
      if (!fs.statSync(real).isFile()) continue;
    } catch {
      continue;
    }
    if (seen.has(real)) continue;
    seen.add(real);
    out.push(p);
  }
  return out;
}

function ocrVersionOf(text) {
  return (String(text).match(/v?(\d+\.\d+\.\d+)/) || [])[1] || '';
}

// Provider/model pairs the OCR config already has credentials for: built-in
// providers under "providers", gateways under "custom_providers".
export function ocrModelChoices(cfg) {
  const out = [];
  const add = (provider, model, custom) => {
    if (!OCR_PROVIDER_RE.test(provider) || (model && !OCR_MODEL_RE.test(model))) return;
    if (!out.some((c) => c.provider === provider && c.model === model)) out.push({ provider, model, custom });
  };
  for (const [key, custom] of [['providers', false], ['custom_providers', true]]) {
    for (const [name, p] of Object.entries(cfg?.[key] || {})) {
      if (!p || typeof p !== 'object') continue;
      const models = [p.model, ...(Array.isArray(p.models) ? p.models : [])].filter((m) => typeof m === 'string' && m);
      if (!models.length) add(name, '', custom);
      for (const m of models) add(name, m, custom);
    }
  }
  if (cfg?.provider && !out.some((c) => c.provider === cfg.provider && (c.model === (cfg.model || '') || !cfg.model))) add(cfg.provider, cfg.model || '', !!cfg.custom_providers?.[cfg.provider]);
  return out;
}

let cache = null;

export async function detectTools(force = false) {
  if (cache && !force) return cache;
  const result = { claude: null, opencode: null, ocr: null, git: null, ocrNative: null };

  for (const p of claudeCandidates()) {
    const r = await run(p, ['--version'], { timeoutMs: 15_000 });
    if (r.code === 0) {
      result.claude = { path: p, version: r.stdout.trim().split('\n')[0] };
      break;
    }
  }
  for (const p of opencodeCandidates()) {
    const r = await run(p, ['--version'], { timeoutMs: 15_000 });
    if (r.code === 0) {
      result.opencode = { path: p, version: r.stdout.trim().split('\n').pop() };
      break;
    }
  }
  // A path set in Settings wins. Otherwise the newest working copy is used,
  // preferring a host install over the bundled one when versions are equal.
  const settings = loadSettings();
  const found = [];
  for (const p of ocrCandidates()) {
    const r = await run(p, ['--version'], { timeoutMs: 15_000 });
    if (r.code === 0) {
      const version = r.stdout.trim().split('\n')[0];
      found.push({ path: p, version, semver: ocrVersionOf(version), bundled: p === BUNDLED_OCR });
    }
  }
  let chosen = null;
  if (settings.ocrPath) {
    const r = await run(settings.ocrPath, ['--version'], { timeoutMs: 15_000 });
    if (r.code === 0) chosen = { path: settings.ocrPath, version: r.stdout.trim().split('\n')[0] };
  }
  if (!chosen && found.length) {
    const best = [...found].sort((a, b) => compareVersions(b.semver || '0', a.semver || '0') || a.bundled - b.bundled)[0];
    chosen = { path: best.path, version: best.version };
  }
  result.ocr = chosen && { ...chosen, custom: !!settings.ocrPath && chosen.path === settings.ocrPath };
  result.ocrFound = found.map(({ path: p, version, bundled }) => ({ path: p, version, bundled }));
  const g = await run('git', ['--version']);
  if (g.code === 0) {
    const version = g.stdout.trim().replace(/^git version /, '');
    result.git = { path: 'git', version, ok: compareVersions(version, '2.41') >= 0 };
  }

  const cfg = readJSON(path.join(HOME, '.opencodereview/config.json'), null);
  const choices = ocrModelChoices(cfg);
  if (cfg && (cfg.provider || choices.length)) {
    const def = { provider: cfg.provider || '', model: cfg.model || '' };
    const picked = settings.ocrProvider && choices.find((c) => c.provider === settings.ocrProvider && (c.model === settings.ocrModel || !settings.ocrModel));
    const use = picked ? { provider: picked.provider, model: settings.ocrModel || picked.model } : def;
    result.ocrNative = { ...use, picked: !!picked, default: def, choices };
  }
  cache = result;
  return result;
}

export async function installOcr() {
  const r = await run('npm', ['install', '@alibaba-group/open-code-review@latest'], { cwd: ROOT, timeoutMs: 180_000 });
  cache = null;
  return r;
}
