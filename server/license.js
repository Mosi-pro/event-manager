'use strict';
/**
 * Lizenzprüfung – vollständig offline.
 *
 * Ein Lizenzschlüssel ist ein mit Ed25519 signierter Datensatz:
 *   EM1.<Daten als base64url-JSON>.<Signatur base64url>
 * Signiert wird mit dem privaten Schlüssel von MOSI Media (liegt NICHT im Programm,
 * siehe tools/license.js). Das Programm enthält nur den öffentlichen Schlüssel und
 * kann damit prüfen, ob ein Schlüssel echt und unverändert ist.
 *
 * Ohne gültige Lizenz läuft das Programm als Testversion: alle Funktionen,
 * aber höchstens TRIAL_MAX_PARTICIPANTS gleichzeitig angemeldete Teilnehmer
 * und der Hinweis „Testversion“ in PDFs.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PUBLIC_KEY_PEM = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEA2jmNOLpbos3YINdc2gY01V76Iy0DkkGo0JI3KxiWZb0=
-----END PUBLIC KEY-----`;

const TRIAL_MAX_PARTICIPANTS = 10;
const PREFIX = 'EM1';

function canonical(data) {
  // Feste Feldreihenfolge, damit Signatur und Prüfung dieselben Bytes sehen
  const keys = ['id', 'licensee', 'email', 'edition', 'maxParticipants', 'issued', 'expires'];
  const out = {};
  for (const k of keys) if (data[k] !== undefined && data[k] !== null && data[k] !== '') out[k] = data[k];
  return out;
}

/** Erstellt einen Schlüssel (nur im Generator-Werkzeug verwendet). */
function signLicense(data, privateKeyPem) {
  const payload = Buffer.from(JSON.stringify(canonical(data)), 'utf8').toString('base64url');
  const sig = crypto.sign(null, Buffer.from(`${PREFIX}.${payload}`), crypto.createPrivateKey(privateKeyPem)).toString('base64url');
  return `${PREFIX}.${payload}.${sig}`;
}

/** Prüft einen Schlüssel. Gibt { valid, data, error } zurück. */
function verifyLicense(key, { publicKeyPem = PUBLIC_KEY_PEM, now = Date.now() } = {}) {
  const k = String(key || '').replace(/\s+/g, '');
  const parts = k.split('.');
  if (parts.length !== 3 || parts[0] !== PREFIX) return { valid: false, error: 'Das ist kein gültiger Lizenzschlüssel (Format).' };
  let ok = false;
  try {
    ok = crypto.verify(null, Buffer.from(`${parts[0]}.${parts[1]}`), crypto.createPublicKey(publicKeyPem), Buffer.from(parts[2], 'base64url'));
  } catch (_) { ok = false; }
  if (!ok) return { valid: false, error: 'Der Lizenzschlüssel ist ungültig oder wurde verändert.' };
  let data;
  try { data = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')); } catch (_) { return { valid: false, error: 'Lizenzdaten nicht lesbar.' }; }
  if (!data || typeof data.licensee !== 'string' || !data.id) return { valid: false, error: 'Lizenzdaten unvollständig.' };
  if (data.expires && /^\d{4}-\d{2}-\d{2}$/.test(data.expires) && now > Date.parse(data.expires + 'T23:59:59Z')) {
    return { valid: false, expired: true, data, error: `Die Lizenz ist am ${data.expires.split('-').reverse().join('.')} abgelaufen.` };
  }
  return { valid: true, data };
}

/** Lizenzverwaltung für einen Server (Schlüssel liegt im config-Ordner, nicht in der Datenbank). */
class LicenseManager {
  constructor(configDir, { publicKeyPem, trialMax } = {}) {
    this.file = path.join(configDir, 'license.key');
    this.publicKeyPem = publicKeyPem || PUBLIC_KEY_PEM;
    this.trialMax = trialMax || TRIAL_MAX_PARTICIPANTS;
    this.key = '';
    this.load();
  }

  load() {
    try { this.key = fs.readFileSync(this.file, 'utf8').trim(); } catch (_) { this.key = ''; }
  }

  check() { return this.key ? verifyLicense(this.key, { publicKeyPem: this.publicKeyPem }) : { valid: false, error: '' }; }

  install(key) {
    const r = verifyLicense(key, { publicKeyPem: this.publicKeyPem });
    if (!r.valid) {
      const e = new Error(r.error || 'Ungültiger Lizenzschlüssel');
      e.status = 400;
      throw e;
    }
    const clean = String(key).replace(/\s+/g, '');
    fs.writeFileSync(this.file + '.tmp', clean);
    fs.renameSync(this.file + '.tmp', this.file);
    this.key = clean;
    return r;
  }

  remove() {
    try { fs.unlinkSync(this.file); } catch (_) { /* nicht vorhanden */ }
    this.key = '';
  }

  /** Öffentliche Zusammenfassung (ohne den Schlüssel selbst). */
  info() {
    const r = this.check();
    const d = r.data || {};
    const licensed = !!r.valid;
    return {
      licensed,
      trial: !licensed,
      licensee: licensed ? d.licensee : null,
      edition: licensed ? (d.edition || 'Pro') : null,
      expires: d.expires || null,
      issued: d.issued || null,
      id: licensed ? d.id : null,
      maxParticipants: licensed ? (d.maxParticipants || null) : this.trialMax,
      error: r.error || null,
      expired: !!r.expired,
    };
  }

  /** Höchstzahl gleichzeitig angemeldeter Teilnehmer (null = unbegrenzt). */
  maxParticipants() { return this.info().maxParticipants; }
}

module.exports = { LicenseManager, verifyLicense, signLicense, TRIAL_MAX_PARTICIPANTS, PUBLIC_KEY_PEM };
