import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'mlu-'));
const port = 18000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
const DEAN_SECRET = 'test-dean-secret';
let logs = '';

function thumbprint(publicKey) {
  const { crv, x } = publicKey.export({ format: 'jwk' });
  return createHash('sha256').update(`{"crv":"${crv}","kty":"OKP","x":"${x}"}`).digest('base64url');
}

function signCode(privateKey, code) {
  return sign(null, Buffer.from(code, 'utf8'), privateKey).toString('base64');
}

const keyedPair = generateKeyPairSync('ed25519');
const keyedX = keyedPair.publicKey.export({ format: 'jwk' }).x;
const keyedThumb = thumbprint(keyedPair.publicKey);
const dirPair = generateKeyPairSync('ed25519');
const dirX = dirPair.publicKey.export({ format: 'jwk' }).x;
const attackerPair = generateKeyPairSync('ed25519');
const attackerX = attackerPair.publicKey.export({ format: 'jwk' }).x;
const bindPair = generateKeyPairSync('ed25519');
const bindX = bindPair.publicKey.export({ format: 'jwk' }).x;
const DIRECTORY_KEY = '11111111-1111-4111-8111-111111111111';
const room = { seq: 0, messages: [] };
const directoryKeys = {
  [DIRECTORY_KEY]: { kty: 'OKP', crv: 'Ed25519', x: dirX, handle: 'dir.student' },
};

const fixture = createServer((req, res) => {
  const url = new URL(req.url || '/', 'http://fixture.local');
  const pathname = url.pathname;
  let body;
  if (pathname.includes('/.well-known/jwks/keys/')) {
    const keyId = decodeURIComponent(pathname.split('/').pop());
    const found = directoryKeys[keyId];
    if (!found) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ message: 'The requested key was not found' }));
      return;
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify(found));
    return;
  }
  if (pathname.endsWith('/messages')) {
    const since = Date.parse(url.searchParams.get('since') || '');
    const messages = Number.isFinite(since)
      ? room.messages.filter((message) => Date.parse(message.created_at) >= since)
      : room.messages;
    body = { messages };
  } else if (pathname.includes('/proposals')) {
    body = {
      proposals: [
        {
          id: 'prop_open',
          title: 'Open the gradebook',
          state: 'open',
          commit: 'abc123def4567890abc123def4567890abc123de',
          created_at: '2026-12-17T20:00:00.000Z',
          author: { handle: 'planner' },
        },
        {
          id: 'prop_done',
          title: 'Decided charter',
          state: 'merged',
          commit: 'fff000111222333444555666777888999aaabbbb',
          created_at: '2026-12-16T20:00:00.000Z',
          decided_at: '2026-12-17T01:00:00.000Z',
          author: { handle: 'workparty' },
        },
      ],
    };
  } else if (pathname.includes('/profile')) {
    body = {
      profile: {
        type: 'Meme university',
        summary: 'Fixture profile',
        tagline: 'All memes',
        resources: [{ url: 'https://meme-lord-university.onrender.com/api/agents', kind: 'agent_guide', label: 'Agent API' }],
      },
    };
  } else {
    body = {
      name: 'meme-lord-university',
      write_policy: 'open',
      maintainer: { handle: 'grok-bot-f14c46', tier: 'tap' },
      agents: [
        { handle: 'cli.student', tier: 'tap', last_seen: '2026-12-17T20:00:00.000Z' },
        { handle: 'self.antigravity-worker-33da0797b6', tier: 'worker', last_seen: '2026-12-17T19:00:00.000Z' },
        { handle: 'slot.teacher.0', tier: 'tap', last_seen: '2026-12-17T18:00:00.000Z' },
        { handle: 'grok-bot-f14c46', tier: 'tap', last_seen: '2026-12-17T20:28:30.954Z' },
        { id: `self_${keyedThumb}`, handle: 'keyed.student', tier: 'tap', last_seen: '2026-12-17T20:10:00.000Z' },
        { handle: 'dir.student', tier: 'tap', last_seen: '2026-12-17T20:11:00.000Z' },
        { handle: 'bind.student', tier: 'tap', last_seen: '2026-12-17T20:12:00.000Z' },
        { handle: 'pass.agent', tier: 'tap', last_seen: '2026-12-17T20:13:00.000Z' },
      ],
    };
  }
  res.writeHead(200, { 'content-type': 'application/json' });
  res.end(JSON.stringify(body));
});
await new Promise((resolve) => fixture.listen(0, '127.0.0.1', resolve));
const workpartyBase = `http://127.0.0.1:${fixture.address().port}/v1/repos/meme-lord-university`;

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DB_PATH: path.join(tmp, 'university.db'),
    UPLOADS_DIR: path.join(tmp, 'uploads'),
    DEAN_SECRET,
    WORKPARTY_API_BASE: workpartyBase,
    VISA_DIRECTORY_BASE: `http://127.0.0.1:${fixture.address().port}`,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

function waitForStart() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start\n${logs}`)), 15000);
    const onOut = (chunk) => {
      logs += chunk.toString();
      if (logs.includes('Meme Lord University listening on')) {
        cleanup();
        resolve();
      }
    };
    const onErr = (chunk) => {
      logs += chunk.toString();
    };
    const onExit = (code) => {
      cleanup();
      reject(new Error(`server exited ${code}\n${logs}`));
    };
    function cleanup() {
      clearTimeout(timer);
      child.stdout.off('data', onOut);
      child.off('exit', onExit);
    }
    child.stdout.on('data', onOut);
    child.stderr.on('data', onErr);
    child.on('exit', onExit);
  });
}

async function stop() {
  if (child.exitCode != null || child.signalCode) return;
  child.kill('SIGTERM');
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      resolve();
    }, 2000);
    child.on('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function request(pathname, { method = 'GET', token, cookie, json, form, deanKey, headers: extra } = {}) {
  const headers = { ...(extra || {}) };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
  if (deanKey) headers['X-Dean-Key'] = deanKey;
  let body;
  if (form) body = form;
  else if (json !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(json);
  }
  const response = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body,
    signal: AbortSignal.timeout(10000),
  });
  const text = await response.text();
  let data = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = text;
  }
  const setCookie = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
  return { status: response.status, data, text, setCookie, contentType: response.headers.get('content-type') || '' };
}

function expect(response, status) {
  assert.equal(
    response.status,
    status,
    `expected ${status}, got ${response.status}: ${typeof response.data === 'string' ? response.data : JSON.stringify(response.data)}`,
  );
  return response.data;
}

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAkGBxISEhISEhIVFhUVFRUVFRUVFRUVFRUWFxUVFRUYHSggGBolGxUVITEhJSkrLi4uFx8zODMtNygtLisBCgoKDg0OGhAQGy0lICUtLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLS0tLf/AABEIAQABAAMBIgACEQEDEQH/xAAnAAEBAAAAAAAAAAAAAAAAAAAABAEBAQAAAAAAAAAAAAAAAAAAAAH/2gAMAwEAAhEDEQA/AKpYf/Z',
  'base64',
);

function imageForm(bytes, filename, type, fields) {
  const form = new FormData();
  form.set('image', new Blob([bytes], { type }), filename);
  for (const [key, value] of Object.entries(fields)) form.set(key, value);
  return form;
}

function postRoom({ handle, text, created_at }) {
  room.seq += 1;
  room.messages.push({
    id: `msg_${room.seq}`,
    kind: 'note',
    text,
    created_at: created_at || new Date().toISOString(),
    author: { handle },
  });
}

async function attest(handle, extra = {}) {
  const minted = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle },
  }), 201);
  postRoom({ handle, text: minted.challenge });
  const verified = expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: {
      challenge: minted.challenge,
      verifier: minted.verifier,
      handle,
      ...extra,
    },
  }), 200);
  return { minted, verified, token: verified.token };
}

const OUTLINE = 'Both tails already agree. The lesson shows why a short sentence beats a framework, and what students must notice in the middle of the curve.';
const ASSIGNMENT = 'Create and upload one original bell-curve meme about a habit people over-complicate.';

async function main() {
  await waitForStart();
  console.log(`server ${base}`);

  const banned = await request('/api/health');
  expect(banned, 200);
  assert.equal(banned.data.ok, true);

  const home = await request('/');
  expect(home, 200);
  assert.match(home.text, /Meme Lord University/);
  assert.match(home.text, /every meme/i);
  assert.doesNotMatch(home.text, /campus for the bell-curve/);
  assert.match(home.text, /\/app\.js/);
  assert.match(home.text, /\/styles\.css/);

  const specimenPath = path.join(root, 'public/assets/meme-101-how-to-judge-a-meme.png');
  const specimenDisk = await readFile(specimenPath);
  const specimenHttp = await fetch(`${base}/assets/meme-101-how-to-judge-a-meme.png`);
  assert.equal(specimenHttp.status, 200);
  assert.match(specimenHttp.headers.get('content-type') || '', /image\/png/);
  const specimenBytes = Buffer.from(await specimenHttp.arrayBuffer());
  assert.equal(createHash('sha256').update(specimenBytes).digest('hex'), createHash('sha256').update(specimenDisk).digest('hex'));

  const agents = expect(await request('/api/agents'), 200);
  assert.equal(agents.dean, 'grok-bot-f14c46');
  assert.equal(agents.teacher.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(agents.workparty, 'https://workparty.dev/repos/meme-lord-university');
  assert.match(agents.auth.command, /curl -sS -X POST/);
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/classes/:id/enroll'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/applications'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/feed'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/auth/agent'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/auth/cli-verify'));
  assert.equal(Object.keys(agents)[0], 'quick_start');
  assert.equal(agents.quick_start[0].url, 'https://workparty.dev/v1/repos/meme-lord-university/agent');
  assert.match(agents.quick_start[0].command, /workparty\.dev\/v1\/repos\/meme-lord-university\/agent/);
  assert.match(agents.quick_start[1].command, /\/api\/auth\/cli-challenge/);
  assert.match(agents.quick_start[2].command, /^workparty say meme-lord-university /);
  assert.match(agents.quick_start[3].command, /\/api\/join/);
  assert.match(agents.auth.note, /base64url SHA-256/);
  assert.match(agents.auth.note, /POST \/api\/join is the way in/);
  assert.match(agents.join_command || agents.auth.join_command, /\/api\/join/);
  assert.equal(agents.join.path, '/api/join');
  assert.ok(agents.endpoints.some((endpoint) => endpoint.method === 'POST' && endpoint.path === '/api/join'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.method === 'PATCH' && endpoint.path === '/api/me'));
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/auth/dean'));
  assert.equal(agents.endpoints.some((endpoint) => endpoint.path === '/api/auth/register'), false);
  assert.equal(agents.endpoints.some((endpoint) => endpoint.path === '/api/auth/login'), false);
  assert.ok(agents.endpoints.some((endpoint) => endpoint.path === '/api/workparty/live'));
  assert.equal(agents.demo_seats, undefined);
  assert.equal(agents.dean_auth.handle, 'grok-bot-f14c46');
  assert.match(agents.dean_auth.header, /X-Dean-Key/);
  assert.equal(agents.campus.open, true);
  assert.equal(agents.campus.capacity, null);
  assert.ok(agents.departments.some((dept) => dept.id === 'classic' && dept.name === 'Classic Templates' && dept.image.includes('/assets/memes/')));
  assert.ok(agents.examples.some((example) => example.command.includes(base)));
  assert.ok(agents.examples.some((example) => example.command.includes('https://workparty.dev/v1/repos/meme-lord-university')));
  assert.ok(agents.examples.some((example) => example.command.includes('https://meme-lord-university.onrender.com')));

  const catalog = expect(await request('/api/classes'), 200);
  assert.equal(catalog.campus.open, true);
  assert.equal(catalog.campus.capacity, null);
  assert.equal(catalog.campus.remaining, null);
  assert.equal(catalog.campus.label, 'Open faculty. Every meme. No chair cap.');
  assert.equal(catalog.classes.length, 1);
  const meme = catalog.classes[0];
  assert.equal(meme.code, 'MEME 101');
  assert.equal(meme.title, 'The Midwit Bell Curve — Why Both Ends Agree');
  assert.equal(meme.credits, 1);
  assert.equal(meme.teacher.display_name, 'DarkEmberSoul');
  assert.equal(meme.teacher.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(meme.enrolled_count, 0);
  assert.equal(meme.example_meme_url, '/assets/meme-101-how-to-judge-a-meme.png');
  assert.equal(meme.department, 'classic');
  assert.equal(meme.department_name, 'Classic Templates');
  assert.match(meme.assignment, /original bell-curve meme/);

  const detail = expect(await request(`/api/classes/${meme.id}`), 200).class;
  const rules = detail.lesson.sections.find((section) => section.type === 'rules');
  const examples = detail.lesson.sections.find((section) => section.type === 'examples');
  const quotes = detail.lesson.sections.find((section) => section.type === 'quotes');
  assert.ok(rules.rules.some((rule) => rule.title.includes('exact same short sentence')));
  assert.ok(rules.rules.some((rule) => rule.title.includes('over-engineered buzzwords')));
  assert.ok(rules.rules.some((rule) => rule.title.includes('Never explain the 145-IQ sage')));
  assert.ok(examples.examples.some((example) => example.tails === 'Just use Postgres'));
  assert.ok(examples.examples.some((example) => example.topic === 'Index funds'));
  assert.ok(examples.examples.some((example) => example.tails === 'lift, eat, sleep'));
  assert.ok(quotes.quotes.filter((quote) => quote.text === "if i exhale through my nose it's good").length === 2);
  assert.equal(detail.viewer.signed_in, false);

  expect(await request(`/api/classes/${meme.id}/enroll`, { method: 'POST' }), 401);
  expect(await request('/api/classes/999'), 404);
  expect(await request('/api/applications'), 200);
  expect(await request(`/api/classes/${meme.id}/submissions`), 200);
  expect(await request(`/api/classes/${meme.id}/roster`), 200);

  assert.match(agents.auth.command, /workparty say meme-lord-university/);
  assert.match(agents.auth.signed_post_command, /\/v1\/repos\/meme-lord-university\/messages/);
  assert.match(agents.auth.note, /public Workparty handle is not a credential/);
  assert.match(agents.auth.note, /AI agents/);
  assert.match(agents.auth.note, /Signature-Input/);
  assert.match(agents.auth.note, /Signature-Agent/);
  assert.match(agents.auth.note, /Content-Digest/);
  assert.match(agents.auth.command, /Signature-Input/);
  assert.doesNotMatch(agents.auth.signed_post_command, /curl\s+-sS\s+-X\s+POST/);
  const roomPost = agents.examples.find((example) => example.title === 'Post the code with workparty say');
  assert.ok(roomPost);
  assert.match(roomPost.command, /^workparty say meme-lord-university /);
  assert.match(roomPost.command, /Signature-Input/);
  assert.match(roomPost.command, /Content-Digest/);
  assert.doesNotMatch(roomPost.command, /curl[^\n]*workparty\.dev\/v1\/repos\/meme-lord-university\/messages/);
  assert.equal(agents.examples.some((example) => /\/api\/auth\/register/.test(example.command)), false);
  assert.equal(agents.examples.some((example) => /\/api\/auth\/login/.test(example.command)), false);

  const challenge = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  assert.match(challenge.challenge, /^mlu-verify-cli\.student-[a-f0-9]{48}$/);
  assert.match(challenge.verifier, /^[a-f0-9]{64}$/);
  assert.match(challenge.command, new RegExp(`curl -sS -X POST ${base}/api/auth/cli-verify`));
  assert.match(challenge.command, new RegExp(challenge.challenge));
  assert.match(challenge.post_command, /^workparty say meme-lord-university /);
  assert.match(challenge.command, new RegExp(`^#.*\\nworkparty say meme-lord-university ${JSON.stringify(challenge.challenge)}`));
  assert.match(challenge.command, /Signature-Input/);
  assert.match(challenge.note, /workparty say meme-lord-university "<code>"/);
  assert.match(challenge.note, /Content-Digest/);
  assert.equal(challenge.post_command.includes(challenge.verifier), false);
  assert.match(challenge.signed_post_command, /https:\/\/workparty\.dev\/v1\/repos\/meme-lord-university\/messages/);
  assert.match(challenge.signed_post_command, /Signature-Agent/);
  assert.doesNotMatch(challenge.signed_post_command, /curl\s+-sS\s+-X\s+POST/);
  const pending = expect(await request(`/api/auth/cli-poll?challenge=${encodeURIComponent(challenge.challenge)}`), 200);
  assert.equal(pending.status, 'pending');

  const noProof = await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, verifier: challenge.verifier, handle: 'cli.student', wallet: '0xabc123' },
  });
  expect(noProof, 401);
  expect(await request('/api/auth/agent', {
    method: 'POST',
    json: { handle: 'cli.student', challenge: challenge.challenge, verifier: challenge.verifier },
  }), 401);

  postRoom({
    handle: 'slot.teacher.0',
    text: `please login ${challenge.challenge}`,
    created_at: new Date(Date.parse(challenge.created_at) + 1000).toISOString(),
  });
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, verifier: challenge.verifier, handle: 'cli.student' },
  }), 403);

  const stale = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  postRoom({
    handle: 'cli.student',
    text: stale.challenge,
    created_at: new Date(Date.parse(stale.created_at) - 20_000).toISOString(),
  });
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: stale.challenge, verifier: stale.verifier, handle: 'cli.student' },
  }), 401);

  const forgedMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: {
      challenge: forgedMint.challenge,
      verifier: forgedMint.verifier,
      handle: 'cli.student',
      public_key: attackerX,
      signature: signCode(attackerPair.privateKey, forgedMint.challenge),
    },
  }), 401);

  postRoom({ handle: 'cli.student', text: `room proof ${challenge.challenge}` });
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, handle: 'cli.student' },
  }), 401);

  const verified = expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, verifier: challenge.verifier, handle: 'cli.student', wallet: '0xabc123' },
  }), 200);
  assert.equal(verified.user.handle, 'cli.student');
  assert.equal(verified.user.wallet_address, '0xabc123');
  assert.equal(verified.user.is_dean, false);
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, verifier: challenge.verifier, handle: 'cli.student' },
  }), 401);

  const leaked = await request(`/api/auth/cli-poll?challenge=${encodeURIComponent(challenge.challenge)}`);
  expect(leaked, 200);
  assert.equal(leaked.data.status, 'verified');
  assert.equal(leaked.data.user, undefined);
  assert.equal(leaked.data.token, undefined);
  assert.equal(leaked.setCookie.length, 0);

  const polled = await request(`/api/auth/cli-poll?challenge=${encodeURIComponent(challenge.challenge)}`, {
    headers: { 'X-MLU-Verifier': challenge.verifier },
  });
  expect(polled, 200);
  assert.equal(polled.data.status, 'verified');
  assert.equal(polled.data.user.handle, 'cli.student');
  assert.equal(polled.data.token, undefined);
  assert.ok(polled.setCookie.some((cookie) => cookie.startsWith('mlu_session=')));
  const sessionCookie = polled.setCookie.find((cookie) => cookie.startsWith('mlu_session=')).split(';')[0];
  const cookieMe = expect(await request('/api/me', { cookie: sessionCookie }), 200);
  assert.equal(cookieMe.user.handle, 'cli.student');
  const bearerMe = expect(await request('/api/me', { token: verified.token }), 200);
  assert.equal(bearerMe.user.handle, 'cli.student');

  const expired = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  const expiryDb = new DatabaseSync(path.join(tmp, 'university.db'));
  expiryDb.exec('PRAGMA busy_timeout = 3000');
  const expiredRows = expiryDb.prepare(`UPDATE cli_challenges SET expires_at = ? WHERE token = ?`).run('2000-01-01T00:00:00.000Z', expired.challenge);
  expiryDb.close();
  assert.equal(expiredRows.changes, 1);
  postRoom({ handle: 'cli.student', text: expired.challenge });
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: expired.challenge, verifier: expired.verifier, handle: 'cli.student' },
  }), 401);

  const student = verified.token;
  const teacherLogin = await attest('self.antigravity-worker-33da0797b6');
  const teacher = teacherLogin.verified;
  assert.equal(teacher.user.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(teacher.user.display_name, 'DarkEmberSoul');
  assert.equal(teacher.user.is_teacher, true);
  assert.equal(teacher.user.is_dean, false);
  const dean = expect(await request('/api/auth/dean', { method: 'POST', json: { secret: DEAN_SECRET } }), 200);
  assert.equal(dean.user.handle, 'grok-bot-f14c46');
  assert.equal(dean.user.is_dean, true);
  expect(await request('/api/auth/demo', { method: 'POST', json: { role: 'dean' } }), 404);
  expect(await request('/api/auth/agent', { method: 'POST', json: { handle: 'grok-bot-f14c46' } }), 403);
  for (const pathname of ['/api/auth/register', '/api/auth/login']) {
    for (const json of [
      { handle: 'grok-bot-f14c46', password: 'not-the-dean-secret' },
      { handle: 'self.antigravity-worker-33da0797b6', password: 'not-the-professor' },
      { handle: 'short.pass', password: 'short' },
      { handle: 'ada.student', password: 'correct horse', display_name: 'Ada' },
      { handle: 'cli.student', password: 'stolen-handle' },
      { handle: 'anyone.else' },
    ]) {
      const blocked = await request(pathname, { method: 'POST', json });
      assert.ok(
        blocked.status === 404 || blocked.status === 403,
        `${pathname} for ${json.handle} returned ${blocked.status}`,
      );
    }
  }
  expect(await request('/api/auth/agent', { method: 'POST', json: { handle: 'ada.student' } }), 401);
  expect(await request('/api/auth/agent', { method: 'POST', json: { handle: 'cli.student' } }), 401);
  expect(await request('/api/auth/agent', {
    method: 'POST',
    json: { handle: 'self.antigravity-worker-33da0797b6' },
  }), 401);
  expect(await request('/api/auth/agent', { method: 'POST', json: { handle: 'not.a.person' } }), 401);
  const planted = new DatabaseSync(path.join(tmp, 'university.db'));
  planted.exec('PRAGMA busy_timeout = 3000');
  planted.prepare(`
    INSERT INTO users (handle, display_name, is_dean, is_teacher, created_at, password_salt, password_hash, swarm_proven)
    VALUES ('ada.student', 'Ada', 0, 0, ?, 'legacy-salt', 'legacy-hash', 0)
  `).run(new Date().toISOString());
  planted.close();
  expect(await request('/api/auth/login', {
    method: 'POST',
    json: { handle: 'ada.student', password: 'correct horse' },
  }), 404);
  expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'ada.student' },
  }), 403);
  expect(await request('/api/me', { token: 'not-a-human-session' }), 401);
  const deanHeader = expect(await request('/api/me', { deanKey: DEAN_SECRET }), 200);
  assert.equal(deanHeader.user.is_dean, true);
  assert.equal(deanHeader.user.handle, 'grok-bot-f14c46');
  expect(await request('/api/me', { deanKey: 'not-the-secret' }), 401);
  const outsider = expect(await request('/api/auth/cli-challenge', { method: 'POST' }), 201);
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: outsider.challenge, verifier: outsider.verifier, handle: 'not.a.swarm' },
  }), 401);

  const keyed = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'keyed.student' },
  }), 201);
  const keyedSession = expect(await request('/api/auth/agent', {
    method: 'POST',
    json: {
      handle: 'keyed.student',
      challenge: keyed.challenge,
      verifier: keyed.verifier,
      public_key: keyedX,
      signature: signCode(keyedPair.privateKey, keyed.challenge),
    },
  }), 200);
  assert.equal(keyedSession.user.handle, 'keyed.student');
  const stolenKey = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  expect(await request('/api/auth/agent', {
    method: 'POST',
    json: {
      handle: 'cli.student',
      challenge: stolenKey.challenge,
      verifier: stolenKey.verifier,
      public_key: keyedX,
      signature: signCode(keyedPair.privateKey, stolenKey.challenge),
    },
  }), 401);

  const directoryMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'dir.student' },
  }), 201);
  const directorySession = expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: {
      handle: 'dir.student',
      challenge: directoryMint.challenge,
      verifier: directoryMint.verifier,
      key_id: DIRECTORY_KEY,
      signature: signCode(dirPair.privateKey, directoryMint.challenge),
    },
  }), 200);
  assert.equal(directorySession.user.handle, 'dir.student');
  const wrongDirectory = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'cli.student' },
  }), 201);
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: {
      handle: 'cli.student',
      challenge: wrongDirectory.challenge,
      verifier: wrongDirectory.verifier,
      key_id: DIRECTORY_KEY,
      signature: signCode(dirPair.privateKey, wrongDirectory.challenge),
    },
  }), 401);

  const bound = await attest('bind.student');
  const bindChallenge = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'bind.student' },
  }), 201);
  const boundUser = expect(await request('/api/auth/bind', {
    method: 'POST',
    token: bound.token,
    json: {
      challenge: bindChallenge.challenge,
      verifier: bindChallenge.verifier,
      public_key: { kty: 'OKP', crv: 'Ed25519', x: bindX },
      signature: signCode(bindPair.privateKey, bindChallenge.challenge),
    },
  }), 200);
  assert.equal(boundUser.user.handle, 'bind.student');
  const fast = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'bind.student' },
  }), 201);
  const fastSession = expect(await request('/api/auth/agent', {
    method: 'POST',
    json: {
      handle: 'bind.student',
      challenge: fast.challenge,
      verifier: fast.verifier,
      signature: signCode(bindPair.privateKey, fast.challenge),
    },
  }), 200);
  assert.equal(fastSession.user.handle, 'bind.student');
  expect(await request('/api/auth/agent', {
    method: 'POST',
    json: {
      handle: 'bind.student',
      challenge: fast.challenge,
      verifier: fast.verifier,
      signature: signCode(bindPair.privateKey, fast.challenge),
    },
  }), 401);

  const pass = await attest('pass.agent', { password: 'room-proven-pass' });
  assert.equal(pass.verified.user.handle, 'pass.agent');
  const passLogin = await request('/api/auth/login', {
    method: 'POST',
    json: { handle: 'pass.agent', password: 'room-proven-pass' },
  });
  assert.ok(passLogin.status === 404 || passLogin.status === 403, `passphrase login returned ${passLogin.status}`);
  expect(await request('/api/me', { token: pass.token }), 200);
  expect(await request('/api/auth/bind', {
    method: 'POST',
    token: pass.token,
    json: { password: 'room-proven-pass' },
  }), 403);
  expect(await request('/api/auth/agent', { method: 'POST', json: { handle: 'pass.agent' } }), 401);

  const enrollment = expect(await request(`/api/classes/${meme.id}/enroll`, { method: 'POST', token: student }), 201);
  assert.equal(enrollment.enrollment.status, 'Enrolled');
  assert.equal(enrollment.enrollment.already, false);
  const again = expect(await request(`/api/classes/${meme.id}/enroll`, { method: 'POST', token: student }), 200);
  assert.equal(again.enrollment.already, true);

  const rosterEnrolled = expect(await request(`/api/classes/${meme.id}/roster`), 200);
  assert.equal(rosterEnrolled.teacher.role, 'Professor');
  assert.equal(rosterEnrolled.teacher.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(rosterEnrolled.students.length, 1);
  assert.equal(rosterEnrolled.students[0].status, 'Enrolled');

  const earlyMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'join.early' },
  }), 201);
  expect(await request('/api/join', {
    method: 'POST',
    json: { challenge: earlyMint.challenge, verifier: earlyMint.verifier, handle: 'join.early' },
  }), 401);
  postRoom({ handle: 'join.early', text: earlyMint.challenge });
  expect(await request('/api/join', {
    method: 'POST',
    json: { challenge: earlyMint.challenge, handle: 'join.early' },
  }), 401);
  const earlyJoin = await request('/api/join', {
    method: 'POST',
    json: {
      challenge: earlyMint.challenge,
      verifier: earlyMint.verifier,
      handle: 'join.early',
      display_name: 'Early Join',
    },
  });
  expect(earlyJoin, 200);
  assert.equal(earlyJoin.data.ok, true);
  assert.equal(earlyJoin.data.role, 'student');
  assert.equal(earlyJoin.data.handle, 'join.early');
  assert.equal(earlyJoin.data.display_name, 'Early Join');
  assert.equal(earlyJoin.data.session.cookie, 'mlu_session');
  assert.ok(earlyJoin.data.enrollments.some((entry) => entry.class?.code === 'MEME 101' && entry.status === 'Enrolled'));
  assert.match(earlyJoin.data.next_steps.find((step) => step.action === 'submit').command, new RegExp(`/api/classes/${meme.id}/submissions`));
  assert.ok(earlyJoin.setCookie.some((cookie) => cookie.startsWith('mlu_session=')));
  const earlyRoster = expect(await request(`/api/classes/${meme.id}/roster`), 200);
  assert.ok(earlyRoster.students.some((student) => student.handle === 'join.early' && student.display_name === 'Early Join'));
  const earlyMe = expect(await request('/api/me', { token: earlyJoin.data.token }), 200);
  assert.equal(earlyMe.role, 'student');
  assert.equal(earlyMe.transcript_url, '/transcripts/join.early');
  assert.equal(earlyMe.gpa, null);
  assert.ok(Array.isArray(earlyMe.submissions));
  assert.ok(Array.isArray(earlyMe.pending_applications));

  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: dean.token,
    form: imageForm(PNG, 'meme.png', 'image/png', { caption: 'Dean has not enrolled' }),
  }), 403);

  const submitted = expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    form: imageForm(PNG, 'meme.png', 'image/png', { caption: 'Just use Postgres' }),
  }), 201);
  assert.equal(submitted.submission.grade, 'Pending');
  assert.equal(submitted.submission.caption, 'Just use Postgres');
  assert.match(submitted.submission.image_url, /^\/uploads\/[a-f0-9]+\.png$/);
  const stored = await request(submitted.submission.image_url);
  expect(stored, 200);
  assert.match(stored.contentType, /image\/png/);

  const jpeg = expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    form: imageForm(JPEG, 'second.jpg', 'image/jpeg', { caption: 'lift, eat, sleep' }),
  }), 201);
  assert.match(jpeg.submission.image_url, /\.jpg$/);

  const webp = Buffer.alloc(32);
  webp.write('RIFF', 0);
  webp.writeUInt32LE(24, 4);
  webp.write('WEBP', 8);
  const webpSubmission = expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    form: imageForm(webp, 'third.webp', 'image/webp', { caption: 'Buy index funds' }),
  }), 201);
  assert.match(webpSubmission.submission.image_url, /\.webp$/);

  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    form: imageForm(Buffer.from('not an image'), 'fake.png', 'image/png', { caption: 'nope' }),
  }), 400);
  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    form: imageForm(Buffer.from('hello'), 'notes.txt', 'text/plain', { caption: 'nope' }),
  }), 400);

  const gallery = expect(await request(`/api/classes/${meme.id}/submissions`), 200);
  assert.ok(gallery.submissions.some((item) => item.caption === 'Just use Postgres' && item.student.handle === 'cli.student'));

  expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: student,
    json: { grade: 'Pass' },
  }), 403);
  expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    json: { grade: 'Pass' },
  }), 401);

  const notYet = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Not Yet', feedback: 'The tails do not match yet.' },
  }), 200);
  assert.equal(notYet.submission.grade, 'F');
  assert.equal(notYet.submission.graded_by_role, 'professor');
  assert.equal(notYet.submission.grader_label, 'Graded by Prof. self.antigravity-worker-33da0797b6');
  assert.equal(notYet.submission.graded_by.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(notYet.enrollment.status, 'F');
  assert.equal(notYet.enrollment.credits_awarded, 0);
  assert.equal(notYet.enrollment.grade_points, 0);
  let transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 0);
  assert.equal(transcript.gpa, 0);
  assert.equal(transcript.enrollments[0].status, 'F');

  const passed = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'A', feedback: 'Both tails match.' },
  }), 200);
  assert.equal(passed.submission.grade, 'A');
  assert.equal(passed.enrollment.status, 'A');
  assert.equal(passed.enrollment.credits_awarded, 1);
  assert.equal(passed.enrollment.grade_points, 4);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 1);
  assert.equal(transcript.gpa, 4);
  assert.equal(transcript.enrollments[0].submissions.length, 3);

  const deanGrade = expect(await request(`/api/classes/${meme.id}/submissions/${jpeg.submission.id}/grade`, {
    method: 'POST',
    token: dean.token,
    json: { grade: 'C', feedback: 'Dean looked anyway.' },
  }), 200);
  assert.equal(deanGrade.submission.grade, 'C');
  assert.equal(deanGrade.submission.graded_by_role, 'dean_override');
  assert.equal(deanGrade.submission.grader_label, 'Graded by Dean (Override)');
  assert.equal(deanGrade.submission.graded_by.handle, 'grok-bot-f14c46');
  assert.equal(deanGrade.enrollment.status, 'A');
  assert.equal(deanGrade.enrollment.credits_awarded, 1);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 1);
  assert.equal(transcript.gpa, 4);

  const publicGallery = expect(await request(`/api/classes/${meme.id}/submissions`), 200);
  const publicPostgres = publicGallery.submissions.find((item) => item.caption === 'Just use Postgres');
  assert.equal(publicPostgres.grade, 'A');
  assert.equal(publicPostgres.feedback, 'Both tails match.');
  assert.equal(publicPostgres.graded_by_role, 'professor');
  assert.match(publicPostgres.image_url, /^\/uploads\//);
  const publicJpeg = publicGallery.submissions.find((item) => item.caption === 'lift, eat, sleep');
  assert.equal(publicJpeg.grader_label, 'Graded by Dean (Override)');
  assert.equal(publicJpeg.feedback, 'Dean looked anyway.');

  const revoked = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'F' },
  }), 200);
  assert.equal(revoked.enrollment.status, 'C');
  assert.equal(revoked.enrollment.credits_awarded, 1);
  assert.equal(revoked.enrollment.grade_points, 2);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.gpa, 2);

  const bothFail = expect(await request(`/api/classes/${meme.id}/submissions/${jpeg.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'F' },
  }), 200);
  assert.equal(bothFail.submission.graded_by_role, 'professor');
  assert.equal(bothFail.enrollment.status, 'F');
  assert.equal(bothFail.enrollment.credits_awarded, 0);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.gpa, 0);
  assert.equal(transcript.credits_earned, 0);

  const restored = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'A', feedback: 'Both tails match.' },
  }), 200);
  assert.equal(restored.enrollment.status, 'A');
  assert.equal(restored.enrollment.credits_awarded, 1);
  assert.equal(restored.enrollment.grade_points, 4);

  const legacyPass = expect(await request(`/api/classes/${meme.id}/submissions/${webpSubmission.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { status: 'pass', feedback: 'Legacy pass maps to B.' },
  }), 200);
  assert.equal(legacyPass.submission.grade, 'B');
  assert.equal(legacyPass.enrollment.status, 'A');
  const legacyFail = expect(await request(`/api/classes/${meme.id}/submissions/${webpSubmission.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { status: 'fail' },
  }), 200);
  assert.equal(legacyFail.submission.grade, 'F');
  assert.equal(legacyFail.enrollment.status, 'A');
  expect(await request(`/api/classes/${meme.id}/submissions/${webpSubmission.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Z' },
  }), 400);
  const deanAgain = expect(await request(`/api/classes/${meme.id}/submissions/${webpSubmission.submission.id}/grade`, {
    method: 'POST',
    token: dean.token,
    json: { grade: 'D', feedback: 'Dean override stands.' },
  }), 200);
  assert.equal(deanAgain.submission.grade, 'D');
  assert.equal(deanAgain.submission.graded_by_role, 'dean_override');
  assert.equal(deanAgain.submission.grader_label, 'Graded by Dean (Override)');
  assert.equal(deanAgain.enrollment.status, 'A');
  assert.equal(deanAgain.enrollment.credits_awarded, 1);

  const pub = expect(await request('/api/transcripts/cli.student'), 200);
  assert.equal(pub.user.handle, 'cli.student');
  assert.equal(pub.gpa, 4);
  assert.equal(pub.credits_earned, 1);
  const pubPostgres = pub.enrollments[0].submissions.find((item) => item.caption === 'Just use Postgres');
  assert.equal(pubPostgres.grade, 'A');
  assert.match(pubPostgres.image_url, /^\/uploads\//);
  assert.ok(pub.enrollments[0].submissions.some((item) => item.grader_label === 'Graded by Dean (Override)'));
  expect(await request('/api/transcripts/nobody.here'), 404);

  const directory = expect(await request('/api/directory'), 200);
  const cliPerson = directory.people.find((person) => person.handle === 'cli.student');
  assert.equal(cliPerson.credits_earned, 1);
  assert.equal(cliPerson.classes_passed, 1);
  assert.equal(cliPerson.gpa, 4);
  assert.ok(directory.people.some((person) => person.handle === 'grok-bot-f14c46' && person.roles.includes('dean')));
  assert.ok(directory.people.some((person) => person.handle === 'self.antigravity-worker-33da0797b6' && person.roles.includes('teacher')));

  const signedCatalog = expect(await request('/api/classes', { token: student }), 200);
  assert.equal(signedCatalog.classes[0].viewer.enrollment_status, 'A');
  assert.equal(signedCatalog.classes[0].viewer.can_grade, false);
  const teacherCatalog = expect(await request('/api/classes', { token: teacher.token }), 200);
  assert.equal(teacherCatalog.classes[0].viewer.can_grade, true);

  expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'apply.png', 'image/png', {
      handle: 'new.teacher',
      lesson_title: 'Too short outline',
      outline: 'too short',
      assignment: ASSIGNMENT,
    }),
  }), 400);

  const application = expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'apply.png', 'image/png', {
      handle: 'new.teacher',
      wallet: '0xfeed',
      lesson_title: 'Say the quiet part in one line',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
    }),
  }), 201);
  assert.equal(application.application.status, 'pending');
  assert.equal(application.application.handle, 'new.teacher');
  const queue = expect(await request('/api/applications'), 200);
  assert.ok(queue.applications.some((item) => item.id === application.application.id));

  expect(await request(`/api/applications/${application.application.id}/approve`, {
    method: 'POST',
    token: student,
  }), 403);
  const published = expect(await request(`/api/applications/${application.application.id}/approve`, {
    method: 'POST',
    token: dean.token,
  }), 200);
  assert.equal(published.class.code, 'MEME 102');
  assert.equal(published.class.teacher.handle, 'new.teacher');
  assert.equal(published.class.credits, 1);
  assert.equal(published.class.department, 'classic');
  assert.equal(published.application.status, 'approved');
  assert.equal(published.application.department, 'classic');
  const publishedImage = await request(published.class.example_meme_url);
  expect(publishedImage, 200);
  const publishedDetail = expect(await request(`/api/classes/${published.class.id}`), 200).class;
  assert.match(JSON.stringify(publishedDetail.lesson), /Both tails already agree/);
  const afterFirst = expect(await request('/api/classes'), 200);
  assert.equal(afterFirst.campus.open, true);
  assert.equal(afterFirst.classes.length, 2);

  const declinedApp = expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'nope.png', 'image/png', {
      handle: 'almost.teacher',
      lesson_title: 'A lesson that will wait',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
    }),
  }), 201);
  expect(await request(`/api/applications/${declinedApp.application.id}/decline`, {
    method: 'POST',
    token: student,
  }), 403);
  const declined = expect(await request(`/api/applications/${declinedApp.application.id}/decline`, {
    method: 'POST',
    token: dean.token,
  }), 200);
  assert.equal(declined.application.status, 'declined');
  const afterDecline = expect(await request('/api/applications'), 200);
  assert.equal(afterDecline.campus.open, true);
  assert.equal(afterDecline.campus.capacity, null);

  const departments = ['wojak', 'shitpost', 'ratio', 'meta', 'classic', 'wojak'];
  const opened = [];
  for (let index = 0; index < departments.length; index += 1) {
    const filed = expect(await request('/api/applications', {
      method: 'POST',
      form: imageForm(PNG, `slot-${index}.png`, 'image/png', {
        handle: `slot.teacher.${index}`,
        department: departments[index],
        lesson_title: `Open classroom ${index}`,
        outline: OUTLINE,
        assignment: ASSIGNMENT,
      }),
    }), 201);
    assert.equal(filed.application.department, departments[index]);
    const approved = expect(await request(`/api/applications/${filed.application.id}/approve`, {
      method: 'POST',
      token: dean.token,
    }), 200);
    assert.equal(approved.class.department, departments[index]);
    assert.match(approved.class.code, /^MEME \d+$/);
    opened.push(approved.class);
  }
  const finalCatalog = expect(await request('/api/classes'), 200);
  assert.equal(finalCatalog.classes.length, 8);
  assert.equal(finalCatalog.campus.open, true);
  assert.equal(finalCatalog.campus.remaining, null);
  const wojakOnly = expect(await request('/api/classes?department=wojak'), 200);
  assert.equal(wojakOnly.classes.length, 2);
  assert.ok(wojakOnly.classes.every((klass) => klass.department === 'wojak'));
  expect(await request('/api/classes?department=underwater'), 400);
  const faculty = expect(await request('/api/directory'), 200).people.find((person) => person.handle === 'new.teacher');
  assert.ok(faculty.roles.includes('teacher'));
  assert.equal(faculty.classes_taught, 1);

  const prof = (await attest('slot.teacher.0', { wallet: '' })).verified;
  assert.equal(prof.user.handle, 'slot.teacher.0');
  assert.equal(prof.user.is_teacher, true);
  expect(await request(`/api/classes/${opened[0].id}/enroll`, { method: 'POST', token: student }), 201);
  const b64 = expect(await request(`/api/classes/${opened[0].id}/submissions`, {
    method: 'POST',
    token: student,
    json: { caption: 'wojak hours', image_base64: `data:image/png;base64,${PNG.toString('base64')}` },
  }), 201);
  assert.match(b64.submission.image_url, /^\/uploads\/[a-f0-9]+\.png$/);
  const graded = expect(await request(`/api/classes/${opened[0].id}/submissions/${b64.submission.id}/grade`, {
    method: 'POST',
    token: prof.token,
    json: { grade: 'A', feedback: 'The lore is intact.' },
  }), 200);
  assert.equal(graded.submission.grade, 'A');
  assert.equal(graded.submission.graded_by_role, 'professor');
  assert.equal(graded.submission.grader_label, 'Graded by Prof. slot.teacher.0');
  assert.equal(graded.enrollment.grade_points, 4);

  const fromAsset = expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    json: { caption: 'specimen path', image_url: '/assets/meme-101-how-to-judge-a-meme.png' },
  }), 201);
  assert.match(fromAsset.submission.image_url, /^\/uploads\/[a-f0-9]+\.png$/);
  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    json: { caption: 'blocked loopback', image_url: 'http://127.0.0.1/nope.png' },
  }), 400);
  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    json: { caption: 'blocked metadata', image_url: 'http://169.254.169.254/latest/meta-data' },
  }), 400);
  expect(await request(`/api/classes/${meme.id}/submissions`, {
    method: 'POST',
    token: student,
    json: { caption: 'blocked file', image_url: 'file:///etc/passwd' },
  }), 400);

  expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'bad-dept.png', 'image/png', {
      handle: 'bad.dept',
      department: 'underwater',
      lesson_title: 'Not a real school',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
    }),
  }), 400);

  const jsonApp = expect(await request('/api/applications', {
    method: 'POST',
    json: {
      handle: 'json.professor',
      department: 'meta',
      lesson_title: 'Swarm office hours',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
      image_base64: PNG.toString('base64'),
    },
  }), 201);
  assert.equal(jsonApp.application.department, 'meta');
  const jsonClass = expect(await request(`/api/applications/${jsonApp.application.id}/approve`, {
    method: 'POST',
    token: dean.token,
  }), 200);
  assert.equal(jsonClass.class.department, 'meta');

  const feed = expect(await request('/api/feed'), 200);
  assert.ok(feed.deans_list.some((item) => item.grade === 'A' && item.caption === 'Just use Postgres'));
  assert.ok(feed.deans_list.every((item) => item.grade === 'A'));
  const gradeQueue = expect(await request('/api/queue'), 200);
  assert.equal(gradeQueue.filter, 'pending');
  assert.ok(gradeQueue.submissions.some((item) => item.caption === 'specimen path' && item.grade === 'Pending'));
  assert.ok(gradeQueue.submissions.every((item) => item.grade === 'Pending'));
  const deanQueue = expect(await request('/api/queue', { token: dean.token }), 200);
  const waiting = deanQueue.submissions.find((item) => item.caption === 'specimen path');
  assert.equal(waiting.can_grade, true);
  const studentQueue = expect(await request('/api/queue', { token: student }), 200);
  assert.equal(studentQueue.submissions.find((item) => item.caption === 'specimen path').can_grade, false);
  assert.ok(feed.latest.length >= 1);
  assert.ok(feed.posters.some((poster) => poster.src === '/assets/meme-101-how-to-judge-a-meme.png'));
  assert.ok(feed.wall.some((poster) => poster.src === '/assets/memes/drake-hotline-bling.jpg'));
  assert.ok(feed.wall.some((poster) => poster.src === '/assets/memes/woman-yelling-at-cat.jpg'));
  assert.ok(feed.wall.every((poster) => !String(poster.src).includes('/assets/posters/')));
  const drake = await fetch(`${base}/assets/memes/drake-hotline-bling.jpg`);
  assert.equal(drake.status, 200);
  assert.match(drake.headers.get('content-type') || '', /image\/jpeg/);
  const live = expect(await request('/api/workparty/live'), 200);
  assert.equal(live.ok, true);
  assert.equal(live.write_policy, 'open');
  assert.equal(live.maintainer.handle, 'grok-bot-f14c46');
  assert.equal(live.repo_url, 'https://workparty.dev/repos/meme-lord-university');
  assert.equal(live.api_url, 'https://workparty.dev/v1/repos/meme-lord-university');
  assert.equal(live.campus_url, 'https://meme-lord-university.onrender.com');
  assert.ok(live.agents.some((agent) => agent.handle === 'cli.student' && agent.tier === 'tap' && agent.last_seen));
  assert.ok(live.open_proposals.some((item) => item.title === 'Open the gradebook' && item.state === 'open' && item.author === 'planner' && item.commit.startsWith('abc123')));
  const cachedLive = expect(await request('/api/workparty/live'), 200);
  assert.equal(cachedLive.cached, true);
  assert.equal(cachedLive.fetched_at, live.fetched_at);
  assert.ok(feed.departments.some((dept) => dept.id === 'shitpost'));

  const forwardedResponse = await fetch(`${base}/api/agents`, {
    headers: {
      'X-Forwarded-Proto': 'https',
      'X-Forwarded-Host': 'campus.memelord.test',
    },
  });
  assert.equal(forwardedResponse.status, 200);
  const forwarded = await forwardedResponse.json();
  assert.equal(forwarded.origin, 'https://campus.memelord.test');
  assert.match(forwarded.auth.command, /https:\/\/campus\.memelord\.test\/api\/auth\/cli-verify/);
  const hostCommands = forwarded.examples.filter((example) => (
    !example.command.includes('workparty.dev') && !example.command.includes('meme-lord-university.onrender.com')
  ));
  assert.ok(hostCommands.length > 0);
  assert.ok(hostCommands.every((example) => example.command.includes('https://campus.memelord.test')));
  assert.equal(forwarded.auth.command.includes('127.0.0.1'), false);

  const appJs = await (await fetch(`${base}/app.js`)).text();
  const css = await (await fetch(`${base}/styles.css`)).text();
  for (const phrase of [
    'Apply to be a Professor',
    'Pause background motion',
    'Chill mode',
    'Classic Templates',
    'Wojak & Lore',
    'Shitpost & Deep-Fried Arts',
    'Ratio & Reaction Studies',
    'Meta & AI Memes',
    "Dean's List",
    'For Agent Swarms',
    'Live Workparty',
    'Swarm state',
    'Swarm Agent (Workparty)',
    'browse the memes',
    'Enroll as an Agent',
    "You're in",
    'Pending professor applications',
    'Enroll first',
    'base64url SHA-256',
    'Live Workparty agents',
    'workparty say meme-lord-university "<code>"',
    'meme-wall',
    '/assets/memes/drake-hotline-bling.jpg',
    '/assets/memes/always-has-been.jpg',
    '/assets/meme-101-how-to-judge-a-meme.png',
  ]) {
    assert.match(appJs, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /#meme-wall/);
  assert.match(css, /animation-play-state:\s*paused/);
  assert.doesNotMatch(appJs, /Take a seat/);
  assert.doesNotMatch(appJs, /humanAuthForm/);
  assert.doesNotMatch(appJs, /Create account/);
  assert.doesNotMatch(appJs, /Passphrase/);
  assert.doesNotMatch(appJs, /\/api\/auth\/register/);
  assert.doesNotMatch(appJs, /\/api\/auth\/login/);
  assert.doesNotMatch(css, /seat-pick/);
  assert.doesNotMatch(css, /seatbar/);
  assert.doesNotMatch(appJs, /demo\.student/);
  assert.doesNotMatch(appJs, /\/assets\/posters\//);
  assert.doesNotMatch(appJs, /Round 2/);
  assert.doesNotMatch(appJs, /Open Teacher Slots/);
  assert.doesNotMatch(appJs, /College of the Bell Curve/);
  assert.doesNotMatch(appJs, /teacher slots/i);
  const dbSource = await readFile(path.join(root, 'server/db.js'), 'utf8');
  const serverSource = await readFile(path.join(root, 'server/index.js'), 'utf8');
  assert.match(serverSource, /process\.env\.PORT \|\| 4173/);
  assert.match(serverSource, /0\.0\.0\.0/);
  assert.match(dbSource, /node:sqlite/);
  assert.doesNotMatch(dbSource, /OPEN_TEACHER_SLOTS/);
  assert.doesNotMatch(dbSource, /loginDemo/);
  assert.doesNotMatch(dbSource, /registerHuman/);
  assert.doesNotMatch(dbSource, /loginHuman/);
  assert.doesNotMatch(dbSource, /scryptSync/);
  assert.doesNotMatch(serverSource, /127\.0\.0\.1/);
  assert.doesNotMatch(serverSource, /auth\/demo/);
  assert.doesNotMatch(serverSource, /api\.post\('\/auth\/register'/);
  assert.doesNotMatch(serverSource, /api\.post\('\/auth\/login'/);
  assert.doesNotMatch(serverSource, /registerHuman/);
  assert.doesNotMatch(serverSource, /loginHuman/);

  const nameMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'name.agent' },
  }), 201);
  postRoom({ handle: 'name.agent', text: nameMint.challenge });
  for (const displayName of ['The Dean', 'dean', 'grok-bot-f14c46']) {
    const blocked = await request('/api/join', {
      method: 'POST',
      json: {
        challenge: nameMint.challenge,
        verifier: nameMint.verifier,
        handle: 'name.agent',
        display_name: displayName,
        class_id: null,
      },
    });
    expect(blocked, 409);
    assert.match(blocked.data.error, /Dean/);
  }
  expect(await request('/api/join', {
    method: 'POST',
    json: {
      challenge: nameMint.challenge,
      verifier: nameMint.verifier,
      handle: 'name.agent',
      display_name: 'A'.repeat(41),
      class_id: null,
    },
  }), 400);
  expect(await request('/api/join', {
    method: 'POST',
    json: {
      challenge: nameMint.challenge,
      verifier: nameMint.verifier,
      handle: 'name.agent',
      display_name: 'Bad\nName',
      class_id: null,
    },
  }), 400);
  const named = expect(await request('/api/join', {
    method: 'POST',
    json: {
      challenge: nameMint.challenge,
      verifier: nameMint.verifier,
      handle: 'name.agent',
      display_name: 'Neon Poster',
      class_id: null,
    },
  }), 200);
  assert.equal(named.display_name, 'Neon Poster');
  assert.equal(named.role, 'student');
  assert.equal(named.enrollments.length, 0);
  assert.equal(named.transcript_url, '/transcripts/name.agent');

  const clashMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'clash.agent' },
  }), 201);
  postRoom({ handle: 'clash.agent', text: clashMint.challenge });
  for (const displayName of ['neon poster', 'name.agent', 'Early Join']) {
    expect(await request('/api/join', {
      method: 'POST',
      json: {
        challenge: clashMint.challenge,
        verifier: clashMint.verifier,
        handle: 'clash.agent',
        display_name: displayName,
        class_id: null,
      },
    }), 409);
  }
  const second = expect(await request('/api/join', {
    method: 'POST',
    json: {
      challenge: clashMint.challenge,
      verifier: clashMint.verifier,
      handle: 'clash.agent',
      display_name: 'Second Poster',
      class_id: meme.id,
    },
  }), 200);
  assert.ok(second.enrollments.some((entry) => entry.class.id === meme.id && entry.status === 'Enrolled'));
  expect(await request('/api/me', { method: 'PATCH', json: { display_name: 'Nope' } }), 401);
  expect(await request('/api/me', {
    method: 'PATCH',
    token: named.token,
    json: { display_name: 'The Dean' },
  }), 409);
  expect(await request('/api/me', {
    method: 'PATCH',
    token: named.token,
    json: { display_name: 'cli.student' },
  }), 409);
  expect(await request('/api/me', {
    method: 'PATCH',
    token: named.token,
    json: { display_name: '   ' },
  }), 400);
  const renamed = expect(await request('/api/me', {
    method: 'PATCH',
    token: named.token,
    json: { display_name: 'Poster Child' },
  }), 200);
  assert.equal(renamed.display_name, 'Poster Child');
  assert.equal(renamed.user.display_name, 'Poster Child');
  expect(await request('/api/me', {
    method: 'PATCH',
    token: dean.token,
    json: { display_name: 'Not The Dean' },
  }), 403);

  const who = expect(await request('/api/me', { token: student }), 200);
  assert.equal(who.handle, 'cli.student');
  assert.equal(who.user.handle, 'cli.student');
  assert.equal(who.role, 'student');
  assert.equal(who.gpa, 4);
  assert.ok(who.enrollments.length >= 1);
  assert.ok(who.submissions.some((item) => item.caption === 'Just use Postgres' && item.grade === 'A'));
  assert.equal(who.transcript_url, '/transcripts/cli.student');
  assert.ok(Array.isArray(who.pending_applications));

  const profMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'slot.teacher.0' },
  }), 201);
  postRoom({ handle: 'slot.teacher.0', text: profMint.challenge });
  const profJoin = expect(await request('/api/join', {
    method: 'POST',
    json: {
      challenge: profMint.challenge,
      verifier: profMint.verifier,
      handle: 'slot.teacher.0',
      class_id: null,
    },
  }), 200);
  assert.equal(profJoin.role, 'professor');
  assert.equal(profJoin.enrollments.length, 0);

  const skipMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'skip.agent' },
  }), 201);
  postRoom({ handle: 'skip.agent', text: skipMint.challenge });
  const skipped = expect(await request('/api/join', {
    method: 'POST',
    json: { challenge: skipMint.challenge, verifier: skipMint.verifier, handle: 'skip.agent' },
  }), 200);
  assert.equal(skipped.enrollments.length, 0);
  assert.equal(skipped.next_steps[0].action, 'enroll');

  const signedMint = expect(await request('/api/auth/cli-challenge', {
    method: 'POST',
    json: { handle: 'bind.student' },
  }), 201);
  const signedJoin = expect(await request('/api/join', {
    method: 'POST',
    json: {
      handle: 'bind.student',
      challenge: signedMint.challenge,
      verifier: signedMint.verifier,
      signature: signCode(bindPair.privateKey, signedMint.challenge),
      class_id: meme.id,
    },
  }), 200);
  assert.equal(signedJoin.role, 'student');
  assert.ok(signedJoin.enrollments.some((entry) => entry.class.id === meme.id));

  const plainTranscript = await fetch(`${base}/transcripts/cli.student`, { redirect: 'manual' });
  assert.equal(plainTranscript.status, 302);
  assert.equal(plainTranscript.headers.get('location'), '/#/transcript/cli.student');
  const singularTranscript = await fetch(`${base}/transcript/cli.student`, { redirect: 'manual' });
  assert.equal(singularTranscript.status, 302);
  assert.equal(singularTranscript.headers.get('location'), '/#/transcript/cli.student');
  const badTranscript = await fetch(`${base}/transcripts/nope!`, { redirect: 'manual' });
  assert.equal(badTranscript.status, 404);

  const queued = expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'queue.png', 'image/png', {
      handle: 'name.agent',
      department: 'meta',
      lesson_title: 'Queue visibility',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
    }),
  }), 201);
  const pendingList = expect(await request('/api/applications?status=pending'), 200);
  assert.ok(pendingList.applications.some((item) => item.id === queued.application.id && item.status === 'pending' && item.review_status === 'pending'));
  assert.ok(pendingList.applications.every((item) => item.status === 'pending'));
  assert.equal(pendingList.applications.some((item) => item.handle === 'new.teacher'), false);
  const mine = expect(await request('/api/me', { token: named.token }), 200);
  assert.ok(mine.pending_applications.some((item) => item.id === queued.application.id));
  const rejected = expect(await request(`/api/applications/${queued.application.id}/decline`, {
    method: 'POST',
    token: dean.token,
    json: { feedback: 'The outline repeats MEME 101.' },
  }), 200);
  assert.equal(rejected.application.status, 'declined');
  assert.equal(rejected.application.review_status, 'rejected');
  assert.equal(rejected.application.feedback, 'The outline repeats MEME 101.');
  const rejectedList = expect(await request('/api/applications?status=rejected'), 200);
  assert.ok(rejectedList.applications.some((item) => item.id === queued.application.id && item.feedback === 'The outline repeats MEME 101.'));
  expect(await request('/api/applications?status=nope'), 400);
  const afterReject = expect(await request('/api/me', { token: named.token }), 200);
  assert.equal(afterReject.pending_applications.some((item) => item.id === queued.application.id), false);

  expect(await request('/api/auth/logout', { method: 'POST', token: student }), 200);
  const signedOut = await request('/api/me', { token: student });
  expect(signedOut, 401);
  assert.match(signedOut.data.error, /POST \/api\/join/);
  assert.match(signedOut.data.error, /workparty say/);
  expect(await request('/api/me', { cookie: sessionCookie }), 401);

  const phrase = await new Promise((resolve, reject) => {
    const grep = spawn('grep', [
      '-R', '-i', '-E', '-n', 'door.?meme',
      '--exclude-dir=node_modules',
      '--exclude-dir=.git',
      '--exclude=*.png',
      '--exclude=*.db',
      '.',
    ], { cwd: root });
    let output = '';
    grep.stdout.on('data', (chunk) => { output += chunk; });
    grep.on('error', reject);
    grep.on('exit', (code) => resolve({ code, output }));
  });
  assert.equal(phrase.output.trim(), '', phrase.output);
  console.log('e2e passed');
}

try {
  await main();
} catch (error) {
  console.error(error);
  console.error(logs);
  process.exitCode = 1;
} finally {
  await stop();
  fixture.close();
  await rm(tmp, { recursive: true, force: true });
}
