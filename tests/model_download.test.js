const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const discovery = require('../src/model_discovery');

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function withServer(options, fn) {
  const content = options.content || Buffer.from('quarscope hf download test payload');
  const expectedSha = options.sha256 || sha256(content);
  let rangeRequests = 0;
  const server = http.createServer((req, res) => {
    if (req.url.startsWith('/api/models/')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ size: content.length, lfs: { sha256: expectedSha } }));
      return;
    }
    if (req.url === '/download') {
      const range = req.headers.range;
      if (range) {
        rangeRequests++;
        const start = Number(range.replace('bytes=', '').split('-')[0]);
        if (start >= content.length) {
          res.writeHead(416, { 'Content-Range': `bytes */${content.length}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}`,
          'Content-Length': String(content.length - start),
        });
        res.end(content.slice(start));
        return;
      }
      res.writeHead(200, { 'Content-Length': String(content.length) });
      res.end(content);
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  try {
    await fn({
      content,
      expectedSha,
      rangeRequests: () => rangeRequests,
      metadataUrl: `http://127.0.0.1:${port}/api/models/user/model/tree/main/model.gguf`,
      downloadUrl: `http://127.0.0.1:${port}/download`,
    });
  } finally {
    server.close();
  }
}

test('downloadHuggingFace downloads, verifies, resumes, and skips complete files', async () => {
  await withServer({}, async ({ content, expectedSha, rangeRequests, metadataUrl, downloadUrl }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-hf-'));
    const dest = path.join(dir, 'model.gguf');
    try {
      const r1 = await discovery.downloadHuggingFace('user/model', 'model.gguf', {
        dest,
        metadataUrl,
        downloadUrl,
        onProgress: () => {},
      });
      assert.equal(r1.ok, true);
      assert.equal(r1.bytes, content.length);
      assert.equal(r1.sha256, expectedSha);
      assert.equal(r1.resumed, false);
      assert.deepEqual(fs.readFileSync(dest), content);

      // Pretend the process died mid-download; the next call should resume.
      fs.writeFileSync(dest, content.slice(0, Math.floor(content.length / 2)));
      const r2 = await discovery.downloadHuggingFace('user/model', 'model.gguf', {
        dest,
        metadataUrl,
        downloadUrl,
        onProgress: () => {},
      });
      assert.equal(r2.ok, true);
      assert.equal(r2.resumed, true);
      assert.equal(r2.bytes, content.length);
      assert.deepEqual(fs.readFileSync(dest), content);
      assert.ok(rangeRequests() > 0);

      const before = rangeRequests();
      const r3 = await discovery.downloadHuggingFace('user/model', 'model.gguf', {
        dest,
        metadataUrl,
        downloadUrl,
        onProgress: () => {},
      });
      assert.equal(r3.skipped, true);
      assert.equal(rangeRequests(), before);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

test('downloadHuggingFace rejects a SHA mismatch and leaves no final file', async () => {
  await withServer({ sha256: '0'.repeat(64) }, async ({ content, metadataUrl, downloadUrl }) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-hf-bad-'));
    const dest = path.join(dir, 'model.gguf');
    try {
      await assert.rejects(
        () => discovery.downloadHuggingFace('user/model', 'model.gguf', { dest, metadataUrl, downloadUrl, onProgress: () => {} }),
        /SHA256 mismatch/,
      );
      assert.equal(fs.existsSync(dest), false);
      assert.equal(content.length > 0, true);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});