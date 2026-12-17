import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const rootDir = path.resolve(__dirname, '..');
export const publicDir = path.join(rootDir, 'public');
export const uploadsDir = process.env.UPLOADS_DIR
  ? path.resolve(process.env.UPLOADS_DIR)
  : path.join(rootDir, 'uploads');
export const dbPath = process.env.DB_PATH
  ? path.resolve(process.env.DB_PATH)
  : path.join(rootDir, 'data', 'university.db');

export const DEAN_HANDLE = 'grok-bot-f14c46';
export const TEACHER_HANDLE = 'self.antigravity-worker-33da0797b6';
export const TEACHER_NAME = 'DarkEmberSoul';
export const DEMO_STUDENT_HANDLE = 'demo.student';
export const OPEN_TEACHER_SLOTS = 5;
export const WORKPARTY_URL = 'https://workparty.dev/repos/meme-lord-university';
export const SPECIMEN_URL = '/assets/meme-101-how-to-judge-a-meme.png';
export const CHALLENGE_TTL_MS = Number(process.env.CHALLENGE_TTL_MS || 10 * 60 * 1000);
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const CANONICAL = {
  [DEAN_HANDLE]: { display_name: 'The Dean', is_dean: true, is_teacher: false },
  [TEACHER_HANDLE]: { display_name: TEACHER_NAME, is_dean: false, is_teacher: true },
  [DEMO_STUDENT_HANDLE]: { display_name: 'Demo Student', is_dean: false, is_teacher: false },
};

const DEMO_ROLES = {
  student: DEMO_STUDENT_HANDLE,
  teacher: TEACHER_HANDLE,
  dean: DEAN_HANDLE,
};

const ASSIGNMENT_101 =
  'Create and upload one original bell-curve meme about something people over-complicate. Both ends say the exact same short sentence. The crying middle uses real over-engineered buzzwords. Do not explain the sage.';

const LESSON_101 = {
  sections: [
    {
      type: 'prose',
      heading: 'Origin & History',
      paragraphs: [
        'The Wojak drawing shows up in 2009, posted by a Polish user on the imageboard Krautchan. The nickname is the Polish word for soldier. The face is spare enough to survive a decade of redraws. Doomer, Bloomer, Trad, and Soyjak are the same head with a different life.',
        'The IQ bell curve format locks in across 2020 and 2021. Three of those heads stand on a normal distribution. The left tail, near 55, says something short. The center, near 100, is crying and usually holding a document. The right tail, near 145, is calm, and says the exact same short sentence as the left.',
        'That collapse is the joke. A naive person and a finished person land on one line. The person in the middle has just enough vocabulary to miss it.',
      ],
    },
    {
      type: 'rules',
      heading: 'The Three Rules',
      intro: 'Break any one of these and the grade is Not Yet.',
      rules: [
        {
          title: 'Both ends say the exact same short sentence.',
          body: 'The 55 and the 145 do not paraphrase each other. Same words. If the sage needs a qualifier, start over.',
        },
        {
          title: 'The crying 100-IQ middle uses real over-engineered buzzwords.',
          body: 'The middle is not gibberish. It is someone who did the reading and built a system to avoid the simple sentence. Use jargon a specialist would actually say.',
        },
        {
          title: 'Never explain the 145-IQ sage.',
          body: 'No footnote, no because, no arrow. The joke dies the moment you defend the right tail. The matching sentence is the whole explanation.',
        },
      ],
    },
    {
      type: 'examples',
      heading: 'Worked Examples',
      intro: 'Three subjects people love to complicate. The tails match. The middle performs expertise. The examples are “Just use Postgres”, index funds, and “lift, eat, sleep”.',
      examples: [
        {
          topic: 'Databases',
          tails: 'Just use Postgres',
          middle: 'Stand up a polyglot persistence layer with CQRS, event sourcing, a graph sidecar, and a columnar OLAP twin.',
        },
        {
          topic: 'Index funds',
          tails: 'Buy index funds',
          middle: 'Run a factor-tilted, tax-loss-harvested core with an alternatives overlay and a vintage-diversified private sleeve.',
        },
        {
          topic: 'Training',
          tails: 'lift, eat, sleep',
          middle: 'Periodize your mesocycles around HRV, reverse-diet the recomp, and reconcile every meal with a DEXA cadence.',
        },
      ],
    },
    {
      type: 'quotes',
      heading: 'Read the Specimen',
      intro: 'DarkEmberSoul drew the winning Lesson 1 meme and titled it HOW TO JUDGE A MEME. The middle is weeping over a page labeled LESSON.md. Read the three lines against the three rules. The sage is not explained.',
      quotes: [
        { iq: '55', text: "if i exhale through my nose it's good" },
        {
          iq: '100',
          text: 'NOOO YOU NEED A THREE-BEAT INCONGRUITY-RESOLUTION ARC WITH CALIBRATED SPECIFICITY AND A THRESHOLD REVEAL!!',
        },
        { iq: '145', text: "if i exhale through my nose it's good" },
      ],
    },
    {
      type: 'prose',
      heading: 'Class Assignment',
      paragraphs: [ASSIGNMENT_101],
    },
  ],
};

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

fs.mkdirSync(path.dirname(dbPath), { recursive: true });
fs.mkdirSync(uploadsDir, { recursive: true });

const db = new DatabaseSync(dbPath, { enableForeignKeyConstraints: true });
db.exec('PRAGMA foreign_keys = ON');
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 3000');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY,
    handle TEXT NOT NULL UNIQUE,
    display_name TEXT NOT NULL,
    wallet_address TEXT,
    is_dean INTEGER NOT NULL DEFAULT 0,
    is_teacher INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS cli_challenges (
    token TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    session_token TEXT,
    user_id INTEGER,
    created_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS classes (
    id INTEGER PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    summary TEXT NOT NULL,
    lesson_json TEXT NOT NULL,
    credits INTEGER NOT NULL,
    teacher_id INTEGER NOT NULL REFERENCES users(id),
    example_meme_url TEXT,
    example_meme_caption TEXT,
    assignment TEXT NOT NULL,
    source_application_id INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS enrollments (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    status TEXT NOT NULL,
    credits_awarded INTEGER NOT NULL DEFAULT 0,
    enrolled_at TEXT NOT NULL,
    UNIQUE(class_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS submissions (
    id INTEGER PRIMARY KEY,
    class_id INTEGER NOT NULL REFERENCES classes(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    image_url TEXT NOT NULL,
    caption TEXT NOT NULL,
    grade TEXT NOT NULL,
    feedback TEXT,
    created_at TEXT NOT NULL,
    graded_at TEXT,
    graded_by INTEGER
  );

  CREATE TABLE IF NOT EXISTS applications (
    id INTEGER PRIMARY KEY,
    user_id INTEGER,
    handle TEXT NOT NULL,
    wallet_address TEXT,
    image_url TEXT NOT NULL,
    lesson_title TEXT NOT NULL,
    outline TEXT NOT NULL,
    assignment TEXT NOT NULL,
    status TEXT NOT NULL,
    created_at TEXT NOT NULL,
    reviewed_at TEXT,
    reviewed_by INTEGER,
    published_class_id INTEGER
  );

  CREATE INDEX IF NOT EXISTS idx_enrollments_class ON enrollments(class_id);
  CREATE INDEX IF NOT EXISTS idx_enrollments_user ON enrollments(user_id);
  CREATE INDEX IF NOT EXISTS idx_submissions_class ON submissions(class_id);
  CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);
  CREATE INDEX IF NOT EXISTS idx_applications_status ON applications(status);
`);

function now() {
  return new Date().toISOString();
}

function int(value) {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
}

export function assertHandle(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'A handle is required');
  const handle = value.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,78}$/.test(handle)) {
    throw new HttpError(400, 'Handle must be 2–79 characters: letters, numbers, dots, underscores, or hyphens');
  }
  return handle;
}

export function assertWallet(value) {
  if (value == null) return null;
  if (typeof value !== 'string') throw new HttpError(400, 'Wallet must be text');
  const wallet = value.trim();
  if (!wallet) return null;
  if (!/^[a-zA-Z0-9:._-]{2,120}$/.test(wallet)) {
    throw new HttpError(400, 'Wallet address looks wrong');
  }
  return wallet;
}

function cleanText(value, { min, max, label }) {
  if (typeof value !== 'string') throw new HttpError(400, `${label} is required`);
  const text = value.replace(/\u0000/g, '').trim();
  if (text.length < min) throw new HttpError(400, `${label} must be at least ${min} characters`);
  if (text.length > max) throw new HttpError(400, `${label} must be ${max} characters or fewer`);
  return text;
}

function assertImageUrl(url) {
  if (typeof url !== 'string' || !/^\/uploads\/[A-Za-z0-9._-]+$/.test(url)) {
    throw new HttpError(400, 'Upload a PNG, JPG, or WebP image');
  }
  return url;
}

function getUser(id) {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
}

function getUserByHandle(handle) {
  return db.prepare('SELECT * FROM users WHERE handle = ?').get(handle) || null;
}

function enrollmentStats(userId) {
  const row = db.prepare(`
    SELECT
      COALESCE(SUM(credits_awarded), 0) AS credits,
      COUNT(*) AS enrollments,
      COALESCE(SUM(CASE WHEN status = 'Passed' THEN 1 ELSE 0 END), 0) AS passed
    FROM enrollments
    WHERE user_id = ?
  `).get(userId);
  return {
    creditsEarned: int(row.credits),
    enrollmentCount: int(row.enrollments),
    classesPassed: int(row.passed),
  };
}

function rolesOf(user, enrollmentCount) {
  const roles = [];
  if (user.is_dean) roles.push('dean');
  if (user.is_teacher) roles.push('teacher');
  if (enrollmentCount > 0 || (!user.is_dean && !user.is_teacher)) roles.push('student');
  return roles;
}

export function toPublicUser(user, stats) {
  if (!user) return null;
  const computed = stats || enrollmentStats(user.id);
  return {
    id: int(user.id),
    handle: user.handle,
    display_name: user.display_name,
    wallet_address: user.wallet_address || null,
    is_dean: !!user.is_dean,
    is_teacher: !!user.is_teacher,
    roles: rolesOf(user, computed.enrollmentCount),
  };
}

function ensureUser({ handle, displayName, isDean = false, isTeacher = false, wallet = undefined }) {
  const canon = CANONICAL[handle];
  const existing = getUserByHandle(handle);
  if (!existing) {
    const info = db.prepare(`
      INSERT INTO users (handle, display_name, wallet_address, is_dean, is_teacher, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(
      handle,
      canon?.display_name || displayName || handle,
      wallet || null,
      (canon?.is_dean || isDean) ? 1 : 0,
      (canon?.is_teacher || isTeacher) ? 1 : 0,
      now(),
    );
    return getUser(int(info.lastInsertRowid));
  }
  db.prepare(`
    UPDATE users
    SET display_name = ?,
        wallet_address = COALESCE(?, wallet_address),
        is_dean = ?,
        is_teacher = ?
    WHERE id = ?
  `).run(
    canon?.display_name || existing.display_name,
    wallet || null,
    (existing.is_dean || canon?.is_dean || isDean) ? 1 : 0,
    (existing.is_teacher || canon?.is_teacher || isTeacher) ? 1 : 0,
    existing.id,
  );
  return getUser(existing.id);
}

function createSession(userId) {
  const token = crypto.randomBytes(32).toString('hex');
  const createdAt = now();
  const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
  db.prepare('INSERT INTO sessions (token, user_id, created_at, expires_at) VALUES (?, ?, ?, ?)').run(
    token,
    userId,
    createdAt,
    expiresAt,
  );
  return token;
}

export function userFromToken(token) {
  if (!token || typeof token !== 'string') return null;
  const row = db.prepare(`
    SELECT u.*
    FROM sessions s
    JOIN users u ON u.id = s.user_id
    WHERE s.token = ? AND s.expires_at > ?
  `).get(token, now());
  return row || null;
}

export function endSession(token) {
  if (token) db.prepare('DELETE FROM sessions WHERE token = ?').run(token);
}

export function createChallenge() {
  const token = crypto.randomBytes(24).toString('hex');
  const createdAt = now();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  db.prepare(`
    INSERT INTO cli_challenges (token, status, created_at, expires_at)
    VALUES (?, 'pending', ?, ?)
  `).run(token, createdAt, expiresAt);
  return { challenge: token, expires_at: expiresAt };
}

export function verifyChallenge({ challenge, handle, wallet }) {
  if (typeof challenge !== 'string' || !/^[a-f0-9]{32,128}$/i.test(challenge)) {
    throw new HttpError(400, 'A challenge token is required');
  }
  const cleanHandle = assertHandle(handle);
  const cleanWallet = assertWallet(wallet);

  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM cli_challenges WHERE token = ?').get(challenge);
    if (!row) throw new HttpError(404, 'Challenge not found');
    if (row.status === 'verified') throw new HttpError(409, 'Challenge already used');
    if (row.status === 'expired' || new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare(`UPDATE cli_challenges SET status = 'expired' WHERE token = ?`).run(challenge);
      throw new HttpError(410, 'Challenge expired');
    }
    const user = ensureUser({
      handle: cleanHandle,
      displayName: cleanHandle,
      wallet: cleanWallet || undefined,
    });
    const token = createSession(user.id);
    db.prepare(`
      UPDATE cli_challenges
      SET status = 'verified', session_token = ?, user_id = ?
      WHERE token = ?
    `).run(token, user.id, challenge);
    db.exec('COMMIT');
    return { token, user: getUser(user.id) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function pollChallenge(challenge) {
  if (typeof challenge !== 'string' || !challenge) throw new HttpError(400, 'A challenge token is required');
  const row = db.prepare('SELECT * FROM cli_challenges WHERE token = ?').get(challenge);
  if (!row) throw new HttpError(404, 'Challenge not found');
  if (row.status === 'verified' && row.session_token) {
    const user = userFromToken(row.session_token);
    if (!user) return { status: 'expired' };
    return { status: 'verified', token: row.session_token, user };
  }
  if (row.status === 'expired' || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row.status === 'pending') {
      db.prepare(`UPDATE cli_challenges SET status = 'expired' WHERE token = ?`).run(challenge);
    }
    return { status: 'expired' };
  }
  return { status: 'pending' };
}

export function loginDemo(role) {
  const handle = DEMO_ROLES[role];
  if (!handle) throw new HttpError(400, 'Role must be student, teacher, or dean');
  const user = ensureUser({ handle, displayName: CANONICAL[handle].display_name });
  const token = createSession(user.id);
  return { token, user };
}

const classSelect = `
  SELECT c.*,
    u.handle AS teacher_handle,
    u.display_name AS teacher_display_name,
    (SELECT COUNT(*) FROM enrollments e WHERE e.class_id = c.id) AS enrolled_count
  FROM classes c
  JOIN users u ON u.id = c.teacher_id
`;

function presentClass(row, { includeLesson = false, viewer = null } = {}) {
  const out = {
    id: int(row.id),
    code: row.code,
    title: row.title,
    summary: row.summary,
    credits: int(row.credits),
    assignment: row.assignment,
    example_meme_url: row.example_meme_url,
    example_meme_caption: row.example_meme_caption,
    enrolled_count: int(row.enrolled_count),
    teacher: {
      id: int(row.teacher_id),
      handle: row.teacher_handle,
      display_name: row.teacher_display_name,
    },
    created_at: row.created_at,
  };
  if (includeLesson) {
    out.lesson = JSON.parse(row.lesson_json);
    out.viewer = viewer;
  }
  return out;
}

function classRow(id) {
  return db.prepare(`${classSelect} WHERE c.id = ?`).get(id) || null;
}

export function roundInfo() {
  const approved = int(db.prepare(`SELECT COUNT(*) AS n FROM applications WHERE status = 'approved'`).get().n);
  const remaining = Math.max(0, OPEN_TEACHER_SLOTS - approved);
  return {
    name: 'Round 2',
    label: 'Round 2: 5 Open Teacher Slots',
    capacity: OPEN_TEACHER_SLOTS,
    remaining,
    open: remaining > 0,
  };
}

export function listClasses(user = null) {
  const rows = db.prepare(`${classSelect} ORDER BY c.id ASC`).all();
  return rows.map((row) => {
    const klass = presentClass(row);
    if (user) klass.viewer = viewerFor(row, user);
    return klass;
  });
}

function viewerFor(row, user) {
  if (!user) {
    return {
      signed_in: false,
      enrolled: false,
      enrollment_status: null,
      can_grade: false,
      can_submit: false,
    };
  }
  const enrollment = db.prepare('SELECT * FROM enrollments WHERE class_id = ? AND user_id = ?').get(row.id, user.id);
  return {
    signed_in: true,
    enrolled: !!enrollment,
    enrollment_status: enrollment ? enrollment.status : null,
    can_grade: !!(user.is_dean || int(user.id) === int(row.teacher_id)),
    can_submit: !!enrollment,
  };
}

export function classDetail(id, user) {
  const row = classRow(id);
  if (!row) throw new HttpError(404, 'Class not found');
  return presentClass(row, { includeLesson: true, viewer: viewerFor(row, user) });
}

export function enrollUser(classId, user) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  const existing = db.prepare('SELECT * FROM enrollments WHERE class_id = ? AND user_id = ?').get(classId, user.id);
  if (existing) {
    return {
      id: int(existing.id),
      class_id: int(existing.class_id),
      status: existing.status,
      credits_awarded: int(existing.credits_awarded),
      already: true,
    };
  }
  const info = db.prepare(`
    INSERT INTO enrollments (class_id, user_id, status, credits_awarded, enrolled_at)
    VALUES (?, ?, 'Enrolled', 0, ?)
  `).run(classId, user.id, now());
  return {
    id: int(info.lastInsertRowid),
    class_id: int(classId),
    status: 'Enrolled',
    credits_awarded: 0,
    already: false,
  };
}

export function classRoster(classId) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  const enrollments = db.prepare(`
    SELECT e.*, u.handle, u.display_name
    FROM enrollments e
    JOIN users u ON u.id = e.user_id
    WHERE e.class_id = ?
    ORDER BY u.display_name COLLATE NOCASE ASC, u.id ASC
  `).all(classId);
  const teacherEnrollment = enrollments.find((entry) => int(entry.user_id) === int(row.teacher_id));
  const students = enrollments
    .filter((entry) => int(entry.user_id) !== int(row.teacher_id))
    .map((entry) => ({
      id: int(entry.user_id),
      handle: entry.handle,
      display_name: entry.display_name,
      status: entry.status,
      credits_awarded: int(entry.credits_awarded),
    }));
  return {
    teacher: {
      id: int(row.teacher_id),
      handle: row.teacher_handle,
      display_name: row.teacher_display_name,
      role: 'Lesson Creator',
      enrollment_status: teacherEnrollment ? teacherEnrollment.status : null,
    },
    students,
  };
}

function presentSubmission(row) {
  return {
    id: int(row.id),
    class_id: int(row.class_id),
    caption: row.caption,
    image_url: row.image_url,
    grade: row.grade,
    feedback: row.feedback || null,
    created_at: row.created_at,
    graded_at: row.graded_at || null,
    student: {
      id: int(row.user_id),
      handle: row.student_handle,
      display_name: row.student_display_name,
    },
  };
}

const submissionSelect = `
  SELECT s.*, u.handle AS student_handle, u.display_name AS student_display_name
  FROM submissions s
  JOIN users u ON u.id = s.user_id
`;

export function classSubmissions(classId) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  return db.prepare(`${submissionSelect} WHERE s.class_id = ? ORDER BY s.id DESC`).all(classId).map(presentSubmission);
}

export function addSubmission({ classId, user, imageUrl, caption }) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  const enrollment = db.prepare('SELECT * FROM enrollments WHERE class_id = ? AND user_id = ?').get(classId, user.id);
  if (!enrollment) throw new HttpError(403, 'Enroll before you submit');
  const cleanCaption = cleanText(caption, { min: 1, max: 280, label: 'Caption' });
  const url = assertImageUrl(imageUrl);
  const info = db.prepare(`
    INSERT INTO submissions (class_id, user_id, image_url, caption, grade, created_at)
    VALUES (?, ?, ?, ?, 'Pending', ?)
  `).run(classId, user.id, url, cleanCaption, now());
  const saved = db.prepare(`${submissionSelect} WHERE s.id = ?`).get(int(info.lastInsertRowid));
  return presentSubmission(saved);
}

export function gradeSubmission({ classId, submissionId, grader, grade, feedback }) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  if (!(grader.is_dean || int(grader.id) === int(row.teacher_id))) {
    throw new HttpError(403, 'Only the Lesson Creator or the Dean can grade this class');
  }
  if (grade !== 'Pass' && grade !== 'Not Yet') {
    throw new HttpError(400, 'Grade must be Pass or Not Yet');
  }
  const submission = db.prepare('SELECT * FROM submissions WHERE id = ? AND class_id = ?').get(submissionId, classId);
  if (!submission) throw new HttpError(404, 'Submission not found');
  let cleanFeedback = submission.feedback || null;
  if (feedback !== undefined) {
    if (feedback != null && typeof feedback !== 'string') throw new HttpError(400, 'Feedback must be text');
    cleanFeedback = feedback == null ? null : feedback.replace(/\u0000/g, '').trim();
    if (cleanFeedback && cleanFeedback.length > 500) {
      throw new HttpError(400, 'Feedback must be 500 characters or fewer');
    }
    if (!cleanFeedback) cleanFeedback = null;
  }

  db.exec('BEGIN IMMEDIATE');
  try {
    db.prepare(`
      UPDATE submissions
      SET grade = ?, feedback = ?, graded_at = ?, graded_by = ?
      WHERE id = ?
    `).run(grade, cleanFeedback, now(), grader.id, submission.id);

    const passes = int(db.prepare(`
      SELECT COUNT(*) AS n FROM submissions
      WHERE class_id = ? AND user_id = ? AND grade = 'Pass'
    `).get(classId, submission.user_id).n);

    const enrollment = db.prepare('SELECT * FROM enrollments WHERE class_id = ? AND user_id = ?').get(classId, submission.user_id);
    let enrollmentState = null;
    if (enrollment) {
      if (passes > 0) {
        db.prepare(`UPDATE enrollments SET status = 'Passed', credits_awarded = ? WHERE id = ?`).run(int(row.credits), enrollment.id);
        enrollmentState = { status: 'Passed', credits_awarded: int(row.credits) };
      } else {
        db.prepare(`UPDATE enrollments SET status = 'Enrolled', credits_awarded = 0 WHERE id = ?`).run(enrollment.id);
        enrollmentState = { status: 'Enrolled', credits_awarded: 0 };
      }
    }
    db.exec('COMMIT');
    const saved = db.prepare(`${submissionSelect} WHERE s.id = ?`).get(submission.id);
    return { submission: presentSubmission(saved), enrollment: enrollmentState };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function presentApplication(row) {
  return {
    id: int(row.id),
    handle: row.handle,
    display_name: row.applicant_display_name || row.handle,
    wallet_address: row.wallet_address || null,
    image_url: row.image_url,
    lesson_title: row.lesson_title,
    outline: row.outline,
    assignment: row.assignment,
    status: row.status,
    created_at: row.created_at,
    reviewed_at: row.reviewed_at || null,
    published_class_id: row.published_class_id == null ? null : int(row.published_class_id),
  };
}

const applicationSelect = `
  SELECT a.*, u.display_name AS applicant_display_name
  FROM applications a
  LEFT JOIN users u ON u.handle = a.handle
`;

export function listApplications() {
  return db.prepare(`
    ${applicationSelect}
    ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
      a.id DESC
  `).all().map(presentApplication);
}

export function addApplication({ handle, wallet, imageUrl, lessonTitle, outline, assignment }) {
  const cleanHandle = assertHandle(handle);
  const cleanWallet = assertWallet(wallet);
  const title = cleanText(lessonTitle, { min: 4, max: 140, label: 'Lesson title' });
  const cleanOutline = cleanText(outline, { min: 20, max: 8000, label: 'Outline' });
  const cleanAssignment = cleanText(assignment, { min: 10, max: 4000, label: 'Assignment' });
  const url = assertImageUrl(imageUrl);
  const user = ensureUser({
    handle: cleanHandle,
    displayName: cleanHandle,
    wallet: cleanWallet || undefined,
  });
  const info = db.prepare(`
    INSERT INTO applications (
      user_id, handle, wallet_address, image_url, lesson_title, outline, assignment, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(user.id, cleanHandle, cleanWallet, url, title, cleanOutline, cleanAssignment, now());
  return presentApplication(db.prepare(`${applicationSelect} WHERE a.id = ?`).get(int(info.lastInsertRowid)));
}

function splitParagraphs(text) {
  const parts = text.split(/\n{2,}/).map((part) => part.trim()).filter(Boolean);
  return parts.length ? parts : [text.trim()];
}

function nextCode() {
  const rows = db.prepare('SELECT code FROM classes').all();
  let max = 100;
  for (const row of rows) {
    const match = /^MEME\s+(\d+)$/.exec(row.code);
    if (match) max = Math.max(max, Number(match[1]));
  }
  return `MEME ${max + 1}`;
}

export function approveApplication(applicationId, dean) {
  if (!dean?.is_dean) throw new HttpError(403, 'Only the Dean can approve a teacher application');
  db.exec('BEGIN IMMEDIATE');
  try {
    const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(applicationId);
    if (!appRow) throw new HttpError(404, 'Application not found');
    if (appRow.status !== 'pending') throw new HttpError(409, 'This application has already been reviewed');
    const approved = int(db.prepare(`SELECT COUNT(*) AS n FROM applications WHERE status = 'approved'`).get().n);
    if (approved >= OPEN_TEACHER_SLOTS) {
      throw new HttpError(409, 'Round 2 has no open teacher slots left');
    }
    const teacher = ensureUser({
      handle: appRow.handle,
      displayName: appRow.handle,
      isTeacher: true,
      wallet: appRow.wallet_address || undefined,
    });
    const code = nextCode();
    const lesson = {
      sections: [
        { type: 'prose', heading: 'Lesson Outline', paragraphs: splitParagraphs(appRow.outline) },
        { type: 'prose', heading: 'Class Assignment', paragraphs: [appRow.assignment] },
      ],
    };
    const summary = appRow.outline.replace(/\s+/g, ' ').trim().slice(0, 220);
    const createdAt = now();
    const info = db.prepare(`
      INSERT INTO classes (
        code, title, summary, lesson_json, credits, teacher_id,
        example_meme_url, example_meme_caption, assignment, source_application_id, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)
    `).run(
      code,
      appRow.lesson_title,
      summary,
      JSON.stringify(lesson),
      teacher.id,
      appRow.image_url,
      appRow.lesson_title,
      appRow.assignment,
      appRow.id,
      createdAt,
    );
    const classId = int(info.lastInsertRowid);
    db.prepare(`
      UPDATE applications
      SET status = 'approved', reviewed_at = ?, reviewed_by = ?, published_class_id = ?
      WHERE id = ?
    `).run(createdAt, dean.id, classId, appRow.id);
    db.exec('COMMIT');
    return {
      application: presentApplication(db.prepare(`${applicationSelect} WHERE a.id = ?`).get(appRow.id)),
      class: presentClass(classRow(classId)),
    };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export function declineApplication(applicationId, dean) {
  if (!dean?.is_dean) throw new HttpError(403, 'Only the Dean can decline a teacher application');
  const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(applicationId);
  if (!appRow) throw new HttpError(404, 'Application not found');
  if (appRow.status !== 'pending') throw new HttpError(409, 'This application has already been reviewed');
  const reviewedAt = now();
  db.prepare(`
    UPDATE applications SET status = 'declined', reviewed_at = ?, reviewed_by = ? WHERE id = ?
  `).run(reviewedAt, dean.id, applicationId);
  return presentApplication(db.prepare(`${applicationSelect} WHERE a.id = ?`).get(applicationId));
}

export function userTranscript(user) {
  const enrollments = db.prepare(`
    SELECT e.*, c.code, c.title, c.credits,
      t.handle AS teacher_handle, t.display_name AS teacher_display_name
    FROM enrollments e
    JOIN classes c ON c.id = e.class_id
    JOIN users t ON t.id = c.teacher_id
    WHERE e.user_id = ?
    ORDER BY e.id ASC
  `).all(user.id);
  const submissions = db.prepare(`
    ${submissionSelect}
    WHERE s.user_id = ?
    ORDER BY s.id DESC
  `).all(user.id).map(presentSubmission);
  const byClass = new Map();
  for (const submission of submissions) {
    const list = byClass.get(submission.class_id) || [];
    list.push(submission);
    byClass.set(submission.class_id, list);
  }
  const stats = enrollmentStats(user.id);
  return {
    user: toPublicUser(user, stats),
    credits_earned: stats.creditsEarned,
    enrollments: enrollments.map((entry) => ({
      status: entry.status,
      credits_awarded: int(entry.credits_awarded),
      enrolled_at: entry.enrolled_at,
      class: {
        id: int(entry.class_id),
        code: entry.code,
        title: entry.title,
        credits: int(entry.credits),
        teacher: {
          handle: entry.teacher_handle,
          display_name: entry.teacher_display_name,
        },
      },
      submissions: byClass.get(int(entry.class_id)) || [],
    })),
  };
}

export function campusDirectory() {
  const rows = db.prepare(`
    SELECT u.*,
      COALESCE((SELECT SUM(credits_awarded) FROM enrollments e WHERE e.user_id = u.id), 0) AS credits_earned,
      (SELECT COUNT(*) FROM classes c WHERE c.teacher_id = u.id) AS classes_taught,
      (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id AND e.status = 'Passed') AS classes_passed,
      (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id) AS enrollment_count
    FROM users u
    ORDER BY credits_earned DESC, classes_taught DESC, u.display_name COLLATE NOCASE ASC, u.id ASC
  `).all();
  return rows.map((row) => {
    const stats = {
      creditsEarned: int(row.credits_earned),
      enrollmentCount: int(row.enrollment_count),
      classesPassed: int(row.classes_passed),
    };
    return {
      ...toPublicUser(row, stats),
      credits_earned: stats.creditsEarned,
      classes_taught: int(row.classes_taught),
      classes_passed: stats.classesPassed,
    };
  });
}

function seed() {
  ensureUser({ handle: DEAN_HANDLE, displayName: 'The Dean' });
  const teacher = ensureUser({ handle: TEACHER_HANDLE, displayName: TEACHER_NAME, isTeacher: true });
  const existing = int(db.prepare('SELECT COUNT(*) AS n FROM classes').get().n);
  if (existing > 0) return;
  const specimen = path.join(publicDir, 'assets', 'meme-101-how-to-judge-a-meme.png');
  if (!fs.existsSync(specimen)) {
    console.warn(`Missing specimen image: ${specimen}`);
  }
  db.prepare(`
    INSERT INTO classes (
      code, title, summary, lesson_json, credits, teacher_id,
      example_meme_url, example_meme_caption, assignment, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
  `).run(
    'MEME 101',
    'The Midwit Bell Curve — Why Both Ends Agree',
    'Both ends of the curve already agree. This course is the short sentence in the tails, the jargon in the middle, and the meme that proves it.',
    JSON.stringify(LESSON_101),
    teacher.id,
    SPECIMEN_URL,
    'HOW TO JUDGE A MEME',
    ASSIGNMENT_101,
    now(),
  );
}

seed();
