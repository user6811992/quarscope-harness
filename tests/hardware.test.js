const test = require('node:test');
const assert = require('node:assert');
const { parseDevices } = require('../src/hardware');
const { parseGpuLines } = require('../src/hardware_profile');
const { buildArgs } = require('../src/local_stack');

test('gpu registry lines become a list and ignore basic display adapters', () => {
  const gpus = parseGpuLines('AMD Radeon RX 5700 XT|8\nAMD Radeon RX 6800 XT|16\nMicrosoft Basic Display Adapter|0\n');
  assert.deepStrictEqual(gpus, [
    { name: 'AMD Radeon RX 5700 XT', vramGB: 8 },
    { name: 'AMD Radeon RX 6800 XT', vramGB: 16 },
  ]);
});

test('llama device output parses multiple Vulkan/CUDA devices', () => {
  const out = [
    'Available devices:',
    '  Vulkan0: AMD Radeon RX 5700 XT (8176 MiB, 7000 MiB free)',
    '  Vulkan1: AMD Radeon RX 6800 XT (16384 MiB, 15000 MiB free)',
    '  CUDA0: NVIDIA GeForce RTX 3090 (24576 MiB, 24000 MiB free)',
  ].join('\n');
  const d = parseDevices(out);
  assert.strictEqual(d.length, 3);
  assert.deepStrictEqual(d[0], { id: 'Vulkan0', name: 'AMD Radeon RX 5700 XT', vramMiB: 8176, freeMiB: 7000 });
  assert.strictEqual(d[2].id, 'CUDA0');
});

test('multi-GPU args carry device, split, main GPU and fit', () => {
  const { args } = buildArgs({
    llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb',
    devices: '0,1', tensorSplit: '1,1', splitMode: 'layer', mainGpu: 0, fit: 'on',
  });
  const pair = (flag) => args[args.indexOf(flag) + 1];
  assert.strictEqual(pair('--device'), '0,1');
  assert.strictEqual(pair('--tensor-split'), '1,1');
  assert.strictEqual(pair('--split-mode'), 'layer');
  assert.strictEqual(pair('--main-gpu'), '0');
  assert.strictEqual(pair('--fit'), 'on');
});

test('an invalid split mode fails clearly', () => {
  assert.throws(() => buildArgs({
    llamaBin: 'llama-server', model: 'm.gguf', port: 8080, profile: 'qwen4-8gb', splitMode: 'diagonal',
  }), /invalid splitMode/);
});
