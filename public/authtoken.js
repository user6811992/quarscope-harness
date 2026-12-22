// /authtoken.js - shared auth shim for secondary pages (plugins, dag, trajectory).
// Reads the token from sessionStorage (set by the main UI) and attaches it to
// fetch() calls as an Authorization header. Query-string tokens are not read or
// written: they leak through history, logs and referrers. The native
// EventSource cannot send headers, so a small fetch-based one is provided.
(function () {
  function readToken() {
    try {
      const s = sessionStorage.getItem('quarscope_token');
      if (s) return s;
      // Migrate a legacy persisted token once, then delete the durable copy.
      const legacy = localStorage.getItem('quarscope_token');
      if (legacy) { sessionStorage.setItem('quarscope_token', legacy); localStorage.removeItem('quarscope_token'); return legacy; }
      return '';
    } catch (e) { return ''; }
  }
  const token = readToken();

  if (token) {
    const origFetch = window.fetch.bind(window);
    window.fetch = function (input, init) {
      const opts = Object.assign({}, init || {});
      const headers = new Headers(opts.headers || {});
      if (!headers.has('Authorization')) headers.set('Authorization', 'Bearer ' + token);
      opts.headers = headers;
      return origFetch(input, opts);
    };

    // Minimal EventSource over fetch: same events, token stays in a header.
    class FetchEventSource {
      constructor(url, cfg) {
        this.url = url;
        this.withCredentials = !!(cfg && cfg.withCredentials);
        this.readyState = 0;
        this.onopen = null;
        this.onmessage = null;
        this.onerror = null;
        this._listeners = {};
        this._ac = new AbortController();
        this._start();
      }
      addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
      removeEventListener(type, fn) { const a = this._listeners[type] || []; const i = a.indexOf(fn); if (i >= 0) a.splice(i, 1); }
      _emit(type, ev) {
        const prop = type === 'open' ? this.onopen : (type === 'message' ? this.onmessage : (type === 'error' ? this.onerror : null));
        if (prop) { try { prop(ev); } catch (e) {} }
        for (const fn of (this._listeners[type] || []).slice()) { try { fn(ev); } catch (e) {} }
      }
      close() { this.readyState = 2; try { this._ac.abort(); } catch (e) {} }
      async _start() {
        try {
          const res = await window.fetch(this.url, { headers: { Accept: 'text/event-stream' }, signal: this._ac.signal });
          if (!res.ok || !res.body) throw new Error('HTTP ' + res.status);
          this.readyState = 1;
          this._emit('open', new Event('open'));
          const reader = res.body.getReader();
          const dec = new TextDecoder();
          let buf = '';
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            buf += dec.decode(value, { stream: true }).replace(/\r\n/g, '\n');
            let idx;
            while ((idx = buf.indexOf('\n\n')) >= 0) {
              const block = buf.slice(0, idx);
              buf = buf.slice(idx + 2);
              this._dispatch(block);
            }
          }
          this.readyState = 2;
        } catch (e) {
          if (this.readyState === 2) return;
          this.readyState = 2;
          this._emit('error', new Event('error'));
        }
      }
      _dispatch(block) {
        let type = 'message';
        let data = '';
        let id = null;
        for (const line of block.split('\n')) {
          if (!line || line.startsWith(':')) continue;
          const i = line.indexOf(':');
          const field = i < 0 ? line : line.slice(0, i);
          let val = i < 0 ? '' : line.slice(i + 1);
          if (val.startsWith(' ')) val = val.slice(1);
          if (field === 'event') type = val;
          else if (field === 'data') data += (data ? '\n' : '') + val;
          else if (field === 'id') id = val;
        }
        if (!data && type === 'message') return;
        let ev;
        try { ev = new MessageEvent(type, { data, origin: location.origin }); }
        catch (e) { ev = new Event(type); ev.data = data; }
        if (id != null) { try { ev.lastEventId = id; } catch (e) {} }
        this._emit(type, ev);
      }
    }
    window.EventSource = FetchEventSource;
  }

  window.QUARSCOPE_AUTH = { token, hasToken: Boolean(token) };
})();
