// src/triage_worker.js
// Runs the synchronous RE triage in a worker thread so the parent can enforce
// a hard wall-clock timeout and a memory cap.
const { parentPort, workerData } = require('worker_threads');

try {
  const result = require('./re_triage').triage((workerData || {}).filePath);
  if (parentPort) parentPort.postMessage(result);
} catch (e) {
  if (parentPort) parentPort.postMessage({ ok: false, error: String((e && e.message) || e) });
}
