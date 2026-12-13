// src/hardware_profile.js
// Hardware/model tuning profiles for local inference.
// Picks conservative tool/context budgets so a local model is not buried under
// tool schemas and history. Explicit QUARSCOPE_PROFILE always wins.
const os = require('os');
const { execSync } = require('child_process');

const PROFILES = {
  default: { toolBudget: 64, maxHistory: 20, compactThreshold: 16, compactKeep: 8, progressiveTools: 0, maxIterations: 25, maxSubagentDepth: 3, maxSubagents: 8 },
  'qwen4-8gb': { toolBudget: 12, maxHistory: 12, compactThreshold: 16, compactKeep: 6, progressiveTools: 16, maxIterations: 8, maxSeconds: 480, maxSubagentDepth: 1, maxSubagents: 2, toolOutputChars: 4000, llama: { nCpuMoe: 32, ubatch: 2048, context: 32768, mtp: true } },
  'qwen4-12gb': { toolBudget: 16, maxHistory: 16, compactThreshold: 18, compactKeep: 6, progressiveTools: 16, maxIterations: 16, maxSeconds: 900, maxSubagentDepth: 2, maxSubagents: 3, toolOutputChars: 6000, llama: { nCpuMoe: 26, ubatch: 2048, context: 32768, mtp: true } },
  'qwen4-24gb': { toolBudget: 24, maxHistory: 20, compactThreshold: 20, compactKeep: 8, progressiveTools: 24, maxIterations: 20, maxSeconds: 1200, maxSubagentDepth: 2, maxSubagents: 4, toolOutputChars: 8000, llama: { nCpuMoe: 16, ubatch: 2048, context: 32768, mtp: true } },
  'small-8gb': { toolBudget: 14, maxHistory: 12, compactThreshold: 16, compactKeep: 6, progressiveTools: 14, maxIterations: 12, maxSeconds: 600, maxSubagentDepth: 1, maxSubagents: 2, toolOutputChars: 4000, llama: { context: 32768, ubatch: 2048, mtp: false } },
};

let cached = null;
function knownVram(name) {
  const table = [
    [/RX 5700 XT/i, 8], [/RX 5700\b/i, 8], [/RX 5600 XT/i, 6], [/RX 5500 XT/i, 8],
    [/RX 6600\b/i, 8], [/GTX 1660 SUPER/i, 6], [/GTX 1660\b/i, 6], [/GTX 1650 SUPER/i, 4], [/RTX 2060/i, 6], [/RX 6700 XT/i, 12], [/RX 6800 XT/i, 16], [/RX 6900 XT/i, 16],
    [/RTX 3060/i, 12], [/RTX 3070/i, 8], [/RTX 3080/i, 10], [/RTX 3090/i, 24],
    [/RTX 4060/i, 8], [/RTX 4070/i, 12], [/RTX 4080/i, 16], [/RTX 4090/i, 24],
    [/A770/i, 16],
  ];
  for (const [re, gb] of table) if (re.test(name)) return gb;
  return 0;
}

function psEncoded(script, timeout) {
  const b64 = Buffer.from(script, 'utf16le').toString('base64');
  return execSync(`powershell -NoProfile -NonInteractive -EncodedCommand ${b64}`, {
    encoding: 'utf8', timeout: timeout || 8000, stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

function parseGpuLines(output) {
  return String(output || '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean).map((line) => {
    const i = line.indexOf('|');
    const name = (i >= 0 ? line.slice(0, i) : line).trim();
    const vramGB = i >= 0 ? (parseFloat(line.slice(i + 1)) || 0) : 0;
    return { name, vramGB };
  }).filter((g) => g.name && !/Basic Display/i.test(g.name));
}

function detect() {
  if (cached) return cached;
  const ramGB = Math.round(os.totalmem() / 2 ** 30);
  let vramGB = 0;
  let gpu = '';
  if (process.platform === 'win32') {
    // Prefer adapter names: the registry can miss one of two GPUs.
    try {
      const names = psEncoded("Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name").split(/\r?\n/).map((n) => n.trim()).filter((n) => n && !/Basic Display/i.test(n));
      const known = names.map((name) => ({ name, vramGB: knownVram(name) })).filter((g) => g.vramGB > 0);
      if (known.length) {
        cached = {
          ramGB,
          vramGB: known.reduce((sum, g) => sum + g.vramGB, 0),
          gpu: known.map((g) => g.name).join(' + '),
          gpus: known,
          gpuCount: known.length,
        };
        return cached;
      }
    } catch (e) { /* fall through to the registry */ }
    try {
      const script = "Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}' | ForEach-Object { $p=Get-ItemProperty $_.PSPath -ErrorAction SilentlyContinue; if($p.'HardwareInformation.qwMemorySize'){ \"$($p.DriverDesc)|$([math]::Round($p.'HardwareInformation.qwMemorySize'/1GB,1))\" } }";
      const gpus = parseGpuLines(psEncoded(script));
      if (gpus.length) {
        cached = {
          ramGB,
          vramGB: gpus.reduce((sum, g) => sum + g.vramGB, 0),
          gpu: gpus.map((g) => g.name).join(' + '),
          gpus,
          gpuCount: gpus.length,
        };
        return cached;
      }
    } catch (e) { /* registry may be ACL-blocked; fall through */ }
    if (!vramGB) {
      try {
        gpu = psEncoded("Get-CimInstance Win32_VideoController | Select-Object -First 1 -ExpandProperty Name");
        vramGB = knownVram(gpu);
      } catch (e) { /* detection is best-effort */ }
    }
  }
  const gpus = gpu ? [{ name: gpu, vramGB }] : [];
  cached = { ramGB, vramGB, gpu, gpus, gpuCount: gpus.length };
  return cached;
}

function resolve(model, opts) {
  opts = opts || {};
  const hw = detect();
  const explicit = opts.profile || process.env.QUARSCOPE_PROFILE || '';
  const name = model || '';
  let picked = explicit;
  if (!picked) {
    const localQwen4 = /qwen4|qwen.?35b/i.test(name);
    if (localQwen4) {
      const v = hw.vramGB;
      picked = v >= 20 ? 'qwen4-24gb' : v >= 10 ? 'qwen4-12gb' : 'qwen4-8gb';
    } else if (/qwen|llama|gemma|mistral|phi/i.test(name) && hw.ramGB <= 32) {
      picked = 'small-8gb';
    } else {
      picked = 'default';
    }
  }
  const profile = PROFILES[picked] || PROFILES.default;
  return Object.assign({ name: picked, hardware: hw }, profile);
}

module.exports = { detect, resolve, PROFILES, parseGpuLines };
