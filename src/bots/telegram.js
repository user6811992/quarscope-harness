// src/bots/telegram.js
// Minimal inbound Telegram bot: long polling, allowlisted chats, one history per chat.
// Read-only by default; enable tools deliberately with QUARSCOPE_BOT_READONLY=false.
const { runAgent } = require('../agent/run');

const API = 'https://api.telegram.org';

function parseUpdate(update) {
  const m = update && (update.message || update.edited_message);
  if (!m || !m.chat || typeof m.text !== 'string') return null;
  const text = m.text.trim();
  if (!text) return null;
  return {
    updateId: update.update_id,
    chatId: String(m.chat.id),
    text,
    username: (m.from && m.from.username) || '',
  };
}

function isAllowed(chatId, allowChats) {
  return (allowChats || []).map(String).includes(String(chatId));
}

function splitMessage(text, limit) {
  const max = limit || 4000;
  const out = [];
  let rest = String(text || '');
  while (rest.length > max) {
    let cut = rest.lastIndexOf('\n', max);
    if (cut < max * 0.5) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut).replace(/^\n/, '');
  }
  if (rest) out.push(rest);
  return out.length ? out : [''];
}

class TelegramBot {
  constructor(opts) {
    opts = opts || {};
    this.token = opts.token || process.env.TELEGRAM_BOT_TOKEN || '';
    this.allowChats = (opts.allowChats || process.env.QUARSCOPE_BOT_ALLOW || '')
      .split(',').map((s) => s.trim()).filter(Boolean);
    this.model = opts.model || 'qwen4';
    this.projectRoot = opts.projectRoot || process.cwd();
    this.readOnly = opts.readOnly !== undefined ? opts.readOnly
      : String(process.env.QUARSCOPE_BOT_READONLY || 'true').toLowerCase() !== 'false';
    this.log = opts.log || ((m) => console.error('[bot] ' + m));
    this.sessions = new Map();
    this.offset = 0;
    this.stopped = false;
  }

  async start() {
    if (!this.token) throw new Error('TELEGRAM_BOT_TOKEN is not set');
    if (!this.allowChats.length) throw new Error('QUARSCOPE_BOT_ALLOW must list at least one chat id');
    this.log('starting telegram bot; allowed chats: ' + this.allowChats.join(', '));
    this.loop();
    return { started: true, allowedChats: this.allowChats.length };
  }

  stop() { this.stopped = true; }

  async loop() {
    while (!this.stopped) {
      try {
        const updates = await this.getUpdates();
        for (const u of updates) {
          this.offset = Math.max(this.offset, (u.update_id || 0) + 1);
          const msg = parseUpdate(u);
          if (!msg) continue;
          if (!isAllowed(msg.chatId, this.allowChats)) {
            this.log('ignored message from chat ' + msg.chatId);
            continue;
          }
          try { await this.handle(msg); } catch (e) { this.log('handle failed: ' + (e.message || e)); }
        }
      } catch (e) {
        this.log('poll failed: ' + (e.message || e));
        await new Promise((r) => setTimeout(r, 3000));
      }
    }
  }

  async getUpdates() {
    const url = API + '/bot' + this.token + '/getUpdates?timeout=25&offset=' + this.offset;
    const r = await fetch(url, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error('getUpdates HTTP ' + r.status);
    const data = await r.json();
    if (!data.ok) throw new Error(data.description || 'getUpdates failed');
    return data.result || [];
  }

  async send(chatId, text) {
    for (const chunk of splitMessage(text)) {
      const r = await fetch(API + '/bot' + this.token + '/sendMessage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chat_id: chatId, text: chunk, disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) throw new Error('sendMessage HTTP ' + r.status);
    }
  }

  async handle(msg) {
    const history = this.sessions.get(msg.chatId) || [];
    const res = await runAgent({
      model: this.model,
      messages: history.concat([{ role: 'user', content: msg.text }]),
      projectRoot: this.projectRoot,
      readOnly: this.readOnly,
      autoApprove: this.readOnly,
      onEvent: () => {},
    });
    const final = (res && res.final && res.final.final) || '(no reply)';
    const next = history.concat([
      { role: 'user', content: msg.text },
      { role: 'assistant', content: final },
    ]).slice(-24);
    this.sessions.set(msg.chatId, next);
    await this.send(msg.chatId, final);
  }
}

module.exports = { TelegramBot, parseUpdate, isAllowed, splitMessage };
