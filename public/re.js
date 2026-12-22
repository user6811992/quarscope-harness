// public/re.js — QuarScope RE case-first workspace (no framework, local server only).
(function () {
  'use strict';
  const state = {
    cases: [], activeId: null, active: null, report: null, markdown: '', playbook: null, verify: null,
    busy: false, chatPromptDraft: null, chatQuestion: '', chatReply: '', chatError: '',
    caseQuery: '', caseStatusFilter: '', timeline: [], viewer: null,
    analyzers: [], analyzersLoaded: false,
    board: null, reportDiff: null, playbookId: 'static',
  };
  const $ = (id) => document.getElementById(id);
  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function fmtTime(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    return Number.isNaN(d.getTime()) ? String(iso) : d.toLocaleString();
  }
  function getToken() {
    // URL query tokens leak through history, logs and referrers; the harness
    // rejects them, so the UI only reads the session copy.
    try { return sessionStorage.getItem('quarscope_token') || ''; } catch (e) { return ''; }
  }
  function showAuth(show) {
    const gate = $('authGate');
    gate.hidden = !show;
    if (show) { try { $('tokenInput').focus(); } catch (e) {} }
  }
  let statusTimer = null;
  function setStatus(msg, kind) {
    const el = $('status');
    el.textContent = msg || '';
    el.className = 'status' + (kind ? ' ' + kind : '');
    if (statusTimer) clearTimeout(statusTimer);
    if (msg) statusTimer = setTimeout(() => { if (el.textContent === msg) el.textContent = ''; }, 6000);
  }
  async function api(path, opts) {
    opts = opts || {};
    const headers = Object.assign({}, opts.headers || {});
    const token = getToken();
    if (token) headers.Authorization = 'Bearer ' + token;
    let body = opts.body;
    if (opts.json !== undefined) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(opts.json); }
    let res;
    try { res = await fetch(path, { method: opts.method || 'GET', headers, body }); }
    catch (e) { throw new Error('Cannot reach the QuarScope server: ' + ((e && e.message) || e)); }
    if (res.status === 401) { showAuth(true); throw new Error('Server token required.'); }
    if (opts.raw) { if (!res.ok) throw new Error('HTTP ' + res.status); return res; }
    const data = await res.json().catch(() => ({ ok: false, error: 'Invalid server response' }));
    if (!res.ok || data.ok === false) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }
  function casePath(suffix) {
    return '/api/re/cases/' + encodeURIComponent(state.activeId) + (suffix || '');
  }

  async function loadCases() {
    const r = await api('/api/re/cases');
    state.cases = r.cases || [];
  }
  async function loadAnalyzers() {
    if (state.analyzersLoaded) return;
    try {
      const r = await api('/api/re/analyzers');
      state.analyzers = r.analyzers || [];
      state.analyzersLoaded = true;
    } catch (e) { return; }
  }
  async function loadPlaybook() {
    if (!state.active) { state.playbook = null; return; }
    try {
      const q = state.playbookId && state.playbookId !== 'static' ? '?playbook=' + encodeURIComponent(state.playbookId) : '';
      const pb = await api(casePath('/playbook' + q));
      const changed = !state.playbook || state.playbook.caseId !== pb.caseId || state.playbook.playbook !== pb.playbook;
      state.playbook = pb;
      if (changed) { state.chatPromptDraft = pb.prompt; state.chatQuestion = ''; state.chatReply = ''; state.chatError = ''; }
    } catch (e) { state.playbook = null; }
  }
  async function loadActive(id) {
    state.activeId = id;
    state.viewer = null;
    renderViewer();
    if (!id) { state.active = null; state.report = null; state.markdown = ''; state.playbook = null; state.verify = null; state.timeline = []; state.board = null; state.reportDiff = null; return; }
    const r = await api(casePath(''));
    state.active = r.case;
    state.verify = null;
    state.report = null;
    state.markdown = '';
    state.timeline = [];
    state.board = null;
    state.reportDiff = null;
    if (r.case.report) {
      try {
        const rep = await api(casePath('/report'));
        state.markdown = rep.markdown;
        state.report = rep.report;
      } catch (e) { /* report may be stale after adding artifacts */ }
    }
    try {
      const tl = await api(casePath('/timeline'));
      state.timeline = tl.events || [];
    } catch (e) { state.timeline = []; }
    try { state.board = await api(casePath('/board')); } catch (e) { state.board = null; }
    try { state.reportDiff = await api(casePath('/report/diff')); } catch (e) { state.reportDiff = null; }
    await loadAnalyzers();
    await loadPlaybook();
  }
  async function refreshAll() {
    await loadCases();
    if (state.activeId) await loadActive(state.activeId);
    else { state.active = null; state.report = null; state.markdown = ''; state.playbook = null; state.verify = null; state.timeline = []; state.viewer = null; state.board = null; state.reportDiff = null; renderViewer(); }
    renderCases(); renderCase(); renderPlaybook();
  }
  async function run(task, okMsg) {
    if (state.busy) return;
    state.busy = true;
    renderCase(); renderPlaybook();
    try {
      await task();
      if (okMsg) setStatus(okMsg, 'ok');
    } catch (e) {
      setStatus(String((e && e.message) || e), 'error');
    } finally {
      state.busy = false;
      renderCases(); renderCase(); renderPlaybook();
    }
  }

  function renderCases() {
    const list = $('caseList');
    if (!state.cases.length) { list.innerHTML = '<p class="muted">No cases yet.</p>'; return; }
    const q = state.caseQuery.trim().toLowerCase();
    const filtered = state.cases.filter((c) => {
      if (state.caseStatusFilter && c.status !== state.caseStatusFilter) return false;
      if (!q) return true;
      return [c.name, c.id, c.description || '', c.status].join(' ').toLowerCase().includes(q);
    });
    if (!filtered.length) { list.innerHTML = '<p class="muted">No cases match this filter.</p>'; return; }
    list.innerHTML = filtered.map((c) => {
      const score = c.topScore == null ? '' : ' · top ' + c.topScore + '/100';
      const stale = c.reportStale && !c.report ? ' · report stale' : '';
      return '<button type="button" class="case-item" data-case-id="' + esc(c.id) + '" aria-current="' + (c.id === state.activeId ? 'true' : 'false') + '">' +
        '<strong>' + esc(c.name) + '</strong>' +
        '<span class="case-meta">' + esc(c.status) + ' · ' + c.triagedCount + '/' + c.artifactCount + ' triaged' + esc(score) + esc(stale) + '</span></button>';
    }).join('');
  }

  function citationHtml(text) {
    const raw = String(text == null ? '' : text);
    const active = state.active;
    const report = state.report;
    const labels = new Map(((active && active.artifacts) || []).map((a) => [a.label, a.id]));
    const evToArtifact = new Map();
    if (report && Array.isArray(report.ledger)) for (const l of report.ledger) if (l.artifactId) evToArtifact.set(l.id, l.artifactId);
    const reTok = /(\[A\d+\])|(\bev_\d{4}\b)/g;
    let out = ''; let last = 0; let m;
    while ((m = reTok.exec(raw))) {
      out += esc(raw.slice(last, m.index));
      if (m[1]) {
        const label = m[1].slice(1, -1);
        const id = labels.get(label);
        out += id ? '<button type="button" class="cite-link" data-cite-artifact="' + esc(id) + '">' + esc(m[1]) + '</button>' : esc(m[1]);
      } else {
        const art = evToArtifact.get(m[2]);
        out += art ? '<button type="button" class="cite-link" data-cite-artifact="' + esc(art) + '">' + esc(m[2]) + '</button>' : esc(m[2]);
      }
      last = reTok.lastIndex;
    }
    out += esc(raw.slice(last));
    return out;
  }

  function renderBoardHtml() {
    const b = state.board;
    if (!b) return '<p class="muted">Board not available.</p>';
    const fmt = Object.entries(b.formats || {}).map(([k, v]) => esc(k) + ': ' + v).join(', ') || 'none';
    const rel = (b.relations || []).length
      ? '<ul class="timeline-list">' + b.relations.map((r) => '<li><strong>' + esc(r.type) + '</strong> (' + esc(r.confidence) + ') [' + esc(r.source) + '] &rarr; [' + esc(r.target) + '] &mdash; ' + esc(r.basis) + '</li>').join('') + '</ul><p class="hint">Heuristic links from static indicators; hypotheses for analyst follow-up, not attribution.</p>'
      : '<p class="muted">No heuristic relations between artifacts.</p>';
    let diffHtml = '';
    if (state.reportDiff) {
      const d = state.reportDiff;
      diffHtml = '<h4>Changes since previous report</h4>' + (d.changed
        ? '<ul class="timeline-list">' + (d.summary || []).map((s) => '<li>' + esc(s) + '</li>').join('') + '</ul>'
        : '<p class="muted">No material changes since the previous report.</p>');
    } else if (b.previousReport && !b.report) {
      diffHtml = '<p class="hint">Previous report snapshot preserved; rebuild the report to compare changes.</p>';
    }
    return '<p class="muted">' + b.totalArtifacts + ' artifact(s), ' + b.triaged + ' triaged &middot; formats: ' + fmt + '</p>' +
      '<h4>Relations (' + (b.relations || []).length + ')</h4>' + rel + diffHtml;
  }

  function renderCase() {
    const empty = $('caseEmpty');
    const body = $('caseBody');
    if (!state.active) { empty.hidden = false; body.hidden = true; return; }
    const c = state.active;
    empty.hidden = true;
    body.hidden = false;
    const artifacts = c.artifacts || [];
    const rows = artifacts.length
      ? '<div id="artifactTableWrap" class="table-wrap"><table class="artifacts"><thead><tr><th>ID</th><th>Name</th><th>Format</th><th>Status</th><th>Score</th><th>Verdict</th><th>SHA-256</th><th>Details</th></tr></thead><tbody>' +
        artifacts.map((a) => {
          const statusClass = a.status === 'triaged' ? 'pill-good' : (a.status === 'error' ? 'pill-bad' : 'pill-warn');
          const score = a.status === 'triaged' && a.triage ? a.triage.score + '/100' : '—';
          const verdict = a.status === 'triaged' && a.triage ? a.triage.verdict : (a.status === 'error' ? (a.error || 'triage failed') : 'pending');
          const hay = [a.label, a.name, a.format, a.status, verdict, (a.hashes && a.hashes.sha256) || ''].join(' ').toLowerCase();
          return '<tr data-artifact-row data-haystack="' + esc(hay) + '"><td>' + esc(a.label) + '</td><td>' + esc(a.name) + '</td><td>' + esc(a.format || 'unknown') + '</td>' +
            '<td><span class="pill ' + statusClass + '">' + esc(a.status) + '</span></td><td>' + esc(score) + '</td><td>' + esc(verdict) + '</td>' +
            '<td class="mono">' + esc(String((a.hashes && a.hashes.sha256) || '').slice(0, 16)) + '…</td>' +
            '<td><button type="button" class="btn btn-sm" data-view-artifact="' + esc(a.id) + '">View</button></td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<p class="muted">No artifacts yet. Drop a file above, choose a file, or import a folder.</p>';
    const disabled = state.busy ? ' disabled' : '';
    const hasTriaged = artifacts.some((a) => a.status === 'triaged');
    const reportHtml = state.markdown
      ? (window.HarnessMarkdown ? window.HarnessMarkdown.render(state.markdown) : '<pre>' + esc(state.markdown) + '</pre>')
      : '<p class="muted">No report yet. Run static triage, then build the cited case report.</p>';
    let verifyHtml = '';
    if (state.verify) {
      const v = state.verify;
      const partial = v.ok && v.partial;
      verifyHtml = '<div class="section"><h3>Integrity verification</h3><div class="verify-box ' + (!v.ok ? 'verify-bad' : (partial ? 'verify-warn' : 'verify-ok')) + '">' +
        '<strong>' + (!v.ok ? 'Verification failed' : (partial ? 'Verified (partial)' : 'Verified')) + '</strong>' +
        (partial && Array.isArray(v.warnings) && v.warnings.length ? '<p class="hint">' + v.warnings.map(esc).join('<br>') + '</p>' : '') +
        '<ul class="verify-list">' +
        (v.checks || []).map((ch) => '<li>' + (ch.ok === false ? '✗' : '✓') + ' ' + esc(ch.name) + ' — ' + esc(ch.detail) + '</li>').join('') +
        '</ul></div></div>';
    }
    const staleHtml = (!c.report && c.reportStale) ? '<div class="notice" role="status">Case changed since the last report - rebuild the report to refresh citations and hashes.</div>' : '';
    const notes = Array.isArray(c.notes) ? c.notes : [];
    const notesHtml = notes.length
      ? notes.slice().reverse().map((n) => '<li><span class="timeline-time">' + esc(fmtTime(n.createdAt)) + '</span><span class="note-text">' + esc(n.text) + '</span></li>').join('')
      : '<li class="muted">No notes yet.</li>';
    const timeline = Array.isArray(state.timeline) ? state.timeline : [];
    const timelineHtml = timeline.length
      ? timeline.slice().reverse().map((ev) => '<li><span class="timeline-time">' + esc(fmtTime(ev.at)) + '</span>' + esc(ev.text) + '</li>').join('')
      : '<li class="muted">No events yet.</li>';
    body.innerHTML =
      '<div class="case-header"><div><h2 id="caseTitle">' + esc(c.name) + '</h2>' +
      '<span class="muted"><code>' + esc(c.id) + '</code> · <span class="pill">' + esc(c.status) + '</span></span>' +
      (c.description ? '<p class="case-desc">' + esc(c.description) + '</p>' : '') + '</div></div>' +
      staleHtml +
      '<div class="actions">' +
        '<button type="button" id="btnTriage" class="btn btn-primary"' + (artifacts.length ? '' : ' disabled') + disabled + '>' + (hasTriaged ? 'Re-run triage' : 'Run static triage') + '</button>' +
        '<button type="button" id="btnReport" class="btn"' + (hasTriaged ? '' : ' disabled') + disabled + '>Build report</button>' +
        '<button type="button" id="btnVerify" class="btn"' + (c.report ? '' : ' disabled') + disabled + '>Verify</button>' +
        '<button type="button" id="btnExportMd" class="btn"' + (c.report ? '' : ' disabled') + disabled + '>Export Markdown</button>' +
        '<button type="button" id="btnExportJson" class="btn"' + (c.report ? '' : ' disabled') + disabled + '>Export JSON</button>' +
        '<button type="button" id="btnExportPdf" class="btn"' + (c.report ? '' : ' disabled') + disabled + '>Export PDF</button>' +
        '<select id="exportFormat" aria-label="Additional export format"' + disabled + ' style="max-width:190px">' +
          '<option value="stix">STIX 2.1</option><option value="html">HTML report</option><option value="iocs">IOC JSON</option>' +
          '<option value="iocs-csv">IOC CSV</option><option value="attack">ATT&CK JSON</option><option value="yara">YARA drafts</option><option value="sigma">Sigma drafts</option>' +
        '</select>' +
        '<button type="button" id="btnExportMore" class="btn"' + (c.report ? '' : ' disabled') + disabled + '>Export</button>' +
      '</div>' +
      '<div class="section"><h3>Add sample</h3>' +
        '<div id="dropzone" class="dropzone" role="group" aria-label="Add sample by drag and drop or file picker">' +
          '<p>Drop a sample here, or choose a file. It is copied into this case folder and hashed locally; it is never executed or uploaded.</p>' +
          '<div class="dropzone-row"><input id="filePicker" type="file" hidden /><button type="button" id="btnPickFile" class="btn">Choose file…</button><span id="dropHint" class="muted">No file selected</span></div>' +
          '<form id="pathForm" class="path-form"><div><label for="artifactPath">Or add by local path (allowed roots only)</label><input id="artifactPath" type="text" placeholder="C:\\samples\\lure.exe" spellcheck="false" /></div><button type="submit" class="btn"' + disabled + '>Add path</button></form>' +
          '<form id="folderForm" class="path-form"><div><label for="folderPath">Or import a local folder (up to 50 files, 1 subfolder level)</label><input id="folderPath" type="text" placeholder="C:\\samples\\batch" spellcheck="false" /></div><button type="submit" class="btn"' + disabled + '>Import folder</button></form>' +
          '<p class="hint">Hashes and format are recorded on add; duplicates by SHA-256 are ignored. Limit 256 MB per sample. Uploads stream to a temp file; local paths must be inside the configured project root allowlist.</p>' +
        '</div></div>' +
      '<div class="section"><div class="section-head-row"><h3>Artifacts (' + artifacts.length + ')</h3><input id="artifactFilter" type="search" placeholder="Filter artifacts..." aria-label="Filter artifacts" autocomplete="off" /></div>' + rows + '</div>' +
      '<div class="section" id="boardSection"><h3>Case board</h3>' + renderBoardHtml() + '</div>' +
      '<div class="section"><h3>Notes &amp; timeline</h3>' +
        '<form id="noteForm" class="note-form"><label for="noteText">Add note</label><textarea id="noteText" rows="2" maxlength="2000" placeholder="Analyst note, source, or next step"></textarea><button type="submit" class="btn"' + disabled + '>Add note</button></form>' +
        '<div class="split-lists"><div><h4>Notes (' + notes.length + ')</h4><ul class="timeline-list">' + notesHtml + '</ul></div>' +
        '<div><h4>Timeline</h4><ul class="timeline-list">' + timelineHtml + '</ul></div></div>' +
      '</div>' +
      '<div class="section"><h3>Cited report</h3><div id="reportPanel" class="report-panel">' + reportHtml + '</div>' + verifyHtml + '</div>';
    bindCaseHandlers();
  }

  async function uploadFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length || !state.active) return;
    await run(async () => {
      let dupes = 0;
      for (const f of files) {
        const r = await api(casePath('/upload?name=' + encodeURIComponent(f.name)), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: f });
        if (r.duplicate) dupes += 1;
      }
      await loadCases();
      await loadActive(state.activeId);
      setStatus(dupes ? dupes + ' duplicate file(s) ignored by SHA-256.' : files.length + ' sample(s) added.', 'ok');
    });
  }

  async function downloadExport(format) {
    if (!state.active) return;
    await run(async () => {
      const res = await api(casePath('/export?format=' + format), { raw: true });
      const blob = await res.blob();
      const disp = res.headers.get('content-disposition') || '';
      const m = disp.match(/filename="([^"]+)"/);
      const extMap = { md: 'md', pdf: 'pdf', json: 'json', stix: 'json', html: 'html', iocs: 'json', 'iocs-csv': 'csv', attack: 'json', yara: 'yar', sigma: 'yml' };
      const ext = extMap[format] || 'json';
      const name = m ? m[1] : state.active.id + '-report.' + ext;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }, 'Export downloaded.');
  }

  async function askAnalyst() {
    if (!state.active || !state.playbook || state.busy) return;
    const promptEl = $('chatPrompt');
    const qEl = $('chatQuestion');
    state.chatPromptDraft = promptEl ? promptEl.value : (state.playbook.prompt || '');
    state.chatQuestion = qEl ? qEl.value.trim() : '';
    state.chatError = '';
    state.chatReply = '';
    const question = state.chatQuestion || 'Summarize this case and the most important next steps.';
    const message = state.chatPromptDraft + '\n\nAnalyst question: ' + question;
    state.busy = true;
    renderCase(); renderPlaybook();
    setStatus('Waiting for the local model…');
    try {
      const r = await api('/api/chat', { method: 'POST', json: { sessionId: 're-' + state.active.id, message, readOnly: true, approvalMode: 'read-only', stream: false } });
      state.chatReply = r.reply || '(empty reply)';
      setStatus('Reply received.', 'ok');
    } catch (e) {
      state.chatError = String((e && e.message) || e);
      setStatus('Chat failed: ' + state.chatError, 'error');
    } finally {
      state.busy = false;
      renderCase(); renderPlaybook();
    }
  }

  function renderViewer() {
    const root = $('artifactViewer');
    const body = $('viewerBody');
    if (!root || !body) return;
    const v = state.viewer;
    if (!v || !v.artifact) { root.hidden = true; body.innerHTML = ''; return; }
    const a = v.artifact;
    const ev = v.evidence || null;
    const title = $('viewerTitle');
    if (title) title.textContent = a.label + ' - ' + a.name;
    const kv = (k, val) => '<dt>' + esc(k) + '</dt><dd>' + val + '</dd>';
    const summary = '<dl class="kv">' +
      kv('Status', '<span class="pill ' + (a.status === 'triaged' ? 'pill-good' : (a.status === 'error' ? 'pill-bad' : 'pill-warn')) + '">' + esc(a.status) + '</span>') +
      kv('Format', esc((a.format || 'unknown') + (ev && ev.bits ? ' / ' + ev.bits + '-bit' : '') + (ev && ev.arch ? ' / ' + ev.arch : ''))) +
      kv('Size', esc(String(a.size || 0)) + ' bytes') +
      kv('SHA-256', '<code>' + esc((a.hashes && a.hashes.sha256) || '') + '</code>') +
      kv('SHA-1', '<code>' + esc((a.hashes && a.hashes.sha1) || '') + '</code>') +
      kv('MD5', '<code>' + esc((a.hashes && a.hashes.md5) || '') + '</code>') +
      (a.triage ? kv('Verdict', '<strong>' + esc(a.triage.verdict) + '</strong> - ' + esc(String(a.triage.score)) + '/100') : '') +
      (a.triage ? kv('Evidence', '<code>' + esc(a.triage.report) + '</code>, <code>' + esc(a.triage.evidence) + '</code>') : '') +
      '</dl>';
    let detail = '';
    if (ev) {
      const sections = Array.isArray(ev.sections) ? ev.sections : [];
      if (sections.length) {
        detail += '<h3>Sections (' + sections.length + ')</h3><div class="table-wrap"><table class="artifacts"><thead><tr><th>Name</th><th>Virtual address</th><th>Raw size</th><th>Entropy</th><th>Flags</th></tr></thead><tbody>' +
          sections.slice(0, 100).map((s) => {
            const f = s.flags || s.access || {};
            const flags = [f.read && 'R', f.write && 'W', f.execute && 'X'].filter(Boolean).join('') || '-';
            return '<tr><td>' + esc(s.name) + '</td><td class="mono">0x' + esc(Number(s.virtualAddress || s.address || 0).toString(16)) + '</td><td>' + esc(String(s.rawSize || s.size || 0)) + '</td><td>' + esc(String(s.entropy == null ? '' : s.entropy)) + '</td><td>' + esc(flags) + '</td></tr>';
          }).join('') + '</tbody></table></div>';
      }
      const imports = ev.imports;
      if (imports && Array.isArray(imports.dlls) && imports.dlls.length) {
        detail += '<h3>Imports (' + esc(String(imports.total || 0)) + ' functions in ' + imports.dlls.length + ' DLLs)</h3><ul class="timeline-list">' +
          imports.dlls.slice(0, 30).map((d) => '<li><strong>' + esc(d.name) + '</strong> (' + ((d.functions || []).length) + '): <span class="mono">' + esc((d.functions || []).slice(0, 12).join(', ')) + '</span></li>').join('') + '</ul>';
      }
      const findings = Array.isArray(ev.findings) ? ev.findings : [];
      detail += '<h3>Findings (' + findings.length + ')</h3>';
      if (!findings.length) detail += '<p class="muted">No static findings matched the current rule set.</p>';
      else detail += '<ul class="timeline-list">' + findings.map((f) => '<li><strong>' + esc(String(f.severity || 'info').toUpperCase()) + ' ' + esc(f.id) + '</strong> - ' + esc(f.title) + ' - ' + esc(f.evidence) + ' <span class="muted">' + esc(f.why || '') + '</span></li>').join('') + '</ul>';
      const ind = ev.indicators || {};
      const indList = (label, arr) => (arr && arr.length) ? '<li><strong>' + esc(label) + ':</strong> ' + arr.slice(0, 20).map((x) => '<code>' + esc(typeof x === 'string' ? x : x.string) + '</code>').join(', ') + '</li>' : '';
      const indHtml = indList('URLs', ind.urls) + indList('IPv4', ind.ips) + indList('Domains', ind.domains) + indList('Registry', ind.registry) + indList('Paths', ind.paths) + indList('Suspicious strings', ind.suspicious);
      if (indHtml) detail += '<h3>Indicators</h3><ul class="timeline-list">' + indHtml + '</ul>';
      if (ev.script) {
        const feats = Object.entries(ev.script.features || {}).filter(([, on]) => on).map(([k]) => k).join(', ') || 'none';
        detail += '<h3>Script details</h3><p class="muted">' + esc(ev.script.language) + ' - ' + esc(String(ev.script.lineCount)) + ' lines - features: ' + esc(feats) + '</p>';
      }
      if (ev.archive) {
        const ea = ev.archive;
        let ah = '<h3>Archive contents (' + esc(ea.kind || 'zip') + ', ' + esc(String(ea.totalEntries || 0)) + ' entries)</h3>';
        if (ea.kind === 'apk') {
          ah += '<p class="muted">Package: ' + esc(ea.package || 'unknown') + ' - DEX classes: ' + esc(String(ea.dexClasses || 0)) + ' - methods: ' + esc(String(ea.dexMethodIds || 0)) +
            ((ea.riskyPermissions || []).length ? ' - risky permissions: ' + esc(ea.riskyPermissions.join(', ')) : '') + '</p>';
        }
        ah += '<div class="table-wrap"><table class="artifacts"><thead><tr><th>Entry</th><th>Size</th><th>Compressed</th><th>Method</th></tr></thead><tbody>' +
          (ea.entries || []).slice(0, 60).map((e) => '<tr><td>' + esc(e.name) + '</td><td>' + esc(String(e.size || 0)) + '</td><td>' + esc(String(e.compressedSize || 0)) + '</td><td>' + esc(e.method || '') + '</td></tr>').join('') +
          '</tbody></table></div>';
        detail += ah;
      }
      if (ev.office) {
        const o = ev.office;
        const bits = [];
        if ((o.macroEntries || []).length) bits.push('macros: ' + o.macroEntries.join(', '));
        if ((o.embeddedEntries || []).length) bits.push('embedded: ' + o.embeddedEntries.join(', '));
        if ((o.externalTargets || []).length) bits.push('external targets: ' + o.externalTargets.join(', '));
        if ((o.suspiciousNames || []).length) bits.push('suspicious names: ' + o.suspiciousNames.join(', '));
        if (bits.length) detail += '<h3>Office details</h3><p class="muted">' + esc(bits.join(' - ')) + '</p>';
      }
      if (ev.ole) {
        detail += '<h3>OLE details</h3><p class="muted">Macro indicators: ' + esc((ev.ole.macroIndicators || []).join(', ') || 'none') + ' - embedded indicators: ' + esc((ev.ole.embeddedIndicators || []).join(', ') || 'none') + '</p>';
      }
      if (ev.dotnet && ev.dotnet.ok) {
        detail += '<h3>.NET metadata</h3><p class="muted">Runtime ' + esc(ev.dotnet.runtimeVersion || '') + ' - metadata ' + esc(ev.dotnet.metadataVersion || '') +
          (ev.dotnet.versionString ? ' - ' + esc(ev.dotnet.versionString) : '') + ' - streams: ' + esc((ev.dotnet.streams || []).join(', ')) + '</p>';
      }
      if (ev.dex && ev.dex.ok) {
        detail += '<h3>DEX details</h3><p class="muted">Version ' + esc(ev.dex.version) + ' - strings ' + esc(String(ev.dex.stringIds)) + ' - types ' + esc(String(ev.dex.typeIds)) + ' - methods ' + esc(String(ev.dex.methodIds)) + ' - classes ' + esc(String(ev.dex.classDefs)) + '</p>';
      }
      detail += '<h3>Per-artifact report</h3><div class="report-panel">' + (v.markdown ? (window.HarnessMarkdown ? window.HarnessMarkdown.render(v.markdown) : '<pre>' + esc(v.markdown) + '</pre>') : '<p class="muted">No per-artifact report is stored yet. Run static triage first.</p>') + '</div>';
    } else {
      detail += '<p class="muted">No triage evidence yet. Run static triage to generate evidence for this artifact.</p>';
    }
    const analyses = Array.isArray(a.analyses) ? a.analyses : [];
    const options = (state.analyzers.length ? state.analyzers : [{ name: 'yara', available: false }, { name: 'die', available: false }, { name: 'capa', available: false }, { name: 'olevba', available: false }])
      .map((an) => '<option value="' + esc(an.name) + '">' + esc(an.name) + ' (' + (an.available ? 'installed' : 'not installed') + ')</option>').join('');
    let extHtml = '<h3>External analyzer (optional, user-installed)</h3>' +
      '<p class="hint">No binaries are bundled. QuarScope runs a locally installed tool on the stored sample only with explicit confirmation; output is sanitized and recorded in the disclosure block.</p>' +
      (analyses.length ? '<div class="report-panel"><ul class="timeline-list">' + analyses.slice().reverse().map((an) => {
        const preview = an.output == null ? '' : (typeof an.output === 'string' ? an.output : JSON.stringify(an.output));
        return '<li><strong>' + esc(an.analyzer) + '</strong> ' + (an.ok ? 'ok' : 'failed') + (an.rulesName ? ' (rules ' + esc(an.rulesName) + ')' : '') + ' - ' + esc(fmtTime(an.ranAt)) + (an.error ? ' - ' + esc(an.error) : '') + (preview ? '<pre style="white-space:pre-wrap;overflow-wrap:anywhere;max-height:180px;overflow:auto;margin:0.3rem 0 0">' + esc(preview.slice(0, 2000)) + '</pre>' : '') + '</li>';
      }).join('') + '</ul></div>' : '<p class="muted">No external analyzer runs recorded for this artifact.</p>') +
      '<div class="path-form" style="grid-template-columns: minmax(120px, 180px) 1fr auto">' +
        '<select id="analyzerSelect" aria-label="Optional external analyzer">' + options + '</select>' +
        '<input id="analyzerRules" type="text" placeholder="Rules file for yara (allowed roots only)" aria-label="Rules file for yara" />' +
        '<button type="button" id="btnRunAnalyzer" class="btn">Run analyzer</button>' +
      '</div>' +
      '<label style="display:flex;align-items:center;gap:0.4rem;margin-top:0.4rem;font-size:0.82rem"><input type="checkbox" id="analyzerConfirm" /> I confirm running the selected local analyzer on the stored sample</label>';
    body.innerHTML = summary + detail + extHtml;
    root.hidden = false;
    const runBtn = $('btnRunAnalyzer');
    if (runBtn) runBtn.addEventListener('click', async () => {
      const sel = $('analyzerSelect'); const rulesInput = $('analyzerRules'); const confirmEl = $('analyzerConfirm');
      if (!sel || !state.active) return;
      try {
        await api(casePath('/analyze'), {
          method: 'POST',
          json: { artifactId: a.id, analyzer: sel.value, rules: rulesInput && rulesInput.value.trim() ? rulesInput.value.trim() : undefined, confirmed: !!(confirmEl && confirmEl.checked) },
        });
        setStatus('Analyzer ' + sel.value + ' finished.', 'ok');
        await loadCases(); await loadActive(state.activeId);
        renderCases(); renderCase(); renderPlaybook();
        await openViewer(a.id);
      } catch (e) { setStatus('Analyzer failed: ' + String((e && e.message) || e), 'error'); }
    });
    const close = $('viewerClose');
    if (close) { try { close.focus(); } catch (e) {} }
  }
  async function openViewer(artifactId) {
    if (!state.active) return;
    try {
      const r = await api(casePath('/artifacts/' + encodeURIComponent(artifactId)));
      state.viewer = r;
      renderViewer();
    } catch (e) { setStatus(String((e && e.message) || e), 'error'); }
  }

  function bindCaseHandlers() {
    const triage = $('btnTriage');
    if (triage) triage.addEventListener('click', () => run(async () => {
      await api(casePath('/triage'), { method: 'POST', json: {} });
      await loadCases(); await loadActive(state.activeId);
    }, 'Static triage complete.'));
    const report = $('btnReport');
    if (report) report.addEventListener('click', () => run(async () => {
      const r = await api(casePath('/report'), { method: 'POST', json: {} });
      state.active = r.case; state.report = r.report; state.markdown = r.markdown; state.verify = null;
      await loadCases(); await loadPlaybook();
    }, 'Cited report built.'));
    const verify = $('btnVerify');
    if (verify) verify.addEventListener('click', () => run(async () => {
      state.verify = await api(casePath('/verify'));
      setStatus(state.verify.ok ? (state.verify.partial ? 'Integrity verified (partial): some checks were skipped.' : 'Integrity verified.') : 'Verification failed.', state.verify.ok && !state.verify.partial ? 'ok' : 'error');
    }));
    const md = $('btnExportMd');
    if (md) md.addEventListener('click', () => downloadExport('md'));
    const json = $('btnExportJson');
    if (json) json.addEventListener('click', () => downloadExport('json'));
    const pdf = $('btnExportPdf');
    if (pdf) pdf.addEventListener('click', () => downloadExport('pdf'));
    const more = $('btnExportMore');
    const formatSelect = $('exportFormat');
    if (more && formatSelect) more.addEventListener('click', () => downloadExport(formatSelect.value));
    const pick = $('btnPickFile');
    const picker = $('filePicker');
    if (pick && picker) {
      pick.addEventListener('click', () => picker.click());
      picker.addEventListener('change', () => { const files = Array.from(picker.files || []); picker.value = ''; uploadFiles(files); });
    }
    const dz = $('dropzone');
    if (dz) {
      const over = (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.add('drag'); };
      const leave = (e) => { e.preventDefault(); e.stopPropagation(); dz.classList.remove('drag'); };
      dz.addEventListener('dragover', over);
      dz.addEventListener('dragenter', over);
      dz.addEventListener('dragleave', leave);
      dz.addEventListener('drop', (e) => {
        e.preventDefault(); e.stopPropagation(); dz.classList.remove('drag');
        if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files);
      });
    }
    const pathForm = $('pathForm');
    if (pathForm) pathForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('artifactPath');
      const p = input ? input.value.trim() : '';
      if (!p) { setStatus('Enter a local file path first.', 'error'); return; }
      run(async () => {
        await api(casePath('/artifacts'), { method: 'POST', json: { path: p } });
        if (input) input.value = '';
        await loadCases(); await loadActive(state.activeId);
      }, 'Sample added.');
    });
    const folderForm = $('folderForm');
    if (folderForm) folderForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('folderPath');
      const dir = input ? input.value.trim() : '';
      if (!dir) { setStatus('Enter a folder path first.', 'error'); return; }
      run(async () => {
        const r = await api(casePath('/import-folder'), { method: 'POST', json: { dir } });
        if (input) input.value = '';
        await loadCases(); await loadActive(state.activeId);
        const parts = [r.added.length + ' added'];
        if (r.duplicates.length) parts.push(r.duplicates.length + ' duplicate(s)');
        if (r.errors.length) parts.push(r.errors.length + ' error(s)');
        if (r.truncated) parts.push('limit reached');
        setStatus('Folder imported: ' + parts.join(', ') + '.', r.errors.length ? 'error' : 'ok');
      });
    });
    const noteForm = $('noteForm');
    if (noteForm) noteForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const input = $('noteText');
      const text = input ? input.value.trim() : '';
      if (!text) { setStatus('Enter note text first.', 'error'); return; }
      run(async () => {
        await api(casePath('/notes'), { method: 'POST', json: { text } });
        if (input) input.value = '';
        await loadCases(); await loadActive(state.activeId);
      }, 'Note added.');
    });
    const artifactFilter = $('artifactFilter');
    if (artifactFilter) artifactFilter.addEventListener('input', () => {
      const q = artifactFilter.value.trim().toLowerCase();
      document.querySelectorAll('[data-artifact-row]').forEach((row) => {
        row.hidden = !!q && !(row.getAttribute('data-haystack') || '').includes(q);
      });
    });
  }

  function renderPlaybook() {
    const el = $('playbookBody');
    if (!state.playbook) {
      el.innerHTML = '<p class="muted">Select a case to see its static-triage playbook and open a read-only analyst chat.</p>';
      return;
    }
    const pb = state.playbook;
    const steps = (pb.steps || []).map((s) => '<li><strong>' + esc(s.title) + '</strong> — ' + esc(s.detail) +
      ((s.citations || []).length ? ' <span class="cite">' + esc(s.citations.join(' ')) + '</span>' : '') + '</li>').join('');
    const disabled = state.busy ? ' disabled' : '';
    const playbooks = Array.isArray(pb.playbooks) && pb.playbooks.length ? pb.playbooks : [{ id: pb.playbook || 'static', title: 'Static triage (general)', applicable: true }];
    const playbookOptions = playbooks.map((p) => '<option value="' + esc(p.id) + '"' + (p.id === pb.playbook ? ' selected' : '') + '>' + esc(p.title) + (p.applicable ? '' : ' (no matching artifacts)') + '</option>').join('');
    el.innerHTML =
      '<p class="muted">Playbook for <code>' + esc(pb.caseId) + '</code> · read-only · cites case artifacts.</p>' +
      '<label for="playbookSelect">Playbook library</label>' +
      '<select id="playbookSelect"' + disabled + '>' + playbookOptions + '</select>' +
      '<ol class="playbook-steps">' + steps + '</ol>' +
      '<div class="chat-box">' +
        '<label for="chatPrompt">Read-only analyst prompt</label>' +
        '<textarea id="chatPrompt" rows="7" spellcheck="false">' + esc(state.chatPromptDraft != null ? state.chatPromptDraft : pb.prompt) + '</textarea>' +
        '<label for="chatQuestion">Question (optional)</label>' +
        '<input id="chatQuestion" type="text" placeholder="e.g. What should I check first?" value="' + esc(state.chatQuestion || '') + '" />' +
        '<button type="button" id="btnAsk" class="btn btn-primary"' + disabled + '>Ask (read-only)</button>' +
        (state.chatReply ? '<div class="chat-reply" aria-live="polite">' + citationHtml(state.chatReply) + '</div>' : '') +
        (state.chatError ? '<div class="chat-reply chat-error" role="alert">' + esc(state.chatError) + '</div>' : '') +
        '<p class="hint">Uses the configured local model backend through the harness chat API in read-only mode; tool execution and writes are blocked.</p>' +
      '</div>';
    const ask = $('btnAsk');
    if (ask) ask.addEventListener('click', askAnalyst);
    const pbSel = $('playbookSelect');
    if (pbSel) pbSel.addEventListener('change', async () => {
      state.playbookId = pbSel.value || 'static';
      state.chatPromptDraft = null;
      state.chatQuestion = '';
      state.chatReply = '';
      state.chatError = '';
      await loadPlaybook();
      renderPlaybook();
    });
    el.querySelectorAll('.cite-link').forEach((btn) => btn.addEventListener('click', () => {
      const artId = btn.getAttribute('data-cite-artifact');
      if (artId) openViewer(artId);
    }));
  }

  async function selectCase(id) {
    if (state.busy) return;
    state.busy = true;
    try {
      const changed = state.activeId !== id;
      if (changed) {
        state.chatReply = ''; state.chatError = ''; state.chatQuestion = ''; state.chatPromptDraft = null;
        state.playbook = null; state.verify = null; state.report = null; state.markdown = '';
        state.timeline = []; state.viewer = null; state.board = null; state.reportDiff = null; state.playbookId = 'static';
      }
      await loadActive(id);
      await loadCases();
    } catch (e) {
      setStatus(String((e && e.message) || e), 'error');
    } finally {
      state.busy = false;
      renderCases(); renderCase(); renderPlaybook();
    }
  }

  function bindStatic() {
    $('newCaseForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const name = $('caseName').value.trim();
      if (!name) return;
      await run(async () => {
        const r = await api('/api/re/cases', { method: 'POST', json: { name, description: $('caseDescription').value.trim() } });
        $('newCaseForm').reset();
        if (state.activeId !== r.case.id) {
          state.chatReply = ''; state.chatError = ''; state.chatQuestion = ''; state.chatPromptDraft = null;
          state.playbook = null; state.verify = null;
        }
        state.activeId = r.case.id;
        await loadCases(); await loadActive(state.activeId);
      }, 'Case created.');
    });
    $('caseList').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-case-id]');
      if (btn) selectCase(btn.getAttribute('data-case-id'));
    });
    const caseSearch = $('caseSearch');
    if (caseSearch) caseSearch.addEventListener('input', () => { state.caseQuery = caseSearch.value; renderCases(); });
    const statusFilter = $('caseStatusFilter');
    if (statusFilter) statusFilter.addEventListener('change', () => { state.caseStatusFilter = statusFilter.value; renderCases(); });
    const caseBody = $('caseBody');
    if (caseBody) caseBody.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-view-artifact]');
      if (viewBtn) openViewer(viewBtn.getAttribute('data-view-artifact'));
    });
    const viewerClose = $('viewerClose');
    const viewerRoot = $('artifactViewer');
    if (viewerClose) viewerClose.addEventListener('click', () => { state.viewer = null; renderViewer(); });
    if (viewerRoot) viewerRoot.addEventListener('click', (e) => { if (e.target === viewerRoot) { state.viewer = null; renderViewer(); } });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && state.viewer) { state.viewer = null; renderViewer(); } });
    $('authToggle').addEventListener('click', () => showAuth($('authGate').hidden));
    $('authForm').addEventListener('submit', async (e) => {
      e.preventDefault();
      const t = $('tokenInput').value.trim();
      if (!t) return;
      try { sessionStorage.setItem('quarscope_token', t); } catch (err) {}
      showAuth(false);
      $('tokenInput').value = '';
      try { await refreshAll(); } catch (err) { setStatus(String((err && err.message) || err), 'error'); }
    });
    document.addEventListener('input', (e) => {
      if (e.target && e.target.id === 'chatPrompt') state.chatPromptDraft = e.target.value;
      if (e.target && e.target.id === 'chatQuestion') state.chatQuestion = e.target.value;
    });
  }

  async function init() {
    bindStatic();
    if (getToken()) showAuth(false);
    try { await refreshAll(); }
    catch (e) { setStatus(String((e && e.message) || e), 'error'); }
  }
  init();
})();
