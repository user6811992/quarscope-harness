// src/image_gen.js
// Local image generation via OpenAI-compatible image APIs (DALL-E, Stable Diffusion WebUI, ComfyUI).
const fs = require('fs');
const path = require('path');
const { backendChat } = require('./backends');

const DEFAULT_URL = process.env.IMAGE_GEN_URL || 'http://127.0.0.1:7860';

async function generate(prompt, opts) {
  opts = opts || {};
  // Only use server-configured URL, not caller-supplied.
  const url = DEFAULT_URL;
  const size = opts.size || '512x512';
  const [w, h] = size.split('x').map(Number);
  const body = { prompt, width: w || 512, height: h || 512, steps: opts.steps || 20, cfg_scale: opts.cfg || 7 };

  let outPath = opts.output;
  if (outPath) {
    const resolved = path.resolve(outPath);
    const tmpdir = require('os').tmpdir();
    const cwd = process.cwd();
    const relTmp = path.relative(tmpdir, resolved);
    const relCwd = path.relative(cwd, resolved);
    if ((relTmp.startsWith('..') || path.isAbsolute(relTmp)) && (relCwd.startsWith('..') || path.isAbsolute(relCwd))) {
      return { ok: false, error: 'output path outside allowed directories' };
    }
  } else {
    outPath = path.join(require('os').tmpdir(), 'gen-' + Date.now() + '.png');
  }

  const timeoutMs = Math.max(1000, Math.min(Number(opts.timeoutMs) || Number(process.env.IMAGE_GEN_TIMEOUT_MS) || 120000, 1800000));
  const maxResponseBytes = Math.max(1024 * 1024, Math.min(Number(opts.maxResponseBytes) || 32 * 1024 * 1024, 128 * 1024 * 1024));
  const readJson = async (res) => JSON.parse(await require('./http_utils').readCapped(res, maxResponseBytes));

  // Try Stable Diffusion WebUI API
  try {
    const r = await fetch(url + '/sdapi/v1/txt2img', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.ok) {
      const data = await readJson(r);
      if (data.images && data.images.length > 0) {
        const buf = Buffer.from(data.images[0], 'base64');
        if (buf.length > 10 * 1024 * 1024) return { ok: false, error: 'image too large' };
        fs.writeFileSync(outPath, buf);
        return { ok: true, path: outPath, bytes: buf.length, backend: 'sd-webui' };
      }
    }
  } catch (e) {}

  // Try OpenAI-compatible image generation
  try {
    const r = await fetch(url + '/v1/images/generations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ prompt, n: 1, size }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (r.ok) {
      const data = await readJson(r);
      if (data.data && data.data.length > 0) {
        const img = data.data[0];
        if (img.url) return { ok: true, url: img.url, backend: 'openai-compat' };
        if (img.b64_json) {
          const buf = Buffer.from(img.b64_json, 'base64');
          if (buf.length > 10 * 1024 * 1024) return { ok: false, error: 'image too large' };
          fs.writeFileSync(outPath, buf);
          return { ok: true, path: outPath, bytes: buf.length, backend: 'openai-compat' };
        }
      }
    }
  } catch (e) {}

  return { ok: false, error: 'no image generation backend available at ' + url };
}

function isAvailable() {
  try {
    // Quick check if SD WebUI is running
    const http = require('http');
    return new Promise((resolve) => {
      const req = http.get(DEFAULT_URL + '/sdapi/v1/options', (res) => resolve(res.statusCode === 200));
      req.on('error', () => resolve(false));
      req.setTimeout(2000, () => { req.destroy(); resolve(false); });
    });
  } catch (e) { return Promise.resolve(false); }
}

module.exports = { generate, isAvailable, DEFAULT_URL };