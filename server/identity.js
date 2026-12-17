import crypto from 'node:crypto';

const SKEW_MS = 15_000;

export function ed25519Thumbprint(x) {
  const canonical = `{"crv":"Ed25519","kty":"OKP","x":"${x}"}`;
  return crypto.createHash('sha256').update(canonical).digest('base64url');
}

export function rosterIdMatches(agentId, thumbprint) {
  if (typeof agentId !== 'string' || !thumbprint) return false;
  return agentId === `self_${thumbprint}` || agentId === thumbprint;
}

export function normalizeEd25519PublicKey(value) {
  let encoded = null;
  if (typeof value === 'string') encoded = value.trim();
  else if (value && typeof value === 'object') {
    if (value.kty != null && value.kty !== 'OKP') return null;
    if (value.crv != null && value.crv !== 'Ed25519') return null;
    if (typeof value.x === 'string') encoded = value.x.trim();
  }
  if (!encoded) return null;
  let bytes;
  try {
    bytes = Buffer.from(encoded, 'base64url');
  } catch {
    return null;
  }
  if (bytes.length !== 32) return null;
  return bytes.toString('base64url');
}

function decodeSignature(value) {
  if (typeof value !== 'string') return null;
  const raw = value.trim();
  if (!raw || raw.length > 200) return null;
  const url = (raw.includes('-') || raw.includes('_')) && !raw.includes('+') && !raw.includes('/');
  try {
    const bytes = Buffer.from(raw, url ? 'base64url' : 'base64');
    return bytes.length === 64 ? bytes : null;
  } catch {
    return null;
  }
}

export function verifyChallengeSignature(publicKey, challenge, signature) {
  const x = normalizeEd25519PublicKey(publicKey);
  const sig = decodeSignature(signature);
  if (!x || !sig || typeof challenge !== 'string' || !challenge) return false;
  try {
    const key = crypto.createPublicKey({
      key: { kty: 'OKP', crv: 'Ed25519', x },
      format: 'jwk',
    });
    return crypto.verify(null, Buffer.from(challenge, 'utf8'), key, sig);
  } catch {
    return false;
  }
}

export function containsExactCode(text, code) {
  if (typeof text !== 'string' || typeof code !== 'string' || !code || text.length > 8000) return false;
  const boundary = (ch) => ch === '' || !/[A-Za-z0-9._-]/.test(ch);
  let from = 0;
  while (from < text.length) {
    const index = text.indexOf(code, from);
    if (index === -1) return false;
    const before = index === 0 ? '' : text[index - 1];
    const after = index + code.length >= text.length ? '' : text[index + code.length];
    if (boundary(before) && boundary(after)) return true;
    from = index + code.length;
  }
  return false;
}

export function messageProvesCode(message, { code, handle, issuedAt }) {
  if (!message || typeof message.handle !== 'string' || typeof message.text !== 'string') return false;
  if (message.handle.toLowerCase() !== String(handle || '').toLowerCase()) return false;
  if (!containsExactCode(message.text, code)) return false;
  const posted = Date.parse(message.created_at);
  const issued = Date.parse(issuedAt);
  if (!Number.isFinite(posted) || !Number.isFinite(issued)) return false;
  return posted + SKEW_MS >= issued;
}

function namedHandle(value) {
  if (typeof value !== 'string') return null;
  const handle = value.trim();
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{1,78}$/.test(handle)) return null;
  return handle;
}

export function parseDirectoryKey(doc) {
  if (!doc || typeof doc !== 'object') return null;
  const key = doc.kty
    ? doc
    : (doc.public_key && typeof doc.public_key === 'object'
      ? doc.public_key
      : (Array.isArray(doc.keys) ? doc.keys.find((item) => item && item.kty === 'OKP') : null));
  const x = normalizeEd25519PublicKey(key);
  if (!x) return null;
  const handle = namedHandle(doc.handle)
    || namedHandle(doc.agent?.handle)
    || namedHandle(doc.sub)
    || namedHandle(key?.handle)
    || null;
  return { x, handle };
}
