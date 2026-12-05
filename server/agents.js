// One interface over the coding agents OCR Studio can drive: Claude Code and
// opencode. Callers describe what a run may do (read only, or edit one file)
// and get back the answer, usage and which files it touched; each backend
// turns that into its own flags and parses its own event stream.

import { spawn } from 'node:child_process';
import path from 'node:path';
import { loadSettings } from './tools.js';
import { run } from './util.js';

export const AGENT_TYPES = ['claude', 'opencode'];
export const agentLabel = (type) => (type === 'opencode' ? 'opencode' : 'Claude');

// The agent a follow-up run (ask, fix, check) uses. A review made with an
// agent keeps that agent's model and effort; otherwise the app defaults apply.
export function agentFor(job, requested) {
  const s = loadSettings();
  const type = AGENT_TYPES.includes(requested) ? requested : AGENT_TYPES.includes(s.agent) ? s.agent : 'claude';
  if (job?.engine?.type === type) return { type, model: job.engine.model, effort: job.engine.effort };
  return type === 'opencode' ? { type, model: s.opencodeModel, effort: s.opencodeVariant } : { type, model: s.model, effort: s.effort };
}

export function requireAgent(tools, type) {
  if (type === 'opencode' && !tools.opencode) throw new Error('opencode was not found. Set its path in Settings.');
  if (type !== 'opencode' && !tools.claude) throw new Error('Claude Code was not found. Set its path in Settings.');
}

export function tryParse(text) {
  if (!text) return null;
  const s = String(text).trim().replace(/^```(?:json)?\s*\n([\s\S]*?)\n```$/, '$1');
  try {
    return JSON.parse(s);
  } catch {
    const m = s.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

// Cheap shape check: an object with every required top-level key. Enough to
// tell an answer from stray JSON (a tool call the model wrote as text, say).
function fits(obj, schema) {
  return !!obj && typeof obj === 'object' && !Array.isArray(obj) && (schema.required || []).every((k) => k in obj);
}

// Every top-level {...} in a text, in order (string-aware brace matching).
function jsonObjects(text) {
  const out = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = depth > 0;
    else if (c === '{') {
      if (depth++ === 0) start = i;
    } else if (c === '}' && depth > 0 && --depth === 0) out.push(text.slice(start, i + 1));
  }
  return out;
}

// Weaker models sometimes echo the schema's shape around their answer
// ({"type":"object","properties":{...answer...}}); take the answer out.
function unwrap(v, schema) {
  if (fits(v, schema)) return v;
  if (v && typeof v === 'object' && fits(v.properties, schema)) return v.properties;
  return null;
}

// The last JSON object in a reply that fits the schema.
function parseAnswer(texts, schema) {
  const whole = unwrap(tryParse(texts.join('\n')), schema);
  if (whole) return whole;
  for (const c of jsonObjects(texts.join('\n')).reverse()) {
    try {
      const v = unwrap(JSON.parse(c), schema);
      if (v) return v;
    } catch {}
  }
  return null;
}

const relInRepo = (repo, p) => {
  if (!p) return null;
  const abs = path.resolve(repo, String(p));
  return abs.startsWith(path.resolve(repo) + path.sep) ? path.relative(repo, abs) : null;
};

const GLOB_CHARS = /[*?[\]{}()!\\]/;

/**
 * Runs one agent turn in job.repo.
 *   agent:  { type, model, effort }
 *   mode:   'read' (Read/Grep/Glob only) or 'edit' (also edit editPath)
 *   schema: JSON schema the answer must match, or null for free text
 *   onTool(name, input): each tool call, with Claude-style names and inputs
 *   onText(text): each piece of prose the agent writes
 * Resolves (never rejects) to
 *   { ok, text, structured, error, costUsd, inputTokens, outputTokens,
 *     durationMs, turns, edited: Set<repo-relative path> }
 * `edited` holds the files the agent may have changed; edits the agent was
 * denied are left out.
 */
export function runAgent(job, tools, agent, opts) {
  return agent.type === 'opencode' ? runOpencode(job, tools, agent, opts) : runClaude(job, tools, agent, opts);
}

function spawnLines(job, bin, argv, { env, input }, onLine) {
  return new Promise((resolve) => {
    let child;
    try {
      // PWD too: opencode takes its project directory from it, not from cwd.
      child = spawn(bin, argv, { cwd: job.repo, env: { ...process.env, PWD: job.repo, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (err) {
      resolve({ code: -1, stderr: String(err.message || err) });
      return;
    }
    if (!job._children) job._children = new Set();
    job._children.add(child);
    let buf = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 1);
        if (!line) continue;
        let ev;
        try {
          ev = JSON.parse(line);
        } catch {
          continue;
        }
        onLine(ev);
      }
    });
    child.stderr.on('data', (d) => {
      stderr += d;
      if (stderr.length > 20_000) stderr = stderr.slice(-10_000);
    });
    child.on('error', (err) => {
      job._children.delete(child);
      resolve({ code: -1, stderr: String(err.message || err) });
    });
    child.on('close', (code) => {
      job._children.delete(child);
      if (buf.trim()) {
        try {
          onLine(JSON.parse(buf.trim()));
        } catch {}
      }
      resolve({ code, stderr });
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}

// ---------------------------------------------------------------- Claude Code

const CLAUDE_EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit']);

async function runClaude(job, tools, agent, { prompt, mode = 'read', editPath, schema, onTool = () => {}, onText = () => {} }) {
  const edit = mode === 'edit';
  // Claude Code itself only allows editing the target file. Permission rules
  // are glob patterns, so a path with glob characters can't be expressed
  // literally; those runs fall back to accepting edits and rely on the
  // caller's stray-edit check.
  const literal = edit && !GLOB_CHARS.test(editPath);
  const argv = [
    '-p',
    '--output-format', 'stream-json',
    '--verbose',
    '--model', agent.model || 'sonnet',
    '--tools', edit ? 'Read,Edit,Grep,Glob' : 'Read,Grep,Glob',
    '--permission-mode', edit && !literal ? 'acceptEdits' : 'dontAsk',
    '--no-session-persistence',
    // Isolate runs from the user's personal hooks, MCP servers and skills: they
    // add latency and can stall a headless run waiting on something interactive.
    '--strict-mcp-config',
    '--setting-sources', 'project',
    '--disable-slash-commands',
  ];
  if (agent.effort) argv.push('--effort', agent.effort);
  if (schema) argv.push('--json-schema', JSON.stringify(schema));
  if (literal) argv.push('--allowedTools', 'Read', 'Grep', 'Glob', `Edit(./${editPath})`);

  let result = null;
  let model = '';
  const attempted = new Set();
  const { code, stderr } = await spawnLines(job, tools.claude.path, argv, { env: { CLAUDE_CODE_ENTRYPOINT: 'ocr-studio' }, input: prompt }, (ev) => {
    // The init event names the full model id the alias resolved to.
    if (ev.type === 'system' && ev.subtype === 'init' && ev.model) model = ev.model;
    if (ev.type === 'assistant') {
      for (const block of ev.message?.content || []) {
        if (block.type === 'tool_use') {
          if (CLAUDE_EDIT_TOOLS.has(block.name)) {
            const rel = relInRepo(job.repo, block.input?.file_path || block.input?.notebook_path);
            if (rel) attempted.add(rel);
          }
          onTool(block.name, block.input || {});
        } else if (block.type === 'text' && block.text.trim()) onText(block.text.trim());
      }
    } else if (ev.type === 'result') result = ev;
  });
  const denied = new Set((result?.permission_denials || []).map((d) => relInRepo(job.repo, d.tool_input?.file_path || d.tool_input?.notebook_path)).filter(Boolean));
  const u = result?.usage || {};
  const text = result?.result || '';
  return {
    ok: !!result && !result.is_error,
    text,
    structured: schema ? (fits(result?.structured_output, schema) ? result.structured_output : parseAnswer([text], schema)) : null,
    error: result ? (result.is_error ? text || 'Claude reported an error' : null) : (stderr.trim() || `claude exited with code ${code}`).slice(-2000),
    costUsd: result?.total_cost_usd || 0,
    inputTokens: (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0),
    outputTokens: u.output_tokens || 0,
    durationMs: result?.duration_ms || 0,
    turns: result?.num_turns || 0,
    model: model || Object.keys(result?.modelUsage || {})[0] || agent.model || '',
    edited: new Set([...attempted].filter((p) => !denied.has(p))),
  };
}

// ---------------------------------------------------------------- opencode

const OC_TOOL_NAMES = { read: 'Read', grep: 'Grep', glob: 'Glob', list: 'List', edit: 'Edit', write: 'Write', patch: 'Edit', multiedit: 'Edit' };
const OC_EDIT_TOOLS = new Set(['edit', 'write', 'patch', 'multiedit']);

// opencode has no flag for a tool allowlist, so each run gets its own agent
// through OPENCODE_CONFIG_CONTENT. Its rules are last-match-wins: "*": "deny"
// first overrides every built-in default (bash, web, sub-agents, reading
// outside the repo), then the few tools a run needs are allowed back.
function opencodeConfig(mode, editPath) {
  const permission = { '*': 'deny', read: 'allow', grep: 'allow', glob: 'allow', list: 'allow' };
  if (mode === 'edit') {
    // Edit patterns are matched against the path relative to the repository.
    // A path with glob characters can't be matched literally; then any edit is
    // allowed and the caller's stray-edit check puts back other files.
    permission.edit = GLOB_CHARS.test(editPath) ? 'allow' : { '*': 'deny', [editPath]: 'allow' };
  }
  return JSON.stringify({ agent: { 'ocr-studio': { mode: 'primary', description: 'OCR Studio headless run', permission } } });
}

function ocInput(input = {}) {
  return { ...input, file_path: input.filePath || input.file_path, path: input.path, pattern: input.pattern, offset: input.offset };
}

async function opencodeTurn(job, tools, agent, { prompt, mode, editPath, session, onTool, onText }) {
  const argv = ['run', '--format', 'json', '--pure', '--dir', job.repo, '--agent', 'ocr-studio', '--title', 'OCR Studio'];
  if (agent.model) argv.push('--model', agent.model);
  if (agent.effort) argv.push('--variant', agent.effort);
  if (session) argv.push('--session', session);
  const out = { texts: [], cost: 0, inputTokens: 0, outputTokens: 0, turns: 0, attempted: new Set(), error: null, session };
  const started = Date.now();
  const { code, stderr } = await spawnLines(job, tools.opencode.path, argv, { env: { OPENCODE_CONFIG_CONTENT: opencodeConfig(mode, editPath) }, input: prompt }, (ev) => {
    if (ev.sessionID) out.session = ev.sessionID;
    const p = ev.part || {};
    if (ev.type === 'tool_use') {
      const name = OC_TOOL_NAMES[p.tool] || p.tool || 'tool';
      const input = ocInput(p.state?.input);
      if (OC_EDIT_TOOLS.has(p.tool) && p.state?.status !== 'error') {
        const rel = relInRepo(job.repo, input.file_path);
        if (rel) out.attempted.add(rel);
      }
      onTool(name, input);
    } else if (ev.type === 'text' && p.text?.trim()) {
      out.texts.push(p.text);
      onText(p.text.trim());
    } else if (ev.type === 'step_finish') {
      const t = p.tokens || {};
      out.cost += p.cost || 0;
      out.inputTokens += (t.input || 0) + (t.cache?.read || 0) + (t.cache?.write || 0);
      out.outputTokens += (t.output || 0) + (t.reasoning || 0);
      out.turns++;
    } else if (ev.type === 'error') {
      const e = ev.error || {};
      out.error = e.data?.message || e.message || e.name || 'opencode reported an error';
    }
  });
  if (!out.error && code !== 0) out.error = (stderr.trim() || `opencode exited with code ${code}`).slice(-2000);
  out.durationMs = Date.now() - started;
  return out;
}

async function runOpencode(job, tools, agent, { prompt, mode = 'read', editPath, schema, onTool = () => {}, onText = () => {} }) {
  // opencode can't enforce an output schema, so the schema goes into the
  // prompt and the reply is parsed; one follow-up in the same session asks
  // again if the reply wasn't valid JSON.
  const toolNames = mode === 'edit' ? 'read, grep, glob, list and edit' : 'read, grep, glob and list';
  const preamble = `You are running headless inside OCR Studio. Your only tools are ${toolNames}; there is no shell, no web access and nobody to answer questions. Call tools through the tool interface, never by writing tool calls as text.\n\n`;
  const full = schema
    ? `${preamble}${prompt}\n\nWhen you are done, reply with ONLY a JSON object (no prose before or after it, no code fences) that matches this JSON Schema:\n${JSON.stringify(schema)}`
    : preamble + prompt;
  const runs = [await opencodeTurn(job, tools, agent, { prompt: full, mode, editPath, onTool, onText })];
  let text = runs[0].texts.join('\n').trim();
  let structured = schema ? parseAnswer(runs[0].texts, schema) : null;
  if (schema && !structured && !runs[0].error && runs[0].session && job.status !== 'cancelled') {
    const again = await opencodeTurn(job, tools, agent, {
      prompt: `Your last reply was not the JSON answer. Do not call any more tools. Using what you have already read, reply now with ONLY a JSON object matching this JSON Schema, nothing else:\n${JSON.stringify(schema)}`,
      mode: 'read',
      session: runs[0].session,
      onTool,
      onText,
    });
    runs.push(again);
    text = again.texts.join('\n').trim() || text;
    structured = parseAnswer(again.texts, schema);
  }
  const error = runs.find((r) => r.error)?.error || null;
  const sum = (k) => runs.reduce((a, r) => a + r[k], 0);
  return {
    ok: !error && (!!text || !!structured),
    text,
    structured,
    error: error || (text ? null : 'opencode returned no answer'),
    costUsd: sum('cost'),
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    durationMs: sum('durationMs'),
    turns: sum('turns'),
    model: agent.model || '',
    edited: new Set(runs.flatMap((r) => [...r.attempted])),
  };
}

// The model opencode uses when none is given: its resolved config for the
// repo (global and project opencode.json), or '' if it has no default set.
export async function opencodeDefaultModel(tools, repo) {
  if (!tools.opencode) return '';
  const r = await run(tools.opencode.path, ['debug', 'config'], { cwd: repo, env: { PWD: repo }, timeoutMs: 30_000 });
  return (r.code === 0 && tryParse(r.stdout)?.model) || '';
}
