// src/prompt.js
// Hidden terminal input for secrets. Injected streams make it testable.
function promptHidden(question, opts) {
  opts = opts || {};
  const stdin = opts.stdin || process.stdin;
  const stdout = opts.stdout || process.stdout;
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY) {
      reject(new Error('no TTY for a passphrase prompt; set QUARSCOPE_ENDPOINTS_PASSPHRASE'));
      return;
    }
    let value = '';
    const wasRaw = stdin.isRaw;
    const cleanup = () => {
      stdin.removeListener('data', onData);
      try { stdin.setRawMode(!!wasRaw); } catch (e) {}
      stdin.pause();
    };
    const onData = (chunk) => {
      for (const ch of String(chunk)) {
        if (ch === '\r' || ch === '\n') { cleanup(); stdout.write('\n'); resolve(value); return; }
        if (ch === '\u0003') { cleanup(); stdout.write('\n'); reject(new Error('cancelled')); return; }
        if (ch === '\u007f' || ch === '\b') { value = value.slice(0, -1); continue; }
        value += ch;
      }
    };
    stdout.write(question);
    try { stdin.setRawMode(true); } catch (e) {}
    stdin.resume();
    if (stdin.setEncoding) stdin.setEncoding('utf8');
    stdin.on('data', onData);
  });
}

module.exports = { promptHidden };
