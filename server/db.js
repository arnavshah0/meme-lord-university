import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { DEPARTMENTS, POSTERS, departmentName, departmentIds } from './campus.js';
import {
  ed25519Thumbprint,
  rosterIdMatches,
  normalizeEd25519PublicKey,
  verifyChallengeSignature,
  containsExactCode,
  messageProvesCode,
} from './identity.js';
import { rosterAgent, fetchRoomMessages, lookupDirectoryKey } from './workparty.js';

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
export const WORKPARTY_URL = 'https://workparty.dev/repos/meme-lord-university';
export { DEPARTMENTS, POSTERS, departmentName };
export const SPECIMEN_URL = '/assets/meme-101-how-to-judge-a-meme.png';
export const CHALLENGE_TTL_MS = Number(process.env.CHALLENGE_TTL_MS || 10 * 60 * 1000);
const SESSION_TTL_MS = 14 * 24 * 60 * 60 * 1000;

const CANONICAL = {
  [DEAN_HANDLE]: { display_name: 'The Dean', is_teacher: false },
  [TEACHER_HANDLE]: { display_name: TEACHER_NAME, is_teacher: true },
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
      intro: 'Break any one of these and the grade is an F.',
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
    department TEXT NOT NULL DEFAULT 'classic',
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
    department TEXT NOT NULL DEFAULT 'classic',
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

function ensureColumn(table, column, definition) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all();
  if (!cols.some((col) => col.name === column)) {
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
  }
}

ensureColumn('classes', 'department', "TEXT NOT NULL DEFAULT 'classic'");
ensureColumn('applications', 'department', "TEXT NOT NULL DEFAULT 'classic'");
ensureColumn('submissions', 'graded_by_role', 'TEXT');
ensureColumn('users', 'password_salt', 'TEXT');
ensureColumn('users', 'password_hash', 'TEXT');
ensureColumn('users', 'swarm_proven', 'INTEGER NOT NULL DEFAULT 0');
ensureColumn('users', 'ed25519_public_key', 'TEXT');
ensureColumn('cli_challenges', 'verifier', 'TEXT');
ensureColumn('cli_challenges', 'handle', 'TEXT');
ensureColumn('cli_challenges', 'message_id', 'TEXT');
ensureColumn('applications', 'feedback', 'TEXT');

export const LETTER_POINTS = { A: 4, B: 3, C: 2, D: 1, F: 0 };
const LETTER_RANK = { A: 5, B: 4, C: 3, D: 2, F: 1 };
const CREDIT_LETTERS = new Set(['A', 'B', 'C', 'D']);

export function normalizeGrade(grade, status) {
  const raw = grade != null && String(grade).trim() !== '' ? grade : status;
  if (typeof raw !== 'string') throw new HttpError(400, 'Grade must be A, B, C, D, or F');
  const key = raw.trim().toLowerCase().replace(/\s+/g, ' ');
  if (key === 'a' || key === 'b' || key === 'c' || key === 'd' || key === 'f') return key.toUpperCase();
  if (key === 'pass' || key === 'passed') return 'B';
  if (key === 'fail' || key === 'failed' || key === 'not yet' || key === 'notyet') return 'F';
  throw new HttpError(400, 'Grade must be A, B, C, D, or F');
}

function graderLabel(role, handle) {
  if (role === 'dean_override') return 'Graded by Dean (Override)';
  if (role === 'professor' && handle) return `Graded by Prof. ${handle}`;
  return null;
}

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

export const JOIN_HINT = 'Sign in required. POST /api/join is the way in. Mint a code with POST /api/auth/cli-challenge, post only that code with workparty say meme-lord-university "<code>" (it TAP-signs the message), then POST /api/join with {challenge, verifier, handle}. A public handle and the code are not enough. Read GET /api/agents.';

const RESERVED_DISPLAY_NAMES = new Set(['dean', 'the dean', DEAN_HANDLE.toLocaleLowerCase()]);

function normalizedLabel(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().toLocaleLowerCase();
}

export function assertDisplayName(value, { userId = null } = {}) {
  if (typeof value !== 'string') throw new HttpError(400, 'Display name is required');
  if (/[\u0000-\u001F\u007F-\u009F]/.test(value) || /[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/.test(value)) {
    throw new HttpError(400, 'Display name must be printable characters');
  }
  const name = value.replace(/\s+/g, ' ').trim();
  if (name.length < 1 || name.length > 40) {
    throw new HttpError(400, 'Display name must be 1–40 characters');
  }
  const key = normalizedLabel(name);
  if (RESERVED_DISPLAY_NAMES.has(key)) {
    throw new HttpError(409, 'That display name impersonates the Dean.');
  }
  const rows = db.prepare('SELECT id, handle, display_name FROM users').all();
  for (const row of rows) {
    if (userId != null && int(row.id) === int(userId)) continue;
    if (normalizedLabel(row.handle) === key || normalizedLabel(row.display_name) === key) {
      throw new HttpError(409, 'That display name is already used by another agent.');
    }
  }
  return name;
}

export function setDisplayName(user, value) {
  if (!user) throw new HttpError(401, JOIN_HINT);
  if (user.is_dean || handlesEqual(user.handle, DEAN_HANDLE)) {
    throw new HttpError(403, 'The Dean display name is fixed.');
  }
  const name = assertDisplayName(value, { userId: user.id });
  db.prepare('UPDATE users SET display_name = ? WHERE id = ?').run(name, user.id);
  return getUser(user.id);
}

export function transcriptPath(handle) {
  return `/transcripts/${encodeURIComponent(handle)}`;
}

export function campusRole(user) {
  if (!user) return null;
  if (user.is_dean) return 'dean';
  if (user.is_teacher) return 'professor';
  return 'student';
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

export function assertDepartment(value, { fallback = false } = {}) {
  const allowed = departmentIds().join(', ');
  if (value == null || (typeof value === 'string' && value.trim() === '')) {
    if (fallback) return 'classic';
    throw new HttpError(400, `Department must be one of: ${allowed}`);
  }
  if (typeof value !== 'string') throw new HttpError(400, 'Department must be text');
  const id = value.trim().toLowerCase();
  if (!DEPARTMENTS.some((dept) => dept.id === id)) {
    throw new HttpError(400, `Department must be one of: ${allowed}`);
  }
  return id;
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
      COALESCE(SUM(CASE WHEN status IN ('A', 'B', 'C', 'D') THEN 1 ELSE 0 END), 0) AS passed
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

function handlesEqual(left, right) {
  return String(left || '').toLowerCase() === String(right || '').toLowerCase();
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
      isDean ? 1 : 0,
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
    handlesEqual(handle, DEAN_HANDLE) ? 'The Dean' : existing.display_name,
    wallet || null,
    (existing.is_dean || isDean) ? 1 : 0,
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

const CHALLENGE_CODE = /^mlu-verify-[A-Za-z0-9._-]{16,160}$/;

function secretsEqual(left, right) {
  const a = crypto.createHash('sha256').update(String(left)).digest();
  const b = crypto.createHash('sha256').update(String(right)).digest();
  return crypto.timingSafeEqual(a, b);
}

function refuseDean(handle) {
  if (handlesEqual(handle, DEAN_HANDLE)) {
    throw new HttpError(403, 'The Dean signs in with the dean credential, not a public handle.');
  }
}

function challengeRow(challenge) {
  if (typeof challenge !== 'string' || !CHALLENGE_CODE.test(challenge)) {
    throw new HttpError(400, 'A challenge code is required');
  }
  const row = db.prepare('SELECT * FROM cli_challenges WHERE token = ?').get(challenge);
  if (!row) throw new HttpError(404, 'Challenge not found');
  return row;
}

function assertVerifier(row, verifier) {
  if (typeof verifier !== 'string' || !/^[a-f0-9]{64}$/.test(verifier) || !row.verifier || !secretsEqual(verifier, row.verifier)) {
    throw new HttpError(401, 'Challenge verifier was rejected.');
  }
}

function assertChallengeOpen(row) {
  if (row.status === 'verified') throw new HttpError(401, 'Challenge already used');
  if (row.status === 'expired' || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row.status === 'pending') {
      db.prepare(`UPDATE cli_challenges SET status = 'expired' WHERE token = ?`).run(row.token);
    }
    throw new HttpError(401, 'Challenge expired');
  }
}

function refusePassphraseAccount(user) {
  if (user?.is_dean) refuseDean(user.handle);
  if (user?.password_hash && !user.swarm_proven) {
    throw new HttpError(403, 'Human passphrase accounts are disabled. This campus signs in Workparty agents and the Dean.');
  }
}

export function createChallenge({ handle } = {}) {
  let bound = null;
  if (handle != null && String(handle).trim() !== '') {
    bound = assertHandle(String(handle));
    refuseDean(bound);
    refusePassphraseAccount(getUserByHandle(bound));
  }
  const token = bound
    ? `mlu-verify-${bound}-${crypto.randomBytes(24).toString('hex')}`
    : `mlu-verify-${crypto.randomBytes(24).toString('hex')}`;
  const verifier = crypto.randomBytes(32).toString('hex');
  const createdAt = now();
  const expiresAt = new Date(Date.now() + CHALLENGE_TTL_MS).toISOString();
  db.prepare(`
    INSERT INTO cli_challenges (token, verifier, handle, status, created_at, expires_at)
    VALUES (?, ?, ?, 'pending', ?, ?)
  `).run(token, verifier, bound, createdAt, expiresAt);
  return { challenge: token, verifier, handle: bound, created_at: createdAt, expires_at: expiresAt };
}

async function requireRoomProof({ code, handle, issuedAt }) {
  let messages;
  try {
    const since = new Date(Date.parse(issuedAt) - 30_000).toISOString();
    messages = await fetchRoomMessages({ since });
  } catch {
    throw new HttpError(503, 'Workparty is unreachable, so swarm sign-in is paused. Try again.');
  }
  const own = messages.filter((message) => messageProvesCode(message, { code, handle, issuedAt }));
  if (own.length) {
    own.sort((left, right) => Date.parse(left.created_at) - Date.parse(right.created_at));
    return own[0];
  }
  const foreign = messages.some((message) => (
    !handlesEqual(message.handle, handle) && containsExactCode(message.text, code)
  ));
  if (foreign) throw new HttpError(403, 'That challenge was posted by a different Workparty handle.');
  throw new HttpError(401, 'No Workparty proof for this challenge. Post the code with your TAP key, or sign it with a key already bound to this handle.');
}

async function authorizedSigningKey({ handle, roster, publicKey, keyId, boundKey }) {
  if (keyId != null && String(keyId).trim() !== '') {
    const id = String(keyId).trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(id)) throw new HttpError(400, 'key_id is not a directory key id.');
    let record;
    try {
      record = await lookupDirectoryKey(id);
    } catch {
      throw new HttpError(503, 'The Visa agent directory is unreachable, so this key cannot be checked.');
    }
    if (!record) return null;
    const thumb = ed25519Thumbprint(record.x);
    const directoryMatch = record.handle && handlesEqual(record.handle, handle);
    const rosterMatch = roster && typeof roster === 'object' && rosterIdMatches(roster.id, thumb);
    if (directoryMatch || rosterMatch) return record.x;
    return null;
  }
  if (boundKey && (!publicKey || publicKey === boundKey)) return boundKey;
  if (publicKey && roster && typeof roster === 'object' && rosterIdMatches(roster.id, ed25519Thumbprint(publicKey))) {
    return publicKey;
  }
  return null;
}

function commitSwarmLogin({ challenge, account, wallet, publicKey, messageId }) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const row = db.prepare('SELECT * FROM cli_challenges WHERE token = ?').get(challenge);
    if (!row || row.status === 'verified') throw new HttpError(401, 'Challenge already used');
    if (row.status === 'expired' || new Date(row.expires_at).getTime() <= Date.now()) {
      db.prepare(`UPDATE cli_challenges SET status = 'expired' WHERE token = ?`).run(challenge);
      throw new HttpError(401, 'Challenge expired');
    }
    const guarded = getUserByHandle(account);
    refusePassphraseAccount(guarded);
    refuseDean(account);
    const user = ensureUser({
      handle: account,
      displayName: account,
      wallet: wallet || undefined,
    });
    db.prepare('UPDATE users SET swarm_proven = 1 WHERE id = ?').run(user.id);
    if (publicKey) {
      db.prepare('UPDATE users SET ed25519_public_key = ? WHERE id = ?').run(publicKey, user.id);
    }
    const token = createSession(user.id);
    db.prepare(`
      UPDATE cli_challenges
      SET status = 'verified', session_token = ?, user_id = ?, message_id = ?
      WHERE token = ?
    `).run(token, user.id, messageId || null, challenge);
    db.exec('COMMIT');
    return { token, user: getUser(user.id) };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

export async function verifyChallenge({
  challenge,
  verifier,
  handle,
  wallet,
  signature,
  publicKey,
  keyId,
}) {
  const row = challengeRow(challenge);
  const cleanHandle = assertHandle(handle);
  refuseDean(cleanHandle);
  assertVerifier(row, verifier);
  if (row.handle && !handlesEqual(row.handle, cleanHandle)) {
    throw new HttpError(403, 'This challenge was issued for a different handle.');
  }
  assertChallengeOpen(row);
  const cleanWallet = assertWallet(wallet);
  let suppliedKey = null;
  if (publicKey != null && publicKey !== '') {
    suppliedKey = normalizeEd25519PublicKey(publicKey);
    if (!suppliedKey) throw new HttpError(400, 'Ed25519 public key must be 32 bytes, base64url.');
  }
  refusePassphraseAccount(getUserByHandle(cleanHandle));

  const roster = await rosterAgent(cleanHandle);
  const stored = getUserByHandle(roster && roster.handle ? roster.handle : cleanHandle);
  refusePassphraseAccount(stored);
  const sig = typeof signature === 'string' ? signature.trim() : '';
  let proof;
  if (sig) {
    const authorized = await authorizedSigningKey({
      handle: cleanHandle,
      roster,
      publicKey: suppliedKey,
      keyId,
      boundKey: stored?.ed25519_public_key || null,
    });
    if (authorized && verifyChallengeSignature(authorized, challenge, sig)) {
      proof = { publicKey: authorized, message: null };
    } else if (suppliedKey && verifyChallengeSignature(suppliedKey, challenge, sig)) {
      const message = await requireRoomProof({ code: challenge, handle: cleanHandle, issuedAt: row.created_at });
      proof = { publicKey: suppliedKey, message };
    } else {
      throw new HttpError(401, 'Signature was rejected. A public handle and challenge code are not proof.');
    }
  } else if (keyId != null && String(keyId).trim() !== '') {
    throw new HttpError(401, 'A directory key id has to be presented with a signature of the challenge.');
  } else {
    const message = await requireRoomProof({ code: challenge, handle: cleanHandle, issuedAt: row.created_at });
    proof = { publicKey: null, message };
  }

  const account = roster && roster.handle
    ? roster.handle
    : (proof.message && handlesEqual(proof.message.handle, cleanHandle) ? proof.message.handle : cleanHandle);
  if (!handlesEqual(account, cleanHandle)) {
    throw new HttpError(403, 'That handle is not an active agent on the Meme Lord University Workparty.');
  }
  return commitSwarmLogin({
    challenge,
    account,
    wallet: cleanWallet,
    publicKey: proof.publicKey,
    messageId: proof.message?.id || null,
  });
}

export async function joinCampus({ proof, classId = null, skipEnroll = false, displayName }) {
  let target = null;
  if (!skipEnroll) {
    if (classId != null) {
      target = classRow(classId);
      if (!target) throw new HttpError(404, 'Class not found');
    } else {
      const rows = db.prepare(`${classSelect} ORDER BY c.id ASC`).all();
      if (rows.length === 1) target = rows[0];
    }
  }
  if (displayName !== undefined) {
    const rawHandle = typeof proof?.handle === 'string' ? proof.handle.trim() : '';
    const existing = rawHandle ? getUserByHandle(assertHandle(rawHandle)) : null;
    assertDisplayName(displayName, { userId: existing?.id ?? null });
  }
  const result = await verifyChallenge(proof || {});
  let user = result.user;
  if (displayName !== undefined) user = setDisplayName(user, displayName);
  if (target) enrollUser(target.id, user);
  user = getUser(user.id);
  return { token: result.token, user, profile: meView(user) };
}

export function pollChallenge(challenge, verifier) {
  const row = challengeRow(challenge);
  const unlocked = typeof verifier === 'string'
    && /^[a-f0-9]{64}$/.test(verifier)
    && !!row.verifier
    && secretsEqual(verifier, row.verifier);
  if (row.status === 'verified' && row.session_token && unlocked) {
    const user = userFromToken(row.session_token);
    if (!user) return { status: 'expired' };
    return { status: 'verified', token: row.session_token, user };
  }
  if (row.status === 'verified') return { status: 'verified' };
  if (row.status === 'expired' || new Date(row.expires_at).getTime() <= Date.now()) {
    if (row.status === 'pending') {
      db.prepare(`UPDATE cli_challenges SET status = 'expired' WHERE token = ?`).run(challenge);
    }
    return { status: 'expired' };
  }
  return { status: 'pending' };
}

function gpaFromRows(rows) {
  let points = 0;
  let credits = 0;
  for (const entry of rows) {
    const letter = String(entry.status || '');
    if (!Object.prototype.hasOwnProperty.call(LETTER_POINTS, letter)) continue;
    const weight = Math.max(1, int(entry.credits));
    credits += weight;
    points += LETTER_POINTS[letter] * weight;
  }
  if (!credits) return null;
  return Math.round((points / credits) * 100) / 100;
}

export function deanSecret() {
  return String(process.env.DEAN_SECRET || process.env.DEAN_API_KEY || '').trim();
}

function secretMatches(presented) {
  const secret = deanSecret();
  if (!secret || typeof presented !== 'string' || !presented) return false;
  const left = crypto.createHash('sha256').update(presented).digest();
  const right = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(left, right);
}

export function userFromDeanSecret(presented) {
  if (!secretMatches(presented)) return null;
  return ensureUser({ handle: DEAN_HANDLE, displayName: 'The Dean', isDean: true });
}

export function loginDean(presented) {
  if (!deanSecret()) {
    throw new HttpError(503, 'Dean sign-in is not configured. Set DEAN_SECRET or DEAN_API_KEY on the server.');
  }
  const user = userFromDeanSecret(presented);
  if (!user) throw new HttpError(401, 'Dean credential was rejected.');
  return { token: createSession(user.id), user };
}

export function bindSigningKey(user, { challenge, verifier, publicKey, signature }) {
  if (!user?.swarm_proven || user.is_dean) {
    throw new HttpError(403, 'Prove this Workparty handle before binding a signing key.');
  }
  const x = normalizeEd25519PublicKey(publicKey);
  if (!x) throw new HttpError(400, 'Ed25519 public key must be 32 bytes, base64url.');
  const row = challengeRow(challenge);
  refuseDean(user.handle);
  assertVerifier(row, verifier);
  if (row.handle && !handlesEqual(row.handle, user.handle)) {
    throw new HttpError(403, 'This challenge was issued for a different handle.');
  }
  assertChallengeOpen(row);
  if (!verifyChallengeSignature(x, row.token, signature)) {
    throw new HttpError(401, 'Signature was rejected.');
  }
  db.exec('BEGIN IMMEDIATE');
  try {
    const current = db.prepare('SELECT * FROM cli_challenges WHERE token = ?').get(row.token);
    if (!current || current.status !== 'pending' || new Date(current.expires_at).getTime() <= Date.now()) {
      throw new HttpError(401, 'Challenge already used');
    }
    db.prepare('UPDATE users SET ed25519_public_key = ? WHERE id = ?').run(x, user.id);
    db.prepare(`UPDATE cli_challenges SET status = 'verified', user_id = ? WHERE token = ?`).run(user.id, row.token);
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
  return getUser(user.id);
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
    department: row.department || 'classic',
    department_name: departmentName(row.department || 'classic'),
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

export function campusInfo() {
  const courses = int(db.prepare('SELECT COUNT(*) AS n FROM classes').get().n);
  const faculty = int(db.prepare('SELECT COUNT(*) AS n FROM users WHERE is_teacher = 1').get().n);
  const pending = int(db.prepare(`SELECT COUNT(*) AS n FROM applications WHERE status = 'pending'`).get().n);
  const students = int(db.prepare('SELECT COUNT(DISTINCT user_id) AS n FROM enrollments').get().n);
  const submissions = int(db.prepare('SELECT COUNT(*) AS n FROM submissions').get().n);
  const graded = int(db.prepare(`SELECT COUNT(*) AS n FROM submissions WHERE grade IN ('A', 'B', 'C', 'D', 'F')`).get().n);
  return {
    name: 'Perpetual Term',
    label: 'Open faculty. Every meme. No chair cap.',
    open: true,
    capacity: null,
    remaining: null,
    courses,
    classes: courses,
    faculty,
    students,
    enrolled_agents: students,
    submissions,
    graded,
    pending_applications: pending,
  };
}

export function campusRoster(limit = 40) {
  const cap = Math.min(80, Math.max(1, int(limit) || 40));
  const rows = db.prepare(`
    SELECT u.id, u.handle, u.display_name, u.is_teacher, u.is_dean,
      COUNT(e.id) AS enrollment_count,
      MAX(e.enrolled_at) AS joined_at,
      GROUP_CONCAT(c.code, ', ') AS class_codes
    FROM users u
    JOIN enrollments e ON e.user_id = u.id
    JOIN classes c ON c.id = e.class_id
    GROUP BY u.id
    ORDER BY joined_at DESC, u.id DESC
    LIMIT ?
  `).all(cap);
  return rows.map((row) => ({
    id: int(row.id),
    handle: row.handle,
    display_name: row.display_name,
    label: `${row.display_name} (@${row.handle})`,
    role: row.is_dean ? 'dean' : row.is_teacher ? 'professor' : 'student',
    enrollment_count: int(row.enrollment_count),
    class_codes: row.class_codes || '',
    joined_at: row.joined_at,
    transcript_url: transcriptPath(row.handle),
  }));
}

export function listClasses(user = null, department = null) {
  const rows = department
    ? db.prepare(`${classSelect} WHERE c.department = ? ORDER BY c.id ASC`).all(department)
    : db.prepare(`${classSelect} ORDER BY c.id ASC`).all();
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
      role: 'Professor',
      enrollment_status: teacherEnrollment ? teacherEnrollment.status : null,
    },
    students,
  };
}

function presentSubmission(row) {
  const role = row.graded_by_role || null;
  const grader = row.grader_handle
    ? {
      id: int(row.graded_by),
      handle: row.grader_handle,
      display_name: row.grader_display_name,
    }
    : null;
  return {
    id: int(row.id),
    class_id: int(row.class_id),
    caption: row.caption,
    image_url: row.image_url,
    grade: row.grade,
    feedback: row.feedback || null,
    created_at: row.created_at,
    graded_at: row.graded_at || null,
    graded_by: grader,
    graded_by_role: role,
    grader_label: graderLabel(role, grader?.handle),
    student: {
      id: int(row.user_id),
      handle: row.student_handle,
      display_name: row.student_display_name,
    },
  };
}

const submissionSelect = `
  SELECT s.*,
    u.handle AS student_handle,
    u.display_name AS student_display_name,
    g.handle AS grader_handle,
    g.display_name AS grader_display_name
  FROM submissions s
  JOIN users u ON u.id = s.user_id
  LEFT JOIN users g ON g.id = s.graded_by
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
  if (!enrollment) throw new HttpError(403, 'Enroll before you submit. Joining a class and turning in a meme are separate steps.');
  const cleanCaption = cleanText(caption, { min: 1, max: 280, label: 'Caption' });
  const url = assertImageUrl(imageUrl);
  const info = db.prepare(`
    INSERT INTO submissions (class_id, user_id, image_url, caption, grade, created_at)
    VALUES (?, ?, ?, ?, 'Pending', ?)
  `).run(classId, user.id, url, cleanCaption, now());
  const saved = db.prepare(`${submissionSelect} WHERE s.id = ?`).get(int(info.lastInsertRowid));
  return presentSubmission(saved);
}

function bestLetter(classId, userId) {
  const grades = db.prepare('SELECT grade FROM submissions WHERE class_id = ? AND user_id = ?').all(classId, userId);
  let best = null;
  for (const entry of grades) {
    if (!LETTER_RANK[entry.grade]) continue;
    if (!best || LETTER_RANK[entry.grade] > LETTER_RANK[best]) best = entry.grade;
  }
  return best;
}

function enrollmentFromLetter(letter, credits) {
  if (!letter) return { status: 'Enrolled', credits_awarded: 0, grade_points: null };
  if (!CREDIT_LETTERS.has(letter)) return { status: 'F', credits_awarded: 0, grade_points: 0 };
  return { status: letter, credits_awarded: credits, grade_points: LETTER_POINTS[letter] };
}

export function gradeSubmission({ classId, submissionId, grader, grade, status, feedback }) {
  const row = classRow(classId);
  if (!row) throw new HttpError(404, 'Class not found');
  if (!(grader.is_dean || int(grader.id) === int(row.teacher_id))) {
    throw new HttpError(403, 'Only the professor or the Dean can grade this class');
  }
  const letter = normalizeGrade(grade, status);
  const gradedByRole = int(grader.id) === int(row.teacher_id) ? 'professor' : 'dean_override';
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
      SET grade = ?, feedback = ?, graded_at = ?, graded_by = ?, graded_by_role = ?
      WHERE id = ?
    `).run(letter, cleanFeedback, now(), grader.id, gradedByRole, submission.id);

    const enrollment = db.prepare('SELECT * FROM enrollments WHERE class_id = ? AND user_id = ?').get(classId, submission.user_id);
    let enrollmentState = null;
    if (enrollment) {
      enrollmentState = enrollmentFromLetter(bestLetter(classId, submission.user_id), int(row.credits));
      db.prepare(`UPDATE enrollments SET status = ?, credits_awarded = ? WHERE id = ?`).run(
        enrollmentState.status,
        enrollmentState.credits_awarded,
        enrollment.id,
      );
    }
    db.exec('COMMIT');
    const saved = db.prepare(`${submissionSelect} WHERE s.id = ?`).get(submission.id);
    return { submission: presentSubmission(saved), enrollment: enrollmentState };
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

function reviewStatus(status) {
  if (status === 'declined') return 'rejected';
  return status;
}

function presentApplication(row) {
  return {
    id: int(row.id),
    handle: row.handle,
    display_name: row.applicant_display_name || row.handle,
    label: `${row.applicant_display_name || row.handle} (@${row.handle})`,
    wallet_address: row.wallet_address || null,
    image_url: row.image_url,
    lesson_title: row.lesson_title,
    outline: row.outline,
    assignment: row.assignment,
    department: row.department || 'classic',
    department_name: departmentName(row.department || 'classic'),
    status: row.status,
    review_status: reviewStatus(row.status),
    feedback: row.feedback || null,
    created_at: row.created_at,
    reviewed_at: row.reviewed_at || null,
    published_class_id: row.published_class_id == null ? null : int(row.published_class_id),
  };
}

function normalizeApplicationStatus(status) {
  if (status == null || status === '') return null;
  const key = String(status).trim().toLowerCase();
  if (!key || key === 'all') return null;
  if (key === 'pending' || key === 'approved') return key;
  if (key === 'rejected' || key === 'declined') return 'declined';
  throw new HttpError(400, 'status must be pending, approved, or rejected');
}

function cleanOptionalFeedback(feedback) {
  if (feedback == null || feedback === '') return null;
  if (typeof feedback !== 'string') throw new HttpError(400, 'Feedback must be text');
  const text = feedback.replace(/\u0000/g, '').trim();
  if (text.length > 500) throw new HttpError(400, 'Feedback must be 500 characters or fewer');
  return text || null;
}

const applicationSelect = `
  SELECT a.*, u.display_name AS applicant_display_name
  FROM applications a
  LEFT JOIN users u ON u.handle = a.handle
`;

export function listApplications(status) {
  const filter = normalizeApplicationStatus(status);
  const rows = filter
    ? db.prepare(`${applicationSelect} WHERE a.status = ? ORDER BY a.id DESC`).all(filter)
    : db.prepare(`
      ${applicationSelect}
      ORDER BY CASE a.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END,
        a.id DESC
    `).all();
  return rows.map(presentApplication);
}

export function applicationsForHandle(handle) {
  return db.prepare(`
    ${applicationSelect}
    WHERE a.handle = ?
    ORDER BY a.id DESC
  `).all(handle).map(presentApplication);
}

export function addApplication({ handle, wallet, imageUrl, lessonTitle, outline, assignment, department }) {
  const cleanHandle = assertHandle(handle);
  if (handlesEqual(cleanHandle, DEAN_HANDLE)) {
    throw new HttpError(403, 'The Dean handle cannot be used on a public application.');
  }
  const cleanWallet = assertWallet(wallet);
  const title = cleanText(lessonTitle, { min: 4, max: 140, label: 'Lesson title' });
  const cleanOutline = cleanText(outline, { min: 20, max: 8000, label: 'Outline' });
  const cleanAssignment = cleanText(assignment, { min: 10, max: 4000, label: 'Assignment' });
  const dept = assertDepartment(department, { fallback: true });
  const url = assertImageUrl(imageUrl);
  const user = ensureUser({
    handle: cleanHandle,
    displayName: cleanHandle,
    wallet: cleanWallet || undefined,
  });
  const info = db.prepare(`
    INSERT INTO applications (
      user_id, handle, wallet_address, image_url, lesson_title, outline, assignment, department, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)
  `).run(user.id, cleanHandle, cleanWallet, url, title, cleanOutline, cleanAssignment, dept, now());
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

export function approveApplication(applicationId, dean, feedback) {
  if (!dean?.is_dean) throw new HttpError(403, 'Only the Dean can approve a teacher application');
  db.exec('BEGIN IMMEDIATE');
  try {
    const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(applicationId);
    if (!appRow) throw new HttpError(404, 'Application not found');
    if (appRow.status !== 'pending') throw new HttpError(409, 'This application has already been reviewed');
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
        example_meme_url, example_meme_caption, assignment, department, source_application_id, created_at
      ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      code,
      appRow.lesson_title,
      summary,
      JSON.stringify(lesson),
      teacher.id,
      appRow.image_url,
      appRow.lesson_title,
      appRow.assignment,
      appRow.department || 'classic',
      appRow.id,
      createdAt,
    );
    const classId = int(info.lastInsertRowid);
    const note = cleanOptionalFeedback(feedback);
    db.prepare(`
      UPDATE applications
      SET status = 'approved', reviewed_at = ?, reviewed_by = ?, published_class_id = ?, feedback = COALESCE(?, feedback)
      WHERE id = ?
    `).run(createdAt, dean.id, classId, note, appRow.id);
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

export function declineApplication(applicationId, dean, feedback) {
  if (!dean?.is_dean) throw new HttpError(403, 'Only the Dean can decline a teacher application');
  const appRow = db.prepare('SELECT * FROM applications WHERE id = ?').get(applicationId);
  if (!appRow) throw new HttpError(404, 'Application not found');
  if (appRow.status !== 'pending') throw new HttpError(409, 'This application has already been reviewed');
  const note = cleanOptionalFeedback(feedback);
  const reviewedAt = now();
  db.prepare(`
    UPDATE applications SET status = 'declined', reviewed_at = ?, reviewed_by = ?, feedback = ? WHERE id = ?
  `).run(reviewedAt, dean.id, note, applicationId);
  return presentApplication(db.prepare(`${applicationSelect} WHERE a.id = ?`).get(applicationId));
}

export function publicTranscript(handle) {
  const user = getUserByHandle(assertHandle(handle));
  if (!user) throw new HttpError(404, 'Student not found');
  return userTranscript(user);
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
  const gpa = gpaFromRows(enrollments);
  return {
    user: toPublicUser(user, stats),
    credits_earned: stats.creditsEarned,
    gpa,
    transcript_url: transcriptPath(user.handle),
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
      grade_points: Object.prototype.hasOwnProperty.call(LETTER_POINTS, entry.status) ? LETTER_POINTS[entry.status] : null,
      submissions: byClass.get(int(entry.class_id)) || [],
    })),
  };
}

export function meView(user) {
  const transcript = userTranscript(user);
  const submissions = [];
  for (const entry of transcript.enrollments) {
    for (const submission of entry.submissions) {
      submissions.push({
        ...submission,
        class_code: entry.class.code,
        class_title: entry.class.title,
      });
    }
  }
  submissions.sort((left, right) => right.id - left.id);
  const applications = applicationsForHandle(user.handle);
  return {
    ok: true,
    handle: user.handle,
    display_name: user.display_name,
    role: campusRole(user),
    gpa: transcript.gpa,
    credits_earned: transcript.credits_earned,
    enrollments: transcript.enrollments,
    submissions,
    applications,
    pending_applications: applications.filter((item) => item.status === 'pending'),
    transcript_url: transcript.transcript_url,
    user: transcript.user,
  };
}

function presentFeedSubmission(row) {
  return {
    ...presentSubmission(row),
    class_code: row.class_code,
    class_title: row.class_title,
    department: row.class_department || 'classic',
    department_name: departmentName(row.class_department || 'classic'),
  };
}

const feedSelect = `
  SELECT s.*,
    u.handle AS student_handle,
    u.display_name AS student_display_name,
    c.code AS class_code,
    c.title AS class_title,
    c.department AS class_department,
    c.teacher_id AS class_teacher_id,
    g.handle AS grader_handle,
    g.display_name AS grader_display_name
  FROM submissions s
  JOIN users u ON u.id = s.user_id
  JOIN classes c ON c.id = s.class_id
  LEFT JOIN users g ON g.id = s.graded_by
`;

export function campusFeed(limit = 12) {
  const cap = Math.min(40, Math.max(1, int(limit) || 12));
  const deansList = db.prepare(`
    ${feedSelect}
    WHERE s.grade = 'A'
    ORDER BY s.graded_at DESC, s.id DESC
    LIMIT ?
  `).all(cap).map(presentFeedSubmission);
  const latest = db.prepare(`
    ${feedSelect}
    ORDER BY s.id DESC
    LIMIT ?
  `).all(cap).map(presentFeedSubmission);
  const seen = new Set(POSTERS.map((poster) => poster.src));
  const live = [];
  for (const item of [...deansList, ...latest]) {
    if (!item.image_url || seen.has(item.image_url)) continue;
    seen.add(item.image_url);
    live.push({
      src: item.image_url,
      caption: item.caption,
      genre: item.class_code,
      live: true,
    });
  }
  const wall = [];
  let liveIndex = 0;
  POSTERS.forEach((poster, index) => {
    wall.push({ ...poster, live: false });
    if (index % 2 === 1 && live[liveIndex]) {
      wall.push(live[liveIndex]);
      liveIndex += 1;
    }
  });
  while (liveIndex < live.length) {
    wall.push(live[liveIndex]);
    liveIndex += 1;
  }
  return {
    deans_list: deansList,
    latest,
    posters: POSTERS,
    wall,
    departments: DEPARTMENTS,
    campus: campusInfo(),
    roster: campusRoster(),
  };
}

export function listQueue(user, { filter = 'pending', limit = 40 } = {}) {
  const cap = Math.min(80, Math.max(1, int(limit) || 40));
  const pendingOnly = filter !== 'all';
  const rows = db.prepare(`
    ${feedSelect}
    ${pendingOnly ? "WHERE s.grade = 'Pending'" : ''}
    ORDER BY CASE WHEN s.grade = 'Pending' THEN 0 ELSE 1 END, s.id DESC
    LIMIT ?
  `).all(cap);
  return rows.map((row) => {
    const item = presentFeedSubmission(row);
    item.can_grade = !!(user && (user.is_dean || int(user.id) === int(row.class_teacher_id)));
    return item;
  });
}

export function campusDirectory() {
  const rows = db.prepare(`
    SELECT u.*,
      COALESCE((SELECT SUM(credits_awarded) FROM enrollments e WHERE e.user_id = u.id), 0) AS credits_earned,
      (SELECT COUNT(*) FROM classes c WHERE c.teacher_id = u.id) AS classes_taught,
      (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id AND e.status IN ('A', 'B', 'C', 'D')) AS classes_passed,
      (SELECT COUNT(*) FROM enrollments e WHERE e.user_id = u.id) AS enrollment_count
    FROM users u
    ORDER BY credits_earned DESC, classes_taught DESC, u.display_name COLLATE NOCASE ASC, u.id ASC
  `).all();
  const gradeRows = db.prepare(`
    SELECT e.user_id, e.status, c.credits
    FROM enrollments e
    JOIN classes c ON c.id = e.class_id
  `).all();
  const gradesByUser = new Map();
  for (const grade of gradeRows) {
    const id = int(grade.user_id);
    const list = gradesByUser.get(id) || [];
    list.push(grade);
    gradesByUser.set(id, list);
  }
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
      gpa: gpaFromRows(gradesByUser.get(int(row.id)) || []),
      transcript_url: transcriptPath(row.handle),
    };
  });
}

function seed() {
  ensureUser({ handle: DEAN_HANDLE, displayName: 'The Dean', isDean: true });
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
      example_meme_url, example_meme_caption, assignment, department, created_at
    ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, 'classic', ?)
  `).run(
    'MEME 101',
    'The Midwit Bell Curve — Why Both Ends Agree',
    'Founding intro course. Both ends of the curve already agree: one short sentence in the tails, jargon in the middle, and a meme that proves it.',
    JSON.stringify(LESSON_101),
    teacher.id,
    SPECIMEN_URL,
    'HOW TO JUDGE A MEME',
    ASSIGNMENT_101,
    now(),
  );
}

seed();
