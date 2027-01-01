'use strict';
/** Zeitbasierte Einmal-Codes (RFC 6238) für die Zwei-Faktor-Anmeldung – kompatibel mit
 *  Google Authenticator, Microsoft Authenticator, 1Password, Apple-Passwörter usw. */
const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function b32encode(buf) {
  let bits = 0; let val = 0; let out = '';
  for (const b of buf) { val = (val << 8) | b; bits += 8; while (bits >= 5) { out += B32[(val >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(val << (5 - bits)) & 31];
  return out;
}
function b32decode(str) {
  const s = String(str).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0; let val = 0; const out = [];
  for (const c of s) { val = (val << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((val >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
function code(secret, t = Date.now(), step = 30) {
  const ctr = Buffer.alloc(8);
  ctr.writeBigUInt64BE(BigInt(Math.floor(t / 1000 / step)));
  const h = crypto.createHmac('sha1', b32decode(secret)).update(ctr).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 1000000).padStart(6, '0');
}
const newSecret = () => b32encode(crypto.randomBytes(20));
/** Prüft einen Code mit ±1 Zeitfenster; lastStep verhindert die Wiederverwendung. */
function verify(secret, input, lastStep = -1) {
  const c = String(input || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return -1;
  const now = Math.floor(Date.now() / 30000);
  for (const d of [0, -1, 1]) {
    const step = now + d;
    if (step <= lastStep) continue;
    const exp = code(secret, step * 30000);
    if (crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(c))) return step;
  }
  return -1;
}
const uri = (secret, label, issuer) => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(label)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=30`;

module.exports = { newSecret, verify, code, uri, b32encode, b32decode };
