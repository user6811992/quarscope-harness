// src/event_bus.js
// Event bus for pub/sub messaging between components with bounded buffers.
const MAX_EVENTS = 1000; // hard cap to prevent OOM
const TTL_MS = 60000; // 1 minute TTL for stale events

class EventBus {
  constructor() {
    this.subscribers = new Map(); // name -> Set<fn>
    this.eventHistory = []; // capped array of {event, timestamp}
  }

  subscribe(name, fn) {
    if (typeof fn !== 'function') return () => {};
    if (!this.subscribers.has(name)) this.subscribers.set(name, new Set());
    this.subscribers.get(name).add(fn);
    return () => this.subscribers.get(name)?.delete(fn);
  }

  send(event) {
    // Add timestamp and cap history size
    const timedEvent = { event, timestamp: Date.now() };
    this.eventHistory.push(timedEvent);

    // Remove events older than TTL
    const cutoff = Date.now() - TTL_MS;
    this.eventHistory = this.eventHistory.filter((e) => e.timestamp > cutoff);

    // Enforce hard cap
    if (this.eventHistory.length > MAX_EVENTS) {
      this.eventHistory = this.eventHistory.slice(-MAX_EVENTS);
    }

    // Notify subscribers
    for (const [name, fns] of this.subscribers) {
      for (const fn of fns) {
        try { fn(event); } catch (e) { /* isolated */ }
      }
    }
  }

  history(name) {
    return this.eventHistory
      .filter((e) => e.event && typeof e.event === 'object')
      .map((e) => ({ event: e.event, age: Date.now() - e.timestamp }));
  }
}

module.exports = { EventBus, MAX_EVENTS, TTL_MS };