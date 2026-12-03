// History: every review, filterable by project, type and text.

import { view, api, esc, icon, ago, money, plural, SEVS, engineLabel, dur, toast } from '../core.js';

const H = { project: '', kind: '', q: '', cli: null, cliError: '', importing: null };
const KIND = { workspace: 'Uncommitted', range: 'Branch', commit: 'Commit', scan: 'Scan' };

// #/history, #/history/cli, or #/history/cli/<repo> (filtered to one project).
export async function pageHistory() {
  const parts = location.hash.split('/');
  const tab = parts[2] === 'cli' ? 'cli' : 'studio';
  if (parts[3]) H.project = decodeURIComponent(parts.slice(3).join('/'));
  const { reviews } = await api('/api/reviews');
  if (tab === 'cli') return pageCliSessions(reviews);
  const projects = [...new Set(reviews.map((r) => r.repo))];
  const render = () => {
    const q = H.q.trim().toLowerCase();
    const list = reviews.filter((r) => (!H.project || r.repo === H.project) && (!H.kind || r.target.kind === H.kind || (H.kind === 'verify' && r.verifies)) && (!q || `${r.repoName} ${r.title}`.toLowerCase().includes(q)));
    view.innerHTML = `
      ${head('studio')}
      <div class="row wrap" style="margin-bottom:12px">
        <input data-q placeholder="Search reviews…" value="${esc(H.q)}" style="width:240px" />
        <select data-project><option value="">All projects</option>${projects.map((p) => `<option value="${esc(p)}" ${H.project === p ? 'selected' : ''}>${esc(p.split('/').pop())}</option>`).join('')}</select>
        <select data-kind><option value="">All types</option>${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${H.kind === k ? 'selected' : ''}>${v}</option>`).join('')}<option value="verify" ${H.kind === 'verify' ? 'selected' : ''}>Verification</option></select>
        <span class="faint">${list.length} of ${plural(reviews.length, 'review')}</span>
      </div>
      ${
        list.length
          ? `<div class="card">${list
              .map(
                (r) => `<a class="history-item" href="#/review/${r.id}">
                  <div style="min-width:0">
                    <div class="row wrap"><b>${esc(r.repoName)}</b><span class="tag">${r.verifies ? 'Verification' : KIND[r.target.kind] || r.target.kind}</span><span class="muted ellipsis">${esc(r.title)}</span></div>
                    <div class="faint" style="font-size:12.5px;margin-top:3px">${ago(r.createdAt)} · ${plural(r.fileCount, 'file')} · ${esc(engineLabel(r.engine))} · ${r.handled}/${r.findingCount} handled${r.fixesApplied ? ` · ${r.fixesApplied} fixed` : ''}${r.costUsd ? ` · ${money(r.costUsd)}` : ''}</div>
                  </div>
                  <div class="row wrap" style="justify-content:flex-end;gap:4px">
                    ${r.status === 'running' ? '<span class="pill run"><i class="dot run"></i> running</span>' : r.status !== 'done' ? `<span class="pill warn">${esc(r.status)}</span>` : ''}
                    ${r.fixing ? `<span class="pill run">fixing ${r.fixing}</span>` : ''}
                    ${r.needsYou ? `<span class="pill warn">${r.needsYou} need you</span>` : ''}
                    ${r.flagged ? `<span class="pill bad">${r.flagged} flagged</span>` : ''}
                    ${SEVS.filter((s) => r.openCounts[s]).map((s) => `<span class="sevdot ${s}" title="${r.openCounts[s]} open ${s}">${r.openCounts[s]}</span>`).join('') || (r.status === 'done' ? '<span class="pill ok">no open issues</span>' : '')}
                  </div>
                </a>`
              )
              .join('')}</div>`
          : `<div class="card empty"><div class="big">📭</div><b>${reviews.length ? 'No reviews match.' : 'No reviews yet.'}</b><p><a href="#/new">Start a review →</a></p></div>`
      }`;
    const qEl = view.querySelector('[data-q]');
    qEl.addEventListener('input', (e) => {
      H.q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = view.querySelector('[data-q]');
      el.focus();
      el.setSelectionRange(pos, pos);
    });
    view.querySelector('[data-project]').addEventListener('change', (e) => ((H.project = e.target.value), render()));
    view.querySelector('[data-kind]').addEventListener('change', (e) => ((H.kind = e.target.value), render()));
  };
  render();
}

function head(tab) {
  return `<div class="page-head"><div><h1>History</h1><p>${
    tab === 'cli' ? 'Reviews you ran with the <code>ocr</code> command line, read from <code>~/.opencodereview/sessions</code>. Open one to triage, ask about, fix and check its findings here.' : 'Every review you have run in OCR Studio, newest first.'
  }</p></div>
    <div class="actions"><a class="btn primary" href="#/new">${icon('spark', 14)} New review</a></div></div>
  <div class="tabs" style="margin-bottom:14px"><a href="#/history" class="${tab === 'studio' ? 'on' : ''}">OCR Studio reviews</a><a href="#/history/cli" class="${tab === 'cli' ? 'on' : ''}">From the OCR CLI</a></div>`;
}

const MODE = { full_scan: 'Scan', scan: 'Scan', commit: 'Commit', range: 'Branch', workspace: 'Uncommitted' };

function describe(t) {
  if (t.kind === 'commit') return `commit ${t.commit.slice(0, 10)}`;
  if (t.kind === 'range') return `${t.from.slice(0, 10)} → ${t.to}`;
  if (t.kind === 'scan') return t.paths?.length ? t.paths.join(', ') : 'whole repository';
  return 'uncommitted changes';
}

async function pageCliSessions(reviews) {
  const render = () => {
    const list = H.cli?.sessions || [];
    const imported = H.cli?.imported || {};
    const projects = [...new Set(list.map((s) => s.repo))];
    const q = H.q.trim().toLowerCase();
    const shown = list.filter((s) => (!H.project || s.repo === H.project) && (!q || `${s.repoName} ${s.model} ${describe(s.target)}`.toLowerCase().includes(q)));
    const reviewById = new Map(reviews.map((r) => [r.id, r]));
    view.innerHTML = `${head('cli')}
      ${
        !H.cli
          ? H.cliError
            ? `<div class="banner bad"><b>Couldn't read OCR sessions:</b>&nbsp;${esc(H.cliError)}</div>`
            : '<div class="card empty"><span class="spinner"></span> Reading OCR sessions… <div class="faint">The first time can take a while for big scans.</div></div>'
          : `<div class="row wrap" style="margin-bottom:12px">
        <input data-q placeholder="Search sessions…" value="${esc(H.q)}" style="width:240px" />
        <select data-project><option value="">All projects</option>${projects.map((p) => `<option value="${esc(p)}" ${H.project === p ? 'selected' : ''}>${esc(p.split('/').pop())}</option>`).join('')}</select>
        <span class="faint">${shown.length} of ${plural(list.length, 'session')}</span>
      </div>
      ${
        shown.length
          ? `<div class="card">${shown
              .map((s) => {
                const rid = imported[s.sessionId];
                const r = rid && reviewById.get(rid);
                const busy = H.importing === s.sessionId;
                return `<div class="history-item" data-session="${esc(s.sessionId)}" data-repo="${esc(s.repo)}">
                  <div style="min-width:0">
                    <div class="row wrap"><b>${esc(s.repoName)}</b><span class="tag">${MODE[s.mode] || esc(s.mode || '?')}</span><span class="muted ellipsis">${esc(describe(s.target))}</span></div>
                    <div class="faint" style="font-size:12.5px;margin-top:3px">${ago(s.startedAt)} · ${esc(s.model || 'unknown model')}${s.llm ? ` (${esc(s.llm.replace(/^provider:/, ''))})` : ''} · ${plural(s.files, 'file')} · ${plural(s.comments, 'comment')}${s.durationMs ? ` · ${dur(s.durationMs)}` : ''}${s.failed ? ` · ${s.failed} failed` : ''}</div>
                  </div>
                  <div class="row wrap" style="justify-content:flex-end;gap:4px">
                    ${s.aborted ? '<span class="pill warn">aborted</span>' : !s.finished ? '<span class="pill run">not finished</span>' : ''}
                    ${r ? `<span class="pill ok" title="Imported into OCR Studio">${r.handled}/${r.findingCount} handled</span>` : ''}
                    <button class="btn small ${r ? '' : 'primary'}" data-open ${busy || !s.comments && !s.files ? 'disabled' : ''}>${busy ? '<span class="spinner"></span> Importing…' : r ? 'Open' : `${icon('download', 13)} Import &amp; open`}</button>
                  </div>
                </div>`;
              })
              .join('')}</div>`
          : `<div class="card empty"><div class="big">📭</div><b>${list.length ? 'No sessions match.' : 'No OCR CLI sessions found.'}</b><p class="muted">Runs of <code>ocr review</code> and <code>ocr scan</code> show up here.</p></div>`
      }`
      }`;
    view.querySelector('[data-q]')?.addEventListener('input', (e) => {
      H.q = e.target.value;
      const pos = e.target.selectionStart;
      render();
      const el = view.querySelector('[data-q]');
      el.focus();
      el.setSelectionRange(pos, pos);
    });
    view.querySelector('[data-project]')?.addEventListener('change', (e) => ((H.project = e.target.value), render()));
    view.querySelectorAll('[data-open]').forEach((b) =>
      b.addEventListener('click', async () => {
        const row = b.closest('[data-session]');
        const id = row.dataset.session;
        if (imported[id]) {
          location.hash = `#/review/${imported[id]}`;
          return;
        }
        H.importing = id;
        render();
        try {
          const r = await api('/api/ocr-sessions/import', { method: 'POST', body: { repo: row.dataset.repo, sessionId: id } });
          location.hash = `#/review/${r.id}`;
        } catch (err) {
          toast(err.message, true);
        } finally {
          H.importing = null;
          if (location.hash.startsWith('#/history')) render();
        }
      })
    );
  };
  if (!H.cli) render();
  try {
    H.cli = await api('/api/ocr-sessions');
    H.cliError = '';
  } catch (err) {
    H.cliError = err.message;
  }
  render();
}
