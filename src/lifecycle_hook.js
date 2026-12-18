// src/lifecycle_hook.js
// Optional external lifecycle transport for orchestrators (for example
// Firstmate). When QUARSCOPE_LIFECYCLE_HOOK is set, one shell command runs per
// interactive turn start/end with QUARSCOPE_HOOK_EVENT/QUARSCOPE_HOOK_REASON
// in its environment and one JSON line on stdin. Failures never break a turn.
const { spawn } = require('child_process');
const { VERSION } = require('./version');

async function emit(event, reason) {
  const command = process.env.QUARSCOPE_LIFECYCLE_HOOK;
  if (!command) return;
  const payload = JSON.stringify({
    harness: 'quarscope',
    event,
    reason: reason || '',
    version: VERSION,
    ts: Math.floor(Date.now() / 1000),
  }) + '\n';
  await new Promise((resolve) => {
    let done = false;
    let timer = null;
    const finish = () => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      resolve();
    };
    let child;
    try {
      child = spawn(command, {
        shell: true,
        stdio: ['pipe', 'ignore', 'ignore'],
        windowsHide: true,
        env: Object.assign({}, process.env, {
          QUARSCOPE_HOOK_EVENT: event,
          QUARSCOPE_HOOK_REASON: reason || '',
        }),
      });
    } catch (e) { finish(); return; }
    timer = setTimeout(() => {
      try { child.kill('SIGKILL'); } catch (e) {}
      finish();
    }, 3000);
    child.on('error', finish);
    child.on('exit', finish);
    if (child.stdin) {
      child.stdin.on('error', () => {});
      try { child.stdin.end(payload); } catch (e) { finish(); }
    } else finish();
  });
}

module.exports = { emit };
