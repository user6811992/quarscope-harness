// src/ssh_bridge.js
// SSH-based push A2A bridge across machines.
const { spawnSync } = require('child_process');

// A host is a positional ssh argument: it must look like a host (user@host,
// IPv4/IPv6, config alias) and never like an option such as -oProxyCommand=...
const HOST_RE = /^[A-Za-z0-9_\[][A-Za-z0-9._@:\[\]-]*$/;

function validHost(host) {
  const h = String(host == null ? '' : host).trim();
  if (!h || h.startsWith('-') || !HOST_RE.test(h)) return null;
  return h;
}

function send(host, command, payload, opts) {
  opts = opts || {};
  const h = validHost(host);
  if (!h) return { ok: false, error: 'invalid ssh host' };
  // `command` is the remote command when given; opts.remoteCommand overrides it.
  const remote = String(opts.remoteCommand || command || 'quarscope-harness --rpc');
  const input = JSON.stringify({ id: 'ssh_' + Date.now(), prompt: payload }) + '\n';
  try {
    const r = spawnSync('ssh', [h, remote], { input, encoding: 'utf8', timeout: opts.timeout || 60000 });
    return { ok: r.status === 0, output: r.stdout || '', error: r.stderr || '' };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}

function peers() {
  return (process.env.QUARSCOPE_SSH_PEERS || '').split(',').map((s) => s.trim()).filter(Boolean);
}

module.exports = { send, peers, validHost };
