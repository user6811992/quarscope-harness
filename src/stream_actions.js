// src/stream_actions.js
// PAT-gated streaming actions: token-scoped SSE stream of agent output.
const accessTokens = require('./access_tokens');
const { runAgent } = require('./agent/run');

async function stream(token, prompt, res, opts) {
  opts = opts || {};
  const v = accessTokens.verify(token);
  if (!v.ok) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: 'invalid token' })); return; }
  if (!v.scopes.includes('stream') && !v.scopes.includes('*') && !v.scopes.includes('execute')) { res.writeHead(403); res.end(JSON.stringify({ error: 'missing scope' })); return; }
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' });
  const send = (chunk) => { try { if (!res.destroyed && !res.writableEnded) res.write(chunk); } catch (e) {} };
  const frame = (obj) => send('data: ' + JSON.stringify(obj) + '\n\n');
  try {
    await runAgent({
      model: opts.model || process.env.QUARSCOPE_MODEL || 'qwen4',
      messages: [{ role: 'user', content: prompt }],
      projectRoot: opts.projectRoot || process.cwd(),
      autoApprove: true,
      // Tools execute from a stream-scoped token, so keep them to observation.
      readOnly: true,
      signal: opts.signal,
      onEvent: (e) => {
        if (e.type === 'token') frame({ type: 'token', content: e.content });
        else if (e.type === 'tool_call') frame({ type: 'tool_call', name: e.name, args: e.args });
        else if (e.type === 'tool_result') frame({ type: 'tool_result', name: e.name, preview: String(e.preview || '').slice(0, 200) });
      },
    });
    send('event: done\ndata: {}\n\n');
  } catch (e) {
    if (opts.signal && opts.signal.aborted) send('event: aborted\ndata: {}\n\n');
    else send('event: error\ndata: ' + JSON.stringify({ error: String((e && e.message) || e) }) + '\n\n');
  }
  try { res.end(); } catch (e) {}
}

module.exports = { stream };
