#!/usr/bin/env node
// scripts/endpoints_crypt.js
// Export/import endpoint keys with a passphrase. The encrypted file is safe to
// include in backups; the passphrase is never stored.
//   QUARSCOPE_ENDPOINTS_PASSPHRASE=... node scripts/endpoints_crypt.js export
//   node scripts/endpoints_crypt.js import   (prompts when run in a terminal)
const fs = require('fs');
const path = require('path');
const { encrypt, decrypt } = require('../src/endpoint_crypt');
const { promptHidden } = require('../src/prompt');

(async () => {
  const cmd = process.argv[2];
  const passArg = process.argv.find((a) => a.startsWith('--pass='));
  const envPass = process.env.QUARSCOPE_ENDPOINTS_PASSPHRASE;
  const dataDir = path.join(__dirname, '..', 'data');
  const plainFile = path.join(dataDir, 'endpoints.json');
  const encFile = path.join(dataDir, 'endpoints.enc.json');
  const fileArg = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : null;

  const pass = passArg ? passArg.slice(7) : (envPass || (process.stdin.isTTY ? await promptHidden('Passphrase: ') : ''));
  if (!pass) {
    console.error('passphrase required: set QUARSCOPE_ENDPOINTS_PASSPHRASE, use --pass=..., or run in a terminal');
    process.exit(2);
  }

  const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));
  const writeJson = (p, obj) => {
    fs.mkdirSync(path.dirname(p), { recursive: true });
    const tmp = p + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
    fs.renameSync(tmp, p);
  };

  try {
    if (cmd === 'export') {
      if (!fs.existsSync(plainFile)) throw new Error('no endpoints file to export: ' + plainFile);
      const data = readJson(plainFile);
      if (!Array.isArray(data.endpoints)) throw new Error('endpoints file has no endpoints array');
      const out = fileArg || encFile;
      writeJson(out, encrypt(data, pass));
      console.log('exported ' + data.endpoints.length + ' endpoints to ' + out + ' (keys encrypted)');
    } else if (cmd === 'import') {
      const src = fileArg || encFile;
      if (!fs.existsSync(src)) throw new Error('no encrypted file: ' + src);
      const data = decrypt(readJson(src), pass);
      if (!data || !Array.isArray(data.endpoints)) throw new Error('decrypted file has no endpoints array');
      if (fs.existsSync(plainFile)) {
        const backup = plainFile + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
        fs.copyFileSync(plainFile, backup);
        console.log('existing endpoints saved to ' + backup);
      }
      writeJson(plainFile, data);
      console.log('imported ' + data.endpoints.length + ' endpoints into ' + plainFile);
    } else {
      console.error('usage: node scripts/endpoints_crypt.js export|import [file]');
      process.exit(2);
    }
  } catch (e) {
    console.error('endpoints crypt failed: ' + (e && e.message ? e.message : e));
    process.exit(1);
  }
})().catch((e) => {
  console.error('endpoints crypt failed: ' + (e && e.message ? e.message : e));
  process.exit(1);
});
