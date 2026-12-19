const { test } = require('node:test');
const assert = require('node:assert');
const { parseUpdate, isAllowed, splitMessage } = require('../src/bots/telegram');

test('telegram update parsing keeps only text messages', () => {
  const msg = parseUpdate({ update_id: 7, message: { chat: { id: 42 }, text: ' hello ', from: { username: 'u' } } });
  assert.deepEqual(msg, { updateId: 7, chatId: '42', text: 'hello', username: 'u' });
  assert.equal(parseUpdate({ update_id: 8, message: { chat: { id: 42 } } }), null);
});

test('telegram chats are deny-by-default', () => {
  assert.equal(isAllowed(42, ['42']), true);
  assert.equal(isAllowed(43, ['42']), false);
  assert.equal(isAllowed(42, []), false);
});

test('telegram messages are split below the API limit', () => {
  const parts = splitMessage('a'.repeat(9000), 4000);
  assert.equal(parts.length, 3);
  assert.ok(parts.every((p) => p.length <= 4000));
});
