'use strict';
/**
 * Direkter E-Mail-Versand vom eigenen Server – ohne fremden Mailserver.
 *
 * Die Verwaltung liefert jede Mail selbst beim Mailserver des Empfängers ab
 * (MX-Eintrag, Port 25), signiert sie mit DKIM und versucht es bei vorüber-
 * gehenden Fehlern (z. B. Greylisting) später erneut.
 *
 * Damit die Mails angenommen werden, braucht die Absender-Domain einmalig
 * DNS-Einträge (SPF, DKIM, DMARC). dnsReport() zeigt und prüft sie.
 */
const dns = require('dns').promises;
const net = require('net');
const fs = require('fs');
const crypto = require('crypto');
const nodemailer = require('nodemailer');

const RETRY_MIN = [5, 15, 30, 60, 120, 240, 480, 720, 720, 720]; // Minuten bis zum nächsten Versuch
const GIVE_UP_MS = 2 * 24 * 3600000;

const domainOf = (addr) => String(addr || '').split('@').pop().toLowerCase();

/** Neues DKIM-Schlüsselpaar (RSA 2048). */
function newDkim() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'der' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  return { selector: 'em' + new Date().getFullYear(), privateKey, publicKey: publicKey.toString('base64') };
}

async function mxHosts(domain) {
  try {
    const r = await dns.resolveMx(domain);
    const list = r.filter((x) => x.exchange && x.exchange !== '.').sort((a, b) => a.priority - b.priority).map((x) => x.exchange);
    if (list.length) return list;
    if (r.length) throw Object.assign(new Error(`Die Domain ${domain} nimmt keine E-Mails an.`), { permanent: true });
  } catch (e) {
    if (e.permanent) throw e;
    if (e.code === 'ENOTFOUND' || e.code === 'ENODATA') {
      // Ohne MX-Eintrag ist laut Standard die Domain selbst der Mailserver
      try { await dns.resolve4(domain); return [domain]; } catch (_) { /* */ }
      throw Object.assign(new Error(`Die Domain ${domain} existiert nicht oder hat keinen Mailserver.`), { permanent: true });
    }
    throw new Error(`DNS-Abfrage für ${domain} fehlgeschlagen (${e.code || e.message}).`);
  }
  return [domain];
}

function explain(e, host) {
  const code = e.code || '';
  if (['ETIMEDOUT', 'ECONNREFUSED', 'ESOCKET', 'ECONNECTION'].includes(code) && !e.responseCode) {
    return `Keine Verbindung zu ${host} über Port 25 (${code}). Blockiert dein Server-Anbieter ausgehende Mails? Bei netcup lässt sich Port 25 über den Support freischalten.`;
  }
  const msg = String(e.response || e.message || e).replace(/\s+/g, ' ').slice(0, 240);
  return `${host}: ${msg}`;
}

function createDirect({ getCfg, getHelo, getDkim, queueFile, onLog }) {
  let queue = [];
  try { queue = JSON.parse(fs.readFileSync(queueFile, 'utf8')); } catch (_) { queue = []; }
  const saveQueue = () => { const t = queueFile + '.tmp'; fs.writeFileSync(t, JSON.stringify(queue), { mode: 0o600 }); fs.renameSync(t, queueFile); };

  /** Liefert eine Mail an genau einen Empfänger aus. Fehler tragen .permanent. */
  async function deliver(msg, rcpt) {
    const c = getCfg();
    const dk = getDkim();
    const hosts = await mxHosts(domainOf(rcpt));
    let last = null;
    for (const host of hosts.slice(0, 4)) {
      const t = nodemailer.createTransport({
        host, port: 25, secure: false, name: getHelo(),
        tls: { rejectUnauthorized: false }, // Empfänger-Server haben oft kein passendes Zertifikat; verschlüsselt wird trotzdem
        connectionTimeout: 15000, greetingTimeout: 20000, socketTimeout: 60000,
        dkim: dk ? { domainName: domainOf(c.fromEmail), keySelector: dk.selector, privateKey: dk.privateKey } : undefined,
      });
      try {
        await t.sendMail({ ...msg, envelope: { from: c.fromEmail, to: [rcpt] } });
        return;
      } catch (e) {
        last = Object.assign(new Error(explain(e, host)), { permanent: e.responseCode >= 500 && e.responseCode < 600 });
        if (last.permanent) throw last; // endgültige Ablehnung: andere MX-Server bringen nichts
      } finally { t.close(); }
    }
    throw last || new Error('Zustellung fehlgeschlagen');
  }

  const toWire = (msg) => ({ ...msg, attachments: (msg.attachments || []).map((a) => ({ filename: a.filename, contentType: a.contentType, content: Buffer.from(a.content).toString('base64'), encoding: 'base64' })) });

  /** Sendet an Empfänger und (optional) Kopie. Vorübergehende Fehler landen in der Warteschlange. */
  async function send(msg, { to, bcc, meta }) {
    const result = { ok: false, queued: false, error: '' };
    const targets = [to].concat(bcc && bcc !== to ? [bcc] : []);
    for (const rcpt of targets) {
      const main = rcpt === to;
      try {
        await deliver(msg, rcpt);
        if (main) result.ok = true;
      } catch (e) {
        if (!e.permanent) {
          queue.push({ id: crypto.randomUUID(), rcpt, main, msg: toWire(msg), meta, first: Date.now(), attempts: 1, next: Date.now() + RETRY_MIN[0] * 60000, error: e.message });
          saveQueue();
          if (main) { result.queued = true; result.ok = true; result.error = e.message; }
        } else if (main) {
          result.error = e.message;
        }
      }
    }
    return result;
  }

  let busy = false;
  async function processQueue() {
    if (busy || !queue.length) return;
    busy = true;
    try {
      const now = Date.now();
      for (const item of queue.filter((q) => q.next <= now)) {
        let done = false;
        try {
          await deliver(item.msg, item.rcpt);
          done = true;
          if (item.main) onLog({ ...item.meta, at: Date.now(), to: item.rcpt, ok: true, error: '', context: `${item.meta.context || ''} (zugestellt nach ${item.attempts + 1}. Versuch)`.trim() });
        } catch (e) {
          item.attempts += 1;
          item.error = e.message;
          if (e.permanent || Date.now() - item.first > GIVE_UP_MS) {
            done = true;
            if (item.main) onLog({ ...item.meta, at: Date.now(), to: item.rcpt, ok: false, error: (e.permanent ? '' : 'Nach 2 Tagen aufgegeben: ') + e.message, context: item.meta.context || '' });
          } else {
            item.next = Date.now() + RETRY_MIN[Math.min(item.attempts - 1, RETRY_MIN.length - 1)] * 60000;
          }
        }
        if (done) queue = queue.filter((q) => q.id !== item.id);
        saveQueue();
      }
    } finally { busy = false; }
  }
  const timer = setInterval(() => { processQueue().catch(() => {}); }, 60000);
  if (timer.unref) timer.unref();

  return { send, processQueue, pending: () => queue.map((q) => ({ to: q.rcpt, attempts: q.attempts, next: q.next, error: q.error, subject: q.msg.subject })) };
}

/* ------------------------------------------------------------- DNS-Prüfung */
async function txt(name) {
  try { return (await dns.resolveTxt(name)).map((parts) => parts.join('')); } catch (_) { return []; }
}
async function ipv4Of(host) {
  if (net.isIPv4(host)) return host;
  try { return (await dns.resolve4(host))[0] || ''; } catch (_) { return ''; }
}
function withTimeout(p, ms) { return Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('Zeitüberschreitung')), ms))]); }

/** Prüft, ob Port 25 nach außen offen ist (Verbindung zum Mailserver der eigenen Domain). */
async function port25(domain) {
  let host;
  try { host = (await mxHosts(domain))[0]; } catch (e) { return { ok: false, detail: e.message }; }
  return new Promise((resolve) => {
    const s = net.connect({ host, port: 25 });
    const end = (ok, detail) => { s.destroy(); resolve({ ok, detail, host }); };
    s.setTimeout(8000, () => end(false, `Keine Verbindung zu ${host} über Port 25 – ausgehende Mails werden vermutlich vom Server-Anbieter blockiert.`));
    s.once('data', (d) => end(/^220/.test(String(d)), `${host} antwortet`));
    s.once('error', (e) => end(false, `Keine Verbindung zu ${host} über Port 25 (${e.code}).`));
  });
}

/**
 * Erwartete DNS-Einträge für den Versand und ihr aktueller Stand.
 * Namen werden zusätzlich relativ zur Hauptdomain angegeben (so fragt Strato danach).
 */
async function dnsReport({ fromEmail, publicHost, dkim }) {
  const domain = domainOf(fromEmail);
  const labels = domain.split('.');
  const base = labels.slice(-2).join('.');
  const rel = (name) => (name === base ? '(Hauptdomain)' : name.slice(0, -(base.length + 1)));
  const ip = await ipv4Of(publicHost);
  const out = { domain, base, ip, records: [], ptr: null, port25: null };
  if (!domain || !ip) return out;

  const spfNow = (await txt(domain)).find((t) => /^v=spf1\b/i.test(t)) || '';
  const spfOk = spfNow.split(/\s+/).some((p) => p.replace(/^\+/, '') === `ip4:${ip}` || p === `ip4:${ip}/32`);
  const spfWant = spfNow ? spfNow.replace(/^v=spf1/i, `v=spf1 ip4:${ip}`) : `v=spf1 ip4:${ip} ~all`;
  out.records.push({ id: 'spf', label: 'SPF (erlaubt deinem Server das Senden)', type: 'TXT', name: domain, rel: rel(domain), value: spfOk ? spfNow : spfWant, ok: spfOk, now: spfNow, replace: !!spfNow && !spfOk });

  const dkName = `${dkim.selector}._domainkey.${domain}`;
  const dkWant = `v=DKIM1; k=rsa; p=${dkim.publicKey}`;
  const dkNow = (await txt(dkName)).join(' ');
  out.records.push({ id: 'dkim', label: 'DKIM (digitale Unterschrift)', type: 'TXT', name: dkName, rel: rel(dkName), value: dkWant, ok: dkNow.replace(/\s+/g, '').includes(`p=${dkim.publicKey}`), now: dkNow });

  const dmName = `_dmarc.${domain}`;
  let dmNow = (await txt(dmName)).find((t) => /^v=DMARC1/i.test(t)) || '';
  if (!dmNow && domain !== base) dmNow = (await txt(`_dmarc.${base}`)).find((t) => /^v=DMARC1/i.test(t)) || '';
  out.records.push({ id: 'dmarc', label: 'DMARC (Richtlinie)', type: 'TXT', name: dmName, rel: rel(dmName), value: 'v=DMARC1; p=none', ok: !!dmNow, now: dmNow });

  try {
    const names = await withTimeout(dns.reverse(ip), 6000);
    const name = names[0] || '';
    let fwd = false;
    if (name) { try { fwd = (await dns.resolve4(name)).includes(ip); } catch (_) { /* */ } }
    out.ptr = { ip, name, ok: !!name && fwd };
  } catch (_) { out.ptr = { ip, name: '', ok: false }; }

  out.port25 = await port25(domain);
  return out;
}

module.exports = { createDirect, newDkim, dnsReport, domainOf };
