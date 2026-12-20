import assert from 'node:assert/strict';
import fs from 'node:fs';
import { afterEach, test } from 'node:test';
import nodemailer from 'nodemailer';
import { createApp } from '../server/app.js';

// Every test uses a fake mail transport; no real email can be sent.
let server;
const savedEnv = { ...process.env };
afterEach(() => {
  server?.close();
  process.env = { ...savedEnv };
});

async function start(options) {
  for (const name of ['APP_ACCESS_KEY', 'VERCEL', 'NODE_ENV']) delete process.env[name];
  process.env.GMAIL_ADDRESS = 'me@example.com';
  process.env.GMAIL_APP_PASSWORD = 'fake';
  const outbox = [];
  const app = createApp({ mailer: { send: async (message) => outbox.push(message), verify: async () => true }, ...options });
  server = await new Promise((resolve) => {
    const listening = app.listen(0, () => resolve(listening));
  });
  const base = `http://localhost:${server.address().port}`;
  const send = (body, headers = {}) => fetch(`${base}/api/send-email`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  return { base, outbox, send };
}

const message = { to: 'hr@example.com', subject: 'Hi', text: 'Hello', profile: 'QA' };

test('sends to several recipients with the profile resume attached', async () => {
  const { outbox, send } = await start();
  assert.equal((await send({ ...message, to: 'a@example.com, b@example.com' })).status, 200);
  assert.deepEqual(outbox[0].to, ['a@example.com', 'b@example.com']);
  assert.equal(outbox[0].attachments[0].filename, 'Sanju Antony QA1.pdf');

  // Build the real message without sending it, to prove the PDF is encoded into it.
  const built = await nodemailer.createTransport({ streamTransport: true, buffer: true }).sendMail(outbox[0]);
  const raw = built.message.toString();
  assert.match(raw, /Content-Type: application\/pdf/);
  assert.match(raw.replace(/\r?\n/g, ''), /JVBERi0/); // "%PDF-" in base64
});

test('accepts the recipients as a list', async () => {
  const { outbox, send } = await start();
  assert.equal((await send({ ...message, to: ['a@example.com', 'b@example.com'] })).status, 200);
  assert.deepEqual(outbox[0].to, ['a@example.com', 'b@example.com']);
});

test('ignores a file name supplied by the caller', async () => {
  const { outbox, send } = await start();
  await send({ ...message, resumeName: '../.env' });
  assert.equal(outbox[0].attachments[0].filename, 'Sanju Antony QA1.pdf');
});

test('rejects incomplete or invalid messages', async () => {
  const { outbox, send } = await start();
  for (const change of [{ to: '' }, { to: 'nope' }, { subject: ' ' }, { text: '' }, { profile: 'constructor' }]) {
    assert.equal((await send({ ...message, ...change })).status, 400, JSON.stringify(change));
  }
  assert.equal(outbox.length, 0);
});

test('a deployment without an access key refuses to send', async () => {
  const { outbox, send } = await start();
  process.env.VERCEL = '1';
  assert.equal((await send(message)).status, 503);
  assert.equal(outbox.length, 0);
});

test('an access key is enforced when set', async () => {
  const { outbox, send } = await start();
  process.env.APP_ACCESS_KEY = 'test key/1';
  assert.equal((await send(message)).status, 401);
  assert.equal((await send(message, { 'X-Access-Key': 'wrong' })).status, 401);
  assert.equal((await send(message, { 'X-Access-Key': encodeURIComponent('test key/1') })).status, 200);
  assert.equal(outbox.length, 1);
});

test('lists the settings a deployment still needs', async () => {
  const { base, send } = await start();
  process.env.VERCEL = '1';
  process.env.GMAIL_APP_PASSWORD = ' ';
  const status = await (await fetch(`${base}/api/status`)).json();
  assert.deepEqual(status.missingSettings, ['GMAIL_APP_PASSWORD', 'APP_ACCESS_KEY']);
  process.env.APP_ACCESS_KEY = '"quoted key" ';
  const response = await send(message, { 'X-Access-Key': encodeURIComponent('quoted key') });
  assert.equal(response.status, 503);
  assert.match((await response.json()).error, /add GMAIL_APP_PASSWORD\./);
});

test('checks the Gmail sign-in, behind the access key', async () => {
  const reject = async () => { throw Object.assign(new Error('bad login'), { code: 'EAUTH' }); };
  const { base, send } = await start({ mailer: { send: reject, verify: reject } });
  const verify = () => fetch(`${base}/api/verify-email`, { method: 'POST' });
  const rejected = await verify();
  assert.equal(rejected.status, 503); // 503 makes the page stop a batch
  assert.match((await rejected.json()).error, /App Password/);
  assert.equal((await send(message)).status, 503);
  process.env.APP_ACCESS_KEY = 'key';
  assert.equal((await verify()).status, 401);
});

test('the Ola email can go without its PDF, a job application cannot go without a resume', async (t) => {
  const { outbox, send } = await start();
  t.mock.method(fs, 'existsSync', () => false);
  assert.equal((await send({ ...message, profile: 'OlaComplaint' })).status, 200);
  assert.deepEqual(outbox[0].attachments, []);
  assert.equal((await send(message)).status, 500);
});

test('reports partial and total search failures', async () => {
  const results = { jobs: [], sources: [{ name: 'Infopark', error: 'down' }, { name: 'Technopark', scanned: 3 }] };
  const searched = [];
  const { base } = await start({ search: async (keywords) => { searched.push(keywords); return results; } });
  await fetch(`${base}/api/jobs?profile=QA&keywords=${encodeURIComponent(' qa , test lead,qa')}`);
  assert.deepEqual(searched.at(-1), ['qa', 'test lead']);
  const partial = await fetch(`${base}/api/jobs?profile=QA`);
  assert.equal(partial.status, 200);
  assert.equal(partial.headers.get('cache-control'), 'no-store');
  assert.ok(searched.at(-1).includes('quality assurance')); // no custom keywords: the profile's own list
  results.sources[1].error = 'down';
  assert.equal((await fetch(`${base}/api/jobs?profile=QA`)).status, 502);
  assert.equal((await fetch(`${base}/api/jobs?profile=OlaComplaint`)).status, 400);
});

test('passes the excluded words and the description search on, and leaves descriptions out of the response', async () => {
  const calls = [];
  const search = async (keywords, options) => {
    calls.push(options);
    return { jobs: [{ id: 'a', title: 'QA', description: 'long text' }], sources: [{ name: 'Infopark', scanned: 1 }] };
  };
  const { base } = await start({ search });
  const response = await fetch(`${base}/api/jobs?profile=QA&keywords=qa&exclude=${encodeURIComponent('sales, civil')}&descriptions=1`);
  assert.deepEqual(calls.at(-1), { exclude: ['sales', 'civil'], searchDescription: true });
  assert.equal((await response.json()).jobs[0].description, undefined);
  await fetch(`${base}/api/jobs?profile=QA&exclude=`);
  assert.deepEqual(calls.at(-1), { exclude: [], searchDescription: false }); // an emptied list means none
  await fetch(`${base}/api/jobs?profile=QA`);
  assert.ok(calls.at(-1).exclude.includes('steel')); // no list: the profile's own
});
