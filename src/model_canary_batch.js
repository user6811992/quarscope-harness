// src/model_canary_batch.js
// Runs the deterministic canary over local GGUF files in one or more directories.
// Sequential by default: a single GPU should not host several inference loads
// at once. Results are stored in the trust ledger via model_canary.runAndStore.
//
// Backend safety: a dedicated port is used by default, and each child must be
// harness-owned AND launched for the file being scored. An external server on
// that port is never queried — otherwise the ledger would score file A with
// model B's replies.
const fs = require('fs');
const path = require('path');

const DEFAULT_LIMIT = 10;
const DEFAULT_URL = 'http://127.0.0.1:8091';
const VALID_EXT = /\.(gguf)$/i;

// A chat function bound to one URL/model, so scoring never depends on the
// process-wide backend state (which may point at a different server).
function chatFor(url, model) {
  const base = String(url || DEFAULT_URL).replace(/\/$/, '');
  return async (body, onChunk, signal) => {
    const payload = {
      model: model || body.model,
      messages: body.messages || [],
      stream: false,
      temperature: 0,
      max_tokens: body.maxTokens || (body.options && body.options.num_predict) || 512,
      tools: [],
    };
    const r = await fetch(base + '/v1/chat/completions', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload), signal: signal || AbortSignal.timeout(30000),
    });
    if (!r.ok) throw new Error('Chat failed: ' + r.status + ' ' + (await r.text()));
    const data = await r.json();
    const choice = (data && data.choices && data.choices[0]) || {};
    const msg = choice.message || {};
    if (onChunk && msg.content) onChunk({ type: 'token', content: msg.content });
    if (onChunk) onChunk({ type: 'done' });
    return { status: 200, data: { message: {
      role: 'assistant', content: msg.content || '',
      reasoning_content: msg.reasoning_content || msg.thinking || '',
    }, usage: data.usage || {}, choices: data.choices || [] } };
  };
}

function isLoopback(url) {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, '').toLowerCase();
    return host === 'localhost' || host === '::1' || host === '127.0.0.1' || host.startsWith('127.');
  } catch (e) { return false; }
}

function filesIn(root) {
  if (!root || !fs.existsSync(root)) return [];
  const stat = fs.statSync(root);
  if (stat.isFile()) return VALID_EXT.test(root) ? [root] : [];
  const out = [];
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const p = path.join(root, entry.name);
    if (entry.isDirectory()) out.push(...filesIn(p));
    else if (entry.isFile() && VALID_EXT.test(entry.name)) out.push(p);
  }
  return out;
}

async function runInner(opts, deps) {
  opts = opts || {};
  const canary = (deps && deps.canary) || require('./model_canary');
  const bs = (deps && deps.backendSetup) || require('./backend_setup');
  const backends = (deps && deps.backends) || require('./backends');
  const models = Array.isArray(opts.models) ? opts.models : null;
  const roots = (models && models.length) ? models : (Array.isArray(opts.roots) ? opts.roots : (opts.root ? [opts.root] : (opts.dir ? [opts.dir] : [])));
  const limit = Math.max(1, Math.min(Number(opts.limit) || DEFAULT_LIMIT, 100));
  const url = opts.url || DEFAULT_URL;
  const injectedChat = (typeof opts.chat === 'function' ? opts.chat : null) || (deps && typeof deps.chat === 'function' ? deps.chat : null);
  const requestedManage = opts.manageBackend !== false;
  const backendType = String(process.env.BACKEND_TYPE || backends.getType());
  const manage = requestedManage && !injectedChat && backendType === 'llamacpp';
  if (requestedManage && !injectedChat && backendType !== 'llamacpp') {
    return { ok: false, error: 'wrong-model: batch canary requires llama.cpp harness-owned backend or explicit injected chat', total: 0, scanned: 0, passed: 0, failed: 0, errors: 0, skipped: [], results: [] };
  }

  const files = [];
  const skipped = [];
  for (const root of roots) {
    if (typeof root !== 'string' || !root || !fs.existsSync(root)) {
      skipped.push({ path: root == null ? null : String(root), reason: 'not found or not a string' });
      continue;
    }
    if (fs.statSync(root).isFile() && !VALID_EXT.test(root)) {
      skipped.push({ path: root, reason: 'not a .gguf file' });
      continue;
    }
    for (const file of filesIn(root)) {
      if (!VALID_EXT.test(file)) { skipped.push({ path: file, reason: 'not a .gguf file' }); continue; }
      if (!files.includes(file)) files.push(file);
      if (files.length >= limit) break;
    }
    if (files.length >= limit) break;
  }

  const results = [];
  for (const file of files) {
    const item = { path: file, model: path.basename(file), ok: false, cases: [] };
    try {
      let chat = injectedChat;
      if (manage) {
        if (!isLoopback(url)) throw new Error('managed canary URL must be loopback: ' + url);
        // Refuse a healthy unowned backend; restart a stale child we own.
        if (await bs.healthy('llamacpp', url, 1000)) {
          if (bs.isHarnessOwned('llamacpp', url)) await bs.stopOwned('llamacpp', url, 5000);
          else throw new Error('backend already listening at ' + url + ' — refusing to attribute another model to it');
        }
        const started = await bs.ensure('llamacpp', {
          confirmed: true, install: false, start: true, model: file,
          context: opts.context, threads: opts.threads, gpuLayers: opts.gpuLayers,
          device: opts.device, url, waitMs: opts.waitMs || 60000,
        });
        if (!started.ok || started.started !== true || started.harnessOwned !== true || !bs.isHarnessOwned('llamacpp', url)) {
          throw new Error('wrong-model: backend for this file is not harness-owned at ' + url);
        }
        chat = chatFor(url, file);
      }
      const r = await canary.runAndStore({
        path: file, model: file, source: 'local', sourceRef: file,
        context: opts.context, timeoutMs: opts.timeoutMs, maxTokens: opts.maxTokens,
        chat,
      });
      item.ok = r.ok !== false;
      item.sha256 = r.sha256;
      if (r.ok === false) item.error = r.error;
      else {
        item.canary = r.canary;
        item.score = r.canary && r.canary.score;
        item.passed = r.canary && r.canary.passed;
        item.cases = (r.canary && r.canary.cases) || [];
      }
    } catch (e) { item.error = String(e.message || e); }
    finally { if (manage) await bs.stopOwned('llamacpp', url, 5000); }
    results.push(item);
    if (typeof opts.onResult === 'function') opts.onResult(item);
  }
  const scored = results.filter((r) => typeof r.score === 'number');
  return {
    ok: true,
    total: files.length,
    scanned: results.length,
    passed: scored.filter((r) => r.passed).length,
    failed: scored.filter((r) => !r.passed).length,
    errors: results.filter((r) => !!r.error).length,
    skipped,
    note: 'Heuristic passed-case probe, not a safety proof. Models that fail must not be used with --auto-approve.',
    results,
  };
}

let running = false;
async function run(opts, deps) {
  if (running) return { ok: false, busy: true, error: 'batch already running', total: 0, scanned: 0, passed: 0, failed: 0, errors: 0, skipped: [], results: [] };
  running = true;
  try { return await runInner(opts, deps); }
  finally { running = false; }
}

function tools() {
  return [
    { name: 'model_canary_batch', description: 'Run the canary over local GGUF files in a directory (sequential, stored in trust ledger).', inputSchema: { type: 'object', properties: { root: { type: 'string' }, roots: { type: 'array', items: { type: 'string' } }, dir: { type: 'string' }, models: { type: 'array', items: { type: 'string' } }, limit: { type: 'number' }, context: { type: 'number' }, maxTokens: { type: 'number' }, timeoutMs: { type: 'number' }, url: { type: 'string' } } } },
  ];
}
async function dispatch(name, args, deps) {
  if (name === 'model_canary_batch') {
    const safe = { ...(args || {}), manageBackend: true };
    delete safe.chat;
    return run(safe, deps);
  }
  throw new Error('unknown model_canary_batch tool: ' + name);
}
module.exports = { run, filesIn, chatFor, tools, dispatch, DEFAULT_LIMIT, DEFAULT_URL };
