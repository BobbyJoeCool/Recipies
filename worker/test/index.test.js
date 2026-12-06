import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import worker, { buildSubject, SUBJECT_PREFIX } from '../src/index.js';

const ORIGIN = 'https://recipes.bobbyjoecool.dev';

// Stand-in for Resend: records each request and answers with `resendStatus`.
let sent;
let resendStatus;
const realFetch = globalThis.fetch;
beforeEach(() => {
  sent = [];
  resendStatus = 200;
  globalThis.fetch = async (url, init) => {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(init.headers.Authorization, 'Bearer re_test');
    sent.push(JSON.parse(init.body));
    return new Response(JSON.stringify(resendStatus === 200 ? { id: 'x' } : { message: 'nope' }), { status: resendStatus });
  };
});
afterEach(() => { globalThis.fetch = realFetch; });

function makeEnv(overrides = {}) {
  return {
    get sent() { return sent; },
    env: {
      PASSCODE: 'pie',
      TO_ADDRESS: 'bob@example.com',
      FROM_ADDRESS: 'recipes@example.com',
      RESEND_API_KEY: 're_test',
      ALLOWED_ORIGINS: `${ORIGIN},http://localhost:8000`,
      ...overrides,
    },
  };
}

function post(fields, { origin = ORIGIN, file } = {}) {
  const fd = new FormData();
  Object.entries(fields).forEach(([k, v]) => fd.append(k, v));
  if (file) fd.append('file', file, 'scan.pdf');
  return new Request('https://worker.example/', { method: 'POST', body: fd, headers: { Origin: origin } });
}

const recipe = {
  passcode: 'pie', kind: 'recipe', id: 'apple-crisp', title: 'Apple Crisp', submittedBy: 'Lois',
  body: 'Lois sent a recipe.', json: '{"id":"apple-crisp"}',
};

test('subject always starts with the fixed prefix', () => {
  assert.equal(buildSubject('recipe', 'Apple Crisp', 'Lois'), '[Family Recipe Book] Recipe: Apple Crisp (from Lois)');
  assert.equal(buildSubject('link', 'X', 'Y'), '[Family Recipe Book] Link: X (from Y)');
  assert.equal(buildSubject('file', 'X', 'Y'), '[Family Recipe Book] File: X (from Y)');
});

test('subject strips newlines so headers cannot be injected', () => {
  const s = buildSubject('recipe', 'Pie\r\nBcc: evil@example.com', 'Lo\nis');
  assert.ok(!/[\r\n]/.test(s));
  assert.ok(s.startsWith(SUBJECT_PREFIX));
});

test('sends a recipe with the JSON attached', async () => {
  const { env, sent } = makeEnv();
  const res = await worker.fetch(post(recipe), env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
  assert.equal(sent.length, 1);
  assert.deepEqual(sent[0].to, ['bob@example.com']);
  assert.equal(sent[0].from, 'Family Recipe Book <recipes@example.com>');
  assert.equal(sent[0].subject, '[Family Recipe Book] Recipe: Apple Crisp (from Lois)');
  assert.equal(sent[0].attachments[0].filename, 'apple-crisp.json');
  assert.equal(atob(sent[0].attachments[0].content), '{"id":"apple-crisp"}\n');
});

test('wrong passcode is rejected and nothing is sent', async () => {
  const { env, sent } = makeEnv();
  const res = await worker.fetch(post({ ...recipe, passcode: 'cake' }), env);
  assert.equal(res.status, 401);
  assert.equal(sent.length, 0);
});

test('other origins are refused', async () => {
  const { env, sent } = makeEnv();
  const res = await worker.fetch(post(recipe, { origin: 'https://evil.example' }), env);
  assert.equal(res.status, 403);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), null);
  assert.equal(sent.length, 0);
});

test('preflight answers allowed origins', async () => {
  const { env } = makeEnv();
  const res = await worker.fetch(new Request('https://worker.example/', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), env);
  assert.equal(res.status, 204);
  assert.equal(res.headers.get('Access-Control-Allow-Origin'), ORIGIN);
});

test('honeypot submissions look successful but send nothing', async () => {
  const { env, sent } = makeEnv();
  const res = await worker.fetch(post({ ...recipe, website: 'spam.biz' }), env);
  assert.equal(res.status, 200);
  assert.equal(sent.length, 0);
});

test('file submissions attach the upload named after the recipe', async () => {
  const { env, sent } = makeEnv();
  const file = new Blob([new Uint8Array([37, 80, 68, 70])], { type: 'application/pdf' });
  const res = await worker.fetch(post({ ...recipe, kind: 'file', json: '{}' }, { file }), env);
  assert.equal(res.status, 200);
  assert.deepEqual(sent[0].attachments.map((a) => a.filename), ['apple-crisp.json', 'apple-crisp.pdf']);
  assert.equal(atob(sent[0].attachments[1].content), '%PDF');
  assert.ok(sent[0].subject.startsWith('[Family Recipe Book] File:'));
});

test('file submissions without a file, or with the wrong type, are rejected', async () => {
  const { env, sent } = makeEnv();
  assert.equal((await worker.fetch(post({ ...recipe, kind: 'file' }), env)).status, 400);
  const exe = new Blob(['MZ'], { type: 'application/x-msdownload' });
  assert.equal((await worker.fetch(post({ ...recipe, kind: 'file' }, { file: exe }), env)).status, 400);
  assert.equal(sent.length, 0);
});

test('rate limiter blocks before checking the passcode', async () => {
  const { env, sent } = makeEnv({ SUBMIT_LIMITER: { limit: async () => ({ success: false }) } });
  const res = await worker.fetch(post(recipe), env);
  assert.equal(res.status, 429);
  assert.equal(sent.length, 0);
});

test('a Resend error reports 502', async () => {
  const { env } = makeEnv();
  resendStatus = 422;
  const res = await worker.fetch(post(recipe), env);
  assert.equal(res.status, 502);
});

test('a missing API key is a setup error, not a send', async () => {
  const { env } = makeEnv({ RESEND_API_KEY: '' });
  const res = await worker.fetch(post(recipe), env);
  assert.equal(res.status, 500);
  assert.equal(sent.length, 0);
});

test('large uploads base64-encode intact', async () => {
  const { env } = makeEnv();
  const bytes = new Uint8Array(3 * 1024 * 1024).map((_, i) => i % 251);
  const file = new Blob([bytes], { type: 'image/jpeg' });
  const res = await worker.fetch(post({ ...recipe, kind: 'file' }, { file }), env);
  assert.equal(res.status, 200);
  const back = Uint8Array.from(atob(sent[0].attachments[1].content), (c) => c.charCodeAt(0));
  assert.deepEqual(back, bytes);
  assert.equal(sent[0].attachments[1].filename, 'apple-crisp.jpg');
});
