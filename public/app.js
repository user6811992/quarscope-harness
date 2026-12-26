// Vendored locally so the web UI works with no internet connection.
import { h, render } from '/vendor/preact.mjs';
import { useState, useEffect, useRef, useCallback } from '/vendor/hooks.mjs';
import htm from '/vendor/htm.mjs';
const html = htm.bind(h);

// Auth token support: stored in sessionStorage, sent as Bearer on every API call.
function authToken() {
  try {
    const s = sessionStorage.getItem('quarscope_token');
    if (s) return s;
    // Migrate a legacy persisted token once, then delete the durable copy.
    const legacy = localStorage.getItem('quarscope_token');
    if (legacy) { sessionStorage.setItem('quarscope_token', legacy); localStorage.removeItem('quarscope_token'); return legacy; }
    return '';
  } catch (e) { return ''; }
}
function setAuthToken(t) {
  try {
    if (t) { sessionStorage.setItem('quarscope_token', t); localStorage.removeItem('quarscope_token'); }
    else { sessionStorage.removeItem('quarscope_token'); localStorage.removeItem('quarscope_token'); }
  } catch (e) {}
}
function authHeaders(extra) {
  const h = Object.assign({}, extra || {});
  const t = authToken();
  if (t) h.Authorization = 'Bearer ' + t;
  return h;
}

// Central API helper: throws on non-2xx so callers cannot report false success.
async function API(p, opts) {
  const o = Object.assign({}, opts || {});
  o.headers = authHeaders(o.headers);
  const r = await fetch(p, o);
  let body = null;
  try { body = await r.json(); } catch (e) { body = null; }
  if (!r.ok) {
    if (r.status === 401) window.dispatchEvent(new CustomEvent('quarscope-unauthorized'));
    const msg = (body && body.error) || ('HTTP ' + r.status);
    throw Object.assign(new Error(msg), { status: r.status, body });
  }
  return body;
}

// Fetch wrapper for streaming + non-JSON callers.
function apiFetch(p, opts) {
  const o = Object.assign({}, opts || {});
  o.headers = authHeaders(o.headers);
  return fetch(p, o);
}

let toastFn = null;
function toast(msg, type = 'info') { if (toastFn) toastFn(msg, type); }
function copyText(text) {
  const value = String(text == null ? '' : text);
  const fallback = () => {
    try {
      const ta = document.createElement('textarea');
      ta.value = value;
      ta.style.position = 'fixed'; ta.style.opacity = '0';
      document.body.appendChild(ta); ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      return ok;
    } catch (e) { return false; }
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(value).then(() => true, fallback);
  }
  return Promise.resolve(fallback());
}

function escapeHtml(s) { return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
function notify(title, body) {
  if (!('Notification' in window)) return;
  if (Notification.permission === 'granted') { new Notification(title, { body, icon: '/icon-192.png' }); }
  else if (Notification.permission !== 'denied') { Notification.requestPermission().then((p) => { if (p === 'granted') new Notification(title, { body, icon: '/icon-192.png' }); }); }
}

// ---------- Components ----------

function ToastContainer() {
  const [toasts, setToasts] = useState([]);
  useEffect(() => {
    toastFn = (msg, type) => {
      const id = Date.now() + Math.random();
      setToasts((t) => [...t, { id, msg, type, progress: null }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 4000);
    };
  }, []);
  return html`
    <div class="toast-container" role="status" aria-live="polite" aria-atomic="true">
      ${toasts.map((t) => html`<div class=${'toast toast-' + t.type}>${t.msg}</div>`)}
    </div>
  `;
}

function CommandPalette({ open, onClose, commands }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const inputRef = useRef(null);
  useEffect(() => { if (open && inputRef.current) inputRef.current.focus(); }, [open]);
  useEffect(() => { setSel(0); }, [q]);
  if (!open) return null;
  const filtered = commands.filter((c) => !q || c.label.toLowerCase().includes(q.toLowerCase()) || (c.keywords || '').toLowerCase().includes(q.toLowerCase()));
  return html`
    <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${onClose}>
      <div class="palette" onClick=${(e) => e.stopPropagation()}>
        <input ref=${inputRef} value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Type a command..." class="palette-input" />
        <div class="palette-list">
          ${filtered.map((c, i) => html`
            <div class=${'palette-item' + (i === sel ? ' selected' : '')} onClick=${() => { c.run(); onClose(); }} onMouseEnter=${() => setSel(i)}>
              <span class="palette-icon">${c.icon || '⚡'}</span>
              <span class="palette-label">${c.label}</span>
              ${c.shortcut ? html`<span class="palette-shortcut">${c.shortcut}</span>` : null}
            </div>
          `)}
          ${filtered.length === 0 ? html`<div class="palette-empty">No matching commands</div>` : null}
        </div>
      </div>
    </div>
  `;
}

function OnboardingWizard({ onComplete }) {
  const [step, setStep] = useState(0);
  const [backend, setBackend] = useState('llamacpp');
  const [model, setModel] = useState('');
  const [token, setToken] = useState('');
  const steps = ['Welcome', 'Backend', 'Model', 'Security', 'Done'];

  async function finish() {
    try {
      const body = { BACKEND_TYPE: backend };
      if (model) body.QUARSCOPE_MODEL = model;
      if (token) body.QUARSCOPE_TOKEN = token;
      const r = await apiFetch('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (!r.ok) {
        let msg = 'HTTP ' + r.status;
        try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (e) {}
        throw new Error(msg);
      }
      // Keep the UI authenticated after enabling a token.
      if (token) setAuthToken(token.trim());
    } catch (e) {
      console.error('config save failed:', e);
      toast('Setup failed: ' + (e && e.message ? e.message : e), 'error');
      return;
    }
    try { localStorage.setItem('onboarded', '1'); } catch (e) {}
    // Reflect the saved backend/model in the app state: Config → Discover shows
    // it, and without this it kept showing 'auto' until config was saved again.
    const saved = { BACKEND_TYPE: backend };
    if (model) saved.QUARSCOPE_MODEL = model;
    onComplete(saved);
  }

  return html`
    <div class="onboarding">
      <div class="onboarding-card">
        <div class="onboarding-progress">
          ${steps.map((s, i) => html`<div class=${'step-dot' + (i <= step ? ' active' : '') + (i === step ? ' current' : '')}>${i + 1}</div>`)}
        </div>
        <h2>${steps[step]}</h2>
        ${step === 0 ? html`
          <p>Welcome to <strong>QuarScope Harness</strong> — a local-first, privacy-first AI agent harness.</p>
          <p>This wizard will help you set up your backend, model, and security in under a minute.</p>
        ` : null}
        ${step === 1 ? html`
          <p>Choose your AI backend:</p>
          <div class="option-grid">
            ${['llamacpp', 'vllm', 'sglang', 'lmstudio', 'strata', 'openai'].map((b) => html`
              <button class=${'option-btn' + (backend === b ? ' selected' : '')} onClick=${() => setBackend(b)}>${b}</button>
            `)}
          </div>
          <p class="hint">llama.cpp is the reference backend; vLLM and SGLang for throughput. All are OpenAI-compatible.</p>
        ` : null}
        ${step === 2 ? html`
          <p>Enter a model name (or leave blank to configure later):</p>
          <input class="onboarding-input" value=${model} onInput=${(e) => setModel(e.target.value)} placeholder="the model id your backend serves" />
          <p class="hint">No model is bundled: download a GGUF separately and point data/local.json at it, or use the model already served by your backend.</p>
        ` : null}
        ${step === 3 ? html`
          <p>Set an auth token (recommended for security):</p>
          <input class="onboarding-input" type="password" value=${token} onInput=${(e) => setToken(e.target.value)} placeholder="Leave blank for open mode" />
          <p class="hint">In open mode, anyone on your network can access the harness. A token is strongly recommended.</p>
        ` : null}
        ${step === 4 ? html`
          <p>Setup saved. Chat is ready once your backend is serving a model.</p>
          <p class="hint">Use <kbd>Ctrl+K</kbd> to open the command palette anytime. Press <kbd>?</kbd> for help.</p>
        ` : null}
        <div class="onboarding-actions">
          ${step > 0 ? html`<button class="btn-secondary" onClick=${() => setStep(step - 1)}>Back</button>` : null}
          ${step < steps.length - 1
            ? html`<button class="btn-primary" onClick=${() => setStep(step + 1)}>Next</button>`
            : html`<button class="btn-primary" onClick=${finish}>Get Started</button>`}
        </div>
      </div>
    </div>
  `;
}

function AboutPanel({ info, onClose }) {
  const v = info || {};
  const repo = v.repo || 'https://github.com/user6811992/quarscope-harness';
  const coffee = v.coffee || 'https://buymeacoffee.com/quarscope';
  return html`
    <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${onClose}>
      <div class="modal help-modal" onClick=${(e) => e.stopPropagation()}>
        <h2>About QuarScope Harness</h2>
        <p class="hint">A local-only AI agent harness for reverse engineering and security work. Runs on your machine; bring your own model backend.</p>
        <div class="help-section">
          <ul>
            <li><strong>Version:</strong> v${v.version || v.current || 'unknown'}</li>
            <li><strong>Node:</strong> ${v.node || 'unknown'}</li>
            <li><strong>License:</strong> MIT</li>
            <li><strong>GitHub:</strong> <a href=${repo} target="_blank" rel="noreferrer">${repo}</a></li>
          </ul>
        </div>
        <p class="hint">${v.updateAvailable && v.latest ? 'Update available: v' + v.latest : 'Up to date.'}</p>
        <div class="modal-actions">
          <a class="btn-primary" href="/re.html">QuarScope RE cases</a>
          <a class="btn-secondary" href=${repo} target="_blank" rel="noreferrer">Open GitHub</a>
          <a class="btn-secondary" href=${coffee} target="_blank" rel="noreferrer">Buy me a coffee</a>
          <button class="btn-secondary" onClick=${onClose}>Close</button>
        </div>
      </div>
    </div>
  `;
}

function HelpPanel({ onClose }) {
  const sections = [
    { title: 'Chat', items: ['Enter — send message', 'Shift+Enter — new line', 'Ctrl+K — command palette', 'Ctrl+N — new chat', 'Ctrl+, — settings', 'Ctrl+/ or ? — help'] },
    { title: 'Commands', items: ['/help — list all commands', '/clear — clear chat', '/model <name> — switch model', '/compact — compact context', '/tools — list tools', '/diff-review — review changes'] },
    { title: 'Tips', items: ['Drag & drop files to attach', 'Use /squeeze <url>|<question> to extract answers', 'Type /providers to see available backends'] },
  ];
  return html`
    <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${onClose}>
      <div class="modal help-modal" onClick=${(e) => e.stopPropagation()}>
        <h2>Help & Shortcuts</h2>
        ${sections.map((s) => html`
          <div class="help-section">
            <h3>${s.title}</h3>
            <ul>${s.items.map((i) => html`<li>${i}</li>`)}</ul>
          </div>
        `)}
        <button class="btn-primary" onClick=${onClose}>Close</button>
      </div>
    </div>
  `;
}

function ConfigModal({ cfg, setCfg, onClose }) {
  const [local, setLocal] = useState(cfg);
  const [saving, setSaving] = useState(false);
  useEffect(() => { API('/api/config').then(setLocal); }, []);
  async function save() {
    setSaving(true);
    try {
      await apiFetch('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(local) }).then(async (r) => {
        if (!r.ok) { let e = 'HTTP ' + r.status; try { const b = await r.json(); if (b && b.error) e = b.error; } catch (_) {} throw new Error(e); }
      });
      setCfg(local);
      toast('Configuration saved', 'success');
      onClose();
    } catch (e) {
      toast('Save failed: ' + e.message, 'error');
    }
    setSaving(false);
  }
  const keys = ['BACKEND_TYPE', 'BACKEND_URL', 'QUARSCOPE_MODEL', 'REA_BIN', 'GHIDRA_MCP_URL', 'CRAFT_BIN', 'sttUrl', 'ttsUrl'];
  const [tab, setTab] = useState('config');
  const [models, setModels] = useState([]);
  const [scanResults, setScanResults] = useState([]);
  const [scanBackend, setScanBackend] = useState('');
  const [showAllTypes, setShowAllTypes] = useState(false);
  const [showAdapters, setShowAdapters] = useState(false);
  const [hfQuery, setHfQuery] = useState('');
  const [hfResults, setHfResults] = useState([]);
  const [scanning, setScanning] = useState(false);
  const [showScanBrowser, setShowScanBrowser] = useState(false);
  const [browseData, setBrowseData] = useState({ dir: '', parent: null, dirs: [] });
  const [searching, setSearching] = useState(false);
  const [scanRoot, setScanRoot] = useState('');
  const [hw, setHw] = useState(null);
  const [connProfiles, setConnProfiles] = useState([]);
  const [connDraft, setConnDraft] = useState({ name: '', backendType: 'llamacpp', backendUrl: '', model: '' });
  const [projectRoot, setProjectRoot] = useState('');
  const [projectForce, setProjectForce] = useState(false);
  const [projectResult, setProjectResult] = useState(null);
  const [trust, setTrust] = useState([]);
  const [safety, setSafety] = useState(null);
  const [safetyBusy, setSafetyBusy] = useState('');
  const [backendType, setBackendType] = useState('llamacpp');
  const [backendModel, setBackendModel] = useState('');
  const [backendInfo, setBackendInfo] = useState(null);
  const [backendBusy, setBackendBusy] = useState(false);
  const [backendConfirm, setBackendConfirm] = useState(false);
  const [hwProfiles, setHwProfiles] = useState([]);
  const [hwActive, setHwActive] = useState(null);
  const [hwProfileName, setHwProfileName] = useState('');
  const [hwImportText, setHwImportText] = useState('');
  const [canaryRoot, setCanaryRoot] = useState('');
  const [canaryResult, setCanaryResult] = useState(null);
  const [registrySpec, setRegistrySpec] = useState(null);

  async function loadTrust() {
    try { const d = await API('/api/models/trust'); setTrust(d.models || []); } catch (e) { setTrust([]); }
  }
  useEffect(() => { if (tab === 'models' || tab === 'discover') loadTrust(); }, [tab]);
  useEffect(() => { if (tab === 'hardware') API('/api/hardware').then(setHw).catch(() => setHw(null)); }, [tab]);
  useEffect(() => { if (tab === 'config') loadConnProfiles(); }, [tab]);

  async function checkModel(path, kind) {
    setSafetyBusy(kind + ':' + path);
    try {
      let d;
      if (kind === 'fit') {
        d = await API('/api/models/fit', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: path }) });
        toast(d.ok ? (d.fits ? 'Fits: ' + d.need + ' GB needed' : 'Does not fit') : 'Fit check failed: ' + (d.error || 'unknown'), d.ok && d.fits ? 'success' : 'error');
      } else if (kind === 'preflight') {
        d = await API('/api/models/preflight', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ model: path }) });
        const n = (d.warnings || []).length;
        toast(n ? 'Preflight: ' + n + ' warning(s)' : 'Preflight: no template warnings', n ? 'error' : 'success');
        loadTrust();
      } else {
        d = await API('/api/models/trust/canary', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path }) });
        const cases = d.canary && Array.isArray(d.canary.cases) ? d.canary.cases : [];
        toast(d.ok ? 'Canary: ' + (d.canary ? d.canary.score : 0) + '/' + cases.length + ' passed' : 'Canary failed: ' + (d.error || 'unknown'), d.ok && d.canary && d.canary.passed ? 'success' : 'error');
        loadTrust();
      }
      setSafety({ path, kind, result: d });
    } catch (e) { toast('Model check failed: ' + e.message, 'error'); }
    setSafetyBusy('');
  }

  async function toggleTrust(sha256, trusted) {
    try {
      await API('/api/models/trust', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sha256, trusted }) });
      toast(trusted ? 'Model marked trusted' : 'Model marked unreviewed', 'success');
      loadTrust();
    } catch (e) { toast('Trust update failed: ' + e.message, 'error'); }
  }

  async function loadConnProfiles() {
    try { const d = await API('/api/connection-profiles'); setConnProfiles(d.profiles || []); }
    catch (e) { setConnProfiles([]); }
  }
  async function saveConnProfile() {
    if (!connDraft.name.trim()) { toast('Profile name required', 'error'); return; }
    try {
      await API('/api/connection-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', name: connDraft.name, profile: connDraft }) });
      toast('Connection profile saved', 'success');
      setConnDraft({ ...connDraft, name: '' });
      loadConnProfiles();
    } catch (e) { toast('Save failed: ' + e.message, 'error'); }
  }
  async function applyConnProfile(name) {
    try {
      const r = await API('/api/connection-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apply', name }) });
      setLocal({ ...local, BACKEND_TYPE: r.type, BACKEND_URL: r.url, QUARSCOPE_MODEL: r.model || local.QUARSCOPE_MODEL });
      setCfg({ ...cfg, BACKEND_TYPE: r.type, BACKEND_URL: r.url, QUARSCOPE_MODEL: r.model || cfg.QUARSCOPE_MODEL });
      toast('Applied ' + name, 'success');
    } catch (e) { toast('Apply failed: ' + e.message, 'error'); }
  }
  async function removeConnProfile(name) {
    try {
      await API('/api/connection-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'remove', name }) });
      toast('Removed ' + name, 'success');
      loadConnProfiles();
    } catch (e) { toast('Remove failed: ' + e.message, 'error'); }
  }

  async function initProject() {
    if (!projectRoot.trim()) { toast('Project path required', 'error'); return; }
    try {
      const d = await API('/api/project/init', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root: projectRoot.trim(), force: projectForce }) });
      setProjectResult(d);
      toast('Scaffolded ' + d.root, 'success');
    } catch (e) { toast('Scaffold failed: ' + e.message, 'error'); }
  }

  async function loadBackendTab() {
    try {
      const d = await API('/api/backend/setup?type=' + encodeURIComponent(backendType));
      setBackendInfo(d);
    } catch (e) { setBackendInfo({ ok: false, error: e.message }); }
    try {
      const h = await API('/api/hardware-profiles');
      setHwProfiles(h.profiles || []);
      setHwActive(h.active || null);
    } catch (e) { setHwProfiles([]); setHwActive(null); }
  }
  useEffect(() => { if (tab === 'backend') loadBackendTab(); }, [tab, backendType]);
  async function backendRun(action) {
    setBackendBusy(true);
    try {
      const type = backendType;
      const model = backendModel.trim();
      let r;
      if (action === 'status') r = await API('/api/backend/setup?type=' + encodeURIComponent(type));
      else if (action === 'plan') r = await API('/api/backend/lifecycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'plan', type }) });
      else if (action === 'stop') r = await API('/api/backend/lifecycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'stop', type }) });
      else r = await API('/api/backend/lifecycle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'start', type, install: action === 'install', start: true, model: model || undefined, confirmed: backendConfirm === true }) });
      setBackendInfo(r);
      toast(r && r.ok === false ? 'Backend: ' + (r.error || 'not ready') : 'Backend ' + action + ' complete', r && r.ok === false ? 'error' : 'success');
    } catch (e) { toast('Backend ' + action + ' failed: ' + e.message, 'error'); }
    setBackendBusy(false);
  }
  async function reloadHwProfiles() {
    try {
      const h = await API('/api/hardware-profiles');
      setHwProfiles(h.profiles || []);
      setHwActive(h.active || null);
    } catch (e) { toast('Hardware profiles failed: ' + e.message, 'error'); }
  }
  async function saveSuggestedHwProfile() {
    try {
      const s = await API('/api/hardware-profiles/suggest');
      if (!s || s.ok === false) throw new Error((s && s.error) || 'suggest failed');
      const name = hwProfileName.trim() || (s.profile && s.profile.name) || 'detected-profile';
      const r = await API('/api/hardware-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save', name, profile: Object.assign({}, s.profile || {}, { name }) }) });
      if (r && r.ok === false) throw new Error(r.error || 'save failed');
      toast('Saved portable profile: ' + name, 'success');
      setHwProfileName('');
      reloadHwProfiles();
    } catch (e) { toast('Save profile failed: ' + e.message, 'error'); }
  }
  async function applyHwProfile(name) {
    try {
      const r = await API('/api/hardware-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'apply', name }) });
      if (r && r.ok === false) throw new Error(r.error || 'apply failed');
      toast('Applied hardware profile: ' + name, 'success');
      reloadHwProfiles();
    } catch (e) { toast('Apply profile failed: ' + e.message, 'error'); }
  }
  async function deleteHwProfile(name) {
    try {
      const r = await API('/api/hardware-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'remove', name }) });
      if (r && r.ok === false) throw new Error(r.error || 'remove failed');
      toast('Removed profile: ' + name, 'info');
      reloadHwProfiles();
    } catch (e) { toast('Remove profile failed: ' + e.message, 'error'); }
  }
  async function exportHwProfile(name) {
    try {
      const r = await API('/api/hardware-profiles/export?name=' + encodeURIComponent(name));
      if (!r || r.ok === false) throw new Error((r && r.error) || 'export failed');
      setHwImportText(r.json || '');
      toast('Profile JSON loaded below - copy or share it', 'info');
    } catch (e) { toast('Export failed: ' + e.message, 'error'); }
  }
  async function importHwProfile() {
    try {
      const r = await API('/api/hardware-profiles', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'import', json: hwImportText }) });
      if (r && r.ok === false) throw new Error(r.error || 'import failed');
      toast('Imported profile (not applied automatically)', 'success');
      setHwImportText('');
      reloadHwProfiles();
    } catch (e) { toast('Import failed: ' + e.message, 'error'); }
  }
  async function runCanaryBatch() {
    if (!canaryRoot.trim()) { toast('Model folder path required', 'error'); return; }
    try {
      const r = await API('/api/models/canary/batch', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ root: canaryRoot.trim(), limit: 10 }) });
      setCanaryResult(r);
      toast('Batch canary: ' + (r.passed || 0) + ' passed, ' + (r.failed || 0) + ' failed, ' + (r.errors || 0) + ' errors', 'info');
    } catch (e) { setCanaryResult({ error: e.message }); toast('Batch canary failed: ' + e.message, 'error'); }
  }
  async function exportRegistry() {
    try {
      const r = await API('/api/models/export');
      setRegistrySpec(r);
      toast('Model registry exported (no local paths)', 'success');
    } catch (e) { toast('Registry export failed: ' + e.message, 'error'); }
  }

  useEffect(() => {
    if (tab === 'models') {
      API('/api/models').then((d) => setModels(d.models || [])).catch(() => {});
    }
  }, [tab]);

  async function scanDrives() {
    setScanning(true);
    try {
      const url = scanRoot ? '/api/models/scan?roots=' + encodeURIComponent(scanRoot) : '/api/models/scan';
      const d = await API(url);
      setScanResults(d.models || []);
      setScanBackend(d.backend || '');
      toast('Found ' + (d.models || []).length + ' models', 'success');
    } catch (e) { toast('Scan failed: ' + e.message, 'error'); }
    setScanning(false);
  }

  async function browseScanRoot() {
    setShowScanBrowser(true);
    await loadBrowseDir(scanRoot.trim() || '');
  }

  async function loadBrowseDir(dir) {
    try {
      const d = await API('/api/fs/list?dir=' + encodeURIComponent(dir || ''));
      setBrowseData(d && Array.isArray(d.dirs) ? d : { dir: '', parent: null, dirs: [] });
    } catch (e) { toast('Browse failed: ' + e.message, 'error'); setShowScanBrowser(false); }
  }

  async function searchHF() {
    if (!hfQuery.trim()) return;
    setSearching(true);
    try {
      const d = await API('/api/models/hf-search?q=' + encodeURIComponent(hfQuery));
      setHfResults(d.results || []);
      toast('Found ' + (d.results || []).length + ' models', 'info');
    } catch (e) { toast('Search failed: ' + e.message, 'error'); }
    setSearching(false);
  }

  const wantScanType = ['llamacpp', 'lmstudio', 'ollama'].includes(scanBackend) ? 'gguf' : (scanBackend === 'vllm' ? 'safetensors' : null);
  const visibleScan = scanResults.filter((m) => {
    if (!showAdapters && m.adapter) return false;
    if (showAllTypes || !wantScanType) return true;
    return m.type === wantScanType || m.type === scanBackend;
  });

  const gpuNames = hw ? Array.from(new Set([]
    .concat((hw.hardware.gpus || []).map((g) => g.name))
    .concat(hw.hardware.gpus && hw.hardware.gpus.length ? [] : (hw.hardware.gpu && hw.hardware.gpu.info ? [String(hw.hardware.gpu.info).split(',')[0].trim()] : []))
    .concat((hw.capabilities && hw.capabilities.vulkan && hw.capabilities.vulkan.devices || []).map((d) => d.deviceName))
    .concat((hw.capabilities && hw.capabilities.cuda && hw.capabilities.cuda.devices || []).map((d) => d.name))
    .filter(Boolean))) : [];

  return html`
    <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${onClose}>
      <div class="modal" style="max-width: 700px" onClick=${(e) => e.stopPropagation()}>
        <h2>Configuration & Models</h2>
        <div class="tab-bar">
          <button class=${'tab' + (tab === 'config' ? ' active' : '')} onClick=${() => setTab('config')}>Config</button>
          <button class=${'tab' + (tab === 'models' ? ' active' : '')} onClick=${() => setTab('models')}>Models</button>
          <button class=${'tab' + (tab === 'discover' ? ' active' : '')} onClick=${() => setTab('discover')}>Discover</button>
          <button class=${'tab' + (tab === 'hardware' ? ' active' : '')} onClick=${() => setTab('hardware')}>Hardware</button>
          <button class=${'tab' + (tab === 'backend' ? ' active' : '')} onClick=${() => setTab('backend')}>Backend</button>
        </div>
        ${tab === 'config' ? html`
          ${keys.map((k) => html`
            <label>${k}
              <input value=${local[k] || ''} onInput=${(e) => setLocal({ ...local, [k]: e.target.value })} />
            </label>
          `)}
          <label>BACKEND_API_KEY
            <input type="password" autocomplete="off" value=${local.BACKEND_API_KEY || ''} placeholder=${local.BACKEND_API_KEY_SET ? 'stored — type to replace, clear to remove' : 'not set'} onInput=${(e) => setLocal({ ...local, BACKEND_API_KEY: e.target.value })} />
          </label>
          <p class="hint">For OpenAI-compatible cloud providers (OpenAI, OpenRouter, Groq, DeepSeek, Together, ...). Stored in data/settings.json, which is gitignored; the API only reports whether a key is set.</p>
          <p class="hint">${local.proxy ? 'Outbound proxy: ' + local.proxy : 'No outbound proxy. Set "proxy" in data/local.json and restart; local model traffic stays direct via NO_PROXY.'}</p>
          <div class="discover-section" style="margin-top:16px">
            <h3>Connection profiles</h3>
            <p class="hint">Save backend type, URL and model presets. API keys stay in data/settings.json and are not stored here.</p>
            <div style="display:grid;grid-template-columns:1fr 1fr;gap:6px">
              <input placeholder="Profile name" value=${connDraft.name} onInput=${(e) => setConnDraft({ ...connDraft, name: e.target.value })} />
              <input placeholder="Type (llamacpp, ollama, lmstudio, openai)" value=${connDraft.backendType} onInput=${(e) => setConnDraft({ ...connDraft, backendType: e.target.value })} />
              <input placeholder="Backend URL (http://...)" value=${connDraft.backendUrl} onInput=${(e) => setConnDraft({ ...connDraft, backendUrl: e.target.value })} />
              <input placeholder="Model (optional)" value=${connDraft.model} onInput=${(e) => setConnDraft({ ...connDraft, model: e.target.value })} />
            </div>
            <button class="btn-secondary" onClick=${saveConnProfile}>Save profile</button>
            ${connProfiles.length ? connProfiles.map((p) => html`
              <div class="model-item">
                <span class="model-name">${p.name}</span>
                <span class="hint">${p.backendType}${p.backendUrl ? ' · ' + p.backendUrl : ''}${p.model ? ' · ' + p.model : ''}</span>
                <button class="btn-sm" onClick=${() => applyConnProfile(p.name)}>Apply</button>
                <button class="btn-sm" onClick=${() => removeConnProfile(p.name)}>Delete</button>
              </div>
            `) : html`<p class="hint">No saved profiles.</p>`}
          </div>
          <div class="discover-section" style="margin-top:16px">
            <h3>Project scaffold</h3>
            <p class="hint">Writes AGENTS.md and PATH_RULES.md into a project. Existing files are kept unless Force is checked.</p>
            <div class="search-bar">
              <input value=${projectRoot} onInput=${(e) => setProjectRoot(e.target.value)} placeholder="C:\\path\\to\\project" style="flex:1" />
              <label class="muted" style="display:flex;align-items:center;gap:4px"><input type="checkbox" checked=${projectForce} onChange=${(e) => setProjectForce(e.target.checked)} /> Force</label>
              <button class="btn-secondary" onClick=${initProject}>Scaffold</button>
            </div>
            ${projectResult ? html`<p class="hint">${projectResult.created.length} created, ${projectResult.skipped.length} kept · ${projectResult.root}</p>` : null}
          </div>
        ` : null}
        ${tab === 'models' ? html`
          <div class="model-list">
            <h3>Installed Models</h3>
            ${models.length === 0 ? html`<p class="hint">No models found. Start a local server (llama.cpp, LM Studio, vLLM) and refresh.</p>` : null}
            ${models.map((m) => html`
              <div class="model-item">
                <span class="model-name">${m.name || m}</span>
                <button class="btn-sm" onClick=${async () => {
                  const selected = m.name || m;
                  setLocal({ ...local, QUARSCOPE_MODEL: selected });
                  try {
                    const r = await apiFetch('/api/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ QUARSCOPE_MODEL: selected }) });
                    if (!r.ok) {
                      let msg = 'HTTP ' + r.status;
                      try { const j = await r.json(); if (j && j.error) msg = j.error; } catch (e) {}
                      throw new Error(msg);
                    }
                    setCfg({ ...cfg, QUARSCOPE_MODEL: selected });
                    toast('Selected ' + selected, 'success');
                  } catch (e) { toast('Failed to set model: ' + e.message, 'error'); }
                }}>Use</button>
              </div>
            `)}
            <button class="btn-secondary" onClick=${() => API('/api/models').then((d) => setModels(d.models || []))}>Refresh</button>
            <h3 style="margin-top:16px">Model trust ledger</h3>
            ${trust.length === 0 ? html`<p class="hint">No pinned models yet. Scan a local GGUF under Discover and run Fit / Preflight / Canary.</p>` : trust.slice(0, 20).map((m) => html`
              <div class="model-item">
                <span class="model-name">${m.pathHint || String(m.sha256 || '').slice(0, 12)}</span>
                <span class="hint">${m.trusted ? 'trusted' : 'unreviewed'}${m.canary ? ' · canary ' + m.canary.score + '/' + (Array.isArray(m.canary.cases) ? m.canary.cases.length : '?') : ' · canary not run'}${m.preflight && Array.isArray(m.preflight.warnings) && m.preflight.warnings.length ? ' · ⚠ ' + m.preflight.warnings.length : ''}</span>
                <button class="btn-sm" onClick=${() => toggleTrust(m.sha256, !m.trusted)}>${m.trusted ? 'Untrust' : 'Trust'}</button>
              </div>
            `)}
          </div>
        ` : null}
        ${tab === 'discover' ? html`
          <div class="discover-section">
            <h3>Scan for Local Models</h3>
            <p class="hint">Active backend: <strong>${cfg.BACKEND_TYPE || 'auto'}</strong>. Leave the path empty to scan every fixed drive (up to 15 seconds), or pick a folder.</p>
            <div class="search-bar">
              <input value=${scanRoot} onInput=${(e) => setScanRoot(e.target.value)} placeholder="All drives, or a path (e.g. D:\\models)" style="flex:1" />
              <button class="btn-secondary" onClick=${browseScanRoot}>Browse</button>
              <button class="btn-primary" onClick=${scanDrives} disabled=${scanning}>${scanning ? 'Scanning...' : 'Scan'}</button>
            </div>
            <div style="display:flex;gap:14px;align-items:center;margin-top:6px">
              <label class="muted" style="display:flex;align-items:center;gap:4px;font-size:12px"><input type="checkbox" checked=${showAllTypes} onChange=${(e) => setShowAllTypes(e.target.checked)} /> All file types</label>
              <label class="muted" style="display:flex;align-items:center;gap:4px;font-size:12px"><input type="checkbox" checked=${showAdapters} onChange=${(e) => setShowAdapters(e.target.checked)} /> Show adapters</label>
            </div>
            ${scanResults.length > 0 ? html`
              <div class="scan-results">
                <p class="hint">Showing ${visibleScan.length} of ${scanResults.length}${wantScanType && !showAllTypes ? ' · ' + wantScanType.toUpperCase() + ' for ' + scanBackend : ''}</p>
                ${visibleScan.slice(0, 100).map((m) => html`
                  <div class="scan-item">
                    <span class="model-name" title=${m.path || ''}>${m.name}</span>
                    <span class="hint">${m.sizeGB > 0 ? m.sizeGB + ' GB' : ''} ${m.type ? '[' + m.type + ']' : ''}${m.shards > 1 ? ' · ' + m.shards + ' parts' : ''}${m.adapter ? ' · adapter' : ''}</span>
                    ${m.safety && m.safety.warnings && m.safety.warnings.length ? html`<span class="hint" title=${m.safety.warnings.join('; ')}>⚠️ Model review: ${m.safety.warnings[0]}</span>` : null}
                    ${m.path ? html`<button class="btn-sm" onClick=${() => { setLocal({ ...local, QUARSCOPE_MODEL: m.path }); toast('Selected ' + m.name, 'info'); }}>Use</button>` : null}
                    ${m.path && /\.gguf$/i.test(m.path) ? html`
                      <button class="btn-sm" disabled=${!!safetyBusy} onClick=${() => checkModel(m.path, 'fit')}>Fit</button>
                      <button class="btn-sm" disabled=${!!safetyBusy} onClick=${() => checkModel(m.path, 'preflight')}>Preflight</button>
                      <button class="btn-sm" disabled=${!!safetyBusy} onClick=${() => checkModel(m.path, 'canary')}>Canary</button>
                    ` : null}
                    ${m.path && !m.path.includes('://') ? html`<span class="scan-path" title=${m.path}>${m.path.replace(/[\\/][^\\/]+$/, '')}</span>` : null}
                  </div>
                `)}
                ${visibleScan.length === 0 ? html`<p class="hint">No usable files for this backend. Check All file types.</p>` : null}
              </div>
            ` : html`<p class="hint">No models found. Try scanning a specific directory or changing the backend.</p>`}
            ${safety ? html`
              <div class="discover-section" style="margin-top:12px">
                <h3>Model check</h3>
                <p class="hint">${safety.path}</p>
                ${safety.kind === 'fit' ? html`
                  <p class="hint">${safety.result.ok ? (safety.result.fits ? 'Fits' : 'Does not fit') + (safety.result.need ? ' · needs ' + safety.result.need + ' GB' : '') : safety.result.error}</p>
                  ${safety.result.command ? html`<code>${safety.result.command}</code>` : null}
                ` : null}
                ${safety.kind === 'preflight' ? html`<p class="hint">${safety.result.warnings && safety.result.warnings.length ? safety.result.warnings.join('; ') : 'No chat-template warnings.'}</p>` : null}
                ${safety.kind === 'canary' ? html`<p class="hint">${safety.result.ok && safety.result.canary ? safety.result.canary.score + '/' + (Array.isArray(safety.result.canary.cases) ? safety.result.canary.cases.length : '?') + ' passed' : (safety.result.error || 'Canary failed')}</p>` : null}
              </div>
            ` : null}
            <h3 style="margin-top: 16px">Find on HuggingFace</h3>
            <p class="hint">Search for GGUF repositories. Open a repo, download a GGUF that fits your hardware, then point data/local.json at it. QuarScope does not download weights.</p>
            <div class="search-bar">
              <input value=${hfQuery} onInput=${(e) => setHfQuery(e.target.value)} placeholder="e.g. GGUF, instruct" style="flex:1" onKeyDown=${(e) => { if (e.key === 'Enter') searchHF(); }} />
              <button class="btn-primary" onClick=${searchHF} disabled=${searching}>${searching ? 'Searching...' : 'Search'}</button>
            </div>
            ${hfResults.length > 0 ? html`
              <div class="hf-results">
                <p class="hint">Found ${hfResults.length} models</p>
                ${hfResults.map((m) => html`
                  <div class="hf-item">
                    <span class="model-name">${m.id}</span>
                    <span class="hint">${(m.downloads || 0).toLocaleString()} downloads ${m.isGguf ? '✓ GGUF' : ''}</span>
                    <a class="btn-sm" style="text-decoration:none" href=${'https://huggingface.co/' + m.id} target="_blank" rel="noopener">Open</a>
                  </div>
                `)}
              </div>
            ` : null}
            ${hfResults.length === 0 && hfQuery && !searching ? html`<p class="hint">No results found. Try a broader search term like "llama", "mistral", or "phi".</p>` : null}
          </div>
        ` : null}
        ${tab === 'hardware' ? html`
          <div class="discover-section">
            <h3>Detected hardware</h3>
            ${hw ? html`
              <p class="hint">${hw.hardware.cpu} · ${hw.hardware.cores} cores · ${hw.hardware.totalRAM_GB} GB RAM · ${gpuNames.length ? gpuNames.join(', ') : 'no GPU detected'}</p>
              <p class="hint">Vulkan: ${hw.capabilities && hw.capabilities.vulkan && hw.capabilities.vulkan.available ? ((hw.capabilities.vulkan.devices || []).map((d) => d.deviceName).filter(Boolean).join(', ') || 'available') : 'unavailable'} · CUDA: ${hw.capabilities && hw.capabilities.cuda && hw.capabilities.cuda.available ? ((hw.capabilities.cuda.devices || []).map((d) => d.name).filter(Boolean).join(', ') || 'available') : 'unavailable'} · Metal: ${hw.capabilities && hw.capabilities.metal ? 'yes' : 'no'}</p>
              <h3>Auto-tune (dry run)</h3>
              ${hw.autotune && hw.autotune.settings ? html`
                <p class="hint">Backend: <strong>${hw.autotune.settings.backendType}</strong> · context ${hw.autotune.settings.context} · tuning profile ${hw.autotune.profile} · tool budget ${hw.autotune.settings.toolBudget}</p>
                <p class="hint">${hw.autotune.note || ''}</p>
                <p class="hint">Profiles are budget presets, not model recommendations — choose the GGUF that fits your hardware and point data/local.json at it.</p>
              ` : html`<p class="hint">Auto-tune unavailable.</p>`}
            ` : html`<p class="hint">Probing hardware...</p>`}
            <button class="btn-secondary" onClick=${() => { setHw(null); API('/api/hardware').then(setHw).catch(() => setHw(null)); }}>Refresh</button>
          </div>
        ` : null}
        ${tab === 'backend' ? html`
          <div class="discover-section">
            <h3>Backend setup & lifecycle</h3>
            <p class="hint">Opt-in install/start for local backends. llama.cpp downloads official prebuilt binaries; model trust/canary/allowlist policy is enforced before launch. Offline mode blocks downloads.</p>
            <div class="search-bar">
              <select value=${backendType} onChange=${(e) => setBackendType(e.target.value)} aria-label="Backend type">
                <option value="llamacpp">llamacpp</option>
                <option value="lmstudio">lmstudio</option>
                <option value="vllm">vllm</option>
                <option value="openai">openai</option>
              </select>
              <input value=${backendModel} onInput=${(e) => setBackendModel(e.target.value)} placeholder="Model path (.gguf for llama.cpp)" style="flex:1" />
            </div>
            <label class="muted" style="display:flex;align-items:center;gap:4px;margin:6px 0">
              <input type="checkbox" checked=${backendConfirm} onChange=${(e) => setBackendConfirm(e.target.checked)} /> Confirm install/start (required)
            </label>
            <div style="display:flex;flex-wrap:wrap;gap:6px">
              <button class="btn-secondary" disabled=${backendBusy} onClick=${() => backendRun('status')}>Check status</button>
              <button class="btn-secondary" disabled=${backendBusy} onClick=${() => backendRun('plan')}>Plan</button>
              <button class="btn-secondary" disabled=${backendBusy || !backendConfirm} onClick=${() => backendRun('install')}>Install & start</button>
              <button class="btn-secondary" disabled=${backendBusy} onClick=${() => backendRun('stop')}>Stop owned</button>
            </div>
            ${backendInfo ? html`<pre class="compare-pre" style="max-height:180px;overflow:auto">${JSON.stringify(backendInfo, null, 2)}</pre>` : null}
          </div>
          <div class="discover-section">
            <h3>Portable hardware profiles</h3>
            <p class="hint">Validated profiles can be exported/imported as portable JSON; applying one updates backend, model, threads and context. Active: <strong>${hwActive ? hwActive.name : 'none'}</strong></p>
            <div class="search-bar">
              <input value=${hwProfileName} onInput=${(e) => setHwProfileName(e.target.value)} placeholder="Name for suggested profile (optional)" style="flex:1" />
              <button class="btn-secondary" onClick=${saveSuggestedHwProfile}>Save suggested</button>
            </div>
            ${hwProfiles.length ? hwProfiles.map((p) => html`
              <div class="model-item">
                <span class="model-name">${p.name}</span>
                <span class="hint">${p.backendType || ''}${p.engine ? ' - ' + p.engine : ''}${p.context ? ' - ctx ' + p.context : ''}${p.active ? ' - active' : ''}</span>
                <button class="btn-sm" onClick=${() => applyHwProfile(p.name)}>Apply</button>
                <button class="btn-sm" onClick=${() => exportHwProfile(p.name)}>Export</button>
                <button class="btn-sm" onClick=${() => deleteHwProfile(p.name)}>Delete</button>
              </div>
            `) : html`<p class="hint">No portable profiles saved yet.</p>`}
            <label>Import / exported profile JSON
              <textarea rows="3" value=${hwImportText} onInput=${(e) => setHwImportText(e.target.value)} placeholder='{"name":"my-profile","backendType":"llamacpp",...}'></textarea>
            </label>
            <button class="btn-secondary" disabled=${!hwImportText.trim()} onClick=${importHwProfile}>Import profile</button>
          </div>
          <div class="discover-section">
            <h3>Batch model canary & registry export</h3>
            <p class="hint">Batch canary scans a folder of local GGUF files sequentially and stores results in the trust ledger (requires llama.cpp harness-owned backend). Registry export contains portable metadata only, no local paths.</p>
            <div class="search-bar">
              <input value=${canaryRoot} onInput=${(e) => setCanaryRoot(e.target.value)} placeholder="Folder with .gguf files" style="flex:1" />
              <button class="btn-secondary" onClick=${runCanaryBatch}>Run batch canary</button>
              <button class="btn-secondary" onClick=${exportRegistry}>Export registry</button>
            </div>
            ${canaryResult ? html`<p class="hint">${canaryResult.error ? 'Error: ' + canaryResult.error : 'Scanned ' + (canaryResult.scanned || 0) + ' - passed ' + (canaryResult.passed || 0) + ', failed ' + (canaryResult.failed || 0) + ', errors ' + (canaryResult.errors || 0)}</p>` : null}
            ${registrySpec ? html`<pre class="compare-pre" style="max-height:180px;overflow:auto">${JSON.stringify(registrySpec, null, 2)}</pre>` : null}
          </div>
        ` : null}
        <div class="modal-actions">
          <button class="btn-primary" onClick=${save} disabled=${saving}>${saving ? 'Saving...' : 'Save'}</button>
          <button onClick=${onClose}>Close</button>
        </div>
      </div>
      ${showScanBrowser ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${(e) => { e.stopPropagation(); setShowScanBrowser(false); }}>
          <div class="modal" style="max-width: 640px; max-height: 80vh" onClick=${(e) => e.stopPropagation()}>
            <h2>Choose a model folder</h2>
            <p class="hint">${browseData.dir || 'Select a drive'}</p>
            <div style="display:flex;gap:6px;margin-bottom:8px">
              <button class="btn-sm" onClick=${() => loadBrowseDir('')}>Drives</button>
              ${browseData.parent ? html`<button class="btn-sm" onClick=${() => loadBrowseDir(browseData.parent)}>Up</button>` : null}
            </div>
            <div class="file-browser">
              <div class="file-list">
                ${(browseData.dirs || []).map((d) => html`
                  <div class="file-item dir" onClick=${() => loadBrowseDir(d.path)}>
                    <span class="file-icon">📁</span><span class="file-name">${d.name}</span>
                  </div>
                `)}
                ${(browseData.dirs || []).length === 0 ? html`<p class="hint">No subfolders.</p>` : null}
              </div>
            </div>
            <div class="modal-actions">
              <button class="btn-primary" disabled=${!browseData.dir} onClick=${() => { setScanRoot(browseData.dir); setShowScanBrowser(false); toast('Selected ' + browseData.dir, 'info'); }}>Use this folder</button>
              <button class="btn-secondary" onClick=${() => setShowScanBrowser(false)}>Cancel</button>
            </div>
          </div>
        </div>
      ` : null}
    </div>
  `;
}

function SessionSidebar({ open, onClose, onSelect }) {
  const [sessions, setSessions] = useState([]);
  const [q, setQ] = useState('');
  const [tagFilter, setTagFilter] = useState('');
  const [tagDraft, setTagDraft] = useState({});
  const load = () => API('/api/sessions').then((d) => setSessions(d.sessions || [])).catch(() => {});
  useEffect(() => { if (open) load(); }, [open]);
  const allTags = Array.from(new Set(sessions.flatMap((s) => s.tags || []))).sort();
  const filtered = sessions.filter((s) => {
    const text = ((s.title || '') + ' ' + (s.id || '')).toLowerCase();
    const matchesQ = !q || text.includes(q.toLowerCase());
    const matchesTag = !tagFilter || (s.tags || []).includes(tagFilter);
    return matchesQ && matchesTag;
  });
  async function saveTags(s) {
    const raw = tagDraft[s.id];
    if (raw == null) return;
    const tags = raw.split(',').map((t) => t.trim()).filter(Boolean);
    try {
      await API('/api/sessions/tags', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.id, tags }) });
      toast('Tags saved', 'success');
      setTagDraft((d) => { const n = Object.assign({}, d); delete n[s.id]; return n; });
      load();
    } catch (e) { toast('Tag save failed: ' + e.message, 'error'); }
  }
  if (!open) return null;
  return html`
    <div class="sidebar">
      <div class="sidebar-header">
        <h3>Sessions</h3>
        <label class="btn-sm" style="cursor:pointer;margin-right:4px">
          Import
          <input type="file" accept=".json" style="display:none" onChange=${async (e) => {
            const file = e.target.files && e.target.files[0];
            if (!file) return;
            const reader = new FileReader();
            reader.onload = async (ev) => {
              try {
                const data = JSON.parse(String(ev.target.result || '{}'));
                const sess = data.session || data;
                if (!sess.id) { toast('Invalid session file', 'error'); return; }
                await API('/api/sessions/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ session: sess }) });
                toast('Session imported: ' + sess.id, 'success');
                load();
              } catch (err) { toast('Import failed: ' + err.message, 'error'); }
            };
            reader.readAsText(file);
            e.target.value = '';
          }} />
        </label>
        <button class="sidebar-close" onClick=${onClose}>×</button>
      </div>
      <input class="sidebar-search" value=${q} onInput=${(e) => setQ(e.target.value)} placeholder="Search sessions..." />
      ${allTags.length ? html`
        <div class="tag-filter">
          <span class=${'tag-pill' + (tagFilter === '' ? ' active' : '')} onClick=${() => setTagFilter('')}>all</span>
          ${allTags.map((t) => html`<span class=${'tag-pill' + (tagFilter === t ? ' active' : '')} onClick=${() => setTagFilter(tagFilter === t ? '' : t)}>${t}</span>`)}
        </div>
      ` : null}
      <div class="sidebar-list">
        ${filtered.map((s) => html`
          <div class="session-item">
            <div class="session-title" onClick=${() => { onSelect(s); onClose(); }}>${s.title || s.id}</div>
            <div class="session-meta">${s.updated || ''}</div>
            <div class="session-tags">
              ${(s.tags || []).map((t) => html`<span class="tag-pill small">${t}</span>`)}
              <input
                class="tag-input"
                placeholder="+ tags (comma sep)"
                value=${tagDraft[s.id] != null ? tagDraft[s.id] : (s.tags || []).join(', ')}
                onInput=${(e) => setTagDraft((d) => Object.assign({}, d, { [s.id]: e.target.value }))}
                onKeyDown=${(e) => { if (e.key === 'Enter') { e.preventDefault(); e.stopPropagation(); saveTags(s); } }}
              />
            </div>
          </div>
        `)}
        ${filtered.length === 0 ? html`<div class="sidebar-empty">No sessions found</div>` : null}
      </div>
    </div>
  `;
}

// Word-level diff render: additions highlighted, deletions struck through.
function DiffText({ a, b }) {
  const tok = (s) => String(s || '').split(/(\s+)/).filter((t) => t !== '');
  const A = tok(a).slice(0, 3000);
  const B = tok(b).slice(0, 3000);
  const n = A.length, m = B.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = A[i] === B[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const out = [];
  let i = 0, j = 0, key = 0;
  while (i < n && j < m) {
    if (A[i] === B[j]) { out.push(html`<span key=${key++}>${A[i]}</span>`); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push(html`<del key=${key++}>${A[i]}</del>`); i++; }
    else { out.push(html`<ins key=${key++}>${B[j]}</ins>`); j++; }
  }
  while (i < n) out.push(html`<del key=${key++}>${A[i++]}</del>`);
  while (j < m) out.push(html`<ins key=${key++}>${B[j++]}</ins>`);
  return html`<pre class="compare-pre diff">${out}</pre>`;
}

function CopyButton({ text, className, title }) {
  const [label, setLabel] = useState('Copy');
  const onClick = async () => {
    const ok = await copyText(text);
    setLabel(ok ? 'Copied' : 'Failed');
    setTimeout(() => setLabel('Copy'), 1500);
  };
  return html`<button class=${'btn-sm ' + (className || '')} onClick=${onClick} title=${title || 'Copy'} aria-label=${title || 'Copy'}>${label}</button>`;
}

function shortArgs(args) {
  try {
    const s = JSON.stringify(args);
    return s.length > 160 ? s.slice(0, 160) + '\u2026' : s;
  } catch (e) { return ''; }
}

function Icon({ name }) {
  const paths = {
    plus: 'M12 5v14M5 12h14',
    shield: 'M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z',
    chat: 'M21 15a4 4 0 0 1-4 4H8l-5 3V7a4 4 0 0 1 4-4h10a4 4 0 0 1 4 4z',
    sessions: 'M4 6h16M4 12h16M4 18h10',
    search: 'M11 19a8 8 0 1 1 0-16 8 8 0 0 1 0 16zM21 21l-4.35-4.35',
    folder: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z',
    code: 'M8 6l-6 6 6 6M16 6l6 6-6 6',
    download: 'M12 3v12M7 10l5 5 5-5M5 21h14',
    command: 'M9 3a3 3 0 1 1-3 3v12a3 3 0 1 1 3-3h6a3 3 0 1 1 3 3V6a3 3 0 1 1-3 3z',
    plug: 'M9 2v6M15 2v6M7 8h10v4a5 5 0 0 1-10 0zM12 17v5',
    box: 'M21 8l-9-5-9 5 9 5 9-5zM3 8v8l9 5 9-5V8M12 13v8',
    flask: 'M9 3h6M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3',
    link: 'M10 13a5 5 0 0 0 7 0l2-2a5 5 0 0 0-7-7l-1 1M14 11a5 5 0 0 0-7 0l-2 2a5 5 0 0 0 7 7l1-1',
    clock: 'M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zM12 6v6l4 2',
    chart: 'M3 21h18M7 17V9M12 17V5M17 17v-6',
    sun: 'M12 4V2M12 22v-2M4 12H2M22 12h-2M5 5l1.5 1.5M18.5 18.5L20 20M5 19l1.5-1.5M18.5 5.5L20 4M12 16a4 4 0 1 1 0-8 4 4 0 0 1 0 8z',
    moon: 'M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z',
    settings: 'M12 15a3 3 0 1 1 0-6 3 3 0 0 1 0 6zM19.4 15a1.7 1.7 0 0 0 .34 1.87l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.7 1.7 0 0 0-1.87-.34 1.7 1.7 0 0 0-1 1.55V22a2 2 0 1 1-4 0v-.09a1.7 1.7 0 0 0-1.11-1.55 1.7 1.7 0 0 0-1.87.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-1.55-1H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.64 8.9a1.7 1.7 0 0 0-.34-1.87l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.7 1.7 0 0 0 1.87.34H9a1.7 1.7 0 0 0 1-1.55V3a2 2 0 1 1 4 0v.09a1.7 1.7 0 0 0 1 1.55 1.7 1.7 0 0 0 1.87-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.7 1.7 0 0 0-.34 1.87V9a1.7 1.7 0 0 0 1.55 1H22a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.55 1z',
    help: 'M9.1 9a3 3 0 1 1 5.8 1c0 2-3 2-3 4M12 17h.01M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20z',
    info: 'M12 22a10 10 0 1 1 0-20 10 10 0 0 1 0 20zM12 16v-4M12 8h.01',
    file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
    panel: 'M3 3h18v18H3zM15 3v18',
    split: 'M12 3v18M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z',
  };
  return html`<svg class="nav-svg" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d=${paths[name] || paths.chat} /></svg>`;
}

function NavButton({ icon, label, title, onClick }) {
  return html`<button class="nav-btn" onClick=${onClick} title=${title || label} aria-label=${label}>
    <span class="nav-icon" aria-hidden="true"><${Icon} name=${icon} /></span><span class="nav-label">${label}</span>
  </button>`;
}

function ToolTimeline({ tools }) {
  const visible = (tools || []).filter((t) => !String(t.name || '').startsWith('__'));
  if (visible.length === 0) return null;
  return html`
    <div class="tool-timeline">
      ${visible.map((t) => html`
        <div class=${'tool-item' + (t.ok === false ? ' tool-item-error' : '')}>
          <div class="tool-entry">
            <span class="tool-name">${t.name}</span>
            <span class="tool-status ${t.ok ? 'ok' : 'err'}">${t.ok ? '✓' : '✗'}</span>
            ${t.duration ? html`<span class="tool-duration">${t.duration}ms</span>` : null}
            ${t.resultPreview ? html`<${CopyButton} text=${t.resultPreview} className="tool-copy" title="Copy tool result" />` : null}
          </div>
          ${t.resultPreview ? (t.ok === false
            ? html`<pre class="tool-error">${String(t.resultPreview).slice(0, 600)}</pre>`
            : html`<pre class="tool-result">${String(t.resultPreview)}</pre>`) : null}
          ${t.args && Object.keys(t.args).length ? html`<div class="tool-args" title=${JSON.stringify(t.args)}>${shortArgs(t.args)}</div>` : null}
        </div>
      `)}
    </div>
  `;
}

function clampNumber(n, min, max) { return Math.min(max, Math.max(min, n)); }

function Resizer({ value, min, max, step, invert, resetValue, onChange, label, className }) {
  const drag = useRef(null);
  const [dragging, setDragging] = useState(false);
  const apply = (next) => onChange(clampNumber(next, min, max));
  const finish = (e) => {
    if (!drag.current) return;
    drag.current = null;
    setDragging(false);
    document.body.classList.remove('resizer-active');
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch (err) {}
  };
  return html`
    <div class=${'resizer ' + (className || '') + (dragging ? ' dragging' : '')}
      role="separator" aria-orientation="vertical" aria-label=${label}
      aria-valuemin=${min} aria-valuemax=${max} aria-valuenow=${Math.round(value)}
      tabIndex=${0} title="Drag to resize. Double-click to reset."
      onPointerDown=${(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        drag.current = { x: e.clientX, value };
        setDragging(true);
        document.body.classList.add('resizer-active');
        try { e.currentTarget.focus(); } catch (err) {}
        try { e.currentTarget.setPointerCapture(e.pointerId); } catch (err) {}
      }}
      onPointerMove=${(e) => {
        if (!drag.current) return;
        const delta = e.clientX - drag.current.x;
        apply(drag.current.value + (invert ? -delta : delta));
      }}
      onPointerUp=${finish} onPointerCancel=${finish} onLostPointerCapture=${finish}
      onDblClick=${() => apply(resetValue)}
      onKeyDown=${(e) => {
        if (e.key === 'Home') { e.preventDefault(); apply(min); return; }
        if (e.key === 'End') { e.preventDefault(); apply(max); return; }
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        const dir = e.key === 'ArrowRight' ? 1 : -1;
        apply(value + (invert ? -dir : dir) * step);
      }}></div>
  `;
}

function highlightSearch(text, query) {
  const esc = (s) => String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const q = String(query || '').trim();
  const escaped = esc(text);
  if (!q) return escaped;
  const safeQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  try { return escaped.replace(new RegExp(safeQ, 'gi'), (m) => '<mark class="search-highlight">' + m + '</mark>'); }
  catch (e) { return escaped; }
}
function App() {
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState('');
  const [currentSession, setCurrentSession] = useState(() => { try { return localStorage.getItem('currentSession') || 'default'; } catch (e) { return 'default'; } });
  const [promptHistory, setPromptHistory] = useState([]);
  const [historyIdx, setHistoryIdx] = useState(-1);
  const [loading, setLoading] = useState(false);
  const [ctx, setCtx] = useState({ tokens: 0, limit: 32768 });
  const [showConfig, setShowConfig] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [versionInfo, setVersionInfo] = useState(null);
  const [showPalette, setShowPalette] = useState(false);
  const [showSessions, setShowSessions] = useState(false);
  const [cfg, setCfg] = useState({});
  const [theme, setTheme] = useState(localStorage.getItem('theme') || 'dark');
  const THEMES = ['dark', 'light', 'high-contrast', 'solarized'];
  const [view, setView] = useState(localStorage.getItem('onboarded') ? 'chat' : 'onboarding');
  const [toolLog, setToolLog] = useState([]);
  const [approvals, setApprovals] = useState([]);
  const approval = approvals[0] || null;
  const [approvalMode, setApprovalMode] = useState(() => { try { return localStorage.getItem('approvalMode') || 'ask'; } catch (e) { return 'ask'; } });
  const [splitChat, setSplitChat] = useState(() => { try { return localStorage.getItem('splitChat') === '1'; } catch (e) { return false; } });
  const [chat2Open, setChat2Open] = useState(true);
  const [chat2Session, setChat2Session] = useState(() => { try { return localStorage.getItem('chat2Session') || ('sess_2_' + Date.now()); } catch (e) { return 'sess_2_' + Date.now(); } });
  const [chat2Messages, setChat2Messages] = useState([]);
  const [chat2Input, setChat2Input] = useState('');
  const [chat2Loading, setChat2Loading] = useState(false);
  const [chat2ToolLog, setChat2ToolLog] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [attachments, setAttachments] = useState([]);
  const [attachPreview, setAttachPreview] = useState(null);
  const [fileEditor, setFileEditor] = useState(null);
  const [showBlame, setShowBlame] = useState(false);
  const [blameData, setBlameData] = useState(null);
  const [needAuth, setNeedAuth] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const inputRef = useRef(null);
  const chatRef = useRef(null);

  // A deleted data directory should show onboarding again even if the browser
  // still remembers it from a previous install.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const r = await apiFetch('/api/config');
        if (!r.ok) return;
        const c = await r.json();
        if (!cancelled) setCfg((prev) => Object.assign({}, prev, c));
        if (!cancelled && !c.BACKEND_TYPE && !c.BACKEND_URL) {
          try { localStorage.removeItem('onboarded'); } catch (e) {}
          setView('onboarding');
        }
      } catch (e) {}
    })();
    return () => { cancelled = true; };
  }, []);

  // Apply theme to document for CSS variable switching
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    document.body.dataset.theme = theme;
    localStorage.setItem('theme', theme);
  }, [theme]);

  useEffect(() => {
    (async () => {
      try {
        const d = await API('/api/sessions?id=' + encodeURIComponent(currentSession));
        if (d && Array.isArray(d.messages)) {
          setMessages((d.messages || []).map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, usage: m.usage })));
        }
      } catch (e) {}
      updateCtx(currentSession);
      loadTodos();
    })();
  }, []);
  useEffect(() => {
    // Server rejected our request: prompt for a token instead of failing silently.
    const onUnauth = () => setNeedAuth(true);
    window.addEventListener('quarscope-unauthorized', onUnauth);
    return () => window.removeEventListener('quarscope-unauthorized', onUnauth);
  }, []);
  useEffect(() => {
    API('/api/version').then((v) => {
      setVersionInfo(v || null);
      if (v && v.updateAvailable) toast('Update available: v' + (v.latest || '') + ' (current ' + (v.current || '') + ')', 'info');
    }).catch((e) => { if (e && e.status === 401) setNeedAuth(true); });
  }, []);

  useEffect(() => {
    const handler = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'k') { e.preventDefault(); setShowPalette(true); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'n') { e.preventDefault(); newChat(); }
      if ((e.ctrlKey || e.metaKey) && e.key === ',') { e.preventDefault(); setShowConfig(true); }
      if (e.key === '/' && e.ctrlKey) { e.preventDefault(); setShowHelp(true); }
      if (e.key === 'Escape') { setShowConfig(false); setShowHelp(false); setShowAbout(false); setShowPalette(false); setShowSessions(false); }
      if ((e.ctrlKey || e.metaKey) && e.key === 'f') { e.preventDefault(); setShowSearch(true); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, []);

  // Drag and drop
  useEffect(() => {
    const handler = (e) => {
      e.preventDefault();
      if (e.type === 'dragover') setDragOver(true);
      if (e.type === 'dragleave') setDragOver(false);
      if (e.type === 'drop') {
        setDragOver(false);
        const files = e.dataTransfer.files;
        if (files.length) {
          Array.from(files).forEach((f) => {
            const reader = new FileReader();
            reader.onload = (ev) => {
              const content = String(ev.target.result || '').slice(0, 2000);
              const id = 'att_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
              setAttachments((prev) => [...prev, { id, name: f.name, size: f.size, content }]);
              toast('Attached ' + f.name, 'info');
            };
            reader.readAsText(f);
          });
        }
      }
    };
    window.addEventListener('dragover', handler);
    window.addEventListener('dragleave', handler);
    window.addEventListener('drop', handler);
    return () => {
      window.removeEventListener('dragover', handler);
      window.removeEventListener('dragleave', handler);
      window.removeEventListener('drop', handler);
    };
  }, []);

  async function updateCtx() {
    try { const d = await API('/api/context?session=' + encodeURIComponent(currentSession)); setCtx(d); } catch (e) {}
  }

  function newChat(quiet) {
    const newId = 'sess_' + Date.now();
    setCurrentSession(newId);
    setMessages([]);
    setToolLog([]);
    if (!quiet) toast('New chat started', 'info');
  }

  async function send() {
    if (pipelineRunning) { toast('Pipeline is running; stop it or wait', 'info'); return; }
    if ((!input.trim() && attachments.length === 0) || loading) return;
    let text = input;
    if (attachments.length) {
      const parts = attachments.map((a) => '[File: ' + a.name + ']\n' + a.content);
      text = (text ? text + '\n\n' : '') + parts.join('\n\n');
    }
    const displayText = input || (attachments.length ? '(attached ' + attachments.map((a) => a.name).join(', ') + ')' : '');
    setInput('');
    setAttachments([]);
    setHistoryIdx(-1);
    if (input.trim()) setPromptHistory((h) => [...h.slice(-49), input.trim()]);
    setMessages((m) => [...m, { role: 'user', content: displayText }]);
    setLoading(true);
    setToolLog([]);
    // Add empty assistant message for streaming
    setMessages((m) => [...m, { role: 'assistant', content: '' }]);
    try {
      const r = await apiFetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, stream: true, sessionId: currentSession, skills: pickedSkills, approvalMode }) });
      setPickedSkills([]);
      setShowSkillMenu(false);
      if (r.status === 401) { window.dispatchEvent(new CustomEvent('quarscope-unauthorized')); throw new Error('unauthorized'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullReply = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.type === 'token') {
              fullReply += data.content;
              setMessages((m) => {
                const updated = [...m];
                updated[updated.length - 1] = { role: 'assistant', content: fullReply };
                return updated;
              });
            } else if (data.type === 'tool_call') {
              toast('Tool: ' + data.name, 'info');
              if (data.name === 'todo_write') loadTodos();
            } else if (data.type === 'approval_request') {
              setApprovals((q) => q.concat([{ id: data.id, name: data.name, args: data.args }]));
              toast('Approval needed: ' + data.name, 'info');
            } else if (data.type === 'error') {
              throw new Error(data.message || 'stream error');
            } else if (data.type === 'done') {
              if (data.toolLog) setToolLog(data.toolLog);
              if (data.messages && Array.isArray(data.messages)) {
                setMessages(data.messages.map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, usage: m.usage })));
              } else if (data.usage) {
                setMessages((m) => {
                  const updated = [...m];
                  const last = updated[updated.length - 1];
                  if (last && last.role === 'assistant') updated[updated.length - 1] = Object.assign({}, last, { usage: data.usage });
                  return updated;
                });
              }
              const reply = String(data.reply || '');
              // Fall back to the authoritative reply if no token frames arrived.
              if (!fullReply && reply) {
                fullReply = reply;
                setMessages((m) => {
                  const updated = [...m];
                  updated[updated.length - 1] = { role: 'assistant', content: fullReply };
                  return updated;
                });
              } else if (reply && reply.trim() !== fullReply.trim()) {
                // The streamed text was interim narration before a tool run; append
                // the authoritative final summary instead of discarding it.
                fullReply = reply;
                setMessages((m) => [...m, { role: 'assistant', content: reply }]);
              }
              // Surface an empty response as an error instead of a blank bubble.
              if (!fullReply) {
                const msg = 'No response received. Check the backend URL, the served model id (curl <url>/v1/models), and data/local.json.';
                setMessages((m) => {
                  const updated = [...m];
                  updated[updated.length - 1] = { role: 'assistant', content: '⚠️ ' + msg };
                  return updated;
                });
                toast(msg, 'error');
              } else {
                updateCtx();
                toast('Response received', 'success');
              }
            }
          } catch (e) { if (e && e.message && e.message !== 'Unexpected end of JSON input') throw e; }
        }
      }
    } catch (e) {
      setMessages((m) => {
        const updated = [...m];
        if (updated.length > 0 && updated[updated.length - 1].role === 'assistant' && !updated[updated.length - 1].content) {
          updated[updated.length - 1] = { role: 'assistant', content: 'Error: ' + e.message };
        } else {
          updated.push({ role: 'assistant', content: 'Error: ' + e.message });
        }
        return updated;
      });
      toast('Error: ' + e.message, 'error');
    } finally { setLoading(false); loadTodos(); loadRollbacks(); }
  }

  async function stop() {
    try {
      await apiFetch('/api/chat/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: currentSession }) });
      toast('Stopping...', 'info');
    } catch (e) { toast('Stop failed: ' + e.message, 'error'); }
  }

  async function sendChat2() {
    if (pipelineRunning) { toast('Pipeline is running; stop it or wait', 'info'); return; }
    const text = chat2Input.trim();
    if (!text || chat2Loading) return;
    setChat2Input('');
    setChat2Messages((m) => [...m, { role: 'user', content: text }, { role: 'assistant', content: '' }]);
    setChat2Loading(true);
    setChat2ToolLog([]);
    try {
      const r = await apiFetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ message: text, stream: true, sessionId: chat2Session, approvalMode }) });
      if (r.status === 401) { window.dispatchEvent(new CustomEvent('quarscope-unauthorized')); throw new Error('unauthorized'); }
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const reader = r.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullReply = '';
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          try {
            const data = JSON.parse(line.slice(6));
            if (data.type === 'token') {
              fullReply += data.content;
              setChat2Messages((m) => { const u = [...m]; u[u.length - 1] = { role: 'assistant', content: fullReply }; return u; });
            } else if (data.type === 'approval_request') {
              setApprovals((q) => q.concat([{ id: data.id, name: data.name, args: data.args }]));
              toast('Approval needed: ' + data.name, 'info');
            } else if (data.type === 'error') {
              throw new Error(data.message || 'stream error');
            } else if (data.type === 'done') {
              if (data.toolLog) setChat2ToolLog(data.toolLog);
              const reply = String(data.reply || '');
              if (!fullReply && reply) {
                fullReply = reply;
                setChat2Messages((m) => { const u = [...m]; u[u.length - 1] = { role: 'assistant', content: reply }; return u; });
              } else if (reply && reply.trim() !== fullReply.trim()) {
                fullReply = reply;
                setChat2Messages((m) => [...m, { role: 'assistant', content: reply }]);
              }
            }
          } catch (e) { if (e && e.message && e.message !== 'Unexpected end of JSON input') throw e; }
        }
      }
    } catch (e) {
      setChat2Messages((m) => { const u = [...m]; u[u.length - 1] = { role: 'assistant', content: 'error: ' + e.message }; return u; });
      toast('Chat 2 error: ' + e.message, 'error');
    } finally { setChat2Loading(false); loadRollbacks(); }
  }

  async function stopChat2() {
    try {
      await apiFetch('/api/chat/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: chat2Session }) });
      toast('Stopping chat 2', 'info');
    } catch (e) { toast('Stop failed: ' + e.message, 'error'); }
  }

  async function answerApproval(allow, remember) {
    const a = approval;
    if (!a) return;
    setApprovals((q) => q.filter((x) => x.id !== a.id));
    try {
      await apiFetch('/api/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, allow, remember: remember || null }) });
      toast((allow ? (remember ? 'Allowed for this session: ' : 'Approved ') : 'Denied ') + a.name, allow ? 'success' : 'info');
    } catch (e) { toast('Approval failed: ' + e.message, 'error'); }
  }

  function changeApprovalMode(mode) {
    if (mode === 'full-auto' && !window.confirm('Full-auto approves every tool call, including writes and commands. Use it only in a sandbox or a disposable project. Continue?')) return;
    setApprovalMode(mode);
    try { localStorage.setItem('approvalMode', mode); } catch (e) {}
  }

  async function loadMcp() {
    try { const d = await API('/api/mcp?tools=1'); setMcpServers(d.servers || []); } catch (e) { toast('MCP status failed: ' + e.message, 'error'); }
  }

  async function restartMcp(name) {
    try {
      const d = await API('/api/mcp/restart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      toast('Restarted ' + name + ' (' + d.tools + ' tools)', 'success');
      await loadMcp();
    } catch (e) { toast('Restart failed: ' + e.message, 'error'); }
  }

  async function runCollect() {
    if (!collectTarget.trim() || collectBusy) return;
    setCollectBusy(true); setCollectResult(null);
    try {
      const d = await API('/api/collect', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: collectTarget.trim() }) });
      setCollectResult(d);
    } catch (e) { setCollectResult({ ok: false, error: e.message }); }
    finally { setCollectBusy(false); }
  }

  async function loadInvestigation() {
    try { const d = await API('/api/investigate'); setInv(d || {}); } catch (e) {}
  }

  async function loadTodos() {
    try { const d = await API('/api/todos?sessionId=' + encodeURIComponent(currentSession)); setTodos(d.todos || []); } catch (e) {}
  }

  async function loadRollbacks() {
    try { const d = await API('/api/rollbacks'); setRollbacks(d.rollbacks || []); } catch (e) {}
  }

  async function loadSkills() {
    try { const d = await API('/api/skills'); setSkillCatalog(d.skills || []); }
    catch (e) { toast('Skills failed: ' + e.message, 'error'); }
  }
  function toggleSkill(id) {
    setPickedSkills((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.concat([id])));
  }
  async function toggleMcp(name, enabled) {
    try {
      await API('/api/mcp/toggle', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, enabled }) });
      toast(name + (enabled ? ' enabled' : ' disabled'), 'success');
      loadMcp();
    } catch (e) { toast('MCP toggle failed: ' + e.message, 'error'); }
  }
  async function saveMcpBudget(name, idx) {
    const dayEl = document.getElementById('mcp-budget-day-' + idx);
    const totalEl = document.getElementById('mcp-budget-total-' + idx);
    const body = {
      name,
      maxRequestsPerDay: dayEl && dayEl.value !== '' ? Number(dayEl.value) : null,
      maxRequestsTotal: totalEl && totalEl.value !== '' ? Number(totalEl.value) : null,
    };
    try {
      const d = await API('/api/mcp/budget', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      toast('Budget saved for ' + name + (d.budget ? '' : ' (cleared)'), 'success');
      await loadMcp();
    } catch (e) { toast('Budget save failed: ' + e.message, 'error'); }
  }

  async function pinMcp(name) {
    try {
      const d = await API('/api/mcp/pin', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) });
      toast('Re-pinned ' + name + (d.host && d.host.security && !d.host.security.safe ? ' (security warnings remain)' : ''), 'success');
      await loadMcp();
    } catch (e) { toast('Re-pin failed: ' + e.message, 'error'); }
  }

  async function loadEndpoints() {
    try { const d = await API('/api/endpoints'); setEndpointList(d.endpoints || []); } catch (e) {}
  }
  async function saveEndpoint() {
    try {
      const payload = Object.assign({}, endpointForm);
      if (!payload.apiKey) delete payload.apiKey;
      await API('/api/endpoints', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      toast('Endpoint saved', 'success');
      setEndpointForm({ id: '', name: '', url: '', model: '', apiKey: '' });
      await loadEndpoints();
    } catch (e) { toast('Endpoint save failed: ' + e.message, 'error'); }
  }
  function setStageEndpoint(stage, endpointId) {
    setStageModels((m) => Object.assign({}, m, { [stage]: Object.assign({}, m[stage], { endpointId }) }));
  }
  function setStageModel(stage, model) {
    setStageModels((m) => Object.assign({}, m, { [stage]: Object.assign({}, m[stage], { model }) }));
  }
  async function pruneWorktrees() {
    if (!window.confirm('Remove pipeline worktrees with no uncommitted changes? Branches are kept.')) return;
    try { const r = await API('/api/worktrees/prune', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Worktrees: removed ' + r.removed + ', kept ' + r.kept + ' with changes', 'success'); loadWorktrees(); }
    catch (e) { toast('Prune failed: ' + e.message, 'error'); }
  }
  async function loadWorktrees() {
    try { const d = await API('/api/worktrees'); setWorktreeList(d.worktrees || []); } catch (e) {}
  }
  async function pruneBranches() {
    if (!window.confirm('Delete merged pipeline/* branches? Unmerged and checked-out branches are kept.')) return;
    try { const r = await API('/api/worktrees/prune-branches', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Branches: deleted ' + r.deleted.length + ', kept ' + r.kept.length, 'success'); }
    catch (e) { toast('Branch cleanup failed: ' + e.message, 'error'); }
  }
  async function removeWorktree(w) {
    const msg = w.dirty ? 'This worktree has uncommitted changes; they will be lost. Remove anyway?' : 'Remove this worktree? The branch is kept.';
    if (!window.confirm(msg)) return;
    try {
      await API('/api/worktrees/remove', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: w.path, force: !!w.dirty }) });
      toast('Worktree removed', 'success');
      loadWorktrees();
    } catch (e) { toast('Remove failed: ' + e.message, 'error'); }
  }
  async function mergeBranch() {
    if (!pipeline || !pipeline.branch) return;
    if (!window.confirm('Merge ' + pipeline.branch + ' into the working tree?')) return;
    try { const r = await API('/api/pipeline/merge', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); toast('Merged ' + r.branch + ' · ' + r.commit, 'success'); loadPipeline(); }
    catch (e) { toast('Merge failed: ' + e.message, 'error'); }
  }
  async function deleteEndpoint(id) {
    if (!window.confirm('Delete endpoint ' + id + '?')) return;
    try { await API('/api/endpoints/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }); toast('Endpoint deleted', 'success'); await loadEndpoints(); }
    catch (e) { toast('Delete failed: ' + e.message, 'error'); }
  }
  async function loadPipeline() {
    try { const d = await API('/api/pipeline'); setPipeline(d.pipeline || null); } catch (e) {}
  }
  async function startPipeline() {
    if (!pipeTask.trim() || pipelineRunning) return;
    const specs = {};
    for (const [stage, v] of Object.entries(stageModels)) {
      if (!v) continue;
      if (v.endpointId || v.model) specs[stage] = { endpointId: v.endpointId || undefined, model: v.model || undefined };
    }
    try {
      await API('/api/pipeline', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ task: pipeTask.trim(), root: pipeRoot.trim() || undefined, cycles: Number(pipeCycles) || 2, autoApprove: pipeAuto, isolate: pipeIsolate, stageModels: specs, allowCloud: pipeAllowCloud }) });
      setPipeTask('');
      toast('Pipeline started', 'success');
      loadPipeline();
    } catch (e) { toast('Pipeline start failed: ' + e.message, 'error'); }
  }
  async function stopPipeline() {
    try {
      await API('/api/pipeline/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      toast('Stopping pipeline', 'info');
      loadPipeline();
    } catch (e) { toast('Stop failed: ' + e.message, 'error'); }
  }
  async function answerPipelineApproval(allow) {
    const a = pipeline && (pipeline.pendingApprovals || [])[0];
    if (!a) return;
    try {
      await API('/api/pipeline/approve', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: a.id, allow }) });
      loadPipeline();
    } catch (e) { toast('Pipeline approval failed: ' + e.message, 'error'); }
  }

  async function undoWrite(rb) {
    try {
      await API('/api/rollback', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: rb.id }) });
      toast('Restored ' + rb.path.split(/[\\/]/).pop(), 'success');
      loadRollbacks();
      loadFiles(fileDir || '');
    } catch (e) { toast('Restore failed: ' + e.message, 'error'); }
  }

  async function startInvestigation() {
    if (!invTarget.trim()) return;
    try {
      await API('/api/investigate', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ target: invTarget.trim(), turns: Number(invTurns) || 6 }) });
      await loadInvestigation();
      toast('Investigation started', 'success');
    } catch (e) { toast('Start failed: ' + e.message, 'error'); }
  }

  async function stopInvestigation() {
    try {
      await API('/api/investigate/stop', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      await loadInvestigation();
      toast('Investigation stopped', 'info');
    } catch (e) { toast('Stop failed: ' + e.message, 'error'); }
  }

  const commands = [
    { icon: '💬', label: 'New Chat', keywords: 'new chat clear', shortcut: 'Ctrl+N', run: () => { newChat(); } },
    { icon: '📂', label: 'Sessions', keywords: 'sessions history', shortcut: 'Ctrl+B', run: () => setShowSessions(true) },
    { icon: '⚙️', label: 'Settings', keywords: 'config settings', shortcut: 'Ctrl+,', run: () => setShowConfig(true) },
    { icon: '❓', label: 'Help', keywords: 'help shortcuts', shortcut: 'Ctrl+/', run: () => setShowHelp(true) },
    { icon: 'ℹ️', label: 'About', keywords: 'about version github license', run: () => setShowAbout(true) },
    { icon: 'RE', label: 'RE Cases', keywords: 're cases triage malware report quarantine', run: () => { window.location.href = '/re.html'; } },
    { icon: '🎨', label: 'Toggle Theme', keywords: 'theme dark light', run: () => setTheme(theme === 'dark' ? 'light' : 'dark') },
    { icon: '🗑️', label: 'Clear Chat', keywords: 'clear reset', run: () => { newChat(true); toast('Chat cleared', 'info'); } },
    { icon: '🔌', label: 'MCP Servers', keywords: 'mcp servers health restart', run: () => { setShowMcp(true); loadMcp(); } },
    { icon: '📦', label: 'Collect Facts', keywords: 'collect rea facts digest', run: () => setShowCollect(true) },
    { icon: '🔬', label: 'Investigation', keywords: 'investigate job background re', run: () => setShowInvestigate(true) },
    { icon: '📊', label: 'Context Info', keywords: 'context tokens', run: () => toast('Context: ' + ctx.tokens + '/' + ctx.limit, 'info') },
    { icon: '🔧', label: 'Tools', keywords: 'tools list', run: () => toast('64+ tools available', 'info') },
    { icon: '📤', label: 'Export Chat', keywords: 'export markdown json', run: () => exportChat('markdown') },
    { icon: '⚖️', label: 'Compare Models', keywords: 'compare models', run: () => setShowCompare(true) },
  ];

  const [showFiles, setShowFiles] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [showHybrid, setShowHybrid] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState([]);
  const [hybridQuery, setHybridQuery] = useState('');
  const [hybridResults, setHybridResults] = useState([]);
  const [hybridBusy, setHybridBusy] = useState(false);
  const [fileDir, setFileDir] = useState('');
  const [fileEntries, setFileEntries] = useState([]);
  const [fileContent, setFileContent] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [showWebhooks, setShowWebhooks] = useState(false);
  const [webhookEvent, setWebhookEvent] = useState('push');
  const [webhookPayload, setWebhookPayload] = useState('{}');
  const [webhookSecret, setWebhookSecret] = useState('');
  const [webhookResult, setWebhookResult] = useState(null);
  const [webhookUrl, setWebhookUrl] = useState('');
  const [showScheduled, setShowScheduled] = useState(false);
  const [scheduledTasks, setScheduledTasks] = useState([]);
  const [schedForm, setSchedForm] = useState({ name: '', cron: 'every 5m', prompt: '', model: '' });
  const [showPerf, setShowPerf] = useState(false);
  const [perfReport, setPerfReport] = useState(null);
  const [snippets, setSnippets] = useState([]);
  const [snippetSearch, setSnippetSearch] = useState('');
  const [snippetForm, setSnippetForm] = useState({ name: '', language: 'javascript', code: '', description: '' });
  const [showSandbox, setShowSandbox] = useState(false);
  const [showCompare, setShowCompare] = useState(false);
  const [showSnippets, setShowSnippets] = useState(false);
  const [showMcp, setShowMcp] = useState(false);
  const [mcpServers, setMcpServers] = useState([]);
  const [showCollect, setShowCollect] = useState(false);
  const [collectTarget, setCollectTarget] = useState('');
  const [collectBusy, setCollectBusy] = useState(false);
  const [collectResult, setCollectResult] = useState(null);
  const [showInvestigate, setShowInvestigate] = useState(false);
  const [invTarget, setInvTarget] = useState('');
  const [invTurns, setInvTurns] = useState(6);
  const [inv, setInv] = useState({ running: false, next: '', tail: '' });
  const [todos, setTodos] = useState([]);
  const [rollbacks, setRollbacks] = useState([]);
  const [skillCatalog, setSkillCatalog] = useState([]);
  const [pickedSkills, setPickedSkills] = useState([]);
  const [showSkillMenu, setShowSkillMenu] = useState(false);
  const [pipeline, setPipeline] = useState(null);
  const [pipeTask, setPipeTask] = useState('');
  const [pipeRoot, setPipeRoot] = useState('');
  const [pipeCycles, setPipeCycles] = useState(2);
  const [pipeAuto, setPipeAuto] = useState(false);
  const [pipeIsolate, setPipeIsolate] = useState(true);
  const [pipeAllowCloud, setPipeAllowCloud] = useState(false);
  const [endpointList, setEndpointList] = useState([]);
  const [showEndpoints, setShowEndpoints] = useState(false);
  const [endpointForm, setEndpointForm] = useState({ id: '', name: '', url: '', model: '', apiKey: '' });
  const [stageModels, setStageModels] = useState({});
  const [worktreeList, setWorktreeList] = useState([]);
  const pipelineRunning = !!(pipeline && pipeline.status === 'running');
  const cloudSelected = Object.values(stageModels).some((v) => v && v.endpointId && (endpointList.find((e) => e.id === v.endpointId) || {}).local === false);
  const [dockOpen, setDockOpen] = useState(() => { try { return localStorage.getItem('dockOpen') !== '0'; } catch (e) { return true; } });
  const [dockTab, setDockTab] = useState(() => { try { return localStorage.getItem('dockTab') || 'tools'; } catch (e) { return 'tools'; } });
  const [navWidth, setNavWidth] = useState(() => { try { const n = parseInt(localStorage.getItem('navWidth'), 10); return Number.isFinite(n) ? clampNumber(n, 140, 320) : 188; } catch (e) { return 188; } });
  const [dockWidth, setDockWidth] = useState(() => { try { const n = parseInt(localStorage.getItem('dockWidth'), 10); return Number.isFinite(n) ? clampNumber(n, 260, 640) : 360; } catch (e) { return 360; } });
  const [pane2Width, setPane2Width] = useState(() => { try { const n = parseInt(localStorage.getItem('pane2Width'), 10); return Number.isFinite(n) ? clampNumber(n, 25, 65) : 42; } catch (e) { return 42; } });
  useEffect(() => {
    try {
      localStorage.setItem('navWidth', String(navWidth));
      localStorage.setItem('dockWidth', String(dockWidth));
      localStorage.setItem('pane2Width', String(pane2Width));
    } catch (e) {}
  }, [navWidth, dockWidth, pane2Width]);
  useEffect(() => {
    try { localStorage.setItem('dockOpen', dockOpen ? '1' : '0'); localStorage.setItem('dockTab', dockTab); } catch (e) {}
  }, [dockOpen, dockTab]);
  useEffect(() => {
    if (!showInvestigate && !(dockOpen && dockTab === 'job')) return;
    loadInvestigation();
    const id = setInterval(loadInvestigation, 3000);
    return () => clearInterval(id);
  }, [showInvestigate, dockOpen, dockTab]);
  useEffect(() => {
    if (dockOpen && dockTab === 'files' && fileEntries.length === 0) loadFiles(fileDir || '');
    if (dockOpen && dockTab === 'files') loadRollbacks();
  }, [dockOpen, dockTab]);
  useEffect(() => {
    if (dockOpen && dockTab === 'pipeline') loadWorktrees();
  }, [dockOpen, dockTab]);
  useEffect(() => {
    if (dockOpen && dockTab === 'job') loadTodos();
  }, [dockOpen, dockTab, currentSession]);
  useEffect(() => {
    loadEndpoints();
  }, []);
  useEffect(() => {
    loadPipeline();
    const id = setInterval(loadPipeline, 5000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    try {
      localStorage.setItem('splitChat', splitChat ? '1' : '0');
      localStorage.setItem('currentSession', currentSession);
      localStorage.setItem('chat2Session', chat2Session);
    } catch (e) {}
  }, [splitChat, chat2Session]);
  useEffect(() => {
    if (!splitChat || chat2Messages.length > 0) return;
    API('/api/sessions?id=' + encodeURIComponent(chat2Session)).then((d) => {
      if (d && Array.isArray(d.messages)) setChat2Messages(d.messages.map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, usage: m.usage })));
    }).catch(() => {});
  }, [splitChat]);
  const [sandboxCode, setSandboxCode] = useState('');
  const [sandboxLang, setSandboxLang] = useState('python');
  const [sandboxResult, setSandboxResult] = useState(null);
  const [sandboxRunning, setSandboxRunning] = useState(false);
  const [compareModels, setCompareModels] = useState('');
  const [comparePrompt, setComparePrompt] = useState('');
  const [compareResult, setCompareResult] = useState(null);
  const [comparing, setComparing] = useState(false);
  const [compareDiff, setCompareDiff] = useState(false);

  // Focus management: move focus to first focusable element in modals.
  useEffect(() => {
    const modal = document.querySelector('.modal');
    if (modal) {
      const focusable = modal.querySelectorAll('button, input, textarea, select, a[href]');
      if (focusable.length > 0) setTimeout(() => focusable[0].focus(), 50);
      // Focus trap: Tab cycles within modal.
      const trap = (e) => {
        if (e.key !== 'Tab') return;
        const els = modal.querySelectorAll('button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), a[href]');
        if (els.length === 0) return;
        const first = els[0], last = els[els.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      };
      modal.addEventListener('keydown', trap);
      return () => modal.removeEventListener('keydown', trap);
    }
  }, [showCompare, showSnippets, showSandbox, showWebhooks, showScheduled, showPerf, showSearch, showFiles, showHelp, showConfig, showPalette]);

  async function exportChat(format) {
    try {
      const r = await apiFetch('/api/export', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ format, title: 'Chat Export' }) });
      const d = await r.json();
      if (d.ok) toast('Exported to ' + d.path, 'success');
      else toast('Export failed: ' + (d.error || 'unknown'), 'error');
    } catch (e) { toast('Export failed: ' + e.message, 'error'); }
  }

  async function loadFiles(dir) {
    try {
      const d = await API('/api/files?dir=' + encodeURIComponent(dir || ''));
      setFileDir(d.dir || dir);
      setFileEntries(d.entries || []);
    } catch (e) { toast('Failed to load files: ' + e.message, 'error'); }
  }

  async function searchConversations() {
    if (!searchQuery.trim()) return;
    try {
      const d = await API('/api/search-sessions?q=' + encodeURIComponent(searchQuery));
      setSearchResults(d.results || []);
    } catch (e) { toast('Search failed: ' + e.message, 'error'); }
  }

  async function searchHybrid() {
    if (!hybridQuery.trim()) return;
    setHybridBusy(true);
    try {
      const d = await API('/api/hybrid-search?q=' + encodeURIComponent(hybridQuery) + '&k=10');
      setHybridResults(d.results || []);
    } catch (e) { toast('Hybrid search failed: ' + e.message, 'error'); }
    finally { setHybridBusy(false); }
  }

  async function openFile(filePath) {
    try {
      const d = await API('/api/file?path=' + encodeURIComponent(filePath));
      setSelectedFile(filePath);
      setFileContent(d.content || '');
    } catch (e) { toast('Failed to read file: ' + e.message, 'error'); }
  }

  async function openInEditor(filePath) {
    try {
      const d = await API('/api/file?path=' + encodeURIComponent(filePath));
      setFileEditor({ path: filePath, content: d.content || '', dirty: false });
      setShowFiles(false);
      toast('Opened in editor', 'info');
    } catch (e) { toast('Open failed: ' + e.message, 'error'); }
  }

  async function saveEditor() {
    if (!fileEditor) return;
    try {
      await API('/api/file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ path: fileEditor.path, content: fileEditor.content }) });
      setFileEditor(Object.assign({}, fileEditor, { dirty: false }));
      toast('Saved ' + fileEditor.path.split(/[\\/]/).pop(), 'success');
    } catch (e) { toast('Save failed: ' + e.message, 'error'); }
  }

  async function loadSnippets() {
    try { const r = await API('/api/snippets'); setSnippets(r.snippets || []); }
    catch (e) { toast('Failed to load snippets: ' + e.message, 'error'); }
  }
  async function saveSnippet() {
    try {
      await API('/api/snippets', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(snippetForm) });
      toast('Snippet saved', 'success');
      setSnippetForm({ name: '', language: 'javascript', code: '', description: '' });
      loadSnippets();
    } catch (e) { toast('Save failed: ' + e.message, 'error'); }
  }
  async function loadScheduled() {
    try { const r = await API('/api/scheduled-tasks'); setScheduledTasks(r.tasks || []); }
    catch (e) { toast('Failed to load scheduled tasks: ' + e.message, 'error'); }
  }
  async function loadPerf() {
    try { const r = await API('/api/profile'); setPerfReport(r); }
    catch (e) { toast('Failed to load perf: ' + e.message, 'error'); }
  }
  async function createScheduled() {
    try {
      await API('/api/scheduled-tasks', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(schedForm) });
      toast('Scheduled task created', 'success');
      setSchedForm({ name: '', cron: 'every 5m', prompt: '', model: '' });
      loadScheduled();
    } catch (e) { toast('Create failed: ' + e.message, 'error'); }
  }
  async function deleteScheduled(id) {
    try { await API('/api/scheduled-tasks?id=' + encodeURIComponent(id), { method: 'DELETE' }); toast('Deleted', 'success'); loadScheduled(); }
    catch (e) { toast('Delete failed: ' + e.message, 'error'); }
  }
  async function triggerWebhook() {
    try {
      const payload = JSON.parse(webhookPayload || '{}');
      const body = JSON.stringify(payload);
      const headers = { 'Content-Type': 'application/json' };
      if (webhookSecret) {
        const enc = new TextEncoder();
        const key = await crypto.subtle.importKey('raw', enc.encode(webhookSecret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
        const sigBuf = await crypto.subtle.sign('HMAC', key, enc.encode(body));
        const hex = Array.from(new Uint8Array(sigBuf)).map((b) => b.toString(16).padStart(2, '0')).join('');
        headers['X-Hub-Signature-256'] = 'sha256=' + hex;
      }
      const r = await API('/api/webhook?event=' + encodeURIComponent(webhookEvent), { method: 'POST', headers, body });
      setWebhookResult(r);
      toast('Webhook triggered', 'success');
    } catch (e) { toast('Webhook failed: ' + e.message, 'error'); }
  }
  async function deleteSnippet(id) {
    try { await API('/api/snippets?id=' + encodeURIComponent(id), { method: 'DELETE' }); toast('Snippet deleted', 'success'); loadSnippets(); }
    catch (e) { toast('Delete failed: ' + e.message, 'error'); }
  }
  async function runSandbox() {
    if (!sandboxCode.trim()) { toast('Enter code first', 'error'); return; }
    setSandboxRunning(true); setSandboxResult(null);
    try {
      const r = await API('/api/sandbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: sandboxCode, language: sandboxLang }) });
      setSandboxResult(r);
    } catch (e) { toast('Sandbox failed: ' + e.message, 'error'); }
    finally { setSandboxRunning(false); }
  }
  async function runCompare() {
    if (!comparePrompt.trim() || !compareModels.trim()) { toast('Enter a prompt and models', 'error'); return; }
    setComparing(true);
    try {
      const models = compareModels.split(',').map((m) => m.trim()).filter(Boolean);
      const r = await apiFetch('/api/compare', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt: comparePrompt, models }) });
      const d = await r.json();
      setCompareResult(d);
      toast('Comparison complete', 'success');
    } catch (e) { toast('Compare failed: ' + e.message, 'error'); }
    setComparing(false);
  }

  if (view === 'onboarding') {
    return html`
      <div class="app" data-theme=${theme}>
        <${ToastContainer} />
        ${needAuth ? html`
          <div class="modal-backdrop">
            <div class="modal" onClick=${(e) => e.stopPropagation()}>
              <h2>Authentication Required</h2>
              <p>The server requires an access token. Enter it below.</p>
              <input type="password" value=${tokenInput} onInput=${(e) => setTokenInput(e.target.value)} placeholder="Access token" style="width:100%" />
              <div class="modal-actions">
                <button class="btn-primary" onClick=${() => { setAuthToken(tokenInput.trim()); setNeedAuth(false); setTokenInput(''); toast('Token set', 'success'); updateCtx(); }}>Use Token</button>
              </div>
            </div>
          </div>
        ` : null}
        <${OnboardingWizard} onComplete=${(saved) => { setCfg((prev) => Object.assign({}, prev, saved || {})); setNeedAuth(false); setView('chat'); updateCtx(); }} />
      </div>
    `;
  }

  return html`
    <div class="app" data-theme=${theme} role="application" aria-label="QuarScope Harness" style=${'--navrail-w:' + navWidth + 'px;--dock-w:' + dockWidth + 'px;--pane2-w:' + pane2Width + '%'}>
      <${ToastContainer} />
      <${CommandPalette} open=${showPalette} onClose=${() => setShowPalette(false)} commands=${commands} />
      ${showConfig ? html`<${ConfigModal} cfg=${cfg} setCfg=${setCfg} onClose=${() => setShowConfig(false)} />` : null}
      ${showHelp ? html`<${HelpPanel} onClose=${() => setShowHelp(false)} />` : null}
      ${showAbout ? html`<${AboutPanel} info=${versionInfo} onClose=${() => setShowAbout(false)} />` : null}
      ${needAuth ? html`
        <div class="modal-backdrop">
          <div class="modal" onClick=${(e) => e.stopPropagation()}>
            <h2>Authentication Required</h2>
            <p>The server requires an access token. Enter it below (stored in this browser session only).</p>
            <input type="password" value=${tokenInput} onInput=${(e) => setTokenInput(e.target.value)} placeholder="Access token" style="width:100%" />
            <div class="modal-actions">
              <button class="btn-primary" onClick=${() => { setAuthToken(tokenInput.trim()); setNeedAuth(false); setTokenInput(''); toast('Token set', 'success'); updateCtx(); }}>Use Token</button>
            </div>
          </div>
        </div>
      ` : null}
      ${approval ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true">
          <div class="modal" onClick=${(e) => e.stopPropagation()}>
            <h2>Approve tool</h2>
            <p><strong>${approval.name}</strong> wants to run. Destructive tools are denied unless you allow them.</p>
            <pre class="file-content">${JSON.stringify(approval.args || {}, null, 2)}</pre>
            <p class="hint">Session approvals last until this chat is reset.</p>
            <div class="modal-actions">
              <button class="btn-primary" onClick=${() => answerApproval(true)}>Allow once</button>
              <button class="btn-secondary" onClick=${() => answerApproval(true, 'exact')}>Allow this exact call for session</button>
              <button class="btn-secondary" onClick=${() => answerApproval(true, 'tool')}>Allow ${approval.name} for session</button>
              <button class="btn-stop" onClick=${() => answerApproval(false)}>Deny</button>
            </div>
          </div>
        </div>
      ` : null}
      ${pipeline && pipeline.pendingApprovals && pipeline.pendingApprovals.length ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true">
          <div class="modal" onClick=${(e) => e.stopPropagation()}>
            <h2>Approve pipeline tool</h2>
            <p><strong>${pipeline.pendingApprovals[0].name}</strong> wants to run during the pipeline. Destructive tools stay blocked unless you allow them.</p>
            <pre class="file-content">${pipeline.pendingApprovals[0].args}</pre>
            <div class="modal-actions">
              <button class="btn-primary" onClick=${() => answerPipelineApproval(true)}>Allow</button>
              <button class="btn-stop" onClick=${() => answerPipelineApproval(false)}>Deny</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showEndpoints ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowEndpoints(false)}>
          <div class="modal" style="max-width: 680px" onClick=${(e) => e.stopPropagation()}>
            <h2>Model endpoints</h2>
            <p class="hint">Keys are stored in data/endpoints.json (gitignored) and are never returned by the API. Local endpoints stay on this machine.</p>
            ${endpointList.map((ep) => html`
              <div class="endpoint-row" key=${ep.id}>
                <div class="endpoint-main">
                  <strong>${ep.name}</strong>
                  <span class="muted">${ep.url}</span>
                  <span class="muted">${ep.local ? 'local' : 'cloud'} · key ${ep.keySet ? 'set' : 'not set'}</span>
                </div>
                <button class="btn-sm" onClick=${() => setEndpointForm({ id: ep.id, name: ep.name, url: ep.url, model: ep.model, apiKey: '' })}>Edit</button>
                ${ep.id !== 'local' ? html`<button class="btn-sm" onClick=${() => deleteEndpoint(ep.id)}>Delete</button>` : null}
              </div>
            `)}
            <h3 class="dock-h">Add or update</h3>
            <label>ID <input value=${endpointForm.id} onInput=${(e) => setEndpointForm(Object.assign({}, endpointForm, { id: e.target.value }))} placeholder="cloud" /></label>
            <label>Name <input value=${endpointForm.name} onInput=${(e) => setEndpointForm(Object.assign({}, endpointForm, { name: e.target.value }))} placeholder="Cloud reviewer" /></label>
            <label>URL <input value=${endpointForm.url} onInput=${(e) => setEndpointForm(Object.assign({}, endpointForm, { url: e.target.value }))} placeholder="https://openrouter.ai/api" /></label>
            <label>Model <input value=${endpointForm.model} onInput=${(e) => setEndpointForm(Object.assign({}, endpointForm, { model: e.target.value }))} placeholder="model id" /></label>
            <label>API key <input type="password" autocomplete="off" value=${endpointForm.apiKey} onInput=${(e) => setEndpointForm(Object.assign({}, endpointForm, { apiKey: e.target.value }))} placeholder="leave blank to keep the stored key" /></label>
            <div class="modal-actions">
              <button class="btn-primary" onClick=${saveEndpoint}>Save</button>
              <button onClick=${() => setShowEndpoints(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showShortcuts ? html`        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowShortcuts(false)}>
          <div class="modal" onClick=${(e) => e.stopPropagation()}>
            <h2>Keyboard Shortcuts</h2>
            <div class="shortcuts-list">
              <div class="shortcut-item"><kbd>Ctrl+K</kbd> <span>Command palette</span></div>
              <div class="shortcut-item"><kbd>Ctrl+N</kbd> <span>New chat</span></div>
              <div class="shortcut-item"><kbd>Ctrl+B</kbd> <span>Toggle sessions</span></div>
              <div class="shortcut-item"><kbd>Ctrl+,</kbd> <span>Settings</span></div>
              <div class="shortcut-item"><kbd>Ctrl+/</kbd> <span>Help</span></div>
              <div class="shortcut-item"><kbd>Ctrl+Shift+F</kbd> <span>Search conversations</span></div>
              <div class="shortcut-item"><kbd>Ctrl+Shift+E</kbd> <span>Export chat</span></div>
              <div class="shortcut-item"><kbd>Ctrl+Shift+C</kbd> <span>Compare models</span></div>
              <div class="shortcut-item"><kbd>Ctrl+Shift+T</kbd> <span>Cycle theme</span></div>
              <div class="shortcut-item"><kbd>Esc</kbd> <span>Close modals</span></div>
              <div class="shortcut-item"><kbd>Enter</kbd> <span>Send message</span></div>
              <div class="shortcut-item"><kbd>Shift+Enter</kbd> <span>New line in input</span></div>
            </div>
            <div class="modal-actions">
              <button onClick=${() => setShowShortcuts(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showSearch ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowSearch(false)}>
          <div class="modal" style="max-width: 600px" onClick=${(e) => e.stopPropagation()}>
            <h2>Search Conversations</h2>
            <div class="search-bar">
              <input value=${searchQuery} onInput=${(e) => setSearchQuery(e.target.value)} placeholder="Search messages..." style="flex:1" onKeyDown=${(e) => { if (e.key === 'Enter') searchConversations(); }} />
              <button class="btn-primary" onClick=${searchConversations}>Search</button>
            </div>
            ${searchResults.length > 0 ? html`
              <div class="search-results">
                ${searchResults.map((r) => html`
                  <div class="search-result-item" onClick=${async () => {
                    try {
                      const d = await API('/api/sessions?id=' + encodeURIComponent(r.sessionId));
                      setCurrentSession(r.sessionId);
                      setMessages((d.messages || []).map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, usage: m.usage })));
                      updateCtx(r.sessionId);
                      setShowSearch(false);
                      toast('Loaded session: ' + r.sessionId, 'success');
                    } catch (e) { toast('Load failed: ' + e.message, 'error'); }
                  }}>
                    <span class="search-role">${r.role}</span>
                    <span class="search-snippet" dangerouslySetInnerHTML=${{ __html: highlightSearch(r.snippet, searchQuery) }}></span>
                    <span class="search-session">${r.sessionId}</span>
                  </div>
                `)}
              </div>
            ` : searchQuery ? html`<p class="hint">No results found.</p>` : null}
            <div class="modal-actions">
              <button onClick=${() => setShowSearch(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showHybrid ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowHybrid(false)}>
          <div class="modal" style="max-width: 900px; max-height: 80vh" onClick=${(e) => e.stopPropagation()}>
            <h2>Hybrid Code/Memory Search</h2>
            <div class="search-bar">
              <input value=${hybridQuery} onInput=${(e) => setHybridQuery(e.target.value)} placeholder="Search code and memory..." style="flex:1" onKeyDown=${(e) => { if (e.key === 'Enter') searchHybrid(); }} />
              <button class="btn-primary" onClick=${searchHybrid} disabled=${hybridBusy}>${hybridBusy ? 'Searching...' : 'Search'}</button>
            </div>
            ${hybridResults.length > 0 ? html`
              <div>
                ${hybridResults.map((r) => html`
                  <div style="padding: 8px 0; border-bottom: 1px solid var(--border)">
                    <div style="color: var(--muted); font-size: 12px">${r.source} · ${r.path}:${r.startLine}-${r.endLine} · score ${r.score.toFixed(4)}</div>
                    <pre style="white-space: pre-wrap; margin: 4px 0 0; max-height: 220px; overflow: auto">${escapeHtml(r.text.slice(0, 1200))}</pre>
                  </div>
                `)}
              </div>
            ` : hybridQuery ? html`<p class="hint">No results found.</p>` : null}
            <div class="modal-actions">
              <button onClick=${() => setShowHybrid(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showFiles ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowFiles(false)}>
          <div class="modal" style="max-width: 800px; max-height: 80vh" onClick=${(e) => e.stopPropagation()}>
            <h2>File Browser</h2>
            <p class="hint">${fileDir}</p>
            <div class="file-browser">
              <div class="file-list">
                ${fileEntries.map((e) => html`
                  <div class=${'file-item' + (e.type === 'dir' ? ' dir' : '')} onClick=${() => e.type === 'dir' ? loadFiles(e.path) : openFile(e.path)}>
                    <span class="file-icon">${e.type === 'dir' ? '📁' : '📄'}</span>
                    <span class="file-name">${e.name}</span>
                    ${e.type === 'file' ? html`<span class="file-size">${e.size > 1024 ? (e.size / 1024).toFixed(1) + ' KB' : e.size + ' B'}</span>` : null}
                  </div>
                `)}
              </div>
              ${selectedFile ? html`
                <div class="file-preview">
                  <div class="file-preview-head">
                    <h3>${selectedFile.split(/[\\/]/).pop()}</h3>
                    <button class="btn-sm" onClick=${() => openInEditor(selectedFile)}>Open in editor</button>
                  </div>
                  <pre class="file-content">${fileContent.slice(0, 5000)}</pre>
                </div>
              ` : null}
            </div>
            <div class="modal-actions">
              <button onClick=${() => setShowFiles(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showCompare ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowCompare(false)}>
          <div class="modal" style="max-width: 800px" onClick=${(e) => e.stopPropagation()}>
            <h2>Compare Models</h2>
            <label>Prompt
              <textarea value=${comparePrompt} onInput=${(e) => setComparePrompt(e.target.value)} placeholder="Enter a prompt to compare..." rows="3" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--input);color:var(--fg)" />
            </label>
            <label>Models (comma-separated)
              <input value=${compareModels} onInput=${(e) => setCompareModels(e.target.value)} placeholder="e.g. llama3.2:3b, mistral, phi3:mini" />
            </label>
            <div class="modal-actions">
              <button class="btn-primary" onClick=${runCompare} disabled=${comparing}>${comparing ? 'Comparing...' : 'Compare'}</button>
              <button onClick=${() => setShowCompare(false)}>Close</button>
            </div>
            ${compareResult ? html`
              <div class="compare-summary">
                ${compareResult.analysis ? html`<span class="hint">Agreement: ${(compareResult.analysis.agreement == null ? 'n/a' : (compareResult.analysis.agreement * 100).toFixed(1) + '%')}</span>` : null}
                <span class="hint">Fastest: ${compareResult.comparison.fastest || 'n/a'}</span>
                <span class="hint">Shortest: ${compareResult.comparison.shortest || 'n/a'}</span>
                <span class="hint">Longest: ${compareResult.comparison.longest || 'n/a'}</span>
              </div>
              <div class=${'compare-grid' + (compareDiff ? ' with-diff' : '')}>
                ${compareResult.comparison.results.map((r, i) => html`
                  <div class="compare-col">
                    <div class="compare-head">
                      <strong>${r.model}</strong>
                      <span class="compare-badge ${r.ok ? 'ok' : 'err'}">${r.ok ? r.duration + 'ms' : 'error'}</span>
                    </div>
                    <div class="compare-body">
                      ${r.ok ? (compareDiff && i > 0
                        ? html`<${DiffText} a=${compareResult.comparison.results[0].reply} b=${r.reply} />`
                        : html`<pre class="compare-pre">${r.reply.slice(0, 2000)}</pre>`) : html`<pre class="compare-pre err">${r.error}</pre>`}
                    </div>
                  </div>
                `)}
              </div>
              <div class="modal-actions">
                <button class="btn-secondary" onClick=${() => setCompareDiff((v) => !v)}>${compareDiff ? 'Hide diff' : 'Show diff vs first'}</button>
              </div>
              <div class="compare-metrics">
                <table class="md-table">
                  <thead><tr><th>Metric</th>${compareResult.comparison.results.map((r) => html`<th>${r.model}</th>`)}</tr></thead>
                  <tbody>
                    <tr><td>Duration (ms)</td>${compareResult.comparison.results.map((r) => html`<td>${r.ok ? r.duration : 'err'}</td>`)}</tr>
                    <tr><td>Reply length</td>${compareResult.comparison.results.map((r) => html`<td>${r.ok ? r.reply.length : 0}</td>`)}</tr>
                    <tr><td>Status</td>${compareResult.comparison.results.map((r) => html`<td class=${r.ok ? 'ok' : 'err'}>${r.ok ? '✓' : '✗'}</td>`)}</tr>
                  </tbody>
                </table>
                <div class="compare-chart">
                  ${compareResult.comparison.results.map((r, i) => {
                    const maxDur = Math.max(...compareResult.comparison.results.map((x) => x.ok ? x.duration : 0));
                    const pct = maxDur > 0 ? (r.ok ? (r.duration / maxDur * 100) : 0) : 0;
                    return html`<div class="chart-bar">
                      <span class="chart-label">${r.model}</span>
                      <div class="chart-track"><div class="chart-fill" style="width:${pct}%"></div></div>
                      <span class="chart-value">${r.ok ? r.duration + 'ms' : 'err'}</span>
                    </div>`;
                  })}
                </div>
              </div>
            ` : null}
          </div>
        </div>
      ` : null}
      ${showInvestigate ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowInvestigate(false)}>
          <div class="modal" style="max-width: 760px" onClick=${(e) => e.stopPropagation()}>
            <h2>Investigation job</h2>
            <p class="muted">Runs investigate.ps1 in the background: collect, then bounded turns. State lives in investigations/NAME/.</p>
            <input value=${invTarget} onInput=${(e) => setInvTarget(e.target.value)} placeholder="C:\\path\\to\\sample.exe" style="width:100%;padding:6px;margin:6px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
            <label class="muted">Turns <input type="number" min="1" max="50" value=${invTurns} onInput=${(e) => setInvTurns(e.target.value)} style="width:70px;margin-left:6px;padding:4px;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" /></label>
            <div class="modal-actions">
              ${inv.running
                ? html`<button class="btn-stop" onClick=${stopInvestigation}>Stop</button>`
                : html`<button class="btn-primary" onClick=${startInvestigation}>Start</button>`}
              <button onClick=${() => setShowInvestigate(false)}>Close</button>
            </div>
            <div class="muted">${inv.running ? ('running since ' + ((inv.job && inv.job.startedAt) || '?') + ' · ' + ((inv.job && inv.job.name) || '')) : 'not running'}</div>
            ${inv.next ? html`<h3>NEXT</h3><pre class="file-content">${inv.next}</pre>` : null}
            ${inv.tail ? html`<h3>Log</h3><pre class="file-content">${inv.tail}</pre>` : null}
          </div>
        </div>
      ` : null}
      ${showMcp ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowMcp(false)}>
          <div class="modal" style="max-width: 640px" onClick=${(e) => e.stopPropagation()}>
            <h2>MCP Servers</h2>
            ${mcpServers.length === 0 ? html`<p class="muted">No servers connected.</p>` : mcpServers.map((s, idx) => html`
              <div class=${'mcp-row' + (s.enabled === false ? ' off' : '')}>
                <input type="checkbox" checked=${s.enabled !== false} onChange=${(e) => toggleMcp(s.name, e.target.checked)} aria-label=${'Expose ' + s.name + ' tools to the model'} title="Uncheck to hide this server's tools from the model (the process keeps running)" />
                <span class=${'mcp-dot ' + (s.alive ? 'up' : 'down')}></span>
                <strong>${s.name}</strong>
                <span class=${'mcp-badge ' + (s.online ? 'online' : 'local')}>${s.online ? 'Online' : 'Local'}</span>
                <span class="muted">${s.transport} · ${s.tools} tools</span>
                <button class="btn-sm" onClick=${() => restartMcp(s.name)}>Restart</button>
              </div>
              <div class="mcp-usage muted">${s.usage ? (s.usage.calls + ' calls' + (s.usage.todayCalls ? ' · ' + s.usage.todayCalls + ' today' : '') + (s.usage.errors ? ' · ' + s.usage.errors + ' errors' : '') + (s.usage.lastUsedAt ? ' · last ' + new Date(s.usage.lastUsedAt).toLocaleString() : '')) : '0 calls'}</div>
              <div class="mcp-budget">
                <label>Daily cap <input type="number" min="0" step="1" id=${'mcp-budget-day-' + idx} value=${s.budget && s.budget.maxRequestsPerDay != null ? s.budget.maxRequestsPerDay : ''} placeholder="unlimited" /></label>
                <label>Total cap <input type="number" min="0" step="1" id=${'mcp-budget-total-' + idx} value=${s.budget && s.budget.maxRequestsTotal != null ? s.budget.maxRequestsTotal : ''} placeholder="unlimited" /></label>
                <button class="btn-sm" onClick=${() => saveMcpBudget(s.name, idx)}>Save budget</button>
              </div>
              ${s.host ? html`
                <div class=${'mcp-host' + (s.host.needsReview ? ' warn' : '')}>
                  <div>
                    <strong>${s.host.needsReview ? 'Review required' : (s.host.pinned ? 'Definitions pinned' : 'Unpinned')}</strong>
                    <span class="muted">${s.host.needsReview ? [s.host.toolDrift ? 'tool schema changed' : '', s.host.configDrift ? 'server config changed' : '', s.host.security && s.host.security.safe === false ? 'security scan flagged definitions' : ''].filter(Boolean).join(' · ') : 'server-provided descriptions are untrusted'}</span>
                    ${s.host.diff && (s.host.diff.added.length || s.host.diff.removed.length || s.host.diff.changed.length) ? html`<div class="mcp-diff muted">${'Added: ' + (s.host.diff.added.join(', ') || 'none') + ' · Removed: ' + (s.host.diff.removed.join(', ') || 'none') + ' · Changed: ' + (s.host.diff.changed.map((c) => c.name + ' (' + c.fields.join('/') + ')').join(', ') || 'none')}</div>` : null}
                    ${s.host.security && s.host.security.safe === false ? html`<div class="mcp-warning">${(s.host.security.findings || []).map((f) => f.name + ': ' + (f.issues || []).map((i) => i.type).join(', ')).join(' · ')}</div>` : null}
                  </div>
                  ${s.host.needsReview ? html`<button class="btn-sm" onClick=${() => pinMcp(s.name)}>Re-pin after review</button>` : null}
                </div>
              ` : null}
              ${s.toolList && s.toolList.length ? html`
                <details class="mcp-tools">
                  <summary>${s.tools} tools</summary>
                  <ul class="mcp-tool-list">
                    ${s.toolList.map((t) => html`<li title=${t.description}><code>${t.name}</code><span>${t.description}</span></li>`)}
                  </ul>
                </details>
              ` : null}
            `)}
            <div class="modal-actions"><button onClick=${() => setShowMcp(false)}>Close</button></div>
          </div>
        </div>
      ` : null}
      ${showCollect ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowCollect(false)}>
          <div class="modal" style="max-width: 760px" onClick=${(e) => e.stopPropagation()}>
            <h2>Collect facts</h2>
            <p class="muted">Runs the deterministic REA collector (no model) and returns the digest.</p>
            <input value=${collectTarget} onInput=${(e) => setCollectTarget(e.target.value)} placeholder="C:\\path\\to\\sample.exe" style="width:100%;padding:6px;margin:6px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
            <div class="modal-actions">
              <button class="btn-primary" onClick=${runCollect} disabled=${collectBusy}>${collectBusy ? 'Collecting...' : 'Run collector'}</button>
              <button onClick=${() => setShowCollect(false)}>Close</button>
            </div>
            ${collectResult ? html`<pre class="file-content">${collectResult.ok ? (collectResult.digest || collectResult.output || 'done') : ('error: ' + (collectResult.error || 'failed'))}</pre>` : null}
          </div>
        </div>
      ` : null}
      ${showSnippets ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowSnippets(false)}>
          <div class="modal" style="max-width: 700px" onClick=${(e) => e.stopPropagation()}>
            <h2>Code Snippets</h2>
            <div class="snippet-form">
              <input value=${snippetForm.name} onInput=${(e) => setSnippetForm(Object.assign({}, snippetForm, { name: e.target.value }))} placeholder="Name" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              <select value=${snippetForm.language} onChange=${(e) => setSnippetForm(Object.assign({}, snippetForm, { language: e.target.value }))} style="padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)">
                <option value="javascript">JavaScript</option><option value="python">Python</option><option value="bash">Bash</option><option value="go">Go</option><option value="rust">Rust</option><option value="text">Text</option>
              </select>
              <textarea value=${snippetForm.code} onInput=${(e) => setSnippetForm(Object.assign({}, snippetForm, { code: e.target.value }))} placeholder="Code..." rows="6" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg);font-family:monospace" />
              <input value=${snippetForm.description} onInput=${(e) => setSnippetForm(Object.assign({}, snippetForm, { description: e.target.value }))} placeholder="Description (optional)" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              <div class="modal-actions">
                <button class="btn-primary" onClick=${saveSnippet}>Save Snippet</button>
              </div>
            </div>
            <div class="snippet-list">
              <input value=${snippetSearch} onInput=${async (e) => { setSnippetSearch(e.target.value); try { const r = await API('/api/snippets?q=' + encodeURIComponent(e.target.value)); setSnippets(r.snippets || []); } catch (err) {} }} placeholder="Search snippets..." style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              ${snippets.map((s) => html`
                <div class="snippet-item">
                  <div class="snippet-head">
                    <strong>${s.name}</strong> <span class="hint">${s.language}</span>
                    <button class="btn-sm" onClick=${() => { navigator.clipboard.writeText(s.code); toast('Copied', 'success'); }}>Copy</button>
                    <button class="btn-sm" onClick=${() => deleteSnippet(s.id)}>Delete</button>
                  </div>
                  <pre class="snippet-code">${s.code.slice(0, 300)}</pre>
                  ${s.description ? html`<p class="hint">${s.description}</p>` : null}
                </div>
              `)}
            </div>
            <div class="modal-actions">
              <button onClick=${() => setShowSnippets(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showSandbox ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowSandbox(false)}>
          <div class="modal" style="max-width: 700px" onClick=${(e) => e.stopPropagation()}>
            <h2>Code Sandbox</h2>
            <label>Language
              <select value=${sandboxLang} onChange=${(e) => setSandboxLang(e.target.value)} style="padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)">
                <option value="python">Python</option><option value="javascript">JavaScript</option><option value="bash">Bash</option><option value="go">Go</option><option value="rust">Rust</option>
              </select>
            </label>
            <textarea value=${sandboxCode} onInput=${(e) => setSandboxCode(e.target.value)} placeholder="Enter code..." rows="8" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--input);color:var(--fg);font-family:monospace" />
            <div class="modal-actions">
              <button class="btn-primary" onClick=${runSandbox} disabled=${sandboxRunning}>${sandboxRunning ? 'Running...' : 'Run'}</button>
              <button onClick=${() => setShowSandbox(false)}>Close</button>
            </div>
            ${sandboxResult ? html`
              <div class="sandbox-result">
                <div class="sandbox-status ${sandboxResult.ok ? 'ok' : 'err'}">${sandboxResult.ok ? '✓ Exit ' + sandboxResult.exitCode : '✗ ' + (sandboxResult.error || 'Failed')} (${sandboxResult.durationMs}ms, ${sandboxResult.runtime})</div>
                ${sandboxResult.stdout ? html`<pre class="sandbox-output">${sandboxResult.stdout}</pre>` : null}
                ${sandboxResult.stderr ? html`<pre class="sandbox-error">${sandboxResult.stderr}</pre>` : null}
              </div>
            ` : null}
          </div>
        </div>
      ` : null}
      ${showWebhooks ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowWebhooks(false)}>
          <div class="modal" style="max-width: 600px" onClick=${(e) => e.stopPropagation()}>
            <h2>Webhook Triggers</h2>
            <p class="hint">Webhook URL: <code>${window.location.origin}/api/webhook?event=push</code></p>
            <p class="hint">Set <code>QUARSCOPE_WEBHOOK_SECRET</code> for HMAC verification. Events: push, pull_request, issues.</p>
            <input value=${webhookSecret} onInput=${(e) => setWebhookSecret(e.target.value)} placeholder="Webhook secret (for HMAC signing)" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--input);color:var(--fg);margin-bottom:8px" />
            <label>Event
              <select value=${webhookEvent} onChange=${(e) => setWebhookEvent(e.target.value)} style="padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)">
                <option value="push">push</option><option value="pull_request">pull_request</option><option value="issues">issues</option>
              </select>
            </label>
            <label>Payload (JSON)
              <textarea value=${webhookPayload} onInput=${(e) => setWebhookPayload(e.target.value)} rows="6" style="width:100%;padding:8px;border:1px solid var(--border);border-radius:6px;background:var(--input);color:var(--fg);font-family:monospace" />
            </label>
            <div class="modal-actions">
              <button class="btn-primary" onClick=${triggerWebhook}>Trigger</button>
              <button onClick=${() => setShowWebhooks(false)}>Close</button>
            </div>
            ${webhookResult ? html`<pre class="sandbox-output">${JSON.stringify(webhookResult, null, 2).slice(0, 2000)}</pre>` : null}
          </div>
        </div>
      ` : null}
      ${showPerf ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowPerf(false)}>
          <div class="modal" style="max-width: 700px" onClick=${(e) => e.stopPropagation()}>
            <h2>Performance Dashboard</h2>
            ${perfReport ? html`
              <div class="perf-summary" style="display:flex;gap:12px;flex-wrap:wrap;margin:8px 0">
                <span class="hint">Total: ${perfReport.totalMs}ms</span>
                <span class="hint">Iterations: ${perfReport.iterations}</span>
                <span class="hint">Tokens: ${perfReport.tokens}</span>
                <span class="hint">Tool calls: ${perfReport.toolCalls}</span>
                <span class="hint">Unique tools: ${perfReport.uniqueTools}</span>
                ${perfReport.topBottleneck ? html`<span class="hint">Top bottleneck: ${perfReport.topBottleneck.name} (${perfReport.topBottleneck.totalMs}ms)</span>` : null}
              </div>
              <table class="md-table">
                <thead><tr><th>Tool</th><th>Count</th><th>Total ms</th><th>Avg ms</th><th>Errors</th><th>%</th></tr></thead>
                <tbody>
                  ${(perfReport.tools || []).map((t) => html`<tr><td>${t.name}</td><td>${t.count}</td><td>${t.totalMs}</td><td>${t.avgMs}</td><td>${t.errors}</td><td>${t.pctOfTotal}%</td></tr>`)}
                </tbody>
              </table>
            ` : html`<p class="hint">No profiling data yet. Run an agent task first.</p>`}
            <div class="modal-actions">
              <button onClick=${() => loadPerf()}>Refresh</button>
              <button onClick=${() => setShowPerf(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}
      ${showScheduled ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setShowScheduled(false)}>
          <div class="modal" style="max-width: 700px" onClick=${(e) => e.stopPropagation()}>
            <h2>Scheduled Tasks</h2>
            <div class="sched-form">
              <input value=${schedForm.name} onInput=${(e) => setSchedForm(Object.assign({}, schedForm, { name: e.target.value }))} placeholder="Name" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              <input value=${schedForm.cron} onInput=${(e) => setSchedForm(Object.assign({}, schedForm, { cron: e.target.value }))} placeholder="Cron (e.g. every 5m, daily 09:00)" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              <textarea value=${schedForm.prompt} onInput=${(e) => setSchedForm(Object.assign({}, schedForm, { prompt: e.target.value }))} placeholder="Prompt to run..." rows="3" style="width:100%;padding:6px;margin:4px 0;border:1px solid var(--border);border-radius:4px;background:var(--input);color:var(--fg)" />
              <div class="modal-actions">
                <button class="btn-primary" onClick=${createScheduled}>Create</button>
              </div>
            </div>
            <div class="sched-list">
              ${scheduledTasks.map((t) => html`
                <div class="sched-item">
                  <strong>${t.name}</strong> <span class="hint">${t.cron}</span>
                  <span class="hint">runs: ${t.runCount}, next: ${t.nextRun ? new Date(t.nextRun).toLocaleString() : 'n/a'}</span>
                  <button class="btn-sm" onClick=${() => deleteScheduled(t.id)}>Delete</button>
                </div>
              `)}
            </div>
            <div class="modal-actions">
              <button onClick=${() => setShowScheduled(false)}>Close</button>
            </div>
          </div>
        </div>
      ` : null}

      <${SessionSidebar} open=${showSessions} onClose=${() => setShowSessions(false)} onSelect=${async (s) => {
        try {
          const d = await API('/api/sessions?id=' + encodeURIComponent(s.id));
          setCurrentSession(s.id);
          setMessages((d.messages || []).map((m) => ({ role: m.role, content: m.content, timestamp: m.timestamp, usage: m.usage })));
          updateCtx(s.id);
          toast('Loaded session: ' + (s.title || s.id), 'success');
        } catch (e) { toast('Load failed: ' + e.message, 'error'); }
      }} />
      <aside class="navrail" aria-label="Main navigation">
        <div class="navrail-brand">QuarScope</div>
        <div class="nav-group">Chat</div>
        <${NavButton} icon="plus" label="New chat" title="New chat (Ctrl+N)" onClick=${() => newChat()} />
        <${NavButton} icon="sessions" label="Sessions" title="Sessions (Ctrl+B)" onClick=${() => setShowSessions(true)} />
        <${NavButton} icon="search" label="Search" title="Search conversations" onClick=${() => setShowSearch(true)} />
        <${NavButton} icon="search" label="Code/memory" title="Hybrid code/memory search" onClick=${() => setShowHybrid(true)} />
        <${NavButton} icon="split" label="Split chat" title="Second chat pane (one model slot: runs queue)" onClick=${() => {
          if (!splitChat) { setSplitChat(true); setChat2Open(true); setDockOpen(false); }
          else setChat2Open((v) => !v);
        }} />
        <div class="nav-group">Workspace</div>
        <${NavButton} icon="folder" label="Files" title="File browser" onClick=${() => { setShowFiles(true); loadFiles(''); }} />
        <${NavButton} icon="code" label="Snippets" title="Code snippets" onClick=${() => { setShowSnippets(true); loadSnippets(); }} />
        <${NavButton} icon="download" label="Export" title="Export chat as Markdown" onClick=${() => exportChat('markdown')} />
        <div class="nav-group">RE tools</div>
        <${NavButton} icon="shield" label="RE Cases" title="Open QuarScope RE case workspace: static triage, cited reports, verification" onClick=${() => { window.location.href = '/re.html'; }} />
        <${NavButton} icon="command" label="Commands" title="Command palette (Ctrl+K)" onClick=${() => setShowPalette(true)} />
        <${NavButton} icon="plug" label="MCP" title="MCP servers" onClick=${() => { setShowMcp(true); loadMcp(); }} />
        <${NavButton} icon="box" label="Collect" title="Collect deterministic facts" onClick=${() => setShowCollect(true)} />
        <${NavButton} icon="flask" label="Investigate" title="Background investigation job" onClick=${() => setShowInvestigate(true)} />
        <div class="nav-group">Ops</div>
        <${NavButton} icon="link" label="Webhooks" title="Webhooks" onClick=${() => setShowWebhooks(true)} />
        <${NavButton} icon="clock" label="Scheduled" title="Scheduled tasks" onClick=${() => { setShowScheduled(true); loadScheduled(); }} />
        <${NavButton} icon="chart" label="Performance" title="Performance dashboard" onClick=${() => { setShowPerf(true); loadPerf(); }} />
        <div class="navrail-foot">
          <${NavButton} icon=${theme === 'dark' ? 'sun' : 'moon'} label="Theme" title="Cycle theme" onClick=${() => { const idx = THEMES.indexOf(theme); const next = THEMES[(idx + 1) % THEMES.length]; setTheme(next); localStorage.setItem('theme', next); toast('Theme: ' + next, 'info'); }} />
          <${NavButton} icon="settings" label="Settings" title="Settings (Ctrl+,)" onClick=${() => setShowConfig(true)} />
          <${NavButton} icon="help" label="Help" title="Help (Ctrl+/)" onClick=${() => setShowHelp(true)} />
          <${NavButton} icon="info" label="About" title="About QuarScope Harness" onClick=${() => setShowAbout(true)} />
        </div>
      </aside>
      <${Resizer} className="resizer-nav" value=${navWidth} min=${140} max=${320} step=${16} resetValue=${188} onChange=${setNavWidth} label="Resize navigation" />
      <div class="shell">
        <header class="topbar">
          <h1>QuarScope Harness <button class="version-badge" onClick=${() => setShowAbout(true)} title="About QuarScope Harness">v${(versionInfo && versionInfo.version) || '…'}</button></h1>
          <span class="ctx-meter">ctx ${ctx.tokens}/${ctx.limit}${ctx.compacted ? ' · compacted' : ''}</span>
          <button class="dock-toggle" onClick=${() => setDockOpen((v) => !v)} title="Toggle side panel" aria-label="Toggle side panel" aria-pressed=${dockOpen}><${Icon} name="panel" /></button>
        </header>
      <div class=${'main-layout' + (fileEditor ? ' split' : '')}>
        <div class="chat-col">
        <main id="main-content" class="chat ${dragOver ? 'drag-over' : ''}" role="main" aria-label="Chat messages">
          ${dragOver ? html`<div class="drag-overlay">Drop files here to attach</div>` : null}
          ${messages.length === 0 ? html`
            <div class="empty-state">
              <h2>Welcome to QuarScope Harness</h2>
              <p>Start a conversation, or press <kbd>Ctrl+K</kbd> for commands.</p>
              <div class="empty-actions">
                <button onClick=${() => { setMessages([{ role: 'assistant', content: 'Hello! How can I help you today?' }]); }}>Start chatting</button>
                <button onClick=${() => setShowHelp(true)}>View shortcuts</button>
                <button onClick=${() => setShowSessions(true)}>Browse sessions</button>
              </div>
            </div>
          ` : null}
          ${messages.map((m) => html`
            <div class=${'msg ' + m.role}>
              <div class="bubble" dangerouslySetInnerHTML=${{ __html: m.role === 'assistant' && window.HarnessMarkdown ? window.HarnessMarkdown.render(m.content) : escapeHtml(m.content) }}></div>
              ${(m.timestamp || m.usage) ? html`<div class="msg-meta">${m.timestamp ? new Date(m.timestamp).toLocaleTimeString() : ''}${m.usage ? ` · ${(m.usage.prompt || 0)} in / ${(m.usage.generated || 0)} out` : ''}</div>` : null}
              <div class="msg-actions">
                <${CopyButton} text=${m.content} className="msg-copy" title="Copy message" />
              </div>
            </div>
          `)}
          ${loading ? html`<div class="msg assistant"><div class="bubble loading">Thinking<span class="dots">...</span></div></div>` : null}
          ${toolLog.length > 0 ? html`<${ToolTimeline} tools=${toolLog} />` : null}
        </main>
      <footer class="composer">
        <div class="composer-tools">
          <button class="btn-sm" aria-expanded=${showSkillMenu} onClick=${() => { setShowSkillMenu((v) => !v); if (!skillCatalog.length) loadSkills(); }}>Skills${pickedSkills.length ? ' (' + pickedSkills.length + ')' : ''}</button>
          <label class="muted" style="display:flex;align-items:center;gap:4px;font-size:12px">Approvals
            <select value=${approvalMode} onChange=${(e) => changeApprovalMode(e.target.value)} title="Ask on destructive tools; read-only blocks writes/commands; auto-edit allows edits only; full-auto allows everything" style="padding:2px 4px;border:1px solid var(--border);background:var(--input);color:var(--fg);border-radius:6px;font-size:12px">
              <option value="ask">Ask</option>
              <option value="read-only">Read-only</option>
              <option value="auto-edit">Auto-edit</option>
              <option value="full-auto">Full-auto</option>
            </select>
          </label>
          ${pipelineRunning ? html`<span class="muted" title="One model slot: stop the pipeline or wait">Pipeline running — chat paused</span>` : null}
          ${showSkillMenu ? html`
            <div class="skill-menu-backdrop" onClick=${() => setShowSkillMenu(false)}></div>
            <div class="skill-menu" role="dialog" aria-label="Select skills">
              ${skillCatalog.length === 0 ? html`<p class="muted">No skills installed. Create skills/&lt;id&gt;/SKILL.md in the project root.</p>` : null}
              ${skillCatalog.map((s) => html`
                <label class="skill-row" key=${s.id} title=${s.when && s.when.length ? 'Auto-loads on: ' + s.when.join(', ') : s.description}>
                  <input type="checkbox" checked=${pickedSkills.includes(s.id)} onChange=${() => toggleSkill(s.id)} />
                  <span class="skill-name">${s.name}</span>
                  <span class=${'skill-src ' + s.source}>${s.source}${s.overrides ? ' · overrides global' : ''}</span>
                  <span class="skill-desc">${s.description}</span>
                </label>
              `)}
            </div>
          ` : null}
        </div>
        ${(attachments.length || pickedSkills.length) ? html`
          <div class="attach-chips">
            ${pickedSkills.map((id) => html`
              <div class="attach-chip skill-chip" key=${'sk_' + id}>
                <span class="attach-name" title="Preloaded for this message">${id}</span>
                <button class="attach-remove" onClick=${() => toggleSkill(id)} title="Remove skill">×</button>
              </div>
            `)}
            ${attachments.map((a) => html`
              <div class="attach-chip" key=${a.id}>
                <${Icon} name="file" />
                <span class="attach-name" onClick=${() => setAttachPreview(a)} title="Preview">${a.name}</span>
                <span class="attach-size">${(a.size / 1024).toFixed(1)} KB</span>
                <button class="attach-remove" onClick=${() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))} title="Remove">×</button>
              </div>
            `)}
          </div>
        ` : null}
        <textarea ref=${inputRef} value=${input} onInput=${(e) => setInput(e.target.value)} onKeyDown=${(e) => {
          if (e.key === 'ArrowUp' && !e.shiftKey && (input === '' || historyIdx >= 0)) {
            e.preventDefault();
            if (promptHistory.length === 0) return;
            const next = historyIdx < 0 ? promptHistory.length - 1 : Math.max(0, historyIdx - 1);
            setHistoryIdx(next);
            setInput(promptHistory[next] || '');
            return;
          }
          if (e.key === 'ArrowDown' && !e.shiftKey && historyIdx >= 0) {
            e.preventDefault();
            const next = historyIdx + 1;
            if (next >= promptHistory.length) { setHistoryIdx(-1); setInput(''); }
            else { setHistoryIdx(next); setInput(promptHistory[next] || ''); }
            return;
          }
          if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(); }
        }} placeholder="Type a message... (Shift+Enter for new line, ↑/↓ for history, drag files to attach)" rows="2"></textarea>
        ${loading
          ? html`<button class="btn-stop" onClick=${stop} title="Stop this run">Stop</button>`
          : html`<button onClick=${send} disabled=${(!input.trim() && attachments.length === 0) || pipelineRunning}>Send</button>`}
      </footer>
        </div>
        ${splitChat ? html`
          ${chat2Open ? html`<${Resizer} className="resizer-pane2" value=${pane2Width} min=${25} max=${65} step=${2} invert=${true} resetValue=${42} onChange=${setPane2Width} label="Resize second chat" />` : null}
          <section class=${'chat-pane2' + (chat2Open ? '' : ' collapsed')} aria-label="Second chat">
            <div class="pane2-head">
              <span class="pane2-title">Chat 2</span>
              <span class="muted" title="One model slot: a second request waits for the first to finish.">1 slot</span>
              <button class="btn-sm" onClick=${() => setChat2Open(false)} title="Minimize chat 2" aria-label="Minimize chat 2">–</button>
            </div>
            <div class="pane2-messages">
              ${chat2Messages.length === 0 ? html`<p class="muted">Second conversation. It keeps its state when minimized.</p>` : null}
              ${chat2Messages.map((m) => html`
                <div class=${'msg ' + m.role}>
                  <div class="bubble" dangerouslySetInnerHTML=${{ __html: m.role === 'assistant' && window.HarnessMarkdown ? window.HarnessMarkdown.render(m.content || (chat2Loading ? '…' : '')) : escapeHtml(m.content) }}></div>
                </div>
              `)}
              ${chat2ToolLog.length > 0 ? html`<${ToolTimeline} tools=${chat2ToolLog} />` : null}
            </div>
            <div class="pane2-composer">
              <textarea value=${chat2Input} onInput=${(e) => setChat2Input(e.target.value)} onKeyDown=${(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChat2(); } }} placeholder="Second chat (Enter to send)" rows="2"></textarea>
              ${chat2Loading
                ? html`<button class="btn-stop" onClick=${stopChat2} title="Stop chat 2">Stop</button>`
                : html`<button onClick=${sendChat2} disabled=${!chat2Input.trim() || pipelineRunning}>Send</button>`}
            </div>
          </section>
        ` : null}
        ${dockOpen && !fileEditor ? html`
          <${Resizer} className="resizer-dock" value=${dockWidth} min=${260} max=${640} step=${16} invert=${true} resetValue=${360} onChange=${setDockWidth} label="Resize side panel" />
          <div class="dock-backdrop" onClick=${() => setDockOpen(false)}></div>
          <aside class="dock" aria-label="Side panel">
            <div class="dock-tabs" role="tablist">
              ${[['tools', 'Tools'], ['job', 'Job'], ['pipeline', 'Pipeline'], ['files', 'Files'], ['evidence', 'Evidence']].map(([id, label]) => html`
                <button class=${'dock-tab' + (dockTab === id ? ' active' : '')} role="tab" aria-selected=${dockTab === id} onClick=${() => setDockTab(id)}>${label}</button>
              `)}
              <button class="dock-close" onClick=${() => setDockOpen(false)} aria-label="Close side panel">×</button>
            </div>
            <div class="dock-body">
              ${dockTab === 'tools' ? html`
                ${toolLog.length > 0 ? html`<${ToolTimeline} tools=${toolLog} />` : html`<p class="muted">No tool calls in this session yet.</p>`}
              ` : null}
              ${dockTab === 'job' ? html`
                ${todos.length > 0 ? html`
                  <h3 class="dock-h">Plan <span class="muted">${todos.filter((t) => t.status === 'completed').length}/${todos.length}</span></h3>
                  <ul class="todo-list">
                    ${todos.map((t) => html`
                      <li class=${'todo-item ' + t.status}>
                        <span class="todo-mark" aria-hidden="true">${t.status === 'completed' ? '✓' : t.status === 'in_progress' ? '▸' : '○'}</span>
                        <span class="sr-only">${{ pending: 'Pending', in_progress: 'In progress', completed: 'Done' }[t.status]}: </span>
                        <span class="todo-text">${t.content}</span>
                      </li>
                    `)}
                  </ul>
                ` : null}
                <div class="dock-row">
                  <span class=${'mcp-dot ' + (inv.running ? 'up' : 'down')}></span>
                  <span>${inv.running ? 'running' : 'idle'}</span>
                  ${inv.running ? html`<button class="btn-sm" onClick=${stopInvestigation}>Stop</button>` : html`<button class="btn-sm" onClick=${() => setShowInvestigate(true)}>Start job</button>`}
                </div>
                ${inv.job ? html`<p class="muted">${inv.job.name} · ${inv.job.turns} turns · ${inv.job.startedAt || ''}</p>` : null}
                ${inv.next ? html`<h3 class="dock-h">Next</h3><pre class="dock-pre">${inv.next}</pre>` : null}
                ${inv.tail ? html`<h3 class="dock-h">Log</h3><pre class="dock-pre">${inv.tail}</pre>` : null}
                ${!inv.job && !inv.next ? html`<p class="muted">No investigation job yet.</p>` : null}
              ` : null}
              ${dockTab === 'files' ? html`
                <div class="dock-row"><span class="muted">${fileDir || '(project root)'}</span><button class="btn-sm" onClick=${() => loadFiles(fileDir || '')}>Refresh</button></div>
                ${fileEntries.length === 0 ? html`<p class="muted">Empty or not loaded.</p>` : null}
                ${fileEntries.map((e) => html`
                  <button class="dock-file" title=${e.path} onClick=${() => e.type === 'dir' ? loadFiles(e.path) : openInEditor(e.path)}>
                    <${Icon} name=${e.type === 'dir' ? 'folder' : 'file'} /><span>${e.name}</span>
                  </button>
                `)}
                ${rollbacks.length > 0 ? html`
                  <h3 class="dock-h">Recent writes</h3>
                  <div class="rb-list">
                    ${rollbacks.map((r) => html`
                      <div class="rb-row" key=${r.id}>
                        <span class="rb-name" title=${r.path}>${r.path.split(/[\\/]/).pop()}</span>
                        <span class="muted">${new Date(r.at).toLocaleTimeString()}</span>
                        <button class="btn-sm" onClick=${() => undoWrite(r)} title=${'Restore ' + r.path}>Undo</button>
                      </div>
                    `)}
                  </div>
                ` : null}
              ` : null}
              ${dockTab === 'evidence' ? html`
                ${collectResult && collectResult.digest ? html`<pre class="dock-pre">${collectResult.digest}</pre>` : html`<p class="muted">Run Collect Facts to get a deterministic digest here.</p>`}
                <button class="btn-sm" onClick=${() => setShowCollect(true)}>Open Collect</button>
              ` : null}
              ${dockTab === 'pipeline' ? html`
                <div class="dock-row">
                  <span class=${'mcp-dot ' + (pipelineRunning ? 'up' : 'down')}></span>
                  <span>${pipeline ? pipeline.status : 'idle'}</span>
                  ${pipelineRunning ? html`<button class="btn-sm" onClick=${stopPipeline}>Stop</button>` : null}
                </div>
                ${pipeline && pipeline.branch ? html`
                  <p class="hint" title=${pipeline.worktree || ''}>
                    Branch ${pipeline.branch}${pipeline.commit ? ' · ' + pipeline.commit : ''}${pipeline.worktreeDirty ? ' · started from HEAD (tree was dirty)' : ''}
                  </p>
                ` : null}
                <div class="dock-row">
                  ${pipeline && pipeline.status === 'pass' && pipeline.branch ? html`<button class="btn-sm" onClick=${mergeBranch}>Merge branch</button>` : null}
                  <button class="btn-sm" onClick=${pruneWorktrees}>Clean worktrees</button>
                  <button class="btn-sm" onClick=${pruneBranches}>Clean branches</button>
                </div>
                ${worktreeList.length ? html`
                  <details class="pipe-models">
                    <summary>Worktrees (${worktreeList.length})</summary>
                    ${worktreeList.map((w) => html`
                      <div class="endpoint-row" key=${w.path}>
                        <div class="endpoint-main">
                          <strong>${w.branch || '(detached)'}</strong>
                          <span class="muted">${w.dirty ? 'uncommitted changes' : 'clean'}</span>
                          <span class="muted">${w.path}</span>
                        </div>
                        <button class="btn-sm" onClick=${() => removeWorktree(w)}>Remove</button>
                      </div>
                    `)}
                  </details>
                ` : null}
                ${pipeline && pipeline.stages && pipeline.stages.length ? html`
                  <ul class="pipe-stages">
                    ${pipeline.stages.map((s) => html`
                      <li class="pipe-stage" key=${s.stage + '_' + (s.cycle || 1)}>
                        <span class="pipe-name">${s.stage}${(s.cycle || 1) > 1 ? ' #' + s.cycle : ''}</span>
                        <span class=${'pipe-verdict ' + (s.verdict || s.status)}>${s.verdict || s.status}</span>
                      </li>
                    `)}
                  </ul>
                ` : null}
                ${pipelineRunning ? html`
                  ${pipeline.pendingApprovals && pipeline.pendingApprovals.length ? html`<p class="muted">${pipeline.pendingApprovals.length} approval waiting</p>` : null}
                  <pre class="dock-pre">${(pipeline.log || []).slice(-8).map((l) => l.stage + ': ' + l.name).join('\n') || 'starting...'}</pre>
                ` : html`
                  <textarea class="pipe-task" rows="4" value=${pipeTask} onInput=${(e) => setPipeTask(e.target.value)} placeholder="What should the pipeline build or change?"></textarea>
                  <input class="pipe-root" value=${pipeRoot} onInput=${(e) => setPipeRoot(e.target.value)} placeholder="Project root (default: workspace)" />
                  <div class="dock-row">
                    <label class="muted">cycles <input type="number" min="1" max="5" value=${pipeCycles} onInput=${(e) => setPipeCycles(e.target.value)} style="width:52px" /></label>
                    <label class="muted"><input type="checkbox" checked=${pipeAuto} onChange=${(e) => setPipeAuto(e.target.checked)} /> auto-approve</label>
                    <label class="muted"><input type="checkbox" checked=${pipeIsolate} onChange=${(e) => setPipeIsolate(e.target.checked)} /> worktree</label>
                    <button class="btn-sm" onClick=${startPipeline} disabled=${!pipeTask.trim() || (cloudSelected && !pipeAllowCloud)}>Start</button>
                  </div>
                  <details class="pipe-models">
                    <summary>Stage models</summary>
                    ${['intake', 'planner', 'porter', 'reviewer', 'validator'].map((stage) => {
                      const cur = stageModels[stage] || {};
                      return html`
                        <div class="pipe-model-row" key=${stage}>
                          <span class="pipe-model-name">${stage}</span>
                          <select value=${cur.endpointId || ''} onChange=${(e) => setStageEndpoint(stage, e.target.value)}>
                            <option value="">default</option>
                            ${endpointList.map((ep) => html`<option value=${ep.id}>${ep.name}${ep.local ? '' : ' (cloud)'}</option>`)}
                          </select>
                          <input value=${cur.model || ''} onInput=${(e) => setStageModel(stage, e.target.value)} placeholder=${(endpointList.find((e) => e.id === cur.endpointId) || {}).model || 'model'} />
                        </div>
                      `;
                    })}
                    <button class="btn-sm" onClick=${() => { loadEndpoints(); setShowEndpoints(true); }}>Endpoints</button>
                  </details>
                  ${cloudSelected ? html`
                    <label class="muted cloud-warn"><input type="checkbox" checked=${pipeAllowCloud} onChange=${(e) => setPipeAllowCloud(e.target.checked)} /> Allow cloud stages — sends the brief, reports, and diff; cloud stages get no file tools</label>
                  ` : null}
                  <p class="hint">Porter writes ask for approval unless auto-approve is checked. Artifacts go to data/pipelines/.</p>
                `}
                ${pipeline && pipeline.artifacts && pipeline.artifacts.length ? html`
                  <h3 class="dock-h">Artifacts</h3>
                  ${pipeline.artifacts.map((f) => html`
                    <button class="dock-file" title=${f} onClick=${() => openInEditor(f)}>
                      <${Icon} name="file" /><span>${f.split(/[\\/]/).pop()}</span>
                    </button>
                  `)}
                ` : null}
                ${pipeline && pipeline.error ? html`<p class="hint">${pipeline.error}</p>` : null}
              ` : null}
            </div>
          </aside>
        ` : null}
        ${fileEditor ? html`
          <aside class="editor-pane">
            <div class="editor-head">
              <span class="editor-path" title=${fileEditor.path}>${fileEditor.path.split(/[\\/]/).pop()}</span>
              <span class="editor-dirty">${fileEditor.dirty ? '●' : ''}</span>
              <button class="btn-sm" onClick=${() => saveEditor()} disabled=${!fileEditor.dirty}>Save</button>
              <button class="btn-sm" onClick=${async () => {
                if (showBlame) { setShowBlame(false); setBlameData(null); return; }
                try {
                  const r = await API('/api/git-blame?path=' + encodeURIComponent(fileEditor.path));
                  if (r.ok) { setBlameData(r.data || r); setShowBlame(true); }
                  else toast('Blame failed: ' + (r.data && r.data.error || r.status), 'error');
                } catch (e) { toast('Blame failed: ' + e.message, 'error'); }
              }}>${showBlame ? 'Hide Blame' : 'Blame'}</button>
              <button class="btn-sm" onClick=${() => setFileEditor(null)}>Close</button>
            </div>
            <textarea
              class="editor-area"
              value=${fileEditor.content}
              onInput=${(e) => setFileEditor(Object.assign({}, fileEditor, { content: e.target.value, dirty: true }))}
              spellcheck="false"
            ></textarea>
            ${showBlame && blameData ? html`
              <div class="blame-pane">
                <div class="blame-head">Git Blame</div>
                <pre class="blame-list">${(blameData.entries || blameData || []).map((l) => html`<div class="blame-line"><span class="blame-author">${l.author || '?'}</span> <span class="blame-commit">${l.commit || ''}</span> <span class="blame-code">${l.line || l.content || l.text || ''}</span></div>`)}</pre>
              </div>
            ` : null}
          </aside>
        ` : null}
      </div>
      </div>
      ${attachPreview ? html`
        <div class="modal-backdrop" role="dialog" aria-modal="true" onClick=${() => setAttachPreview(null)}>
          <div class="modal" style="max-width: 720px" onClick=${(e) => e.stopPropagation()}>
            <h2>${attachPreview.name}</h2>
            <pre class="file-content">${attachPreview.content}</pre>
            <div class="modal-actions"><button onClick=${() => setAttachPreview(null)}>Close</button></div>
          </div>
        </div>
      ` : null}
    </div>
  `;
}

render(html`<${App} />`, document.getElementById('app'));

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').then((reg) => reg.update()).catch(() => {});
  });
}
