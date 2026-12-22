// src/backends/index.js
// OpenAI-compatible backend adapter: llama.cpp, vLLM, SGLang, LM Studio,
// LocalAI, KoboldCpp, Strata, or any server that speaks /v1/chat/completions.
const DEFAULT_URLS = {
  llamacpp: 'http://127.0.0.1:8080',
  vllm: 'http://127.0.0.1:8000',
  sglang: 'http://127.0.0.1:30000',
  lmstudio: 'http://127.0.0.1:1234',
  localai: 'http://127.0.0.1:8081',
  koboldcpp: 'http://127.0.0.1:5001',
  strata: 'http://127.0.0.1:8095',
  openai: 'http://127.0.0.1:8000',
};
const state = {
  type: (process.env.BACKEND_TYPE || '').toLowerCase(),
  url: process.env.BACKEND_URL || '',
  apiKey: process.env.BACKEND_API_KEY || '',
  explicit: !!(process.env.BACKEND_TYPE || process.env.BACKEND_URL),
  routerUrls: [],
  routerStrategy: process.env.BACKEND_ROUTER_STRATEGY || 'round-robin',
  routerIndex: 0,
};

function pickRouterUrl() {
  if (!state.routerUrls.length) return state.url;
  let u;
  if (state.routerStrategy === 'random') {
    u = state.routerUrls[Math.floor(Math.random() * state.routerUrls.length)];
  } else {
    u = state.routerUrls[state.routerIndex % state.routerUrls.length];
    state.routerIndex += 1;
  }
  state._routerCompat = true;
  return u;
}

// circuit breaker
const cb = { failures: 0, openUntil: 0, threshold: 5, cooldownMs: 30000 };
function isCircuitOpen() { return Date.now() < cb.openUntil; }
function recordSuccess() { cb.failures = 0; cb.openUntil = 0; }
function recordFailure() {
  cb.failures += 1;
  if (cb.failures >= cb.threshold) cb.openUntil = Date.now() + cb.cooldownMs;
}

function mergeToolCalls(existing, incoming) {
  if (!incoming) return existing;
  const parts = Array.isArray(incoming) ? incoming : [incoming];
  const out = Array.isArray(existing) ? existing.map((x) => Object.assign({}, x)) : [];
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i] || {};
    const pf = part.function || part;
    let idx;
    if (typeof part.index === 'number') idx = part.index;
    else if (pf.name && out[i] && out[i].function && out[i].function.name && out[i].function.name !== pf.name) idx = out.length; // a new call, not a continuation
    else idx = i;
    if (!out[idx]) out[idx] = {};
    const target = out[idx];
    if (part.id) target.id = part.id;
    if (part.type) target.type = part.type;
    if (!target.function) target.function = {};
    if (pf.name) target.function.name = pf.name;
    if (pf.arguments !== undefined) {
      if (typeof pf.arguments === 'string') {
        target.function.arguments = (target.function.arguments || '') + pf.arguments;
      } else {
        target.function.arguments = pf.arguments;
      }
    }
  }
  return out.filter(Boolean);
}

function getType() { return state.type; }
function getUrl() { return state.url; }
function getApiKey() { return state.apiKey; }
function isOpenaiCompat() {
  // Every supported backend is OpenAI-compatible.
  if (state.type === 'router') return !!state._routerCompat;
  return true;
}
const BACKEND_ALIASES = {
  'llama.cpp': 'llamacpp',
  'llama-cpp': 'llamacpp',
  'llama_cpp': 'llamacpp',
  'llama cpp': 'llamacpp',
  'llama.cpp!': 'llamacpp',
  'lm studio': 'lmstudio',
  'lm-studio': 'lmstudio',
  'lm_studio': 'lmstudio',
  'open-ai': 'openai',
  'open ai': 'openai',
};
const SUPPORTED_BACKENDS = ['llamacpp', 'vllm', 'sglang', 'lmstudio', 'localai', 'koboldcpp', 'strata', 'openai', 'router', 'inproc'];
function normalizeBackendType(type) {
  const t = String(type || '').trim().toLowerCase();
  return BACKEND_ALIASES[t] || t;
}
function isSupportedBackend(type) { return SUPPORTED_BACKENDS.includes(normalizeBackendType(type)); }
function isKnownBackend(type) { return isSupportedBackend(type); }

function setBackend(type, url) {
  if (type) {
    const newType = String(type).toLowerCase();
    const changed = newType !== state.type;
    state.type = newType;
    if (url) state.url = url;
    else if (changed && DEFAULT_URLS[newType]) state.url = DEFAULT_URLS[newType];
    else if (!state.url && DEFAULT_URLS[newType]) state.url = DEFAULT_URLS[newType];
  } else if (url) {
    state.url = url;
  }
  if (type || url) state.explicit = true;
}

async function detectBackend() {
  if (state.type === 'router') {
    state.routerUrls = (state.url || '').split(',').map((s) => s.trim()).filter(Boolean);
    if (state.routerUrls.length === 0) state.routerUrls = [DEFAULT_URLS.llamacpp];
    state.explicit = true;
    return;
  }
  if (state.explicit) {
    if (!state.type) state.type = 'llamacpp';
    if (!state.url) state.url = DEFAULT_URLS[state.type] || DEFAULT_URLS.llamacpp;
    return;
  }
  const probes = Object.entries(DEFAULT_URLS);
  for (const [type, url] of probes) {
    try {
      const r = await fetch(url + '/v1/models', { signal: AbortSignal.timeout(1500) });
      if (r.ok) { state.type = type; state.url = url; return; }
    } catch (e) {}
  }
  // No server answered: fall back to the local llama.cpp stack.
  state.type = 'llamacpp';
  state.url = DEFAULT_URLS.llamacpp;
}

function apiUrl(base, suffix) {
  const b = String(base || '').replace(/\/+$/, '');
  return /\/v1$/.test(b) ? b + suffix : b + '/v1' + suffix;
}

async function backendChatImpl(bodyObj, onChunk, signal) {
  // A pipeline stage may target a different endpoint than the active backend.
  const endpoint = bodyObj.endpoint || null;
  const forcedUrl = bodyObj.forceUrl || null;
  const apiKey = endpoint ? (endpoint.apiKey || '') : state.apiKey;
  let routedUrl = null;
  // Router logic only applies to the globally selected router, never an override.
  if (!endpoint && !forcedUrl && state.type === 'router') {
    if (state.routerStrategy === 'capability') {
      const msgs = bodyObj.messages || [];
      const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
      const text = (lastUser && (typeof lastUser.content === 'string' ? lastUser.content : '')) || '';
      const complex = text.length > 200 || (bodyObj.tools && bodyObj.tools.length > 5);
      routedUrl = complex ? state.routerUrls[state.routerUrls.length - 1] : state.routerUrls[0];
      state._routerCompat = true;
    } else if (state.routerStrategy === 'escalation' || state.routerStrategy === 'stage' || state.routerStrategy === 'advisor') {
      const msgs = bodyObj.messages || [];
      if (state.routerStrategy === 'advisor') {
        // advisor: use capable when tools present in last assistant turn, else efficient
        const hasTools = msgs.some((m) => m.role === 'assistant' && m.tool_calls);
        routedUrl = hasTools && state.routerUrls.length > 1 ? state.routerUrls[state.routerUrls.length - 1] : state.routerUrls[0];
      } else {
        const lastTool = [...msgs].reverse().find((m) => m.role === 'tool');
        const failed = lastTool && /error|BLOCKED|failed|timeout/i.test(String(lastTool.content || ''));
        if (failed && state.routerUrls.length > 1) {
          routedUrl = state.routerUrls[state.routerUrls.length - 1];
        } else {
          routedUrl = state.routerUrls[0];
        }
      }
      state._routerCompat = true;
    } else {
      routedUrl = pickRouterUrl();
    }
  }
  // Resolve the URL for THIS request only: reading state.url before routing
  // applied the router's choice one request late and raced between sessions.
  const baseUrl = forcedUrl || (endpoint && endpoint.url ? endpoint.url : (routedUrl || state.url));
  // OpenAI-compat
  const oaiBody = {
    model: bodyObj.model,
    messages: bodyObj.messages || [],
    stream: bodyObj.stream !== false,
    temperature: bodyObj.options && bodyObj.options.temperature,
  };
  // Ask OpenAI-compatible servers (llama.cpp included) for usage on the final chunk.
  if (oaiBody.stream) oaiBody.stream_options = { include_usage: true };
  if (bodyObj.maxTokens && bodyObj.maxTokens > 0) oaiBody.max_tokens = bodyObj.maxTokens;
  if (Array.isArray(bodyObj.tools) && bodyObj.tools.length > 0) {
    oaiBody.tools = bodyObj.tools;
    if (bodyObj.tool_choice) oaiBody.tool_choice = bodyObj.tool_choice;
  }
  const headers = { 'Content-Type': 'application/json' };
  if (apiKey) headers['Authorization'] = 'Bearer ' + apiKey;
  const r = await fetch(apiUrl(baseUrl, '/chat/completions'), { method: 'POST', headers, body: JSON.stringify(oaiBody), signal });
  if (!r.ok) throw new Error('Chat failed: ' + r.status + ' ' + (await r.text()));
  const reader = r.body.getReader();
  const decoder = new TextDecoder();
  let fullContent = '', fullThinking = '', buf = '', promptTokens = 0, completionTokens = 0, toolCalls = null;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop() || '';
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith('data:')) continue;
      const payload = trimmed.slice(5).trim();
      if (payload === '[DONE]') continue;
      try {
        const obj = JSON.parse(payload);
        const delta = (obj.choices && obj.choices[0] && obj.choices[0].delta) || {};
        if (delta.content) { fullContent += delta.content; if (onChunk) onChunk({ type: 'token', content: delta.content }); }
        const think = delta.reasoning_content || delta.reasoning || delta.thinking;
        if (think) fullThinking += think;
        if (delta.tool_calls) { toolCalls = mergeToolCalls(toolCalls, delta.tool_calls); if (onChunk) onChunk({ type: 'tool_calls', tool_calls: delta.tool_calls }); }
        if (obj.usage) { promptTokens = obj.usage.prompt_tokens || promptTokens; completionTokens = obj.usage.completion_tokens || completionTokens; }
      } catch (_) {}
    }
  }
  if (onChunk) onChunk({ type: 'done' });
  const message = { role: 'assistant', content: fullContent, tool_calls: toolCalls };
  if (fullThinking) { message.thinking = fullThinking; message.reasoning_content = fullThinking; }
  return { status: 200, data: { message, done: true, eval_count: completionTokens, prompt_eval_count: promptTokens } };
}

async function backendListModels() {
  const headers = { 'Content-Type': 'application/json' };
  if (state.apiKey) headers['Authorization'] = 'Bearer ' + state.apiKey;
  const r = await fetch(state.url + '/v1/models', { headers });
  if (!r.ok) throw new Error('Failed to list models: ' + r.status);
  const data = await r.json();
  const models = (data.data || []).map((m) => ({ name: m.id, model: m.id }));
  return { models };
}

async function backendChat(bodyObj, onChunk, signal) {
  if (!signal) {
    const ms = parseInt(process.env.QUARSCOPE_BACKEND_TIMEOUT_MS || '300000', 10);
    signal = AbortSignal.timeout(ms);
  }
  const isAbort = (e) => !!e && (e.name === 'AbortError' || /aborted/i.test(String(e.message || '')));
  if (isCircuitOpen()) throw new Error('circuit breaker open');
  // escalation strategy: try efficient, then capable on failure/empty
  const escalate = () => backendChatImpl(Object.assign({}, bodyObj, { forceUrl: state.routerUrls[state.routerUrls.length - 1] }), onChunk, signal);
  if (state.type === 'router' && state.routerStrategy === 'escalation' && state.routerUrls.length > 1) {
    try {
      const r = await backendChatImpl(bodyObj, onChunk, signal);
      const content = (r && r.data && r.data.message && r.data.message.content) || '';
      if (content && content.trim().length > 0) { recordSuccess(); return r; }
      // escalate
      state._routerCompat = true;
      const r2 = await escalate();
      recordSuccess();
      return r2;
    } catch (e) {
      if (isAbort(e)) throw e;
      recordFailure();
      state._routerCompat = true;
      const r2 = await escalate();
      recordSuccess();
      return r2;
    }
  }
  const retries = 3;
  let lastErr;
  for (let i = 0; i < retries; i++) {
    try {
      const r = await backendChatImpl(bodyObj, onChunk, signal);
      recordSuccess();
      return r;
    } catch (e) {
      lastErr = e;
      // A user cancel is not a backend failure; do not retry or open the breaker.
      if (isAbort(e)) throw e;
      const status = Number((/^Chat failed: (\d{3})/.exec(String((e && e.message) || e)) || [])[1]) || 0;
      // 4xx means the request itself is wrong (context overflow, bad schema):
      // retrying only re-sends, and re-bills, the same request.
      if (status >= 400 && status < 500 && status !== 408 && status !== 429) throw e;
      recordFailure();
      if (i < retries - 1) await new Promise((res) => setTimeout(res, 500 * (i + 1)));
    }
  }
  throw lastErr;
}

async function healthCheck() {
  try {
    const r = await fetch(state.url + (isOpenaiCompat() ? '/v1/models' : '/api/version'), { signal: AbortSignal.timeout(3000) });
    return r.ok;
  } catch (e) { return false; }
}

module.exports = { state, getType, getUrl, getApiKey, isOpenaiCompat, setBackend, detectBackend, backendChat, apiUrl, backendListModels, healthCheck, isCircuitOpen, DEFAULT_URLS, BACKEND_ALIASES, SUPPORTED_BACKENDS, normalizeBackendType, isSupportedBackend, isKnownBackend };
