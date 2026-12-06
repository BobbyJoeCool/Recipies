// Receives submissions from add.html and emails them to Bob.
//
// The page POSTs multipart/form-data. This Worker checks the family passcode,
// builds the subject itself (so it always starts with SUBJECT_PREFIX and mail
// rules can match it), and sends through Resend (https://resend.com).

export const SUBJECT_PREFIX = '[Family Recipe Book]';

const KIND_LABEL = { recipe: 'Recipe', link: 'Link', file: 'File' };
const MAX_TEXT = 100_000; // characters, per text field
const MAX_FILE = 15 * 1024 * 1024; // bytes; Resend caps a message at 40 MB after base64
const RESEND_URL = 'https://api.resend.com/emails';
const FILE_TYPES = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'image/webp': 'webp',
};

// One line, no control characters, bounded length: safe in a subject or file name.
const oneLine = (s, max = 120) =>
  String(s ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);

const slug = (s) => oneLine(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);

export function buildSubject(kind, title, submittedBy) {
  return `${SUBJECT_PREFIX} ${KIND_LABEL[kind]}: ${oneLine(title)} (from ${oneLine(submittedBy, 60)})`;
}

// Base64 in chunks, so large uploads don't overflow the argument list.
function toBase64(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function sendViaResend(apiKey, message) {
  const res = await fetch(RESEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(message),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Resend ${res.status}: ${detail.slice(0, 500)}`);
  }
}

// Constant-time comparison, so response timing doesn't leak the passcode.
async function sameSecret(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(String(a))),
    crypto.subtle.digest('SHA-256', enc.encode(String(b))),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

const json = (status, body, headers) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', ...headers } });

export default {
  async fetch(request, env) {
    const cors = corsHeaders(request, env);
    const reply = (status, body) => json(status, body, cors);

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
    if (!cors['Access-Control-Allow-Origin']) return reply(403, { error: 'Not allowed from this site.' });

    if (env.SUBMIT_LIMITER) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const { success } = await env.SUBMIT_LIMITER.limit({ key: ip });
      if (!success) return reply(429, { error: 'Too many tries. Wait a minute and try again.' });
    }

    if (!env.PASSCODE || !env.TO_ADDRESS || !env.FROM_ADDRESS || !env.RESEND_API_KEY) {
      console.error('Missing PASSCODE, TO_ADDRESS, FROM_ADDRESS or RESEND_API_KEY');
      return reply(500, { error: 'The recipe inbox isn\'t set up yet.' });
    }

    let form;
    try {
      form = await request.formData();
    } catch {
      return reply(400, { error: 'Couldn\'t read the submission.' });
    }
    const field = (name) => {
      const v = form.get(name);
      return typeof v === 'string' ? v : '';
    };

    // Honeypot: a hidden field people never see. Bots fill it; pretend success.
    if (field('website')) return reply(200, { ok: true });

    if (!(await sameSecret(field('passcode').trim(), env.PASSCODE))) {
      return reply(401, { error: 'That family passcode doesn\'t match.' });
    }

    const kind = field('kind');
    const title = oneLine(field('title'));
    const submittedBy = oneLine(field('submittedBy'), 60);
    const body = field('body');
    const jsonText = field('json');
    if (!KIND_LABEL[kind]) return reply(400, { error: 'Unknown submission type.' });
    if (!title || !submittedBy) return reply(400, { error: 'A recipe name and your name are required.' });
    if (!body.trim() || body.length > MAX_TEXT || jsonText.length > MAX_TEXT) {
      return reply(400, { error: 'The submission is empty or too long.' });
    }

    const attachments = [];
    const id = slug(field('id')) || slug(title) || 'recipe';

    // The ready-to-save JSON file, so Bob can drop it straight into the repo.
    if (jsonText) {
      try { JSON.parse(jsonText); } catch { return reply(400, { error: 'The recipe data is malformed.' }); }
      attachments.push({ filename: `${id}.json`, content: toBase64(new TextEncoder().encode(jsonText + '\n')) });
    }

    const upload = form.get('file');
    if (kind === 'file') {
      if (!upload || typeof upload === 'string' || !upload.size) {
        return reply(400, { error: 'Choose a PDF or photo to send.' });
      }
      const ext = FILE_TYPES[upload.type];
      if (!ext) return reply(400, { error: 'Send a PDF or a photo (JPG, PNG, HEIC or WebP).' });
      if (upload.size > MAX_FILE) return reply(413, { error: 'That file is over 15 MB. Try a smaller photo.' });
      attachments.push({ filename: `${id}.${ext}`, content: toBase64(new Uint8Array(await upload.arrayBuffer())) });
    }

    try {
      await sendViaResend(env.RESEND_API_KEY, {
        from: `Family Recipe Book <${env.FROM_ADDRESS}>`,
        to: [env.TO_ADDRESS],
        subject: buildSubject(kind, title, submittedBy),
        text: body,
        attachments,
      });
    } catch (e) {
      console.error('Email send failed:', e.message);
      return reply(502, { error: 'Couldn\'t send the email just now. Try again in a bit, or use Copy.' });
    }

    return reply(200, { ok: true });
  },
};
