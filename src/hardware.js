// src/hardware.js
// Local hardware detection + engine/model recommendation for local inference.
const os = require('os');
const { spawnSync } = require('child_process');
const profileHw = require('./hardware_profile');

function gpu() {
  const cmds = [
    ['nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader']],
    ['powershell', ['-NoProfile', '-NonInteractive', '-Command', "(Get-CimInstance Win32_VideoController).Name"]],
    ['wmic', ['path', 'win32_VideoController', 'get', 'name']],
  ];
  for (const [cmd, args] of cmds) {
    try {
      const r = spawnSync(cmd, args, { encoding: 'utf8', timeout: 8000, shell: false });
      if (r.status === 0 && r.stdout && r.stdout.trim()) {
        const info = r.stdout.trim().split(/\r?\n/).map((s) => s.trim()).filter((s) => s && !/^Name$/i.test(s) && !/Basic Display/i.test(s)).slice(0, 4).join('; ');
        if (info) return { detected: true, info, source: cmd };
      }
    } catch (e) {}
  }
  return { detected: false, info: '', source: '' };
}

function parseDevices(output) {
  const out = [];
  for (const line of String(output || '').split(/\r?\n/)) {
    const m = /^\s*([A-Za-z]+\d+):\s*(.+?)\s*\((\d+)\s*MiB,\s*(\d+)\s*MiB free\)/.exec(line);
    if (m) out.push({ id: m[1], name: m[2].trim(), vramMiB: parseInt(m[3], 10), freeMiB: parseInt(m[4], 10) });
  }
  return out;
}

function listDevices() {
  let bin = process.env.QUARSCOPE_LLAMA_BIN || '';
  if (!bin) { try { bin = require('./local_stack').loadConfig().llamaBin; } catch (e) {} }
  if (!bin) return { ok: false, devices: [], error: 'llama bin not configured' };
  try {
    const r = spawnSync(bin, ['--list-devices'], { encoding: 'utf8', timeout: 10000, shell: false });
    const raw = (r.stdout || '') + (r.stderr || '');
    return { ok: r.status === 0, devices: parseDevices(raw), raw: raw.slice(0, 4000) };
  } catch (e) { return { ok: false, devices: [], error: String(e.message || e) }; }
}

function detect() {
  const totalGB = +(os.totalmem() / 1024 ** 3).toFixed(1);
  const freeGB = +(os.freemem() / 1024 ** 3).toFixed(1);
  return {
    platform: process.platform, arch: process.arch,
    cpu: os.cpus()[0] ? os.cpus()[0].model : 'unknown',
    cores: os.cpus().length,
    totalRAM_GB: totalGB, freeRAM_GB: freeGB,
    gpu: gpu(),
    gpus: profileHw.detect().gpus || [],
    gpuCount: profileHw.detect().gpuCount || 0,
  };
}

function recommend(hw) {
  hw = hw || detect();
  const ram = hw.totalRAM_GB;
  let engine = 'llama.cpp';
  let modelSize = 'Qwen4 35B-A3B Q3_K_XL';
  if (hw.gpu.detected) engine = /nvidia/i.test(hw.gpu.info) ? 'llama.cpp (CUDA)' : 'llama.cpp (GPU)';
  const context = ram >= 32 ? 16384 : ram >= 16 ? 8192 : 4096;
  return {
    engine, modelSize, context,
    model: 'qwen4',
    note: 'sized to ' + ram + ' GB RAM' + (hw.gpu.detected ? ' + GPU' : ''),
  };
}

module.exports = { detect, recommend, gpu, listDevices, parseDevices };
