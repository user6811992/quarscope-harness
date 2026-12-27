// src/agent/run.js
const backends = require('../backends');
const coding = require('../tools/coding');
const registry = require('../tools/registry');
const compactMod = require('./compact');
const hooks = require('../hooks');
const { Tracer } = require('../tracing');
const { DoomLoopDetector, fingerprint } = require('../doomloop');
const stopConditions = require('../stopconditions');
const asyncTools = require('../async_tools');
const fs = require('fs');
const { OFFLINE: CONFIG_OFFLINE, DATA_DIR } = require('../core/config');

function __lastUserText(input) {
  if (typeof input === 'string') return input;
  if (Array.isArray(input)) {
    const users = input.filter((m) => m && m.role === 'user');
    const last = users[users.length - 1];
    return last ? (typeof last.content === 'string' ? last.content : (last.content || '')) : '';
  }
  if (input && typeof input === 'object') {
    if (typeof input.content === 'string') return input.content;
    if (Array.isArray(input.messages)) return __lastUserText(input.messages);
  }
  return '';
}

function isSmallTalk(input) {
  const raw = String(__lastUserText(input) || '').trim();
  const t = raw.toLowerCase().replace(/[.!?]+$/g, '').trim();
  const greetings = new Set(['hello','hi','hey','hi there','hello there','hey there','good morning','good afternoon','good evening','how are you','how are you doing','what\'s up','whats up','what is up','yo','greetings','sup']);
  return greetings.has(t);
}

function isIdentityQuestion(input) {
  const raw = String(__lastUserText(input) || '').trim();
  const t = raw.toLowerCase().replace(/[.!?]+$/g, '').trim();
  if (/^(hello|hi|hey|hell|helo)?\s*what are you$/.test(t)) return true;
  if (/^(who are you|what can you do|what do you do|what is your name|who am i talking to)$/.test(t)) return true;
  return false;
}
const dbModule = require('../storage/db');
const path = require('path');

const DESTRUCTIVE = new Set(['write_file', 'delete_file', 'run_command', 'run_python']);

// Tool-failure logs must not persist secrets the model put in tool args.
function redactArgs(args) {
  const out = {};
  for (const [k, v] of Object.entries(args || {})) {
    if (/(token|secret|password|passwd|api[_-]?key|credential|authorization)/i.test(k)) out[k] = '[redacted]';
    else if (typeof v === 'string' && v.length > 500) out[k] = v.slice(0, 500) + '…';
    else out[k] = v;
  }
  return out;
}

async function runAgent(opts) {
  opts = opts || {};
  const tuning = require('../hardware_profile').resolve(opts.model, { profile: opts.profile });
  const {
    model,
    endpoint = null,
    messages,
    projectRoot = process.cwd(),
    sessionId = 'default',
    includeCoding = true,
    cleanRoom = false,
    toolBudget = tuning.toolBudget,
    allowedTools,
    deniedTools,
    onEvent = () => {},
    signal,
    externalTools = {},
    mcpTools = [],
    fallbackModels = [],
    maxHistory = tuning.maxHistory,
    maxTokens = 0,
    compact = true,
    compactThreshold = tuning.compactThreshold,
    compactKeep = tuning.compactKeep,
    tokenBudgetTotal = 0,
    approvalHandler = null,
    autoApprove = false,
    allowDestructive = false,
    approvalMode = null,
    autoCommit = false,
    sandbox = false,
    offline = CONFIG_OFFLINE,
    trace = false,
    doomLoop = false,
    stopWhen = null,
    stateAccessor = null,
    toolContext = null,
    sharedContext = null,
    backgroundTools = [],
    policy = null,
    currentRing = 1,
    guardrails = null,
    progressiveTools = tuning.progressiveTools,
    maxIterations = parseInt(process.env.QUARSCOPE_MAX_ITERATIONS || '') || tuning.maxIterations,
    maxSeconds = parseInt(process.env.QUARSCOPE_MAX_SECONDS || '') || tuning.maxSeconds || 0,
    maxSubagentDepth = tuning.maxSubagentDepth,
    maxSubagents = tuning.maxSubagents,
    depth = 0,
    toolOutputCompression = 0,
    verifyWork = false,
    planMode = false,
    browserTools = false,
    contextFiles = false,
    readOnly = false,
    reAnalyst = false,
    reCaseId = null,
    piiProtection = false,
    charter = null,
    actionGuard = false,
    capsuleSession = null,
    agentCompact = false,
    rollback = false,
    debuggerInstance = null,
    lenientTools = false,
    addDirs = [],
    allowShell = false,
    autoSkills = true,
  } = opts;
  const allowDestructiveEnabled = allowDestructive === true || process.env.QUARSCOPE_ALLOW_DESTRUCTIVE_ALL === 'true';

  // project root allowlist
  const allowlist = (process.env.QUARSCOPE_PROJECT_ROOT_ALLOWLIST || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (allowlist.length > 0 && !allowlist.some((r) => projectRoot === r || projectRoot.startsWith(r + path.sep))) {
    return { final: { type: 'done', final: '(blocked: project root not allowlisted)', toolLog: [] }, toolLog: [] };
  }

  const runStart = Date.now();
  const deadlineAt = maxSeconds ? runStart + maxSeconds * 1000 : 0;
  const pastDeadline = () => Boolean(deadlineAt) && Date.now() >= deadlineAt;
  let totalTokensRef = 0;
  const capture = (finalText) => { try { require('../observability').captureRun({ model, prompt: (messages || []).map((m) => (typeof m.content === 'string' ? m.content : '')).join(' ').slice(0, 500), final: finalText || '', toolLog, tokenStats: { total: totalTokensRef }, durationMs: Date.now() - runStart }); } catch (e) {} };
  const effectiveAuto = (name) => {
    if (approvalMode === 'full-auto') return !DESTRUCTIVE.has(name) || allowDestructiveEnabled;
    if (approvalMode === 'auto-edit') return !DESTRUCTIVE.has(name);
    if (approvalMode === 'suggest') return false;
    return !!autoApprove && (!DESTRUCTIVE.has(name) || allowDestructiveEnabled);
  };
  const toolLog = [];
  let msgs = [...(messages || [])];
  // profiler: start tracking
  try { require('../profiler').startRun('agent-' + (model || 'default')); } catch (e) {}
  if (capsuleSession) {
    const cap = require('../capsule').latest(capsuleSession);
    if (cap && Array.isArray(cap.messages)) msgs = cap.messages.filter((m) => m.role === 'system').concat(msgs);
  }
  if (piiProtection) {
    const pii = require('../pii');
    msgs = msgs.map((m) => {
      if (typeof m.content !== 'string') return m;
      const r = pii.redact(m.content);
      return r.changed ? Object.assign({}, m, { content: r.text }) : m;
    });
  }
  if (contextFiles) msgs = require('../context_files').inject(msgs, projectRoot);
  // Attach a matching skill (bundled or installed) to the system prompt.
  try {
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    const picked = autoSkills ? require('../default_skills').match(lastUser && lastUser.content, 1) : [];
    if (picked.length) {
      const block = picked.map((s) => '## Skill: ' + s.name + '\n' + s.body).join('\n\n');
      // Append to the last user message, not the system prompt: keeping the system
      // prefix stable is what lets llama reuse its KV cache across turns.
      let ui = -1;
      for (let i = msgs.length - 1; i >= 0; i--) { if (msgs[i].role === 'user') { ui = i; break; } }
      if (ui >= 0) {
        const cur = typeof msgs[ui].content === 'string' ? msgs[ui].content : '';
        msgs[ui] = Object.assign({}, msgs[ui], { content: cur + '\n\n' + block });
      } else {
        msgs.push({ role: 'user', content: block });
      }
    }
  } catch (e) { /* skills are best-effort */ }
  const charterObj = charter === true ? require('../charter').load(projectRoot) : charter;
  if (guardrails && guardrails.input) {
    const gr = require('../guardrails');
    for (const m of msgs) {
      if (m.role !== 'user') continue;
      const text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content || '');
      const check = gr.checkInput(text);
      if (!check.safe) {
        return { final: { type: 'done', final: '(blocked by input guardrail: ' + check.hits.join(', ') + ')', toolLog: [] }, toolLog: [] };
      }
    }
  }
  if (stateAccessor && typeof stateAccessor.load === 'function') {
    try {
      const st = await stateAccessor.load();
      if (st && Array.isArray(st.messages)) msgs = [...st.messages, ...msgs];
    } catch (e) {}
  }
  const archive = [];
  const tracer = trace ? new Tracer() : null;
  const detector = doomLoop ? new DoomLoopDetector(typeof doomLoop === 'object' ? doomLoop : {}) : null;
  const bgPool = new asyncTools.BackgroundPool();
  let stepCount = 0;
  const allToolCalls = [];
  if (compact && msgs.length > compactThreshold) {
    const res = await compactMod.compactMessages({ messages: msgs, model, keep: compactKeep, threshold: compactThreshold });
    msgs = res.messages;
    archive.push(...(res.archived || []));
  } else if (maxHistory > 0 && msgs.length > maxHistory) {
    const systemMsgs = msgs.filter((m) => m.role === 'system');
    const others = msgs.filter((m) => m.role !== 'system');
    const kept = others.slice(compactMod.roundSafeStart(others, others.length - maxHistory));
    msgs = [...systemMsgs, ...kept];
  }
  // Stamp timestamps and keep a clean user/assistant transcript for session persistence.
  msgs = msgs.map((m) => Object.assign({}, m, { timestamp: m.timestamp || new Date().toISOString() }));
  const conversationMessages = () => msgs.filter((m) => m.role === 'user' || (m.role === 'assistant' && !m.tool_calls));

  // merge MCP tools into externalTools
  const mergedExternal = Object.assign({}, externalTools);
  const mcpLookup = new Map();
  for (const t of (mcpTools || [])) {
    const src = t.src || 'mcp';
    if (!mergedExternal[src]) mergedExternal[src] = [];
    mergedExternal[src].push(t);
    mcpLookup.set(`${src}_${t.name}`, t);
  }
  let tools = registry.assemble({ includeCoding, toolBudget, progressiveTools, allowedTools, deniedTools, externalTools: mergedExternal, offline });
  if (archive.length > 0) {
    tools.push({ type: 'function', function: { name: 'recall_archived_context', description: 'Search compacted/archived conversation context by keyword.', parameters: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } } });
  }
  // codebase search tool if index available
  try {
    const ci = require('../indexing/codeindex');
    ci.ensureSchema(dbModule.get());
    tools.push({ type: 'function', function: { name: 'search_codebase', description: 'Search indexed codebase symbols by name/path.', parameters: { type: 'object', properties: { query: { type: 'string' }, limit: { type: 'number' } }, required: ['query'] } } });
  } catch (e) {}
  if (depth < maxSubagentDepth) {
    tools.push({ type: 'function', function: { name: 'delegate_to_agent', description: 'Delegate a task to a named sub-agent (default, coder, researcher, clean-room).', parameters: { type: 'object', properties: { agent: { type: 'string' }, task: { type: 'string' }, model: { type: 'string' }, maxTokens: { type: 'number' } }, required: ['task'] } } });
  }
  tools.push(asyncTools.TASK_TOOL_DEF);
  tools.push({ type: 'function', function: { name: 'get_repo_map', description: 'Return a compact repo map: files, symbols, imports.', parameters: { type: 'object', properties: { maxFiles: { type: 'number' } } } } });
  if (depth < maxSubagentDepth) {
    tools.push({ type: 'function', function: { name: 'handoff_to_agent', description: 'Hand off task with full conversation context to a named agent.', parameters: { type: 'object', properties: { agent: { type: 'string' }, instruction: { type: 'string' } }, required: ['instruction'] } } });
  }
  tools.push({ type: 'function', function: { name: 'propose_patch', description: 'Propose a dependency-only patch for a vulnerability finding (dry-run by default).', parameters: { type: 'object', properties: { dependency: { type: 'string' }, fixedVersion: { type: 'string' }, kind: { type: 'string', enum: ['dependencies', 'dev'] }, dryRun: { type: 'boolean' } }, required: ['dependency', 'fixedVersion'] } } });
  if (!mergedExternal.rea) tools.push(...require('../rea').TOOLS);
  if (!mergedExternal.ghidra) tools.push(...require('../ghidra').TOOLS);
  if (!mergedExternal.craft) tools.push(...require('../craft').TOOLS);
  tools.push({ type: 'function', function: { name: 'sequential_thinking', description: 'Structured reflective thinking: record a thought, decide if more thoughts needed.', parameters: { type: 'object', properties: { thought: { type: 'string' }, thoughtNumber: { type: 'number' }, totalThoughts: { type: 'number' }, nextThoughtNeeded: { type: 'boolean' }, isRevision: { type: 'boolean' }, branchId: { type: 'string' } } } } });
  if (!offline) tools.push({ type: 'function', function: { name: 'fetch_url', description: 'Fetch a URL and return its content as Markdown.', parameters: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } } });
  tools.push({ type: 'function', function: { name: 'get_time', description: 'Current time in a timezone.', parameters: { type: 'object', properties: { timezone: { type: 'string' } } } } });
  tools.push(require('../todos').TOOL_DEF);
  tools.push(require('../skills').toolDef(projectRoot));
  if (reAnalyst) {
    const ra = require('../re_analyst_tools');
    tools.push(...ra.TOOLS.map((t) => ({ type: 'function', function: { name: t.name, description: t.description, parameters: t.inputSchema } })));
    // Strict analyst subset: no coding, file, shell, memory or generic tools.
    tools = tools.filter((t) => t.function.name.startsWith('re_analyst_'));
  }

  // allowedTools/deniedTools must apply to every tool, including the ones added
  // after the registry (delegate, task, REA, skills). Otherwise a read-only stage
  // can delegate to a write-capable subagent.
  if (Array.isArray(allowedTools) || Array.isArray(deniedTools)) {
    tools = require('../core/capabilities').filterTools(tools, { allowedTools, deniedTools });
  }

  // Small-talk / identity guard: expose no tools for pure greetings/identity questions.
  const __lastUser = [...msgs].reverse().find((m) => m.role === 'user');
  if (isSmallTalk(__lastUser) || isIdentityQuestion(__lastUser)) tools = [];

  if (progressiveTools > 0) {
    const lastUser = [...msgs].reverse().find((m) => m.role === 'user');
    const q = typeof lastUser?.content === 'string' ? lastUser.content : '';
    // Everyday tools are always visible. Discovery only adds the rest for this
    // message; a plan request or "save this" must not hide write_file/todo_write.
    const core = new Set([
      'read_file', 'write_file', 'list_files', 'search_files', 'run_command', 'run_python',
      'todo_write', 'skill', 'task', 'get_repo_map', 'handoff_to_agent', 'delegate_to_agent',
      'search_codebase', 'recall_archived_context', 'fetch_url', 'get_time',
    ]);
    const coreTools = tools.filter((t) => core.has((t.function || t).name));
    const discovered = require('../tool_discovery').discover(tools, q, progressiveTools);
    const seen = new Set();
    tools = [...coreTools, ...discovered].filter((t) => {
      const n = (t.function || t).name;
      if (seen.has(n)) return false;
      seen.add(n);
      return true;
    });
  }
  if (reAnalyst) tools = tools.filter((t) => t.function.name.startsWith('re_analyst_'));
  if (browserTools) tools.push(...require('../integrations/browser').TOOLS);
  if (planMode) tools = [];

  // Skills with a `when:` trigger load themselves for this turn, so the model
  // does not have to remember (or be told) that a playbook exists.
  try {
    const lastAsk = [...msgs].reverse().find((m) => m.role === 'user');
    const ask = typeof (lastAsk && lastAsk.content) === 'string' ? lastAsk.content : '';
    const auto = autoSkills ? require('../skills').match(projectRoot, ask, 2) : [];
    if (auto.length) {
      const block = auto.map((s) => '# Skill: ' + s.name + '\n' + s.body).join('\n\n---\n\n').slice(0, 4000);
      const si = msgs.findIndex((m) => m.role === 'system');
      if (si >= 0) msgs = msgs.map((m, i) => (i === si ? { role: 'system', content: m.content + '\n\n' + block } : m));
      else msgs = [{ role: 'system', content: block }].concat(msgs);
      onEvent({ type: 'status', message: 'loaded skill: ' + auto.map((s) => s.id).join(', ') });
    }
  } catch (e) {}

  let totalTokens = 0;
  const usageSteps = [];
  let subagentCount = 0;
  let iterations = 0;
  const MAX_ITERS = maxIterations || 25;
  while (iterations < MAX_ITERS && !pastDeadline()) {
    // smart context compression: summarize old messages instead of truncating
    if (iterations > 1 && msgs.length > 8) {
      try {
        const cc = require('../context_compress');
        if (cc.shouldCompress(msgs, 8000)) {
          const system = msgs.filter((m) => m.role === 'system');
          const recent = msgs.slice(compactMod.roundSafeStart(msgs, msgs.length - 4));
          const old = msgs.slice(system.length, msgs.length - recent.length);
          if (old.length > 0) {
            const summary = await cc.summarize(old, model);
            if (summary) {
              msgs = system.concat([{ role: 'system', content: 'Summary of earlier conversation:\n' + summary }]).concat(recent);
            }
          }
        }
      } catch (e) {}
    }
    // agent-decided / threshold compaction into a capsule
    if (agentCompact && iterations > 1 && require('../capsule').shouldCompact(msgs, typeof agentCompact === 'number' ? agentCompact : 0.8, (tuning.llama && tuning.llama.context) || 32768)) {
      require('../capsule').write(capsuleSession || 'default', msgs, { reason: 'auto-compact', iteration: iterations });
      const system = msgs.filter((m) => m.role === 'system');
      msgs = system.concat(msgs.slice(compactMod.roundSafeStart(msgs, msgs.length - 6)));
      archive.push(...(system.length ? [] : []));
    }
    // stop conditions
    if (stopWhen) {
      const ctx = { stepCount, totalTokens, totalCost: 0, toolCalls: allToolCalls };
      if (stopConditions.evaluate(stopWhen, ctx)) {
        // final turn without tools
        try {
          const r = await backends.backendChat({ model, endpoint, messages: msgs, tools: [], stream: true, maxTokens }, (e) => onEvent(e), signal);
          const d = r && r.data ? r.data : r;
          const m = (d && d.message) || {};
          if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
          return { final: { type: 'done', final: m.content || '', toolLog, tokenStats: { total: totalTokens }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
        } catch (e) {}
        if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
        return { final: { type: 'done', final: '(stopped)', toolLog, tokenStats: { total: totalTokens }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
      }
    }
    iterations += 1;
    onEvent({ type: 'status', message: 'calling model' });
    const iterSpan = tracer ? tracer.startSpan('iteration', { iteration: iterations }) : null;
    if (iterations === 1) await hooks.run('SessionStart', { hasTools: tools.length > 0, hasApproval: !!approvalHandler });
    await hooks.run('beforeModel', { messages: msgs, tools, iteration: iterations });
    let resp;
    const modelsToTry = [model].concat(Array.isArray(fallbackModels) ? fallbackModels : []).filter(Boolean);
    let lastErr = null;
    for (let mi = 0; mi < modelsToTry.length; mi++) {
      const m = modelsToTry[mi];
      if (mi > 0) onEvent({ type: 'status', message: 'falling back to ' + m });
      try {
        resp = await backends.backendChat({ model: m, endpoint, messages: msgs, tools, stream: true, maxTokens }, (e) => onEvent(e), signal);
        break;
      } catch (e) {
        if (signal && signal.aborted) throw e;
        const text = String((e && e.message) || e);
        // Only a backend that cannot parse tool schemas retries without them.
        // A context overflow must surface: stripping tools "fixes" the size and
        // then the model answers as if it never had any tools.
        const toolsRejected = /Chat failed: (400|422)/.test(text) && /tool|function|template|jinja/i.test(text);
        if (tools.length > 0 && toolsRejected) {
          onEvent({ type: 'status', message: 'backend rejected tool schemas; continuing without tools' });
          try {
            resp = await backends.backendChat({ model: m, endpoint, messages: msgs, tools: [], stream: true, maxTokens }, (e) => onEvent(e), signal);
            tools = [];
            break;
          } catch (e2) {
            if (signal && signal.aborted) throw e2;
            lastErr = e2;
            continue;
          }
        }
        lastErr = e;
        continue;
      }
    }
    if (!resp) {
      if (signal && signal.aborted) {
        const err = new Error('aborted by user');
        err.name = 'AbortError';
        throw err;
      }
      if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
      return { final: { type: 'done', final: 'error: ' + ((lastErr && (lastErr.message || lastErr)) || 'all models failed'), toolLog, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
    }
    await hooks.run('afterModel', { response: resp, iteration: iterations });
    const data = resp && resp.data ? resp.data : resp;
    const callUsage = {
      prompt: data.prompt_eval_count || 0,
      generated: data.eval_count || 0,
      total: (data.prompt_eval_count || 0) + (data.eval_count || 0),
      at: new Date().toISOString(),
    };
    usageSteps.push(callUsage);
    await hooks.run('PostModelCall', { responseId: (data && data.id) || null, model, durationMs: 0, turnType: iterations === 1 ? 'initial' : 'tool_round', turnNumber: iterations, usage: { inputTokens: callUsage.prompt, outputTokens: callUsage.generated } });
    const msg = (data && data.message) || {};
    let toolCalls = msg.tool_calls;
    const thinking = msg.thinking || msg.reasoning_content || '';
    totalTokens += callUsage.total;
    totalTokensRef = totalTokens;
    if (iterSpan) tracer.endSpan(iterSpan, { tokens: data.eval_count || 0 });

    if ((!toolCalls || (Array.isArray(toolCalls) && toolCalls.length === 0)) && lenientTools) {
      const parsed = require('../lenient_parse').parse(msg.content || '');
      if (parsed.length) toolCalls = parsed.map((c, i) => ({ id: 'lenient_' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) } }));
    }
    // Small models sometimes print a tool-call envelope as text. Recover it even
    // without the lenientTools flag, so the call runs instead of ending the turn.
    if ((!toolCalls || (Array.isArray(toolCalls) && toolCalls.length === 0)) && /<function=|<tool_call|<tool>/i.test(msg.content || '')) {
      const parsed = require('../lenient_parse').parse(msg.content || '');
      if (parsed.length) toolCalls = parsed.map((c, i) => ({ id: 'lenient_' + i, type: 'function', function: { name: c.name, arguments: JSON.stringify(c.arguments || {}) } }));
    }
    if (!toolCalls || (Array.isArray(toolCalls) && toolCalls.length === 0)) {
      let finalText = msg.content || '';
      if (verifyWork) {
        const vr = require('../verifier').verify(finalText, toolLog);
        finalText += '\n\n[verification] ' + (vr.verified ? 'verified' : 'UNVERIFIED: ' + vr.issues.join('; '));
      }
      if (guardrails && guardrails.output) {
        const gr = require('../guardrails');
        const check = gr.checkOutput(finalText, guardrails.output === true ? {} : guardrails.output);
        if (!check.safe) finalText = '(blocked by output guardrail: ' + check.hits.join(', ') + ')';
      }
      msgs.push({ role: 'assistant', content: finalText, timestamp: new Date().toISOString(), usage: { ...callUsage, total: totalTokens, steps: usageSteps } });
      if (stateAccessor && typeof stateAccessor.save === 'function') { try { await stateAccessor.save({ messages: msgs, toolLog, totalTokens }); } catch (e) {} }
      if (autoCommit && toolLog.length > 0) { try { const r = require('../git_integration').autoCommit(projectRoot, 'auto: agent changes'); if (r.ok && !r.skipped) finalText += '\n\n[auto-commit] ' + (r.output || 'committed'); } catch (e) {} }
      capture(finalText);
      if (capsuleSession) { try { require('../capsule').write(capsuleSession, msgs, { reason: 'complete', final: String(finalText).slice(0, 200) }); } catch (e) {} }
      try { require('../ledger').append('run_complete', { model, prompt: String((messages || [])[0]?.content || '').slice(0, 200), final: String(finalText).slice(0, 500), tools: toolLog.length }); } catch (e) {}
      await hooks.run('SessionEnd', { reason: 'complete', totalUsage: { totalTokens } });
      if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
      return { final: { type: 'done', final: finalText, thinking, toolLog, tokenStats: { prompt: callUsage.prompt, generated: callUsage.generated, total: totalTokens, steps: usageSteps }, usage: { total: totalTokens, steps: usageSteps }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
    }

    if (tokenBudgetTotal > 0 && totalTokens > tokenBudgetTotal) {
      if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
      return { final: { type: 'done', final: '(token budget exceeded)', toolLog, tokenStats: { total: totalTokens }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
    }

    msgs.push({ role: 'assistant', content: msg.content || '', tool_calls: toolCalls, timestamp: new Date().toISOString(), usage: { ...callUsage, total: totalTokens, steps: usageSteps } });

    // The tool schemas sent to the model are a suggestion; the same allow/deny
    // set must be enforced at execution time (a model can emit any tool name).
    const availableNames = new Set(tools.map((t) => (t.function || t).name));
    // Destructive calls (writes, commands, approvals) must not interleave:
    // run the whole round sequentially when any call is destructive.
    const execOne = async (tc) => {
      const fn = tc.function || tc;
      const name = fn.name;
      if (!availableNames.has(name)) {
        return { name, args: {}, result: { ok: false, output: 'BLOCKED: tool not available in this run: ' + name }, toolCallId: tc.id };
      }
      const parsedArgs = require('../tool_args').parse(fn.arguments);
      if (parsedArgs.error) {
        return { name, args: {}, result: { ok: false, output: 'invalid tool arguments for ' + name + ': ' + parsedArgs.error }, toolCallId: tc.id };
      }
      let args = require('../tool_args').normalize(name, parsedArgs.args || {});

      // Reject missing/root/symlink-escaping paths before an approval prompt or
      // any filesystem access. list_files/search_files may default to the root.
      if (name === 'read_file' || name === 'write_file' || name === 'delete_file') {
        try {
          require('../core/security').safePath(projectRoot, args.path, { allowRoot: false, rejectFinalSymlink: name === 'write_file', allowFinalSymlink: name === 'delete_file', extraRoots: addDirs });
        } catch (e) {
          return { name, args, result: { ok: false, output: 'invalid path: ' + (e.message || e) }, toolCallId: tc.id };
        }
      }

      // Do not start new tools once the wall-clock budget is spent; the loop then
      // exits and falls through to the tool-free summary.
      if (pastDeadline()) {
        return { name, args, result: { ok: false, output: 'skipped: time budget exhausted before this tool ran' }, toolCallId: tc.id };
      }

      // governance charter
      let charterApproval = false;
      if (charterObj) {
        const ce = require('../charter').enforce(charterObj, name, args);
        if (!ce.allowed) return { name, args, charterBlocked: ce.reason };
        charterApproval = !!ce.approval;
      }
      // debugger breakpoint / step
      if (debuggerInstance) {
        debuggerInstance.onEvent({ type: 'tool_call', name, args });
        if (debuggerInstance.shouldPause(name)) {
          onEvent({ type: 'debug_pause', name, args });
          return { name, args, debugPaused: true };
        }
      }
      // evidence-based action guardrails
      if (actionGuard) {
        const ag = require('../action_guard').gate(name, args, { toolLog });
        if (!ag.allowed) return { name, args, actionBlocked: ag.rule + ': ' + ag.reason };
      }
      // read-only boundary
      const ro = require('../read_only').enforce(name, readOnly);
      if (!ro.allowed) return { name, args, readOnlyBlocked: ro.reason };
      // policy engine check
      if (policy) {
        const pol = require('../policy');
        const verdict = pol.evaluate(policy, { tool_name: name, args });
        if (!verdict.allowed) {
          const blocked = 'BLOCKED (policy): ' + (verdict.rule || name);
          return { name, args, policyBlocked: blocked };
        }
      }
      // sandbox ring check
      const rings = require('../sandbox_rings');
      const toolRing = rings.ringOf(name);
      if (!rings.allowed(currentRing, toolRing)) {
        const blocked = 'BLOCKED (ring): ' + name + ' requires ring ' + rings.describe(toolRing);
        return { name, args, ringBlocked: blocked };
      }
      if (cleanRoom && (registry.isCleanRoomBlocked(name) || ((name === 'propose_patch' && args.dryRun === false) || name === 'get_repo_map' || name === 'delegate_to_agent' || name === 'handoff_to_agent'))) {
        const blocked = 'BLOCKED (clean room): ' + name;
        return { name, args, blocked };
      }
      const mcpPolicyCheck = mcpLookup.has(name) ? (() => {
        const t = mcpLookup.get(name);
        const serverCfg = Object.assign({ name: t.src }, (t.client && t.client.server) || {});
        return require('../mcp_policy').checkCall(serverCfg, t.remoteName || t.name, { offline: offline === true });
      })() : null;
      if (mcpPolicyCheck && !mcpPolicyCheck.ok) {
        return { name, args, policyBlocked: 'BLOCKED (MCP policy): ' + (mcpPolicyCheck.rule || name) };
      }
      const mcpHostReview = !!(mcpLookup.has(name) && mcpLookup.get(name).client && mcpLookup.get(name).client.hostState && mcpLookup.get(name).client.hostState.needsReview);
      const patchWrite = name === 'propose_patch' && args && args.dryRun === false;
      // Policy "ask" and charter require_approval always ask: full-auto mode
      // must not silently bypass an explicit policy. Destructive tools (and
      // non-dry-run patching) follow the effective auto-approval rules.
      const policyAsks = !!(mcpPolicyCheck && mcpPolicyCheck.requiresApproval) || mcpHostReview || charterApproval;
      // A non-dry-run patch write always needs approval, even in auto modes.
      const approvalRequired = policyAsks || patchWrite || (DESTRUCTIVE.has(name) && !effectiveAuto(name));
      if (approvalRequired) {
        // PermissionRequest hook
        const pr = await hooks.run('PermissionRequest', { toolName: name, toolInput: args, riskLevel: 'high' });
        let approved;
        if (pr && pr.decision === 'allow') approved = true;
        else if (pr && pr.decision === 'deny') approved = false;
        else {
          approved = true;
          if (typeof approvalHandler === 'function') {
            try { approved = await approvalHandler(name, args); } catch (e) { approved = false; }
          } else {
            approved = false;
          }
        }
        if (!approved) {
          return { name, args, denied: true, toolCallId: tc.id };
        }
      }
      const toolSpan = tracer ? tracer.startSpan('tool:' + name, { name }) : null;
      const hr = await hooks.run('beforeTool', { toolName: name, toolInput: args, args });
      if (hr && hr.blocked) {
        const blocked = 'BLOCKED (hook): ' + (hr.reason || name);
        return { name, args, hookBlocked: blocked };
      }
      if (hr && hr.mutatedArgs) args = hr.mutatedArgs;
      else if (hr && hr.finalArgs) args = hr.finalArgs;
      onEvent({ type: 'tool_call', name, args });
      let result;
      try {
        if (name === 'sequential_thinking') {
          result = require('../sequential_thinking').think(args.thought, args.nextThoughtNeeded, args.thoughtNumber, args.totalThoughts, args.isRevision, null, null, args.branchId);
        } else if (name === 'fetch_url') {
          result = await require('../fetch_url').fetch(args.url);
        } else if (name === 'get_time') {
          result = require('../time_tool').now(args.timezone);
        } else if (name === 'todo_write') {
          result = require('../todos').handle(sessionId, args);
        } else if (name === 'skill') {
          result = require('../skills').handle(projectRoot, args);
        } else if (name.startsWith('rea_') && !mcpLookup.has(name)) {
          result = require('../rea').invoke(name, args);
        } else if (name.startsWith('ghidra_') && !mcpLookup.has(name)) {
          result = require('../ghidra').invoke(name, args);
        } else if (name.startsWith('craft_') && !mcpLookup.has(name)) {
          result = require('../craft').invoke(name, args);
        } else if (name === 'propose_patch') {
          if (rollback && args && args.dryRun === false) {
            try {
              const rbId = require('../rollback').snapshotFile(path.join(projectRoot, 'package.json'), projectRoot);
              toolLog.push({ name: '__rollback__', args: { path: 'package.json' }, resultPreview: rbId, ok: true });
            } catch (e) {
              result = { ok: false, output: 'rollback snapshot failed: ' + (e.message || e) };
            }
          }
          if (!result) result = require('../patch').proposePatch(Object.assign({ projectRoot }, args || {}));
          require('../tool_cache').clear();
        } else if (name === 'task') {
          result = asyncTools.handleTask(bgPool, args);
        } else if (name.startsWith('browser_')) {
          result = await require('../integrations/browser').handle(name, args);
        } else if (name === 'get_repo_map') {
          try {
            const ci = require('../indexing/codeindex');
            const map = ci.buildRepoMap(projectRoot, args.maxFiles || 100);
            result = { ok: true, output: map.map((f) => f.path + ': ' + f.symbols.join(', ')).join('\n').slice(0, 4000) };
          } catch (e) { result = { ok: false, output: String(e.message || e) }; }
        } else if (name === 'handoff_to_agent') {
          if (depth >= maxSubagentDepth || subagentCount >= maxSubagents) {
            result = { ok: false, output: 'subagent budget exhausted (depth ' + depth + ', used ' + subagentCount + '/' + maxSubagents + ')' };
          } else {
            subagentCount += 1;
            const profilesMod = require('../agents/profiles');
            const subProfile = profilesMod.getProfile(args.agent || 'default');
              const subMsgs = msgs.filter((m) => m.role !== 'tool' && !(m.role === 'assistant' && m.tool_calls)).concat([{ role: 'user', content: args.instruction || '' }]);
            const subRes = await runAgent({ model: subProfile.model || model, messages: subMsgs, projectRoot, sessionId: sessionId + ':sub', includeCoding: subProfile.includeCoding !== false, cleanRoom: cleanRoom || subProfile.cleanRoom, allowedTools: allowedTools || subProfile.allowedTools, deniedTools: (deniedTools || []).concat(subProfile.deniedTools || []), sandbox: subProfile.sandbox || sandbox, autoApprove, allowDestructive: allowDestructiveEnabled, readOnly, charter, offline, approvalMode, approvalHandler, endpoint, depth: depth + 1 });
            result = { ok: true, output: (subRes.final && subRes.final.final) || '' };
          }
        } else if (Array.isArray(backgroundTools) && backgroundTools.includes(name)) {
          const r = await bgPool.run(name, async (log) => coding.execCodingTool(name, args, projectRoot, { sandbox, offline, allowDestructive: allowDestructiveEnabled }), 250);
          if (r.pending) {
            result = { ok: true, output: JSON.stringify({ pending: true, taskId: r.taskId, message: 'background task started' }) };
          } else {
            result = r.result || { ok: true, output: JSON.stringify(r.result) };
          }
        } else if (name === 'search_codebase') {
          try {
            const ci = require('../indexing/codeindex');
            ci.ensureSchema(dbModule.get());
            const rows = ci.searchIndex(dbModule.get(), args.query || '', args.limit || 20);
            result = { ok: true, output: rows.map((r) => `${r.path}:${r.line} ${r.kind} ${r.symbol}`).join('\n') || '(no matches)' };
          } catch (e) {
            result = { ok: false, output: String(e.message || e) };
          }
        } else if (name === 'delegate_to_agent') {
          if (depth >= maxSubagentDepth || subagentCount >= maxSubagents) {
            result = { ok: false, output: 'subagent budget exhausted (depth ' + depth + ', used ' + subagentCount + '/' + maxSubagents + ')' };
          } else {
            subagentCount += 1;
            const profilesMod = require('../agents/profiles');
            const subProfile = profilesMod.getProfile(args.agent || 'default');
            const subRes = await runAgent({
              model: args.model || subProfile.model || model,
              messages: [{ role: 'system', content: subProfile.systemPrompt }, { role: 'user', content: args.task || '' }],
              projectRoot,
              includeCoding: subProfile.includeCoding !== false,
              cleanRoom: cleanRoom || subProfile.cleanRoom,
              allowedTools: allowedTools || subProfile.allowedTools,
              deniedTools: (deniedTools || []).concat(subProfile.deniedTools || []),
              sandbox: subProfile.sandbox || sandbox,
              autoApprove: subProfile.autoApprove === false ? false : autoApprove,
              allowDestructive,
              readOnly,
              charter,
              offline,
              approvalHandler,
              endpoint,
              sessionId: sessionId + ':sub',
              maxTokens: args.maxTokens || 0,
              depth: depth + 1,
            });
            result = { ok: true, output: (subRes.final && subRes.final.final) || '' };
          }
        } else if (name === 'recall_archived_context') {
          const q = (args.query || '').toLowerCase();
          const hits = archive.filter((m) => (typeof m.content === 'string' ? m.content : JSON.stringify(m.content)).toLowerCase().includes(q));
          const out = hits.map((m) => `${m.role}: ${typeof m.content === 'string' ? m.content : JSON.stringify(m.content)}`).join('\n---\n');
          result = { ok: true, output: out || '(no archived matches)' };
        } else if (mcpLookup.has(name)) {
          const t = mcpLookup.get(name);
          try {
            const r = await t.client.callTool(t.remoteName || t.name, args, { approved: true });
            const content = (r && r.content) ? r.content.map((c) => c.text || (typeof c === 'string' ? c : JSON.stringify(c))).join('\n') : JSON.stringify(r);
            let output = String(content);
            // REA-style evidence envelopes bury the payload in normalized_result.stdout.
            // Surface the command output instead of truncating the envelope.
            try {
              const parsed = JSON.parse(content);
              const norm = (parsed && parsed.normalized_result) || (parsed && parsed.structuredContent && parsed.structuredContent.normalized_result);
              if (norm && typeof norm.stdout === 'string') {
                output = norm.stdout + (parsed.evidence_id ? '\n[evidence ' + parsed.evidence_id + ']' : '');
              }
            } catch (e) { /* not JSON; keep text */ }
            const limit = parseInt(process.env.QUARSCOPE_MCP_OUTPUT_CHARS || '12000', 10);
            result = { ok: !(r && r.isError), output: output.slice(0, limit) };
          } catch (e) {
            result = { ok: false, output: String(e.message || e) };
          }
        } else if (name.startsWith('re_analyst_') && !mcpLookup.has(name)) {
          result = require('../re_analyst_tools').invoke(name, args, { caseId: reCaseId });
        } else if (name.startsWith('rea_') || name.startsWith('ghidra_') || name.startsWith('craft_') || name.startsWith('are_')) {
          const prefix = name.slice(0, name.indexOf('_') + 1);
          result = require('../integrations/retools').runTool(prefix, name, args);
        } else {
          if (rollback && (name === 'write_file' || name === 'delete_file')) {
            try {
              const rbId = require('../rollback').snapshotFile(args.path, projectRoot);
              toolLog.push({ name: '__rollback__', args: { path: args.path }, resultPreview: rbId, ok: true });
            } catch (e) {
              return { name, args, result: { ok: false, output: 'rollback snapshot failed: ' + (e.message || e) }, toolCallId: tc.id };
            }
          }
          // tool result cache: return cached result for identical read/search calls
          const cached = require('../tool_cache').get(name, args, projectRoot);
          if (cached !== null) {
            // run afterTool hooks and tracer for cache hits too
            await hooks.run('afterTool', { name, args, result: cached });
            if (toolSpan) {
              if (cached && cached.ok === false) tracer.failSpan(toolSpan, cached.output);
              else tracer.endSpan(toolSpan);
            }
            return { name, args, result: cached, cached: true, toolCallId: tc.id };
          }
          const toolStart = Date.now();
          // auto-retry with backoff for transient failures
          let retries = 0;
          const MAX_RETRIES = 2;
          while (true) {
            try {
              result = await coding.execCodingTool(name, args, projectRoot, { sandbox, offline, toolContext, sharedContext, allowedRoots: addDirs, allowShell, allowDestructive: DESTRUCTIVE.has(name), signal });
              require('../tool_cache').set(name, args, result, projectRoot);
              break;
            } catch (e) {
              if (retries >= MAX_RETRIES) { result = { ok: false, output: String(e.message || e) }; break; }
              retries++;
              await new Promise((res) => setTimeout(res, 200 * retries));
            }
          }
          // invalidate cache on mutating tools
          require('../tool_cache').invalidate(name, projectRoot);
          try { require('../profiler').recordTool(name, Date.now() - toolStart, result && result.ok !== false); } catch (e) {}
        }
      } catch (e) {
        result = { ok: false, output: String(e.message || e) };
      }
      await hooks.run('afterTool', { name, args, result });
      if (toolSpan) {
        if (result && result.ok === false) tracer.failSpan(toolSpan, result.output);
        else tracer.endSpan(toolSpan);
      }
      // invalidate cache on writes
      if (name === 'write_file' || name === 'delete_file' || name === 'edit_file') require('../tool_cache').clear();
      return { name, args, result, toolCallId: tc.id };
    };
    let results;
    const mightAsk = toolCalls.some((tc) => {
      const n = (tc.function || tc).name;
      return DESTRUCTIVE.has(n) || mcpLookup.has(n) || n === 'propose_patch' || !!charterObj;
    });
    if (mightAsk) {
      results = [];
      for (const tc of toolCalls) results.push(await execOne(tc));
    } else {
      results = await Promise.all(toolCalls.map(execOne));
    }

    for (const r of results) {
      if (r.debugPaused) {
        const preview = 'PAUSED (debugger): ' + r.name;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.actionBlocked) {
        const preview = r.actionBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.charterBlocked) {
        const preview = r.charterBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.readOnlyBlocked) {
        const preview = r.readOnlyBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.policyBlocked) {
        const preview = r.policyBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.ringBlocked) {
        const preview = r.ringBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.hookBlocked) {
        const preview = r.hookBlocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.blocked) {
        const preview = r.blocked;
        toolLog.push({ name: r.name, args: r.args, resultPreview: preview, ok: false });
        onEvent({ type: 'tool_result', name: r.name, preview });
        msgs.push({ role: 'tool', content: preview, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      if (r.denied) {
        const denied = 'BLOCKED (approval denied): ' + r.name;
        toolLog.push({ name: r.name, args: r.args, resultPreview: denied, ok: false });
        onEvent({ type: 'approval_denied', name: r.name });
        msgs.push({ role: 'tool', content: denied, name: r.name, tool_call_id: r.toolCallId });
        continue;
      }
      let preview = '';
      if (r.result && (r.result.output !== undefined || r.result.out !== undefined)) preview = r.result.output || r.result.out;
      else if (r.result) preview = JSON.stringify(r.result);
      const previewLimit = parseInt(process.env.QUARSCOPE_TOOL_OUTPUT_CHARS || String(tuning.toolOutputChars || 8000), 10);
      const previewStr = require('./tool_output').formatPreview(preview, previewLimit, toolOutputCompression);
      toolLog.push({ name: r.name, args: r.args, resultPreview: previewStr, cached: !!r.cached, ok: r.result ? r.result.ok !== false : true });
      if (r.result && r.result.ok === false) {
        try {
          fs.appendFileSync(path.join(DATA_DIR, 'tool-failures.log'), JSON.stringify({
            ts: new Date().toISOString(), tool: r.name, args: redactArgs(r.args), error: previewStr.slice(0, 2000),
          }) + '\n');
        } catch (e) { /* logging is best-effort */ }
      }
      onEvent({ type: 'tool_result', name: r.name, preview: previewStr });
      msgs.push({ role: 'tool', content: previewStr, name: r.name, tool_call_id: r.toolCallId });
    }
    // doom-loop detection
    if (detector) {
      const roundFps = toolCalls.map((tc) => {
        const fn = tc.function || tc;
        let a = fn.arguments;
        if (typeof a === 'string') { try { a = JSON.parse(a); } catch (e) { a = {}; } }
        return fingerprint(fn.name, a || {});
      });
      const verdicts = detector.record(roundFps);
      stepCount += 1;
      allToolCalls.push(...toolCalls.map((tc) => (tc.function || tc).name));
      const stopVerdict = verdicts.find((v) => v.action === 'stop');
      if (stopVerdict) {
        if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
        return { final: { type: 'done', final: '(doom loop stopped)', toolLog, tokenStats: { total: totalTokens }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
      }
      if (verdicts.some((v) => v.action === 'block')) {
        msgs.push({ role: 'system', content: 'Doom loop detected: repeated identical tool calls. Change your approach.' });
      }
      if (verdicts.some((v) => v.action === 'observe')) {
        onEvent({ type: 'status', message: 'doom loop observed' });
      }
    } else {
      stepCount += 1;
      allToolCalls.push(...toolCalls.map((tc) => (tc.function || tc).name));
    }
  }

  if (tracer) { try { tracer.persist(dbModule.get()); tracer.exportOtel(); } catch (e) {} }
  let exhaustedText = '(max iterations reached)';
  try {
    onEvent({ type: 'status', message: 'summarizing findings' });
    const findings = toolLog.slice(-6).map((t) => {
      const out = String(t.resultPreview || '').slice(0, 1200);
      return 'TOOL ' + t.name + ' ' + JSON.stringify(t.args || {}) + '\n' + out;
    }).join('\n---\n');
    if (findings) {
      try {
        // The summary is a separate call, so the caller's formatting instruction
        // (for example "end with NEXT: ...") must be carried into it explicitly.
        // A bundled skill is appended to the user message; strip that block so
        // the truncation below cannot push the actual instruction out of view.
        const rawAsk = [...msgs].reverse().find((m) => m.role === 'user');
        const ask = rawAsk && typeof rawAsk.content === 'string' ? rawAsk.content.split('\n\n## Skill:')[0] : '';
        const wantsNext = /NEXT\s*[:：]/i.test(typeof rawAsk.content === 'string' ? rawAsk.content : '');
        const summarySystem = 'You summarize reverse-engineering tool results. Be concise and factual. State what was verified and what was not. Do not call tools.'
          + (wantsNext ? ' The latest instruction asks for a final line beginning "NEXT:"; end your reply with exactly one such line naming the next step.' : '');
        const summaryUser = findings + '\n\nSummarize the findings above in 5 bullets.'
          + (wantsNext ? '\n\nThe latest instruction was:\n' + ask.slice(-1200) : '');
        const summaryResp = await backends.backendChat({
          model,
          endpoint,
          messages: [
            { role: 'system', content: summarySystem },
            { role: 'user', content: summaryUser },
          ],
          tools: [],
          stream: true,
          maxTokens: 800,
        }, () => {}, signal);
        const sd = summaryResp && summaryResp.data ? summaryResp.data : summaryResp;
        let summaryText = (sd && sd.message && sd.message.content) || '';
        if (!summaryText && findings.length > 1200) {
          // An empty summary usually means the findings window was too wide for the
          // remaining context. Retry once with a smaller window before dumping JSON.
          try {
            const retryFigs = findings.slice(0, 1200);
            const retryResp = await backends.backendChat({
              model,
              endpoint,
              messages: [
                { role: 'system', content: 'Summarize the tool output in five bullets. State only what the output shows.'
                  + (wantsNext ? ' End with exactly one line beginning "NEXT:" naming the next step.' : '') },
                { role: 'user', content: retryFigs + (wantsNext ? '\n\nInstruction: ' + ask.slice(-600) : '') },
              ],
              tools: [], stream: true, maxTokens: 400,
            }, () => {}, signal);
            const rd = retryResp && retryResp.data ? retryResp.data : retryResp;
            summaryText = (rd && rd.message && rd.message.content) || '';
          } catch (e) { /* fall through to the raw digest */ }
        }
        exhaustedText = summaryText || ('Tool results (model summary empty):\n\n' + findings.slice(0, 5000));
        totalTokens += (sd.prompt_eval_count || 0) + (sd.eval_count || 0);
      } catch (e) {
        try { require('../core/logger').warn('summary failed', { error: String(e.message || e) }); } catch (_) {}
        // Never end with a placeholder: surface the evidence digest instead.
        exhaustedText = 'Tool results (model summary unavailable):\n\n' + findings.slice(0, 5000);
      }
    }
  } catch (e) {
    console.error('[quarscope] summary failed: ' + (e.message || e));
  }
  onEvent({ type: 'done', final: exhaustedText, toolLog });
  capture(exhaustedText);
  return { final: { type: 'done', final: exhaustedText, toolLog, tokenStats: { total: totalTokens }, trace: tracer ? tracer.toJSON() : null }, toolLog, messages: conversationMessages(), usage: { total: totalTokens, steps: usageSteps } };
}

module.exports = { runAgent, isSmallTalk, isIdentityQuestion };
