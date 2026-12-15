'use strict';
const crypto = require('crypto');

const SCRYPT_PARAMS = { N: 16384, r: 8, p: 1, keylen: 64 };

/** Hash für den Admin-Code: scrypt mit zufälligem Salt. Format: scrypt$N$r$p$salt$hash */
function hashSecret(secret) {
  const salt = crypto.randomBytes(16);
  const { N, r, p, keylen } = SCRYPT_PARAMS;
  const hash = crypto.scryptSync(String(secret), salt, keylen, { N, r, p, maxmem: 64 * 1024 * 1024 });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

function verifySecret(secret, stored) {
  if (!stored || typeof stored !== 'string') return false;
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = crypto.scryptSync(String(secret), Buffer.from(saltB64, 'base64'), expected.length, {
    N: +N, r: +r, p: +p, maxmem: 64 * 1024 * 1024,
  });
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

function randomToken() {
  return crypto.randomBytes(32).toString('base64url');
}

/** Sitzungstoken werden nur als SHA-256-Hash gespeichert. */
function tokenHash(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

/** Einfacher Sliding-Window-Rate-Limiter im Speicher. */
class RateLimiter {
  constructor({ windowMs, max }) {
    this.windowMs = windowMs;
    this.max = max;
    this.hits = new Map();
    this.gc = setInterval(() => this.cleanup(), Math.max(windowMs, 30000));
    if (this.gc.unref) this.gc.unref();
  }

  /** true = erlaubt */
  hit(key) {
    const now = Date.now();
    const arr = (this.hits.get(key) || []).filter((t) => now - t < this.windowMs);
    if (arr.length >= this.max) {
      this.hits.set(key, arr);
      return false;
    }
    arr.push(now);
    this.hits.set(key, arr);
    return true;
  }

  retryAfter(key) {
    const arr = this.hits.get(key) || [];
    if (!arr.length) return 0;
    return Math.max(0, this.windowMs - (Date.now() - arr[0]));
  }

  cleanup() {
    const now = Date.now();
    for (const [k, arr] of this.hits) {
      const f = arr.filter((t) => now - t < this.windowMs);
      if (f.length) this.hits.set(k, f); else this.hits.delete(k);
    }
  }

  stop() { clearInterval(this.gc); }
}

// ---- Validierung ----------------------------------------------------------

// Steuerzeichen außer Zeilenumbruch und Tab entfernen.
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/g;

function cleanText(v, { max = 200, multiline = false, required = false, field = 'Feld' } = {}) {
  if (v === undefined || v === null) v = '';
  if (typeof v !== 'string' && typeof v !== 'number') throw new ValidationError(`${field}: ungültiger Wert`);
  let s = String(v).replace(/\r\n?/g, '\n').replace(CTRL, '');
  if (!multiline) s = s.replace(/\n/g, ' ');
  s = s.trim();
  if (multiline) s = s.replace(/\n{4,}/g, '\n\n\n');
  if (required && !s) throw new ValidationError(`${field} darf nicht leer sein`);
  if (s.length > max) throw new ValidationError(`${field} ist zu lang (max. ${max} Zeichen)`);
  return s;
}

function cleanBool(v) {
  return v === true || v === 1 || v === '1' || v === 'true' ? 1 : 0;
}

function cleanInt(v, { min = -Infinity, max = Infinity, field = 'Zahl', def } = {}) {
  if ((v === undefined || v === null || v === '') && def !== undefined) return def;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new ValidationError(`${field}: ungültige Zahl`);
  return n;
}

function cleanTime(v, field = 'Uhrzeit') {
  const s = String(v || '').trim();
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m || +m[1] > 23 || +m[2] > 59) throw new ValidationError(`${field}: Format HH:MM erwartet`);
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

function cleanDate(v, field = 'Datum') {
  const s = String(v || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(Date.parse(s + 'T00:00:00Z'))) {
    throw new ValidationError(`${field}: Format JJJJ-MM-TT erwartet`);
  }
  return s;
}

function cleanCode(v) {
  const s = cleanText(v, { max: 40, required: true, field: 'Veranstaltungscode' }).toUpperCase();
  if (!/^[A-Z0-9ÄÖÜ_\-]{2,40}$/.test(s)) {
    throw new ValidationError('Veranstaltungscode: nur Buchstaben, Ziffern, - und _ (2–40 Zeichen)');
  }
  return s;
}

class ValidationError extends Error {
  constructor(msg) { super(msg); this.status = 400; }
}

class HttpError extends Error {
  constructor(status, msg, reason) { super(msg); this.status = status; this.reason = reason; }
}

module.exports = {
  hashSecret, verifySecret, randomToken, tokenHash, RateLimiter,
  cleanText, cleanBool, cleanInt, cleanTime, cleanDate, cleanCode,
  ValidationError, HttpError,
};
