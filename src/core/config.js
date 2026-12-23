// src/core/config.js
// Central configuration for the harness. Reads env vars with sensible defaults.
// Environment variables use the QUARSCOPE_ prefix.
const path = require('path');

const env = (...names) => names.reduce((v, n) => v || process.env[n] || '', '');

const DATA_DIR = env('QUARSCOPE_DATA_DIR') || path.join(process.cwd(), 'data');
const PORT = parseInt(env('QUARSCOPE_PORT', 'PORT') || '3000', 10);
const HOST = env('QUARSCOPE_HOST', 'HOST') || '127.0.0.1';
const TOKEN = env('QUARSCOPE_TOKEN', 'LOCALAI_TOKEN') || '';
const RATE_LIMIT = parseInt(env('QUARSCOPE_RATE_LIMIT') || '0', 10);
const RATE_WINDOW = parseInt(env('QUARSCOPE_RATE_WINDOW') || '60', 10);
const TOOL_BUDGET = parseInt(env('QUARSCOPE_TOOL_BUDGET') || '64', 10);
const MAX_BODY = parseInt(env('QUARSCOPE_MAX_BODY') || String(100 * 1024 * 1024), 10);
const BACKEND_TYPE = process.env.BACKEND_TYPE || 'auto';
const BACKEND_URL = process.env.BACKEND_URL || '';
const BACKEND_API_KEY = process.env.BACKEND_API_KEY || '';
const PROFILE = env('QUARSCOPE_PROFILE') || '';
function isOffline() {
  const v = String(process.env.QUARSCOPE_OFFLINE || '').toLowerCase();
  return v === '1' || v === 'true' || v === 'yes';
}
const OFFLINE = isOffline();

module.exports = {
  DATA_DIR, PORT, HOST, TOKEN, RATE_LIMIT, RATE_WINDOW,
  TOOL_BUDGET, MAX_BODY, BACKEND_TYPE, BACKEND_URL, BACKEND_API_KEY, PROFILE, OFFLINE, isOffline,
};
