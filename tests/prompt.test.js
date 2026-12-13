const test = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('events');
const { promptHidden } = require('../src/prompt');

class FakeStdin extends EventEmitter {
  constructor(tty) {
    super();
    this.isTTY = tty !== false;
    this.isRaw = false;
  }
  setRawMode(v) { this.isRaw = !!v; return this; }
  resume() { return this; }
  pause() { return this; }
  setEncoding() {}
}

test('a hidden prompt resolves without echoing the secret', async () => {
  const stdin = new FakeStdin(true);
  const out = [];
  const stdout = { write: (s) => out.push(s) };
  const p = promptHidden('Passphrase: ', { stdin, stdout });
  stdin.emit('data', 'sec');
  stdin.emit('data', 'ret\r');
  assert.strictEqual(await p, 'secret');
  assert.strictEqual(out.join(''), 'Passphrase: \n');
  assert.strictEqual(stdin.isRaw, false, 'raw mode restored');
});

test('backspace edits the value', async () => {
  const stdin = new FakeStdin(true);
  const p = promptHidden('P: ', { stdin, stdout: { write: () => {} } });
  stdin.emit('data', 'abc');
  stdin.emit('data', '\u007f');
  stdin.emit('data', 'd\n');
  assert.strictEqual(await p, 'abd');
});

test('a non-TTY stdin is rejected instead of hanging', async () => {
  const stdin = new FakeStdin(false);
  await assert.rejects(promptHidden('P: ', { stdin, stdout: { write: () => {} } }), /no TTY/);
});

test('Ctrl+C rejects instead of exiting the process', async () => {
  const stdin = new FakeStdin(true);
  const p = promptHidden('P: ', { stdin, stdout: { write: () => {} } });
  stdin.emit('data', '\u0003');
  await assert.rejects(p, /cancelled/);
});
