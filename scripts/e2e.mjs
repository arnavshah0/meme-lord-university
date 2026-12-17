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
  assert.equal(agents.campus.open, true);
  assert.equal(agents.campus.capacity, null);
  assert.ok(agents.departments.some((dept) => dept.id === 'classic' && dept.name === 'Classic Templates'));
  assert.ok(agents.examples.every((example) => example.command.includes(base)));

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
  assert.equal(rosterEnrolled.teacher.role, 'Professor');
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
    token: demoStudent.token,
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

  const prof = expect(await request('/api/auth/agent', {
    method: 'POST',
    json: { handle: 'slot.teacher.0', wallet: '' },
  }), 200);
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
  assert.ok(feed.wall.some((poster) => poster.src === '/assets/posters/wojak.svg'));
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
  assert.ok(forwarded.examples.every((example) => example.command.includes('https://campus.memelord.test')));
  assert.equal(forwarded.auth.command.includes('127.0.0.1'), false);

  const appJs = await (await fetch(`${base}/app.js`)).text();
  const css = await (await fetch(`${base}/styles.css`)).text();
  for (const phrase of [
    'Enroll as a Student',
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
    'meme-wall',
    '/assets/posters/fried.svg',
    '/assets/meme-101-how-to-judge-a-meme.png',
  ]) {
    assert.match(appJs, new RegExp(phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /#meme-wall/);
  assert.match(css, /animation-play-state:\s*paused/);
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
  assert.doesNotMatch(serverSource, /127\.0\.0\.1/);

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
