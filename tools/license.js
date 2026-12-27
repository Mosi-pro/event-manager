#!/usr/bin/env node
'use strict';
/**
 * Lizenz-Generator für MOSI Media (wird NICHT mit dem Programm ausgeliefert).
 *
 *   Lizenz erstellen:
 *     node tools/license.js --key C:\pfad\lizenz-privat.pem --name "Firma GmbH" [--email kunde@firma.de]
 *                           [--edition Pro] [--max 200] [--expires 2027-12-31] [--out Firma.emlicense]
 *
 *   Lizenz prüfen:
 *     node tools/license.js --check "EM1.xxxxx.yyyyy"
 *
 *   Neues Schlüsselpaar (nur einmalig! Alte Lizenzen werden danach ungültig):
 *     node tools/license.js --keygen --key C:\pfad\lizenz-privat.pem
 *     → schreibt den öffentlichen Schlüssel in server/license.js; danach neu bauen.
 *
 * Der private Schlüssel (lizenz-privat.pem) darf niemals ins Repository, auf die
 * Website oder an Kunden gehen. Wer ihn hat, kann beliebig Lizenzen erzeugen.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { signLicense, verifyLicense } = require('../server/license');

function args(argv) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (!a.startsWith('--')) continue;
    const k = a.slice(2);
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) o[k] = true; else { o[k] = next; i++; }
  }
  return o;
}

function fail(msg) { console.error('Fehler: ' + msg); process.exit(1); }

const o = args(process.argv.slice(2));

if (o.check) {
  const r = verifyLicense(o.check);
  console.log(r.valid ? 'GÜLTIG' : 'UNGÜLTIG: ' + r.error);
  if (r.data) console.log(JSON.stringify(r.data, null, 2));
  process.exit(r.valid ? 0 : 2);
}

if (o.keygen) {
  if (!o.key || o.key === true) fail('--key <Pfad für den privaten Schlüssel> angeben');
  if (fs.existsSync(o.key)) fail(`${o.key} existiert bereits. Nicht überschreiben – sonst sind alle bisherigen Lizenzen ungültig.`);
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  fs.writeFileSync(o.key, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
  const pub = publicKey.export({ type: 'spki', format: 'pem' }).trim();
  const file = path.join(__dirname, '..', 'server', 'license.js');
  const src = fs.readFileSync(file, 'utf8').replace(/const PUBLIC_KEY_PEM = `[^`]+`;/, `const PUBLIC_KEY_PEM = \`${pub}\`;`);
  fs.writeFileSync(file, src);
  console.log(`Privater Schlüssel: ${o.key}\nÖffentlicher Schlüssel in server/license.js eingetragen. Programm neu bauen.`);
  process.exit(0);
}

if (!o.key || o.key === true) fail('--key <Pfad zu lizenz-privat.pem> angeben');
if (!o.name || o.name === true) fail('--name "<Kunde>" angeben');
if (o.expires && !/^\d{4}-\d{2}-\d{2}$/.test(o.expires)) fail('--expires im Format JJJJ-MM-TT');
const max = o.max ? Number(o.max) : null;
if (o.max && (!Number.isInteger(max) || max < 1)) fail('--max muss eine ganze Zahl ≥ 1 sein');

const data = {
  id: crypto.randomBytes(6).toString('hex').toUpperCase(),
  licensee: String(o.name).trim(),
  email: o.email && o.email !== true ? String(o.email).trim() : undefined,
  edition: o.edition && o.edition !== true ? String(o.edition) : 'Pro',
  maxParticipants: max || undefined,
  issued: new Date().toISOString().slice(0, 10),
  expires: o.expires || undefined,
};
const key = signLicense(data, fs.readFileSync(o.key, 'utf8'));
const check = verifyLicense(key);
if (!check.valid) fail('Der erzeugte Schlüssel passt nicht zum öffentlichen Schlüssel im Programm (' + check.error + '). Falscher privater Schlüssel?');

const out = o.out && o.out !== true ? o.out : `${data.licensee.replace(/[^A-Za-z0-9ÄÖÜäöüß_-]+/g, '_')}.emlicense`;
fs.writeFileSync(out, key + '\n');
console.log(`Lizenz für: ${data.licensee}  (Nr. ${data.id}, ${data.edition}${max ? `, max. ${max} Teilnehmer` : ''}${data.expires ? `, gültig bis ${data.expires}` : ', unbefristet'})`);
console.log(`Datei: ${path.resolve(out)}\n\n${key}\n`);

// Lizenzliste fortschreiben (liegt neben dem privaten Schlüssel)
const log = path.join(path.dirname(path.resolve(o.key)), 'ausgestellte-lizenzen.csv');
if (!fs.existsSync(log)) fs.writeFileSync(log, 'Nr;Kunde;E-Mail;Edition;Max;Ausgestellt;Gültig bis\n');
fs.appendFileSync(log, [data.id, data.licensee, data.email || '', data.edition, max || '', data.issued, data.expires || ''].join(';') + '\n');
