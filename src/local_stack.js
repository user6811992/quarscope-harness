// src/local_stack.js
// Start/stop llama-server using the detected hardware profile.
// Local paths come from data/local.json (gitignored) or QUARSCOPE_* env vars.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { DATA_DIR } = require('./core/config');
const hardware = require('./hardware_profile');

function loadConfig() {
  const file = path.join(DATA_DIR, 'local.json');
  let fileCfg = {};
  if (fs.existsSync(file)) {
    try { fileCfg = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { fileCfg = {}; }
  }
  return {
    llamaBin: process.env.QUARSCOPE_LLAMA_BIN || fileCfg.llamaBin || '',
    model: process.env.QUARSCOPE_MODEL_PATH || fileCfg.model || '',
    port: parseInt(process.env.QUARSCOPE_LLAMA_PORT || fileCfg.port || '8080', 10),
    profile: process.env.QUARSCOPE_PROFILE || fileCfg.profile || 'qwen4-8gb',
    nCpuMoe: process.env.QUARSCOPE_NCUMOE !== undefined ? parseInt(process.env.QUARSCOPE_NCUMOE, 10)
      : (fileCfg.nCpuMoe !== undefined ? parseInt(fileCfg.nCpuMoe, 10) : undefined),
    // Per-machine context override; profiles size for VRAM, not system RAM.
    context: process.env.QUARSCOPE_CONTEXT !== undefined ? parseInt(process.env.QUARSCOPE_CONTEXT, 10)
      : (fileCfg.context !== undefined ? parseInt(fileCfg.context, 10) : undefined),
    moeCacheMib: process.env.QUARSCOPE_MOE_CACHE_MIB !== undefined ? parseInt(process.env.QUARSCOPE_MOE_CACHE_MIB, 10)
      : (fileCfg.moeCacheMib !== undefined ? parseInt(fileCfg.moeCacheMib, 10) : undefined),
    np: process.env.QUARSCOPE_NP !== undefined ? parseInt(process.env.QUARSCOPE_NP, 10)
      : (fileCfg.np !== undefined ? parseInt(fileCfg.np, 10) : undefined),
    threads: process.env.QUARSCOPE_THREADS !== undefined ? parseInt(process.env.QUARSCOPE_THREADS, 10)
      : (fileCfg.threads !== undefined ? parseInt(fileCfg.threads, 10) : undefined),
    draftMax: process.env.QUARSCOPE_DRAFT_MAX !== undefined ? parseInt(process.env.QUARSCOPE_DRAFT_MAX, 10)
      : (fileCfg.draftMax !== undefined ? parseInt(fileCfg.draftMax, 10) : undefined),
    kvType: process.env.QUARSCOPE_KV_TYPE || fileCfg.kvType || '',
    devices: process.env.QUARSCOPE_DEVICES || (Array.isArray(fileCfg.devices) ? fileCfg.devices.join(',') : fileCfg.devices) || '',
    tensorSplit: process.env.QUARSCOPE_TENSOR_SPLIT || (Array.isArray(fileCfg.tensorSplit) ? fileCfg.tensorSplit.join(',') : fileCfg.tensorSplit) || '',
    splitMode: process.env.QUARSCOPE_SPLIT_MODE || fileCfg.splitMode || '',
    mainGpu: process.env.QUARSCOPE_MAIN_GPU !== undefined ? parseInt(process.env.QUARSCOPE_MAIN_GPU, 10)
      : (fileCfg.mainGpu !== undefined ? parseInt(fileCfg.mainGpu, 10) : undefined),
    fit: process.env.QUARSCOPE_FIT || fileCfg.fit || '',
    // MTP drafting is model-dependent: a model without MTP layers refuses to load,
    // so the profile default must be overridable per machine.
    mtp: process.env.QUARSCOPE_MTP !== undefined ? /^(1|true|on)$/i.test(process.env.QUARSCOPE_MTP)
      : (fileCfg.mtp !== undefined ? !!fileCfg.mtp : undefined),
  };
}

function buildArgs(cfg) {
  if (!cfg.llamaBin) throw new Error('llama-server path missing: set QUARSCOPE_LLAMA_BIN or data/local.json llamaBin');
  if (!cfg.model) throw new Error('model path missing: set QUARSCOPE_MODEL_PATH or data/local.json model');
  const profile = hardware.resolve('qwen4', { profile: cfg.profile });
  const llama = profile.llama || {};
  const args = ['-m', cfg.model, '-ngl', '99', '-c', String(cfg.context || llama.context || 32768),
    '-np', String(cfg.np || 1), '-ub', String(llama.ubatch || 2048), '-fa', 'on', '--jinja',
    '--host', '127.0.0.1', '--port', String(cfg.port)];
  if (cfg.devices) args.push('--device', String(cfg.devices));
  if (cfg.threads !== undefined) {
    if (!Number.isInteger(cfg.threads) || cfg.threads < 1 || cfg.threads > 64) throw new Error('invalid threads: ' + cfg.threads);
    args.push('-t', String(cfg.threads));
  }
  if (cfg.tensorSplit) args.push('--tensor-split', String(cfg.tensorSplit));
  if (cfg.splitMode) {
    if (!['none', 'layer', 'row', 'tensor'].includes(cfg.splitMode)) throw new Error('invalid splitMode: ' + cfg.splitMode);
    args.push('--split-mode', cfg.splitMode);
  }
  if (cfg.mainGpu !== undefined && !Number.isNaN(cfg.mainGpu)) args.push('--main-gpu', String(cfg.mainGpu));
  if (cfg.fit) args.push('--fit', String(cfg.fit));
  if (cfg.kvType) {
    if (!/^(f32|f16|bf16|q8_0|q4_0|q4_1|iq4_nl|q5_0|q5_1)$/.test(cfg.kvType)) throw new Error('invalid kvType: ' + cfg.kvType);
    args.push('-ctk', cfg.kvType, '-ctv', cfg.kvType);
  }
  if (llama.nCpuMoe !== null && llama.nCpuMoe !== undefined) args.push('--n-cpu-moe', String(cfg.nCpuMoe !== undefined ? cfg.nCpuMoe : llama.nCpuMoe));
  if (cfg.moeCacheMib) args.push('--moe-cache-mib', String(cfg.moeCacheMib));
  args.push('-ot', 'per_layer_token_embd=CPU', '--load-mode', 'mmap', '--lazy-mode', 'on');
  const useMtp = cfg.mtp !== undefined ? cfg.mtp : llama.mtp;
  if (useMtp) {
    const draft = cfg.draftMax === undefined ? 1 : cfg.draftMax;
    if (!Number.isInteger(draft) || draft < 1 || draft > 8) throw new Error('invalid draftMax: ' + draft);
    args.push('--no-reasoning-preserve', '--spec-type', 'draft-mtp', '--spec-draft-n-max', String(draft));
  }
  return { args, profile };
}

async function healthy(port) {
  try {
    const r = await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(1500) });
    if (!r.ok) return false;
    const j = await r.json();
    return j.status === 'ok';
  } catch (e) { return false; }
}

let child = null;

async function ensure(cfg) {
  cfg = cfg || loadConfig();
  let preflight = null;
  let modelPolicy = null;
  if (cfg.model && /\.gguf$/i.test(cfg.model)) {
    // Enforce the same trust/canary/allowlist policy as backend_setup before
    // spawning llama-server from data/local.json.
    try { modelPolicy = await require('./backend_setup').modelPolicy('llamacpp', { model: cfg.model }); }
    catch (e) { modelPolicy = null; }
    if (modelPolicy && modelPolicy.applies) {
      if (modelPolicy.quarantined) {
        const err = new Error('model quarantined: latest canary did not pass all cases');
        err.code = 'MODEL_QUARANTINED';
        err.modelPolicy = modelPolicy;
        throw err;
      }
      if (modelPolicy.allowlistActive && !modelPolicy.allowlisted) {
        const err = new Error('model not allowlisted: sha256 is not in QUARSCOPE_MODEL_ALLOWLIST');
        err.code = 'MODEL_NOT_ALLOWLISTED';
        err.modelPolicy = modelPolicy;
        throw err;
      }
    }
    try {
      preflight = await require('./gguf_preflight').scan(cfg.model);
      if (preflight.warnings && preflight.warnings.length) console.warn('[quarscope] model preflight: ' + preflight.warnings.join('; '));
    } catch (e) { preflight = { ok: false, error: String(e.message || e) }; }
  }
  if (await healthy(cfg.port)) {
    return { url: 'http://127.0.0.1:' + cfg.port, reused: true, pid: null, profile: cfg.profile, preflight, modelPolicy };
  }  const built = buildArgs(cfg);
  const proc = spawn(cfg.llamaBin, built.args, { windowsHide: true, stdio: 'ignore' });
  child = proc;
  proc.on('exit', () => { if (child === proc) child = null; });
  for (let i = 0; i < 180; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (await healthy(cfg.port)) {
      return { url: 'http://127.0.0.1:' + cfg.port, reused: false, pid: proc.pid, profile: built.profile.name, preflight, modelPolicy };
    }
    if (proc.exitCode !== null) throw new Error('llama-server exited with code ' + proc.exitCode);
  }
  try { proc.kill(); } catch (e) {}
  throw new Error('llama-server did not become healthy on port ' + cfg.port);
}

function stop() {
  if (child) { try { child.kill(); } catch (e) {} child = null; }
}

module.exports = { loadConfig, buildArgs, ensure, stop, healthy };
