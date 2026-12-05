// Setup & settings: tools, editor, appearance and review defaults.

import { $, view, api, esc, toast, I, icon, S, loadHealth, renderSideStatus, pref, setPref, applyLook } from '../core.js';

export async function pageSettings() {
  await loadHealth();
  if (!S.editors) S.editors = (await api('/api/editors').catch(() => ({ editors: [] }))).editors;
  const { tools: t, settings: s } = S.health;
  const status = (ok, text) => `<span class="pill ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✕'} ${esc(text)}</span>`;
  view.innerHTML = `
    <div class="page-head"><div><h1>Setup &amp; settings</h1><p>OCR Studio drives command-line tools for you: the OCR CLI, plus Claude Code or opencode (or both) as the coding agent.</p></div>
      <div class="actions"><button class="btn" id="recheck">Re-check tools</button></div></div>

    <div class="card section">
      <h2 class="section-title">${icon('spark', 18)} Claude Code ${status(!!t.claude, t.claude ? t.claude.version : 'not found')}</h2>
      <p class="section-sub">Does the reviewing and fixing, using your existing Claude Code login. Reviews run read-only; “Fix with Claude” may edit only files in the reviewed repository.</p>
      <dl class="kv"><dt>Binary</dt><dd class="mono">${esc(t.claude?.path || '—')}</dd></dl>
      <div class="field" style="margin-top:12px"><label>Custom path (optional)</label>
        <div class="row"><input id="claudePath" class="grow mono" placeholder="Auto-detect" value="${esc(s.claudePath)}" /><button class="btn" id="save-claude">Save</button></div>
        <div class="help">Auto-detect checks the Claude desktop app's bundled CLI and your PATH, and skips binaries that cannot run on this Mac.</div></div>
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('wand', 18)} opencode ${status(!!t.opencode, t.opencode ? t.opencode.version : 'not found (optional)')}</h2>
      <p class="section-sub">An alternative agent that can use any provider opencode is logged in to (<code>opencode auth login</code>). Runs get their own permissions: reviews, questions and checks are read-only, and a fix may edit only its target file. No shell commands, web access or sub-agents.</p>
      <dl class="kv"><dt>Binary</dt><dd class="mono">${esc(t.opencode?.path || '—')}</dd></dl>
      <div class="grid2" style="margin-top:12px">
        <div class="field"><label>Custom path (optional)</label><input id="opencodePath" class="mono" placeholder="Auto-detect" value="${esc(s.opencodePath || '')}" /><div class="help">Auto-detect checks your PATH and ~/.opencode/bin.</div></div>
        <div class="field"><label>Model</label><input id="opencodeModel" class="mono" placeholder="opencode default" value="${esc(s.opencodeModel || '')}" /><div class="help">provider/model, as listed by <code>opencode models</code>. Empty uses opencode's own default.</div></div>
        <div class="field"><label>Variant (optional)</label><input id="opencodeVariant" class="mono" placeholder="default" value="${esc(s.opencodeVariant || '')}" /><div class="help">Provider-specific reasoning effort, such as high or max. Leave empty if your model has none.</div></div>
      </div>
      <div class="row" style="margin-top:12px"><button class="btn" id="save-opencode">Save</button></div>
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('chat', 18)} Default agent</h2>
      <p class="section-sub">Which agent asks about, fixes and checks findings. You can switch per browser at the top of any review.</p>
      <div class="seg" id="agent">${[['claude', 'Claude Code', !!t.claude], ['opencode', 'opencode', !!t.opencode]].map(([id, label, ok]) => `<button data-v="${id}" class="${s.agent === id ? 'on' : ''}" ${ok ? '' : 'disabled title="not found"'}>${label}</button>`).join('')}</div>
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('rules', 18)} Open Code Review CLI ${status(!!t.ocr, t.ocr ? t.ocr.version.split(' ')[1] : 'not installed')}</h2>
      <p class="section-sub">Picks which files to review and which rules apply. A copy is installed inside OCR Studio; an <code>ocr</code> you installed yourself is found too, and the newest one is used unless you set a path.</p>
      <dl class="kv"><dt>Binary</dt><dd class="mono">${esc(t.ocr?.path || '—')}${t.ocr?.custom ? ' <span class="faint">(custom path)</span>' : ''}</dd></dl>
      ${
        (t.ocrFound || []).length
          ? `<div class="files" style="margin-top:10px">${t.ocrFound
              .map(
                (c) => `<div class="file-row"><span class="p grow ellipsis mono">${esc(c.path)}</span><span class="tag">${esc(c.version.split(' ')[1] || c.version)}</span><span class="faint">${c.bundled ? 'bundled' : 'host install'}</span>${
                  c.path === t.ocr?.path ? '<span class="pill ok">in use</span>' : `<button class="btn small" data-ocr-path="${esc(c.path)}">Use</button>`
                }</div>`
              )
              .join('')}</div>`
          : ''
      }
      <div class="field" style="margin-top:12px"><label>Custom path (optional)</label>
        <div class="row"><input id="ocrPath" class="grow mono" placeholder="Auto-detect (newest found)" value="${esc(s.ocrPath || '')}" /><button class="btn" id="save-ocr">Save</button>${s.ocrPath ? '<button class="btn" id="auto-ocr">Auto-detect</button>' : ''}</div>
        ${s.ocrPath && !t.ocr?.custom ? `<div class="banner warn" style="margin-top:8px">${esc(s.ocrPath)} does not run, so an auto-detected copy is used.</div>` : ''}
        <div class="help">Auto-detect checks OCR Studio's own copy, your PATH, ~/.local/bin, ~/.npm-global/bin, /opt/homebrew/bin and /usr/local/bin.</div></div>
      <div class="row" style="margin-top:12px"><button class="btn ${t.ocr ? '' : 'primary'}" id="install-ocr">${(t.ocrFound || []).some((c) => c.bundled) ? 'Update bundled OCR CLI' : 'Install OCR CLI'}</button><span id="install-out" class="muted"></span></div>

      <h3 style="margin:18px 0 6px;font-size:14px">Built-in agent model</h3>
      ${
        t.ocrNative
          ? `<div class="row wrap"><select id="ocrModel" class="grow"><option value="">OCR default (${esc(t.ocrNative.default.provider || '—')}${t.ocrNative.default.model ? ` / ${esc(t.ocrNative.default.model)}` : ''})</option>${t.ocrNative.choices
              .map((c, i) => `<option value="${i}" ${t.ocrNative.picked && c.provider === s.ocrProvider && (c.model || '') === (s.ocrModel || '') ? 'selected' : ''}>${esc(c.provider)}${c.model ? ` / ${esc(c.model)}` : ' (provider default model)'}${c.custom ? ' · custom' : ''}</option>`)
              .join('')}</select><button class="btn" id="save-ocr-model">Save</button></div>
             <div class="help">Used for the “OCR built-in agent” reviewer, passed as <code>--provider</code> / <code>--model</code>, so your OCR config stays unchanged. The list shows the providers and models in <code>~/.opencodereview/config.json</code>; add more with <code>${esc(t.ocr?.path || 'ocr')} config provider</code> and click Re-check tools.</div>
             ${s.ocrProvider && !t.ocrNative.picked ? `<div class="banner warn" style="margin-top:8px">${esc(s.ocrProvider)}${s.ocrModel ? ` / ${esc(s.ocrModel)}` : ''} is no longer in the OCR config, so OCR's default is used.</div>` : ''}`
          : `<p class="muted">Not configured (optional — only needed for the “OCR built-in agent” reviewer).</p>
             <details><summary class="muted" style="cursor:pointer">How to set up the OCR built-in agent</summary><p class="muted">Run this in a terminal and follow the prompts to pick a provider and paste an API key:</p><pre class="code">${esc(t.ocr?.path || 'ocr')} config provider</pre></details>`
      }
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('git', 18)} Git ${status(!!t.git?.ok, t.git ? t.git.version : 'missing')}</h2>
      <p class="section-sub">Version 2.41 or newer is required by Open Code Review.</p>
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('open', 18)} Editor</h2>
      <p class="section-sub">Where “Open” sends a file. “Automatic” uses Xcode for Swift/Objective-C and Android Studio or IntelliJ for Java/Kotlin when they're installed, otherwise your first editor.</p>
      <div class="row wrap"><select id="editor"><option value="auto">Automatic</option>${(S.editors || [])
        .map((e) => `<option value="${esc(e.id)}" ${s.editor === e.id ? 'selected' : ''}>${esc(e.name)}${e.cli ? '' : e.app ? ' (app)' : ''}</option>`)
        .join('')}</select><button class="btn" id="save-editor">Save</button><span class="faint">Detected: ${(S.editors || []).filter((e) => e.id !== 'system').map((e) => esc(e.name)).join(', ') || 'none'}</span></div>
    </div>

    <div class="card section">
      <h2 class="section-title">${icon('sun', 18)} Appearance</h2>
      <div class="row wrap" style="gap:24px">
        <div class="field"><label>Theme</label><div class="seg" id="theme">${['auto', 'light', 'dark'].map((x) => `<button data-v="${x}" class="${pref('theme', 'auto') === x ? 'on' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div></div>
        <div class="field"><label>Density</label><div class="seg" id="density">${['comfortable', 'compact'].map((x) => `<button data-v="${x}" class="${pref('density', 'comfortable') === x ? 'on' : ''}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}</div></div>
      </div>
    </div>

    <div class="card section">
      <h2 class="section-title">Review defaults</h2>
      <div class="grid2" style="margin-top:10px">
        <div class="field"><label>Parallel agent runs</label><input id="concurrency" type="number" min="1" max="8" value="${s.concurrency}" /><div class="help">How many batches are reviewed at the same time (1–8).</div></div>
        <div class="field"><label>Files per batch</label><input id="filesPerBatch" type="number" min="1" max="12" value="${s.filesPerBatch}" /><div class="help">Smaller batches = more focused reviews, more agent runs.</div></div>
      </div>
      <div class="row" style="margin-top:14px"><button class="btn primary" id="save-defaults">Save defaults</button>
        <button class="btn" id="notif">Enable desktop notifications</button></div>
    </div>`;
  const save = async (patch) => {
    try {
      const r = await api('/api/settings', { method: 'POST', body: patch });
      S.health.settings = r.settings;
      S.health.tools = r.tools;
      renderSideStatus();
      toast('Saved');
      pageSettings();
    } catch (err) {
      toast(err.message, true);
    }
  };
  $('#save-editor').addEventListener('click', () => save({ editor: $('#editor').value }));
  $('#editor').value = s.editor || 'auto';
  view.querySelectorAll('#theme button, #density button').forEach((b) =>
    b.addEventListener('click', () => {
      setPref(b.parentElement.id, b.dataset.v);
      applyLook();
      pageSettings();
    })
  );
  $('#recheck').addEventListener('click', async () => {
    S.editors = null;
    await loadHealth(true);
    pageSettings();
    toast('Tools re-checked');
  });
  $('#save-ocr').addEventListener('click', () => save({ ocrPath: $('#ocrPath').value.trim() }));
  $('#auto-ocr')?.addEventListener('click', () => save({ ocrPath: '' }));
  view.querySelectorAll('[data-ocr-path]').forEach((b) => b.addEventListener('click', () => save({ ocrPath: b.dataset.ocrPath })));
  $('#save-ocr-model')?.addEventListener('click', () => {
    const c = t.ocrNative.choices[$('#ocrModel').value];
    save(c ? { ocrProvider: c.provider, ocrModel: c.model } : { ocrProvider: '', ocrModel: '' });
  });
  $('#save-claude').addEventListener('click', () => save({ claudePath: $('#claudePath').value.trim() }));
  $('#save-opencode').addEventListener('click', () =>
    save({ opencodePath: $('#opencodePath').value.trim(), opencodeModel: $('#opencodeModel').value.trim(), opencodeVariant: $('#opencodeVariant').value.trim() })
  );
  view.querySelectorAll('#agent button').forEach((b) =>
    b.addEventListener('click', () => {
      setPref('agent', null);
      save({ agent: b.dataset.v });
    })
  );
  $('#save-defaults').addEventListener('click', () => save({ concurrency: $('#concurrency').value, filesPerBatch: $('#filesPerBatch').value }));
  $('#notif').addEventListener('click', async () => {
    if (!('Notification' in window)) return toast('Notifications are not supported in this browser', true);
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'You will be notified when a review finishes' : 'Notifications were not allowed');
  });
  $('#install-ocr').addEventListener('click', async (e) => {
    e.target.disabled = true;
    $('#install-out').innerHTML = '<span class="spinner"></span> Installing…';
    try {
      const r = await api('/api/tools/install-ocr', { method: 'POST' });
      S.health.tools = r.tools;
      renderSideStatus();
      toast(r.ok ? 'OCR CLI installed' : 'Install failed — see output', !r.ok);
      pageSettings();
    } catch (err) {
      e.target.disabled = false;
      $('#install-out').textContent = '';
      toast(err.message, true);
    }
  });
}

