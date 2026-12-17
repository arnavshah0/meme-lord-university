import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { lookup } from 'node:dns/promises';
import net from 'node:net';
import { HttpError, publicDir, uploadsDir } from './db.js';

const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const PRIVATE_V4 = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.168.0.0', 16],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function ipv4ToInt(ip) {
  return ip.split('.').reduce((acc, part) => ((acc << 8) + Number(part)) >>> 0, 0);
}

function inCidr(ip, base, bits) {
  const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
  return (ipv4ToInt(ip) & mask) === (ipv4ToInt(base) & mask);
}

function isPrivateIp(address) {
  const version = net.isIP(address);
  if (!version) return false;
  if (version === 4) return PRIVATE_V4.some(([base, bits]) => inCidr(address, base, bits));
  const lower = address.toLowerCase();
  if (lower === '::1' || lower === '::') return true;
  if (lower.startsWith('fc') || lower.startsWith('fd') || lower.startsWith('fe80')) return true;
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
  if (mapped) return isPrivateIp(mapped[1]);
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (mappedHex) {
    const hi = Number.parseInt(mappedHex[1], 16);
    const lo = Number.parseInt(mappedHex[2], 16);
    return isPrivateIp(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
  }
  return false;
}

function blockedHostname(hostname) {
  const host = String(hostname || '').toLowerCase().replace(/\.+$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host === 'metadata.google.internal' || host === 'metadata.google') return true;
  if (/^\d+$/.test(host)) return true;
  if (net.isIP(host)) return isPrivateIp(host);
  return false;
}

export function sniffImage(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  return null;
}

export function persistImage(buffer) {
  if (!Buffer.isBuffer(buffer)) throw new HttpError(400, 'Upload a PNG, JPG, or WebP image');
  if (buffer.length > MAX_IMAGE_BYTES) throw new HttpError(400, 'Image must be 8MB or smaller');
  const kind = sniffImage(buffer);
  if (!kind) throw new HttpError(400, 'Upload a PNG, JPG, or WebP image');
  const filename = `${crypto.randomBytes(16).toString('hex')}.${kind}`;
  const filePath = path.join(uploadsDir, filename);
  fs.writeFileSync(filePath, buffer);
  return { filePath, url: `/uploads/${filename}` };
}

export function decodeBase64Image(value) {
  if (typeof value !== 'string') throw new HttpError(400, 'image_base64 must be text');
  let raw = value.trim();
  const dataUrl = /^data:image\/(?:png|jpe?g|webp);base64,([a-z0-9+/=\s]+)$/i.exec(raw);
  if (dataUrl) raw = dataUrl[1];
  else if (raw.startsWith('data:')) throw new HttpError(400, 'image_base64 must be a PNG, JPG, or WebP data URL');
  raw = raw.replace(/\s/g, '');
  if (raw.length < 16 || !/^[A-Za-z0-9+/]+={0,2}$/.test(raw)) {
    throw new HttpError(400, 'image_base64 is not valid base64');
  }
  return Buffer.from(raw, 'base64');
}

function readCampusPath(urlPath) {
  const clean = String(urlPath || '').split('?')[0].split('#')[0];
  if (clean.includes('\0')) return null;
  if (clean.startsWith('/uploads/')) {
    const base = path.basename(clean);
    if (!/^[\w.-]+$/.test(base)) return null;
    const full = path.join(uploadsDir, base);
    if (!fs.existsSync(full)) return null;
    return fs.readFileSync(full);
  }
  if (clean.startsWith('/assets/')) {
    const rel = clean.slice('/assets/'.length);
    if (!rel || rel.split('/').some((part) => !part || part === '.' || part === '..')) return null;
    const root = path.join(publicDir, 'assets');
    const full = path.resolve(root, rel);
    if (full !== root && !full.startsWith(`${root}${path.sep}`)) return null;
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) return null;
    return fs.readFileSync(full);
  }
  return null;
}

function sameHost(urlHost, requestHost) {
  if (!requestHost) return false;
  const left = String(urlHost || '').toLowerCase();
  const right = String(requestHost).split(',')[0].trim().toLowerCase();
  return left === right || left === right.replace(/:\d+$/, '');
}

async function assertPublicUrl(url) {
  if (blockedHostname(url.hostname)) throw new HttpError(400, 'That image URL is not allowed');
  let records;
  try {
    records = await lookup(url.hostname, { all: true, verbatim: true });
  } catch {
    throw new HttpError(400, 'Could not resolve that image URL');
  }
  if (!records.length || records.some((record) => isPrivateIp(record.address))) {
    throw new HttpError(400, 'That image URL is not allowed');
  }
}

async function readLimited(response) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > MAX_IMAGE_BYTES) throw new HttpError(400, 'Image must be 8MB or smaller');
  if (!response.body) throw new HttpError(400, 'Could not fetch that image URL');
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_IMAGE_BYTES) {
      await reader.cancel().catch(() => {});
      throw new HttpError(400, 'Image must be 8MB or smaller');
    }
    chunks.push(Buffer.from(value));
  }
  return Buffer.concat(chunks);
}

async function fetchPublicImage(start) {
  let current = start;
  for (let hop = 0; hop < 3; hop += 1) {
    await assertPublicUrl(current);
    let response;
    try {
      response = await fetch(current, {
        redirect: 'manual',
        signal: AbortSignal.timeout(8000),
        headers: { 'User-Agent': 'MemeLordUniversity/1.0' },
      });
    } catch {
      throw new HttpError(400, 'Could not fetch that image URL');
    }
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      if (!location) throw new HttpError(400, 'Could not fetch that image URL');
      current = new URL(location, current);
      continue;
    }
    if (!response.ok) throw new HttpError(400, 'Could not fetch that image URL');
    return persistImage(await readLimited(response));
  }
  throw new HttpError(400, 'Could not fetch that image URL');
}

async function ingestUrl(raw, requestHost) {
  if (typeof raw !== 'string') throw new HttpError(400, 'image_url must be text');
  const value = raw.trim();
  if (!value || value.length > 2000) throw new HttpError(400, 'image_url must be an http(s) URL or a campus path');
  if (value.startsWith('/assets/') || value.startsWith('/uploads/')) {
    const bytes = readCampusPath(value);
    if (!bytes) throw new HttpError(400, 'That campus image was not found');
    return persistImage(bytes);
  }
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    throw new HttpError(400, 'image_url must be an http(s) URL or a campus path');
  }
  if (parsed.username || parsed.password) throw new HttpError(400, 'That image URL is not allowed');
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'image_url must be http or https');
  }
  if (sameHost(parsed.host, requestHost) && (parsed.pathname.startsWith('/assets/') || parsed.pathname.startsWith('/uploads/'))) {
    const bytes = readCampusPath(parsed.pathname);
    if (!bytes) throw new HttpError(400, 'That campus image was not found');
    return persistImage(bytes);
  }
  return fetchPublicImage(parsed);
}

export async function ingestImage({ file, base64, url, requestHost }) {
  if (file?.path) {
    const bytes = fs.readFileSync(file.path);
    fs.unlink(file.path, () => {});
    return persistImage(bytes);
  }
  if (typeof base64 === 'string' && base64.trim()) return persistImage(decodeBase64Image(base64));
  if (typeof url === 'string' && url.trim()) return ingestUrl(url, requestHost);
  throw new HttpError(400, 'Choose an image, or send image_base64 or image_url');
}
