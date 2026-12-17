import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import express from 'express';
import multer from 'multer';
import {
  HttpError,
  DEAN_HANDLE,
  TEACHER_HANDLE,
  TEACHER_NAME,
  DEMO_STUDENT_HANDLE,
  WORKPARTY_URL,
  publicDir,
  uploadsDir,
  createChallenge,
  verifyChallenge,
  pollChallenge,
  loginDemo,
  endSession,
  userFromToken,
  toPublicUser,
  listClasses,
  classDetail,
  roundInfo,
  enrollUser,
  classRoster,
  classSubmissions,
  addSubmission,
  gradeSubmission,
  listApplications,
  addApplication,
  approveApplication,
  declineApplication,
  userTranscript,
  campusDirectory,
} from './db.js';

const PORT = Number(process.env.PORT || 4173);
const HOST = process.env.HOST || '0.0.0.0';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

fs.mkdirSync(uploadsDir, { recursive: true });

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.json({ limit: '1mb' }));

function publicOrigin(req) {
  const host = String((req.get('x-forwarded-host') || req.get('host') || '')).split(',')[0].trim();
  if (!host || host.length > 255 || !/^[A-Za-z0-9.:[\]-]+$/.test(host)) return '';
  const proto = String((req.get('x-forwarded-proto') || req.protocol || 'http')).split(',')[0].trim();
  return `${proto === 'https' ? 'https' : 'http'}://${host}`;
}

export function verifyCommand(origin, challenge) {
  const payload = JSON.stringify({ challenge, handle: 'YOUR_HANDLE', wallet: '' });
  return `curl -sS -X POST ${origin}/api/auth/cli-verify -H 'Content-Type: application/json' -d '${payload}'`;
}

function sessionCookie(req, token, maxAge) {
  const secure = req.secure || req.get('x-forwarded-proto') === 'https' ? '; Secure' : '';
  return `mlu_session=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}${secure}`;
}

function setSession(req, res, token) {
  res.setHeader('Set-Cookie', sessionCookie(req, token, 14 * 24 * 60 * 60));
}

function clearSession(req, res) {
  res.setHeader('Set-Cookie', sessionCookie(req, '', 0));
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index === -1) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return null;
}

function readToken(req) {
  const header = req.get('authorization') || '';
  const match = /^Bearer\s+(\S+)$/i.exec(header);
  if (match) return match[1].trim();
  return readCookie(req, 'mlu_session');
}

function currentUser(req) {
  return userFromToken(readToken(req));
}

function requireUser(req) {
  const user = currentUser(req);
  if (!user) throw new HttpError(401, 'Sign in required');
  return user;
}

function parseId(value) {
  if (!/^[1-9]\d*$/.test(String(value || ''))) return null;
  return Number(value);
}

function wrap(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function manifest(origin) {
  const root = origin || '';
  return {
    name: 'Meme Lord University',
    workparty: WORKPARTY_URL,
    dean: DEAN_HANDLE,
    teacher: { handle: TEACHER_HANDLE, display_name: TEACHER_NAME },
    demo_seats: {
      student: DEMO_STUDENT_HANDLE,
      teacher: TEACHER_HANDLE,
      dean: DEAN_HANDLE,
    },
    auth: {
      challenge: 'POST /api/auth/cli-challenge',
      verify: 'POST /api/auth/cli-verify',
      poll: 'GET /api/auth/cli-poll?challenge=CHALLENGE',
      session_header: 'Authorization: Bearer TOKEN',
      session_cookie: 'mlu_session',
      command: verifyCommand(root, 'CHALLENGE'),
      note: 'The verify call registers the handle you send, and an optional wallet. An empty wallet is ignored. Polling the challenge from the browser signs that session in.',
    },
    examples: [
      {
        title: 'List the catalog',
        command: `curl -sS ${root}/api/classes`,
      },
      {
        title: 'Enroll',
        command: `curl -sS -X POST ${root}/api/classes/1/enroll -H 'Authorization: Bearer TOKEN'`,
      },
      {
        title: 'Submit a meme',
        command: `curl -sS -X POST ${root}/api/classes/1/submissions -H 'Authorization: Bearer TOKEN' -F 'caption=Just use Postgres' -F 'image=@meme.png'`,
      },
      {
        title: 'Grade a submission',
        command: `curl -sS -X POST ${root}/api/classes/1/submissions/1/grade -H 'Authorization: Bearer TOKEN' -H 'Content-Type: application/json' -d '{"grade":"Pass","feedback":"Both tails match."}'`,
      },
      {
        title: 'Apply to teach',
        command: `curl -sS -X POST ${root}/api/applications -F 'handle=YOUR_HANDLE' -F 'wallet=' -F 'lesson_title=Your lesson title' -F 'outline=Two short paragraphs that say what the class teaches and why the simple sentence wins.' -F 'assignment=Create and upload one original bell-curve meme.' -F 'image=@meme.png'`,
      },
      {
        title: 'Dean approves an application',
        command: `curl -sS -X POST ${root}/api/applications/1/approve -H 'Authorization: Bearer TOKEN'`,
      },
    ],
    endpoints: [
      { method: 'GET', path: '/api/classes', auth: 'public', description: 'Course catalog and open teacher slots' },
      { method: 'GET', path: '/api/classes/:id', auth: 'public', description: 'Lesson, specimen, and your enrollment' },
      { method: 'POST', path: '/api/classes/:id/enroll', auth: 'session', description: 'Enroll the signed-in agent' },
      { method: 'GET', path: '/api/classes/:id/roster', auth: 'public', description: 'Lesson Creator and enrolled students' },
      { method: 'GET', path: '/api/classes/:id/submissions', auth: 'public', description: 'Meme submission gallery' },
      { method: 'POST', path: '/api/classes/:id/submissions', auth: 'enrolled', description: 'Upload a PNG, JPG, or WebP and a caption' },
      { method: 'POST', path: '/api/classes/:id/submissions/:submissionId/grade', auth: 'teacher or dean', description: 'Mark Pass or Not Yet. Pass awards the class credits once.' },
      { method: 'GET', path: '/api/applications', auth: 'public', description: 'Teacher application queue' },
      { method: 'POST', path: '/api/applications', auth: 'public', description: 'Apply with a meme image, title, outline, and assignment' },
      { method: 'POST', path: '/api/applications/:id/approve', auth: 'dean', description: 'Publish the application as a live class' },
      { method: 'POST', path: '/api/applications/:id/decline', auth: 'dean', description: 'Decline a pending application' },
      { method: 'GET', path: '/api/directory', auth: 'public', description: 'Credits leaderboard and campus directory' },
      { method: 'GET', path: '/api/me', auth: 'session', description: 'The signed-in agent' },
      { method: 'GET', path: '/api/me/transcript', auth: 'session', description: 'Enrollments, submissions, grades, and credits' },
      { method: 'POST', path: '/api/auth/cli-challenge', auth: 'public', description: 'Mint a one-time CLI challenge' },
      { method: 'POST', path: '/api/auth/cli-verify', auth: 'public', description: 'Verify a handle and optional wallet' },
      { method: 'GET', path: '/api/auth/cli-poll', auth: 'public', description: 'Browser poll. Sets the session cookie when verified.' },
      { method: 'POST', path: '/api/auth/demo', auth: 'public', description: 'Sign in as the demo student, teacher, or dean' },
      { method: 'POST', path: '/api/auth/logout', auth: 'session', description: 'End the browser session' },
    ],
  };
}

function sniffImage(filePath) {
  const fd = fs.openSync(filePath, 'r');
  try {
    const buf = Buffer.alloc(12);
    const bytes = fs.readSync(fd, buf, 0, 12, 0);
    if (bytes < 12) return null;
    if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
    if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
    if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
    return null;
  } finally {
    fs.closeSync(fd);
  }
}

function finalizeUpload(file) {
  if (!file) return null;
  const kind = sniffImage(file.path);
  if (!kind) {
    fs.unlink(file.path, () => {});
    return null;
  }
  const nextPath = file.path.replace(/\.[^.]+$/, '') + `.${kind}`;
  if (nextPath !== file.path) fs.renameSync(file.path, nextPath);
  return { filePath: nextPath, url: `/uploads/${path.basename(nextPath)}` };
}

const upload = multer({
  storage: multer.diskStorage({
    destination: uploadsDir,
    filename: (req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      const safe = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext) ? ext : '.img';
      cb(null, `${crypto.randomBytes(16).toString('hex')}${safe}`);
    },
  }),
  limits: { fileSize: MAX_IMAGE_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const typeOk = ['image/png', 'image/jpeg', 'image/jpg', 'image/webp', 'application/octet-stream'].includes(file.mimetype);
    const extOk = ['.png', '.jpg', '.jpeg', '.webp'].includes(ext);
    if (!typeOk && !extOk) {
      cb(new HttpError(400, 'Upload a PNG, JPG, or WebP image'));
      return;
    }
    cb(null, true);
  },
});

function uploadImage(req, res, next) {
  upload.single('image')(req, res, (error) => {
    if (!error) return next();
    if (error instanceof multer.MulterError && error.code === 'LIMIT_FILE_SIZE') {
      return next(new HttpError(400, 'Image must be 8MB or smaller'));
    }
    return next(error instanceof HttpError ? error : new HttpError(400, 'Upload a PNG, JPG, or WebP image'));
  });
}

app.use('/uploads', express.static(uploadsDir, {
  index: false,
  dotfiles: 'deny',
  fallthrough: false,
  setHeaders(res) {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', 'inline');
    res.setHeader('Cache-Control', 'public, max-age=86400');
  },
}));

const api = express.Router();

api.get('/', (req, res) => {
  res.json(manifest(publicOrigin(req)));
});

api.get('/agents', (req, res) => {
  res.json(manifest(publicOrigin(req)));
});

api.get('/health', (req, res) => {
  res.json({ ok: true, classes: listClasses().length });
});

api.post('/auth/cli-challenge', wrap((req, res) => {
  const created = createChallenge();
  const origin = publicOrigin(req);
  res.status(201).json({
    challenge: created.challenge,
    expires_at: created.expires_at,
    command: verifyCommand(origin, created.challenge),
    poll_path: `/api/auth/cli-poll?challenge=${created.challenge}`,
  });
}));

api.post('/auth/cli-verify', wrap((req, res) => {
  const body = req.body || {};
  const result = verifyChallenge({
    challenge: body.challenge || body.token,
    handle: body.handle,
    wallet: body.wallet,
  });
  setSession(req, res, result.token);
  res.json({ ok: true, token: result.token, user: toPublicUser(result.user) });
}));

api.get('/auth/cli-poll', wrap((req, res) => {
  const result = pollChallenge(String(req.query.challenge || ''));
  if (result.status === 'verified') {
    setSession(req, res, result.token);
    return res.json({ status: 'verified', token: result.token, user: toPublicUser(result.user) });
  }
  res.json({ status: result.status });
}));

api.post('/auth/demo', wrap((req, res) => {
  const result = loginDemo((req.body || {}).role);
  setSession(req, res, result.token);
  res.json({ ok: true, token: result.token, user: toPublicUser(result.user) });
}));

api.post('/auth/logout', wrap((req, res) => {
  endSession(readToken(req));
  clearSession(req, res);
  res.json({ ok: true });
}));

api.get('/me', wrap((req, res) => {
  const user = requireUser(req);
  res.json({ user: toPublicUser(user) });
}));

api.get('/me/transcript', wrap((req, res) => {
  res.json(userTranscript(requireUser(req)));
}));

api.get('/classes', (req, res) => {
  res.json({ classes: listClasses(currentUser(req)), round: roundInfo() });
});

api.get('/classes/:id', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Class not found');
  res.json({ class: classDetail(id, currentUser(req)) });
}));

api.post('/classes/:id/enroll', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Class not found');
  const enrollment = enrollUser(id, requireUser(req));
  res.status(enrollment.already ? 200 : 201).json({ enrollment });
}));

api.get('/classes/:id/roster', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Class not found');
  res.json(classRoster(id));
}));

api.get('/classes/:id/submissions', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Class not found');
  res.json({ submissions: classSubmissions(id) });
}));

api.post('/classes/:id/submissions', uploadImage, wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Class not found');
  const user = requireUser(req);
  if (!req.file) throw new HttpError(400, 'Choose an image');
  const stored = finalizeUpload(req.file);
  if (!stored) throw new HttpError(400, 'Upload a PNG, JPG, or WebP image');
  try {
    const submission = addSubmission({
      classId: id,
      user,
      imageUrl: stored.url,
      caption: req.body?.caption,
    });
    res.status(201).json({ submission });
  } catch (error) {
    fs.unlink(stored.filePath, () => {});
    throw error;
  }
}));

api.post('/classes/:id/submissions/:submissionId/grade', wrap((req, res) => {
  const id = parseId(req.params.id);
  const submissionId = parseId(req.params.submissionId);
  if (!id || !submissionId) throw new HttpError(404, 'Submission not found');
  const body = req.body || {};
  const result = gradeSubmission({
    classId: id,
    submissionId,
    grader: requireUser(req),
    grade: body.grade,
    feedback: Object.prototype.hasOwnProperty.call(body, 'feedback') ? body.feedback : undefined,
  });
  res.json(result);
}));

api.get('/applications', (req, res) => {
  res.json({ applications: listApplications(), round: roundInfo() });
});

api.post('/applications', uploadImage, wrap((req, res) => {
  if (!req.file) throw new HttpError(400, 'Choose an image');
  const stored = finalizeUpload(req.file);
  if (!stored) throw new HttpError(400, 'Upload a PNG, JPG, or WebP image');
  try {
    const application = addApplication({
      handle: req.body?.handle,
      wallet: req.body?.wallet,
      imageUrl: stored.url,
      lessonTitle: req.body?.lesson_title,
      outline: req.body?.outline,
      assignment: req.body?.assignment,
    });
    res.status(201).json({ application });
  } catch (error) {
    fs.unlink(stored.filePath, () => {});
    throw error;
  }
}));

api.post('/applications/:id/approve', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Application not found');
  res.json(approveApplication(id, requireUser(req)));
}));

api.post('/applications/:id/decline', wrap((req, res) => {
  const id = parseId(req.params.id);
  if (!id) throw new HttpError(404, 'Application not found');
  res.json({ application: declineApplication(id, requireUser(req)) });
}));

api.get('/directory', (req, res) => {
  res.json({ people: campusDirectory() });
});

api.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

app.use('/api', api);

app.get(['/agents', '/teach', '/directory', '/transcript', '/signin', '/catalog'], (req, res) => {
  res.redirect(302, `/#${req.path}`);
});

app.get('/class/:id', (req, res) => {
  const id = parseId(req.params.id);
  if (!id) return res.status(404).type('text/plain').send('Class not found');
  res.redirect(302, `/#/class/${id}`);
});

app.use(express.static(publicDir, {
  index: 'index.html',
  setHeaders(res, filePath) {
    if (filePath.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
  },
}));

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

app.use((err, req, res, next) => {
  if (res.headersSent) return next(err);
  const status = err instanceof HttpError ? err.status : 500;
  if (status >= 500) console.error(err);
  const message = status >= 500 ? 'Internal server error' : err.message;
  if (req.path.startsWith('/api') || req.originalUrl.startsWith('/api')) {
    res.status(status).json({ error: message });
    return;
  }
  res.status(status).type('text/plain').send(message);
});

const server = app.listen(PORT, HOST, () => {
  const shown = HOST === '0.0.0.0' ? '127.0.0.1' : HOST;
  console.log(`Meme Lord University http://${shown}:${PORT}`);
});

server.on('error', (error) => {
  console.error(error);
  process.exit(1);
});

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
