// src/event_bus.js
// Event bus for pub/sub messaging between components with bounded buffers.
const MAX_EVENTS = 1000; // hard cap to prevent OOM
const TTL_MS = 60000; // 1 minute TTL for stale events

class EventBus {
  constructor() {
    this.subscribers = new Map(); // event name -> Array<{ fn, priority }>
    this.eventHistory = []; // capped array of { event, payload, timestamp }
  }

  on(event, fn, opts = {}) {
    if (typeof fn !== 'function') return () => {};
    const priority = Number.isFinite(opts.priority) ? opts.priority : 0;
    if (!this.subscribers.has(event)) this.subscribers.set(event, []);
    this.subscribers.get(event).push({ fn, priority, once: Boolean(opts.once) });
    return () => this.off(event, fn);
  }

  once(event, fn, opts = {}) {
    return this.on(event, fn, Object.assign({}, opts, { once: true }));
  }

  // Subscribed event names, used by GET /api/plugins and aibom.
  events() {
    return [...this.subscribers.keys()];
  }

  // Backwards-compatible alias for the older subscribe(name, fn) API.
  subscribe(event, fn, opts = {}) {
    return this.on(event, fn, opts);
  }

  off(event, fn) {
    const list = this.subscribers.get(event);
    if (!list) return () => {};
    const idx = list.findIndex((h) => h.fn === fn);
    if (idx !== -1) list.splice(idx, 1);
    if (list.length === 0) this.subscribers.delete(event);
    return () => {};
  }

  async emit(event, payload) {
    const name = String(event);
    const timedEvent = { event: name, payload, timestamp: Date.now() };
    this.eventHistory.push(timedEvent);

    // Remove events older than TTL
    const cutoff = Date.now() - TTL_MS;
    this.eventHistory = this.eventHistory.filter((e) => e.timestamp > cutoff);

    // Enforce hard cap
    if (this.eventHistory.length > MAX_EVENTS) {
      this.eventHistory = this.eventHistory.slice(-MAX_EVENTS);
    }

    const handlers = [
      ...(this.subscribers.get(name) || []),
      ...(this.subscribers.get('*') || []),
    ].sort((a, b) => b.priority - a.priority);

    const results = [];
    for (const h of handlers) {
      if (h.once) {
        const list = this.subscribers.get(name);
        if (list) {
          const idx = list.indexOf(h);
          if (idx !== -1) list.splice(idx, 1);
          if (list.length === 0) this.subscribers.delete(name);
        }
      }
      try { results.push(await h.fn({ event: name, payload })); } catch (e) { results.push(undefined); /* isolated */ }
    }
    return results;
  }

  // Backwards-compatible: send(eventObject) emits the named event with payload.
  send(event) {
    if (typeof event === 'string') return this.emit(event, undefined);
    if (event && typeof event === 'object') {
      if (event.event !== undefined) return this.emit(event.event, event.payload);
      return this.emit('*', event);
    }
    return this.emit('*', event);
  }

  history(name) {
    return this.eventHistory
      .filter((e) => !name || name === '*' || e.event === name)
      .map((e) => ({ event: e.event, payload: e.payload, age: Date.now() - e.timestamp }));
  }
}

const bus = new EventBus();
module.exports = { EventBus, bus, MAX_EVENTS, TTL_MS };