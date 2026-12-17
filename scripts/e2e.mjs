import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tmp = await mkdtemp(path.join(os.tmpdir(), 'mlu-'));
const port = 18000 + Math.floor(Math.random() * 20000);
const base = `http://127.0.0.1:${port}`;
let logs = '';

const child = spawn(process.execPath, ['server/index.js'], {
  cwd: root,
  env: {
    ...process.env,
    PORT: String(port),
    HOST: '127.0.0.1',
    DB_PATH: path.join(tmp, 'university.db'),
    UPLOADS_DIR: path.join(tmp, 'uploads'),
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});

function waitForStart() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`server did not start\n${logs}`)), 15000);
    const onOut = (chunk) => {
      logs += chunk.toString();
      if (logs.includes('Meme Lord University http://')) {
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

async function request(pathname, { method = 'GET', token, cookie, json, form } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (cookie) headers.Cookie = cookie;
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

  const catalog = expect(await request('/api/classes'), 200);
  assert.equal(catalog.round.label, 'Round 2: 5 Open Teacher Slots');
  assert.equal(catalog.round.capacity, 5);
  assert.equal(catalog.round.remaining, 5);
  assert.equal(catalog.classes.length, 1);
  const meme = catalog.classes[0];
  assert.equal(meme.code, 'MEME 101');
  assert.equal(meme.title, 'The Midwit Bell Curve — Why Both Ends Agree');
  assert.equal(meme.credits, 1);
  assert.equal(meme.teacher.display_name, 'DarkEmberSoul');
  assert.equal(meme.teacher.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(meme.enrolled_count, 0);
  assert.equal(meme.example_meme_url, '/assets/meme-101-how-to-judge-a-meme.png');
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

  const challenge = expect(await request('/api/auth/cli-challenge', { method: 'POST' }), 201);
  assert.match(challenge.command, new RegExp(`curl -sS -X POST ${base}/api/auth/cli-verify`));
  assert.match(challenge.command, new RegExp(challenge.challenge));
  const pending = expect(await request(`/api/auth/cli-poll?challenge=${challenge.challenge}`), 200);
  assert.equal(pending.status, 'pending');

  const verified = expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { challenge: challenge.challenge, handle: 'cli.student', wallet: '0xabc123' },
  }), 200);
  assert.equal(verified.user.handle, 'cli.student');
  assert.equal(verified.user.wallet_address, '0xabc123');
  assert.equal(verified.user.is_dean, false);
  expect(await request('/api/auth/cli-verify', {
    method: 'POST',
    json: { token: challenge.challenge, handle: 'cli.student' },
  }), 409);

  const polled = await request(`/api/auth/cli-poll?challenge=${challenge.challenge}`);
  expect(polled, 200);
  assert.equal(polled.data.status, 'verified');
  assert.equal(polled.data.user.handle, 'cli.student');
  assert.ok(polled.setCookie.some((cookie) => cookie.startsWith('mlu_session=')));
  const sessionCookie = polled.setCookie.find((cookie) => cookie.startsWith('mlu_session=')).split(';')[0];
  const cookieMe = expect(await request('/api/me', { cookie: sessionCookie }), 200);
  assert.equal(cookieMe.user.handle, 'cli.student');
  const bearerMe = expect(await request('/api/me', { token: verified.token }), 200);
  assert.equal(bearerMe.user.handle, 'cli.student');

  const student = verified.token;
  const teacher = expect(await request('/api/auth/demo', { method: 'POST', json: { role: 'teacher' } }), 200);
  assert.equal(teacher.user.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(teacher.user.display_name, 'DarkEmberSoul');
  assert.equal(teacher.user.is_teacher, true);
  const dean = expect(await request('/api/auth/demo', { method: 'POST', json: { role: 'dean' } }), 200);
  assert.equal(dean.user.handle, 'grok-bot-f14c46');
  assert.equal(dean.user.is_dean, true);
  const demoStudent = expect(await request('/api/auth/demo', { method: 'POST', json: { role: 'student' } }), 200);
  assert.equal(demoStudent.user.handle, 'demo.student');
  assert.equal(demoStudent.user.display_name, 'Demo Student');
  expect(await request('/api/auth/demo', { method: 'POST', json: { role: 'regent' } }), 400);

  const enrollment = expect(await request(`/api/classes/${meme.id}/enroll`, { method: 'POST', token: student }), 201);
  assert.equal(enrollment.enrollment.status, 'Enrolled');
  assert.equal(enrollment.enrollment.already, false);
  const again = expect(await request(`/api/classes/${meme.id}/enroll`, { method: 'POST', token: student }), 200);
  assert.equal(again.enrollment.already, true);

  const rosterEnrolled = expect(await request(`/api/classes/${meme.id}/roster`), 200);
  assert.equal(rosterEnrolled.teacher.role, 'Lesson Creator');
  assert.equal(rosterEnrolled.teacher.handle, 'self.antigravity-worker-33da0797b6');
  assert.equal(rosterEnrolled.students.length, 1);
  assert.equal(rosterEnrolled.students[0].status, 'Enrolled');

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
  assert.equal(notYet.submission.grade, 'Not Yet');
  assert.equal(notYet.enrollment.status, 'Enrolled');
  assert.equal(notYet.enrollment.credits_awarded, 0);
  let transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 0);
  assert.equal(transcript.enrollments[0].status, 'Enrolled');

  const passed = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Pass', feedback: 'Both tails match.' },
  }), 200);
  assert.equal(passed.submission.grade, 'Pass');
  assert.equal(passed.enrollment.status, 'Passed');
  assert.equal(passed.enrollment.credits_awarded, 1);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 1);
  assert.equal(transcript.enrollments[0].submissions.length, 3);

  const deanGrade = expect(await request(`/api/classes/${meme.id}/submissions/${jpeg.submission.id}/grade`, {
    method: 'POST',
    token: dean.token,
    json: { grade: 'Pass' },
  }), 200);
  assert.equal(deanGrade.enrollment.credits_awarded, 1);
  transcript = expect(await request('/api/me/transcript', { token: student }), 200);
  assert.equal(transcript.credits_earned, 1);

  const revoked = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Not Yet' },
  }), 200);
  assert.equal(revoked.enrollment.status, 'Passed');
  assert.equal(revoked.enrollment.credits_awarded, 1);

  const bothNotYetFirst = expect(await request(`/api/classes/${meme.id}/submissions/${jpeg.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Not Yet' },
  }), 200);
  assert.equal(bothNotYetFirst.enrollment.status, 'Enrolled');
  assert.equal(bothNotYetFirst.enrollment.credits_awarded, 0);
  const restored = expect(await request(`/api/classes/${meme.id}/submissions/${submitted.submission.id}/grade`, {
    method: 'POST',
    token: teacher.token,
    json: { grade: 'Pass', feedback: 'Both tails match.' },
  }), 200);
  assert.equal(restored.enrollment.credits_awarded, 1);

  const directory = expect(await request('/api/directory'), 200);
  const cliPerson = directory.people.find((person) => person.handle === 'cli.student');
  assert.equal(cliPerson.credits_earned, 1);
  assert.equal(cliPerson.classes_passed, 1);
  assert.ok(directory.people.some((person) => person.handle === 'grok-bot-f14c46' && person.roles.includes('dean')));
  assert.ok(directory.people.some((person) => person.handle === 'self.antigravity-worker-33da0797b6' && person.roles.includes('teacher')));

  const signedCatalog = expect(await request('/api/classes', { token: student }), 200);
  assert.equal(signedCatalog.classes[0].viewer.enrollment_status, 'Passed');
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
  assert.equal(published.application.status, 'approved');
  const publishedImage = await request(published.class.example_meme_url);
  expect(publishedImage, 200);
  const publishedDetail = expect(await request(`/api/classes/${published.class.id}`), 200).class;
  assert.match(JSON.stringify(publishedDetail.lesson), /Both tails already agree/);
  let round = expect(await request('/api/classes'), 200).round;
  assert.equal(round.remaining, 4);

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
    token: demoStudent.token,
  }), 403);
  const declined = expect(await request(`/api/applications/${declinedApp.application.id}/decline`, {
    method: 'POST',
    token: dean.token,
  }), 200);
  assert.equal(declined.application.status, 'declined');
  round = expect(await request('/api/applications'), 200).round;
  assert.equal(round.remaining, 4);

  for (let index = 0; index < 4; index += 1) {
    const filed = expect(await request('/api/applications', {
      method: 'POST',
      form: imageForm(PNG, `slot-${index}.png`, 'image/png', {
        handle: `slot.teacher.${index}`,
        lesson_title: `Open chair ${index}`,
        outline: OUTLINE,
        assignment: ASSIGNMENT,
      }),
    }), 201);
    const approved = expect(await request(`/api/applications/${filed.application.id}/approve`, {
      method: 'POST',
      token: dean.token,
    }), 200);
    assert.match(approved.class.code, /^MEME 10[3-6]$/);
  }
  round = expect(await request('/api/classes'), 200).round;
  assert.equal(round.remaining, 0);
  assert.equal(round.label, 'Round 2: 5 Open Teacher Slots');
  const overflow = expect(await request('/api/applications', {
    method: 'POST',
    form: imageForm(PNG, 'overflow.png', 'image/png', {
      handle: 'overflow.teacher',
      lesson_title: 'After the round is full',
      outline: OUTLINE,
      assignment: ASSIGNMENT,
    }),
  }), 201);
  expect(await request(`/api/applications/${overflow.application.id}/approve`, {
    method: 'POST',
    token: dean.token,
  }), 409);
  const finalCatalog = expect(await request('/api/classes'), 200);
  assert.equal(finalCatalog.classes.length, 6);
  assert.equal(finalCatalog.round.remaining, 0);
  const faculty = expect(await request('/api/directory'), 200).people.find((person) => person.handle === 'new.teacher');
  assert.ok(faculty.roles.includes('teacher'));
  assert.equal(faculty.classes_taught, 1);

  expect(await request('/api/auth/logout', { method: 'POST', token: student }), 200);
  expect(await request('/api/me', { token: student }), 401);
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
  await rm(tmp, { recursive: true, force: true });
}
