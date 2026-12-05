// Reviews run with the `ocr` CLI directly (outside OCR Studio) are saved by
// OCR as sessions under ~/.opencodereview/sessions/<repo-slug>/<id>.jsonl.
// This lists them through `ocr session ... --json`, which is OCR's own stable
// view of those files, plus the target from each session's first line.

import fs from 'node:fs';
import path from 'node:path';
import { detectTools } from './tools.js';
import { HOME, run } from './util.js';

export const SESSIONS_DIR = path.join(HOME, '.opencodereview', 'sessions');
const ID_RE = /^[\w-]{6,80}$/;

// The first JSON line of a file, without reading the whole (often large) file.
function firstLine(file) {
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    let text = '';
    const buf = Buffer.alloc(16_384);
    for (let pos = 0; pos < 1_048_576; pos += buf.length) {
      const n = fs.readSync(fd, buf, 0, buf.length, pos);
      if (!n) break;
      text += buf.toString('utf8', 0, n);
      const i = text.indexOf('\n');
      if (i >= 0) return JSON.parse(text.slice(0, i));
    }
    return text ? JSON.parse(text) : null;
  } catch {
    return null;
  } finally {
    if (fd != null) fs.closeSync(fd);
  }
}

// Repositories that have sessions, each with its session folders: a folder's
// start lines name the repo's cwd.
function sessionRepos() {
  const repos = new Map();
  let dirs = [];
  try {
    dirs = fs.readdirSync(SESSIONS_DIR, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch {
    return [];
  }
  for (const d of dirs) {
    const dir = path.join(SESSIONS_DIR, d.name);
    for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.jsonl'))) {
      const start = firstLine(path.join(dir, f));
      if (start?.type === 'session_start' && start.cwd) {
        if (!repos.has(start.cwd)) repos.set(start.cwd, []);
        repos.get(start.cwd).push(dir);
        break;
      }
    }
  }
  for (const r of repos.keys()) if (!fs.existsSync(r)) repos.delete(r);
  return repos;
}

export function targetFromStart(start) {
  switch (start?.reviewMode) {
    case 'commit':
      return start.diffCommit ? { kind: 'commit', commit: start.diffCommit } : { kind: 'workspace' };
    case 'range':
      return start.diffFrom ? { kind: 'range', from: start.diffFrom, to: start.diffTo || 'HEAD' } : { kind: 'workspace' };
    case 'full_scan':
    case 'scan':
      return { kind: 'scan', paths: Array.isArray(start.scanPaths) ? start.scanPaths : [] };
    default:
      return { kind: 'workspace' };
  }
}

async function ocrJson(args, repo) {
  const tools = await detectTools();
  if (!tools.ocr) throw new Error('The ocr CLI is not installed. Open Settings to install it.');
  const r = await run(tools.ocr.path, [...args, '--json', '--color', 'never', '--repo', repo], { cwd: repo, timeoutMs: 60_000 });
  if (r.code !== 0) throw new Error((r.stderr || r.stdout || `ocr ${args.join(' ')} failed`).trim().split('\n').slice(-3).join('\n'));
  return JSON.parse(r.stdout || 'null');
}

function brief(s) {
  const start = firstLine(s.file_path);
  return {
    sessionId: s.session_id,
    repo: s.repo_dir,
    repoName: path.basename(s.repo_dir || ''),
    model: s.model || '',
    mode: s.review_mode || start?.reviewMode || '',
    target: targetFromStart(start),
    branch: start?.gitBranch || '',
    llm: start?.llmSource || '',
    resumedFrom: start?.resumedFrom || null,
    startedAt: s.start_time,
    endedAt: s.end_time || null,
    durationMs: Math.round((s.duration_ns || 0) / 1e6),
    files: s.selected_files || 0,
    completed: s.completed_files || 0,
    failed: s.failed_files || 0,
    reused: s.reused_files || 0,
    comments: s.total_comments || 0,
    aborted: !!s.aborted,
    finished: !!s.end_time,
  };
}

// `ocr session list` reads every session file in full, which takes seconds
// for big scans, so each repo's list is kept until its session files change.
const listCache = new Map();
let reposCache = null;

function signature(dirs) {
  const parts = [];
  for (const dir of dirs) {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (!f.endsWith('.jsonl')) continue;
        const st = fs.statSync(path.join(dir, f));
        parts.push(`${dir}/${f}:${st.size}:${st.mtimeMs}`);
      }
    } catch {}
  }
  return parts.sort().join('|');
}

async function repoSessions(repo, dirs) {
  const sig = signature(dirs);
  const hit = listCache.get(repo);
  if (hit && hit.sig === sig) return hit.list;
  let list = [];
  try {
    const raw = await ocrJson(['session', 'list', '--limit', '0'], repo);
    list = (Array.isArray(raw) ? raw : []).filter((s) => ID_RE.test(s.session_id || '')).map(brief);
  } catch {
    // A repo OCR can no longer read (moved, not a git repo any more) is skipped.
  }
  listCache.set(repo, { sig, list });
  return list;
}

export async function listOcrSessions(repo = null) {
  // Session folders only appear when a repo is first reviewed, so the folder
  // list is refreshed when the set of folders changes.
  let names = '';
  try {
    names = fs.readdirSync(SESSIONS_DIR).sort().join('|');
  } catch {}
  if (!reposCache || reposCache.names !== names) reposCache = { names, repos: sessionRepos() };
  const entries = [...reposCache.repos].filter(([r]) => !repo || r === repo);
  if (repo && !entries.length) entries.push([repo, []]);
  const lists = await Promise.all(entries.map(([r, dirs]) => repoSessions(r, dirs)));
  return lists.flat().sort((a, b) => String(b.startedAt).localeCompare(String(a.startedAt)));
}

// OCR records where a run's LLM came from as "provider:<name>"; this returns <name>.
export function providerOf(llm) {
  const m = String(llm || '').match(/^provider:(.+)$/);
  return m ? m[1] : '';
}

function sameTarget(a, b) {
  if (!a || !b || a.kind !== b.kind) return false;
  if (a.kind === 'commit') return !!a.commit && !!b.commit && (a.commit.startsWith(b.commit) || b.commit.startsWith(a.commit));
  if (a.kind === 'range') return !!a.from && !!b.from && (a.from.startsWith(b.from) || b.from.startsWith(a.from));
  return true;
}

// The OCR session a review run by OCR's built-in agent produced: by id when
// OCR reported one, otherwise the session for the same target that started
// closest to the review, while it was running.
export async function findSessionForJob(job, sessionId = null) {
  const list = await listOcrSessions(job.repo);
  if (sessionId) {
    const hit = list.find((s) => s.sessionId === sessionId);
    if (hit) return hit;
  }
  const created = Date.parse(job.createdAt);
  const until = Date.parse(job.finishedAt || '') || created + 6 * 3600_000;
  const near = list
    .map((s) => ({ s, t: Date.parse(s.startedAt) }))
    .filter(({ s, t }) => t >= created - 10_000 && t <= until + 60_000 && sameTarget(s.target, job.target))
    .sort((a, b) => Math.abs(a.t - created) - Math.abs(b.t - created));
  return near[0]?.s || null;
}

// Everything needed to turn one session into a review: its summary, per-file
// results and comments. The session must be one `ocr session list` reports
// for that repo, so ids and paths never come straight from the request.
export async function readOcrSession(repo, sessionId) {
  if (!ID_RE.test(String(sessionId))) throw Object.assign(new Error('Invalid session id'), { status: 400 });
  const listed = (await listOcrSessions(repo)).find((s) => s.sessionId === sessionId);
  if (!listed) throw Object.assign(new Error('OCR session not found for this repository'), { status: 404 });
  const [show, comments] = await Promise.all([ocrJson(['session', 'show', sessionId], repo), ocrJson(['session', 'comments', sessionId], repo)]);
  return { session: listed, items: show?.items || [], comments: Array.isArray(comments) ? comments : [] };
}
