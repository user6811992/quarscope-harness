// src/pipeline_job.js
// One detached pipeline run at a time, with persisted state and UI approvals.
// The pipeline itself is synchronous; this wraps it for the web server.
const fs = require('fs');
const path = require('path');
const { DATA_DIR } = require('./core/config');
const pipeline = require('./pipeline');

const APPROVAL_TIMEOUT_MS = 5 * 60 * 1000;

let current = null;
let last = null;
let lastDone = null;

function file() { return path.join(DATA_DIR, 'pipeline.json'); }
function save(state) {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const tmp = file() + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
    fs.renameSync(tmp, file());
  } catch (e) {}
}
function load() {
  try { return JSON.parse(fs.readFileSync(file(), 'utf8')); } catch (e) { return null; }
}
function status() {
  if (current) return current.state;
  if (!last) {
    last = load();
    // A server restart kills the run; never show it as still running.
    if (last && last.status === 'running') { last.status = 'interrupted'; last.endedAt = new Date().toISOString(); save(last); }
  }
  return last;
}
function running() { return !!(current && current.state.status === 'running'); }

function upsertStage(state, e) {
  const cycle = e.cycle || e.attempt || 1;
  let s = state.stages.find((x) => x.stage === e.stage && (x.cycle || 1) === cycle);
  if (!s) { s = { stage: e.stage, cycle, status: 'running' }; state.stages.push(s); }
  if (e.status) s.status = e.status;
  if (e.verdict) s.verdict = e.verdict;
  return s;
}

function start(opts) {
  opts = opts || {};
  if (running()) {
    const err = new Error('pipeline already running');
    err.status = 409;
    throw err;
  }
  const task = String(opts.task || '').trim();
  if (!task) {
    const err = new Error('task required');
    err.status = 400;
    throw err;
  }
  const id = 'pl_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
  const stageModels = {};
  for (const [stage, spec] of Object.entries(opts.stageModels || {})) {
    stageModels[stage] = { endpoint: spec.endpointId || null, model: spec.model || null, cloud: !!spec.cloud };
  }
  const state = {
    id,
    task,
    root: path.resolve(opts.root || process.cwd()),
    status: 'running',
    cycles: 0,
    stages: [],
    log: [],
    artifacts: [],
    worktree: null,
    branch: null,
    commit: null,
    worktreeDirty: false,
    worktreeCopied: 0,
    worktreeSkipped: 0,
    stageModels,
    pendingApprovals: [],
    startedAt: new Date().toISOString(),
    endedAt: null,
    error: null,
  };
  const ac = new AbortController();
  const pending = new Map();
  const job = { state, ac, pending, done: null };
  current = job;
  save(state);

  const resolveAll = (allow) => {
    for (const [aid, p] of pending) {
      try { clearTimeout(p.timer); } catch (e) {}
      p.resolve(allow);
      pending.delete(aid);
    }
    state.pendingApprovals = [];
  };

  const approvalHandler = (name, args) => new Promise((resolve) => {
    if (!running()) { resolve(false); return; }
    const aid = 'pa_' + Date.now().toString(36) + '_' + Math.random().toString(36).slice(2, 6);
    const timer = setTimeout(() => {
      pending.delete(aid);
      state.pendingApprovals = state.pendingApprovals.filter((p) => p.id !== aid);
      save(state);
      resolve(false);
    }, APPROVAL_TIMEOUT_MS);
    pending.set(aid, { resolve, timer });
    state.pendingApprovals.push({
      id: aid,
      name: String(name || ''),
      args: JSON.stringify(args || {}).slice(0, 2000),
      at: new Date().toISOString(),
    });
    save(state);
  });

  lastDone = job.done = pipeline.run({
    id,
    task,
    projectRoot: state.root,
    maxCycles: opts.cycles || 2,
    isolate: opts.isolate,
    stageModels: opts.stageModels,
    model: opts.model,
    autoApprove: !!opts.autoApprove,
    approvalHandler,
    signal: ac.signal,
    runner: opts.runner,
    onEvent: (e) => {
      if (e.type === 'stage') {
        upsertStage(state, e);
      } else if (e.type === 'worktree') {
        state.worktree = e.path;
        state.branch = e.branch;
        state.worktreeDirty = !!e.dirty;
        state.worktreeCopied = e.copied || 0;
        state.worktreeSkipped = e.skippedCount || 0;
      } else if (e.type === 'tool') {
        state.log.push({ at: new Date().toISOString(), stage: e.stage, name: e.name });
        if (state.log.length > 100) state.log = state.log.slice(-100);
      }
      save(state);
    },
  }).then((res) => {
    state.cycles = res.cycles;
    state.artifacts = res.artifacts || [];
    state.worktree = res.worktree || state.worktree;
    state.branch = res.branch || state.branch;
    state.commit = res.commit || state.commit;
    state.worktreeDirty = !!res.worktreeDirty;
    state.worktreeCopied = res.worktreeCopied || 0;
    state.worktreeSkipped = res.worktreeSkipped || 0;
    // A stop()/abort sets 'stopped' synchronously; never overwrite it with the
    // pipeline's final result even if the run completed before the abort landed.
    if (state.status !== 'stopped') state.status = res.ok ? 'pass' : 'blocked';
    return res;
  }).catch((e) => {
    const aborted = e && (e.name === 'AbortError' || ac.signal.aborted);
    state.status = aborted ? 'stopped' : 'error';
    state.error = aborted ? null : String((e && e.message) || e);
    return null;
  }).finally(() => {
    state.pendingApprovals = [];
    resolveAll(false);
    state.endedAt = new Date().toISOString();
    if (state.status === 'running') state.status = 'blocked';
    // No stage is still running once the job is settled.
    for (const s of state.stages) if (s.status === 'running') s.status = state.status === 'stopped' ? 'stopped' : 'halted';
    // A stopped/aborted run still wrote artifacts; list what is on disk.
    try {
      const pdir = path.join(DATA_DIR, 'pipelines', state.id);
      state.artifacts = fs.readdirSync(pdir).filter((f) => /\.(md|patch)$/.test(f)).map((f) => path.join(pdir, f));
    } catch (e) {}
    save(state);
    if (current === job) current = null;
    last = state;
  });

  return state;
}

function stop() {
  if (!current || current.state.status !== 'running') return status();
  try { current.ac.abort(); } catch (e) {}
  current.state.status = 'stopped';
  for (const [aid, p] of current.pending) {
    try { clearTimeout(p.timer); } catch (e) {}
    p.resolve(false);
    current.pending.delete(aid);
  }
  current.state.pendingApprovals = [];
  current.state.endedAt = new Date().toISOString();
  save(current.state);
  return current.state;
}

function approve(id, allow) {
  if (!current) return { ok: false, error: 'no pipeline running' };
  const p = current.pending.get(id);
  if (!p) return { ok: false, error: 'unknown or expired approval' };
  try { clearTimeout(p.timer); } catch (e) {}
  current.pending.delete(id);
  current.state.pendingApprovals = current.state.pendingApprovals.filter((x) => x.id !== id);
  p.resolve(!!allow);
  save(current.state);
  return { ok: true, allowed: !!allow };
}

async function whenDone() {
  return current ? current.done : lastDone;
}

module.exports = { start, stop, approve, status, running, whenDone };
