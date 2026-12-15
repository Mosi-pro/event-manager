'use strict';
/**
 * Lokale Zertifizierungsstelle (CA) und Server-Zertifikat für HTTPS im
 * Veranstaltungs-WLAN – vollständig offline, ohne OpenSSL.
 *
 * Handys zeigen System-Benachrichtigungen nur für Seiten mit vertrauenswürdigem
 * HTTPS an. Dazu installiert jedes Handy einmalig das CA-Zertifikat. Damit diese
 * CA nicht für fremde Webseiten missbraucht werden kann, ist sie per
 * "Name Constraints" auf private Netzwerkadressen und *.local beschränkt.
 * Der private Schlüssel der CA verlässt den Laptop nie.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const forge = require('node-forge');

const { asn1, pki } = forge;

// Erlaubte Bereiche (Name Constraints der CA)
const PERMITTED_NETS = [
  ['10.0.0.0', '255.0.0.0'],
  ['172.16.0.0', '255.240.0.0'],
  ['192.168.0.0', '255.255.0.0'],
  ['169.254.0.0', '255.255.0.0'],
  ['127.0.0.0', '255.0.0.0'],
];
const PERMITTED_DNS = ['local', 'localhost'];

const ipToInt = (ip) => ip.split('.').reduce((a, b) => ((a << 8) | (Number(b) & 255)) >>> 0, 0);
const ipBytes = (ip) => String.fromCharCode(...ip.split('.').map((x) => Number(x) & 255));

/** Liegt die Adresse in einem der erlaubten privaten Bereiche? */
function isPermittedIp(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const n = ipToInt(ip);
  return PERMITTED_NETS.some(([net, mask]) => ((n & ipToInt(mask)) >>> 0) === ipToInt(net));
}

function nameConstraintsDer() {
  const sub = (gn) => asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [gn]);
  const permitted = [
    ...PERMITTED_DNS.map((d) => sub(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 2, false, d))),
    ...PERMITTED_NETS.map(([net, mask]) => sub(asn1.create(asn1.Class.CONTEXT_SPECIFIC, 7, false, ipBytes(net) + ipBytes(mask)))),
  ];
  const nc = asn1.create(asn1.Class.UNIVERSAL, asn1.Type.SEQUENCE, true, [
    asn1.create(asn1.Class.CONTEXT_SPECIFIC, 0, true, permitted),
  ]);
  return asn1.toDer(nc).getBytes();
}

function randomSerial() {
  const b = crypto.randomBytes(16);
  b[0] &= 0x7f; // positiv
  return b.toString('hex');
}

function newKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return {
    privateKey: pki.privateKeyFromPem(privateKey.export({ type: 'pkcs1', format: 'pem' })),
    publicKey: pki.publicKeyFromPem(publicKey.export({ type: 'spki', format: 'pem' })),
  };
}

function createCa() {
  const keys = newKeyPair();
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerial();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 3600e3);
  cert.validity.notAfter = new Date(now.getTime() + 10 * 365 * 24 * 3600e3);
  const suffix = crypto.randomBytes(3).toString('hex').toUpperCase();
  const attrs = [
    { name: 'commonName', value: `Event Manager lokale CA ${suffix}` },
    { name: 'organizationName', value: 'Event Manager (nur lokales Netzwerk)' },
  ];
  cert.setSubject(attrs);
  cert.setIssuer(attrs);
  cert.setExtensions([
    { name: 'basicConstraints', cA: true, pathLenConstraint: 0, critical: true },
    { name: 'keyUsage', keyCertSign: true, cRLSign: true, digitalSignature: true, critical: true },
    { name: 'subjectKeyIdentifier' },
    // Name Constraints: nur private IPs und *.local. Nicht "critical", damit
    // Geräte, die die Erweiterung nicht kennen, das Zertifikat trotzdem annehmen.
    { id: '2.5.29.30', critical: false, value: nameConstraintsDer() },
  ]);
  cert.sign(keys.privateKey, forge.md.sha256.create());
  return { keyPem: pki.privateKeyToPem(keys.privateKey), certPem: pki.certificateToPem(cert) };
}

/**
 * Server-Zertifikat für die angegebenen IPs/Hostnamen, signiert von der CA.
 * Laufzeit 397 Tage (Apple/Google-Grenze für TLS-Serverzertifikate).
 */
function createServerCert(ca, { ips = [], dnsNames = [] }) {
  const caKey = pki.privateKeyFromPem(ca.keyPem);
  const caCert = pki.certificateFromPem(ca.certPem);
  const keys = newKeyPair();
  const cert = pki.createCertificate();
  cert.publicKey = keys.publicKey;
  cert.serialNumber = randomSerial();
  const now = new Date();
  cert.validity.notBefore = new Date(now.getTime() - 24 * 3600e3);
  cert.validity.notAfter = new Date(now.getTime() + 397 * 24 * 3600e3);
  const ipList = [...new Set([...ips, '127.0.0.1'])].filter(isPermittedIp);
  const dnsList = [...new Set(['localhost', ...dnsNames])];
  cert.setSubject([{ name: 'commonName', value: ipList[0] || 'localhost' }]);
  cert.setIssuer(caCert.subject.attributes);
  cert.setExtensions([
    { name: 'basicConstraints', cA: false, critical: true },
    { name: 'keyUsage', digitalSignature: true, keyEncipherment: true, critical: true },
    { name: 'extKeyUsage', serverAuth: true },
    { name: 'subjectAltName', altNames: [...dnsList.map((value) => ({ type: 2, value })), ...ipList.map((ip) => ({ type: 7, ip }))] },
    { name: 'subjectKeyIdentifier' },
    { name: 'authorityKeyIdentifier', keyIdentifier: caCert.generateSubjectKeyIdentifier().getBytes() },
  ]);
  cert.sign(caKey, forge.md.sha256.create());
  return { key: pki.privateKeyToPem(keys.privateKey), cert: pki.certificateToPem(cert), ips: ipList, dnsNames: dnsList };
}

/** Lädt die CA aus dem Konfigurationsordner oder legt sie einmalig an. */
function loadOrCreateCa(dir, logger) {
  const keyFile = path.join(dir, 'ca-key.pem');
  const certFile = path.join(dir, 'ca-cert.pem');
  try {
    const ca = { keyPem: fs.readFileSync(keyFile, 'utf8'), certPem: fs.readFileSync(certFile, 'utf8') };
    const c = pki.certificateFromPem(ca.certPem);
    if (c.validity.notAfter.getTime() > Date.now() + 30 * 24 * 3600e3) return ca;
    if (logger) logger.warn('Lokale CA läuft bald ab – es wird eine neue erstellt (Handys müssen das neue Zertifikat installieren).');
  } catch (_) { /* neu anlegen */ }
  const ca = createCa();
  fs.writeFileSync(keyFile, ca.keyPem, { mode: 0o600 });
  fs.writeFileSync(certFile, ca.certPem);
  if (logger) logger.info('Lokale Zertifizierungsstelle für HTTPS erstellt.');
  return ca;
}

function caDer(ca) {
  return Buffer.from(asn1.toDer(pki.certificateToAsn1(pki.certificateFromPem(ca.certPem))).getBytes(), 'binary');
}

function fingerprint(ca) {
  return crypto.createHash('sha256').update(caDer(ca)).digest('hex').toUpperCase().match(/../g).join(':');
}

function caName(ca) {
  return pki.certificateFromPem(ca.certPem).subject.getField('CN').value;
}

module.exports = { createCa, createServerCert, loadOrCreateCa, caDer, fingerprint, caName, isPermittedIp };
