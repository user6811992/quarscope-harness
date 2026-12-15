const { test } = require('node:test');
const assert = require('node:assert');
const { EventEmitter } = require('node:events');
const fs = require('fs');
const path = require('path');
const bs = require('../src/backend_setup');

test('backend_setup: spec covers installable and manual backends', () => {
  const llama = bs.spec('llamacpp');
  assert.equal(llama.ok, true);
  assert.equal(llama.binary, 'llama-server');
  assert.ok(llama.download[process.platform]);
  assert.equal(llama.install, null);
  assert.deepEqual(llama.start, { cmd: 'llama-server', args: ['--host', '127.0.0.1', '--port', '8080'] });
  assert.equal(bs.spec('openai').binary, null);
  assert.equal(bs.spec('nope').ok, false);
});

test('backend_setup: aliases are normalized', () => {
  assert.equal(bs.spec('llama.cpp').type, 'llamacpp');
  assert.equal(bs.spec('LM Studio').type, 'lmstudio');
});

test('backend_setup: ensure requires explicit confirmation', async () => {
  const r = await bs.ensure('llamacpp', { install: true, start: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /confirmation required/);
});

test('backend_setup: offline mode blocks install', async () => {
  const prev = process.env.QUARSCOPE_OFFLINE;
  process.env.QUARSCOPE_OFFLINE = 'true';
  const r = await bs.ensure('llamacpp', { install: true, confirmed: true });
  assert.equal(r.ok, false);
  assert.match(r.error, /offline/);
  if (prev == null) delete process.env.QUARSCOPE_OFFLINE; else process.env.QUARSCOPE_OFFLINE = prev;
});

test('backend_setup: llama.cpp uses official prebuilt binaries and a model path', async () => {
  const s = bs.SPECS.llamacpp;
  assert.deepEqual(s.download.win32, ['win-vulkan-x64', 'win-cpu-x64']);
  assert.ok(s.download.linux.includes('ubuntu-vulkan-x64'));
  const exe = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  assert.ok(bs.knownPaths('llama-server')[0].endsWith(exe));
  const p = await bs.plan('llamacpp');
  assert.ok(Array.isArray(p.download) && p.download.length > 0);
  assert.ok(p.download.includes(s.download[process.platform][0]));
  assert.deepEqual(s.start.args, ['--host', '127.0.0.1', '--port', '8080']);
});

test('backend_setup: hardware profile fields become llama-server args', () => {
  const s = bs.spec('llamacpp');
  const args = bs.launchArgs(s, { model: 'D:\\m.gguf', context: 16384, threads: 12, gpuLayers: 999, device: 'Vulkan0' });
  assert.deepEqual(args, ['-m', 'D:\\m.gguf', '--host', '127.0.0.1', '--port', '8080', '-c', '16384', '-t', '12', '-ngl', '999', '-dev', 'Vulkan0']);
  assert.equal(bs.launchArgs(s, {}), null);
});

test('backend_setup: custom URL port reaches launch args', () => {
  const s = bs.spec('llamacpp');
  const args = bs.launchArgs(s, { model: 'm.gguf', url: 'http://127.0.0.1:8090' });
  assert.ok(args.includes('8090'), 'requested port must be used');
  assert.ok(!args.includes('8080'), 'default port must not be used when URL specifies one');
  const def = bs.launchArgs(s, { model: 'm.gguf' });
  assert.ok(def.includes('8080'));
});

test('backend_setup: profile auto-restart guards non-llamacpp and missing model', async () => {
  const skip1 = await bs.ensureFromProfile({ backendType: 'openai', model: 'x' }, {});
  assert.equal(skip1.skipped, true);
  const skip2 = await bs.ensureFromProfile({ backendType: 'llamacpp' }, {});
  assert.equal(skip2.skipped, true);
  assert.match(skip2.reason, /no model/);
  const args = bs.launchArgs(bs.spec('llamacpp'), { model: 'm.gguf', context: 16384, threads: 8, gpuLayers: 999, device: 'Vulkan0' });
  assert.ok(args.includes('-dev') && args.includes('Vulkan0'));
});

test('backend_setup: only harness-owned children are stopped', async () => {
  const url = 'http://127.0.0.1:8081';
  const owned = new EventEmitter();
  owned.exitCode = null; owned.signalCode = null; owned.killed = false;
  owned.kill = (signal) => { owned.killed = true; owned.signalCode = signal; owned.emit('exit', null, signal); return true; };
  const external = new EventEmitter();
  external.exitCode = null; external.signalCode = null; external.killed = false;
  external.kill = () => { external.killed = true; return true; };

  assert.equal(bs.isHarnessOwned('llamacpp', url), false);
  bs.trackOwned('llamacpp', url + '/', owned);
  assert.equal(bs.isHarnessOwned('llamacpp', url), true);
  await bs.stopOwnedChildren();
  assert.equal(owned.killed, true);
  assert.equal(bs.isHarnessOwned('llamacpp', url), false);
  assert.equal(external.killed, false); // external backends are never registered, never killed
});

test('backend_setup: status returns structured capability', async () => {
  const s = await bs.status('llamacpp');
  assert.equal(s.ok, true);
  assert.equal(s.type, 'llamacpp');
  assert.equal(typeof s.installed, 'boolean');
  assert.equal(typeof s.running, 'boolean');
  assert.equal(typeof s.canInstall, 'boolean');
  assert.ok(s.url.startsWith('http://127.0.0.1'));
});

test('backend_setup: MCP tool surface is registered', () => {
  const names = bs.tools().map((t) => t.name);
  assert.deepEqual(names, ['backend_status', 'backend_plan', 'backend_ensure']);
});

