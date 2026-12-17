import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { afterEach, test } from 'node:test';
import vercelApp from '../api/index.js';
import { profiles } from '../shared/profiles.js';

let server;
const savedEnv = { ...process.env };

afterEach(() => {
  server?.close();
  server = undefined;
  process.env = { ...savedEnv };
});

async function listen(handler) {
  server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test('vercel.json is valid and configured for Vite + Express API', () => {
  const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  assert.equal(config.framework, 'vite');
  assert.equal(config.buildCommand, 'npm run build');
  assert.equal(config.outputDirectory, 'dist');
  assert.equal(config.functions['api/index.js'].includeFiles, 'public/*.pdf');
  assert.equal(config.functions['api/index.js'].maxDuration, 60);
  assert.ok(
    config.rewrites.some((rule) => rule.destination === '/api/index.js' && rule.source.startsWith('/api/')),
  );
});

test('package.json engines.node uses a Vercel-supported major version range', () => {
  const pkg = JSON.parse(fs.readFileSync('package.json', 'utf8'));
  assert.match(pkg.engines?.node ?? '', /^(22|24|26)\.x$/);
});

test('required profile resumes exist in public/ as valid PDFs', () => {
  for (const profile of Object.values(profiles)) {
    if (profile.attachmentOptional) continue;
    const pdfPath = path.join('public', profile.resumeName);
    assert.ok(fs.existsSync(pdfPath), `Missing ${pdfPath}`);
    const header = fs.readFileSync(pdfPath).subarray(0, 5).toString('utf8');
    assert.equal(header, '%PDF-', `${pdfPath} is not a PDF`);
  }
});

test('api/index.js exports a Vercel-compatible Express handler', async () => {
  assert.equal(typeof vercelApp, 'function');
  process.env.VERCEL = '1';
  delete process.env.GMAIL_ADDRESS;
  delete process.env.GMAIL_APP_PASSWORD;
  delete process.env.APP_ACCESS_KEY;

  const base = await listen(vercelApp);

  const statusRes = await fetch(`${base}/api/status`);
  assert.equal(statusRes.status, 200);
  const status = await statusRes.json();
  assert.deepEqual(status.missingSettings, ['GMAIL_ADDRESS', 'GMAIL_APP_PASSWORD', 'APP_ACCESS_KEY']);
  assert.equal(status.accessKeyRequired, false);

  const missingRes = await fetch(`${base}/api/does-not-exist`);
  assert.equal(missingRes.status, 404);
  assert.deepEqual(await missingRes.json(), { error: 'Not found.' });
});
