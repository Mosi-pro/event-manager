'use strict';
/**
 * E-Mail-Versand der Kundenverwaltung: SMTP, Vorlagen, Versandprotokoll.
 *
 * Vorlagen enthalten Platzhalter in doppelten geschweiften Klammern, z. B. {{kunde}}.
 * Jede Mail wird als HTML (schlichtes, seriöses Layout) und als reiner Text verschickt.
 */
const nodemailer = require('nodemailer');

const TEMPLATES = {
  zugang: {
    label: 'Zugangsdaten (neuer Kunde)',
    hint: 'Wird beim Anlegen eines Kunden mit E-Mail-Adresse automatisch versendet (abschaltbar).',
    subject: 'Ihr Zugang zum Event Manager – {{kunde}}',
    body: `Guten Tag {{anrede_name}},

Ihr Event-Manager-Bereich ist eingerichtet und ab sofort erreichbar.

Teilnehmer-Bereich: {{teilnehmer_url}}
Admin-Bereich: {{admin_url}}
Admin-Code: {{admin_code}}

So starten Sie:
1. Öffnen Sie den Admin-Bereich im Browser und melden Sie sich mit dem Admin-Code an.
2. Legen Sie Ihre Veranstaltung, den Zeitplan und die Zugangscodes für Ihr Team an.
3. Ihr Team öffnet den Teilnehmer-Bereich im Browser oder in der Event-Manager-App und meldet sich mit seinem Zugangscode an.

{{lizenz_zeile}}

Bitte bewahren Sie den Admin-Code sorgfältig auf und geben Sie ihn nur an Personen weiter, die die Veranstaltung verwalten.

Bei Fragen antworten Sie einfach auf diese E-Mail.`,
  },
  lizenz: {
    label: 'Lizenzschlüssel',
    hint: 'Versand einer Lizenz (z. B. für die Windows-Version). Die Lizenzdatei wird angehängt.',
    subject: 'Ihre Event-Manager-Lizenz {{lizenz_nr}}',
    body: `Guten Tag {{anrede_name}},

vielen Dank für Ihr Vertrauen. Anbei erhalten Sie Ihre Lizenz für den Event Manager.

Lizenznehmer: {{lizenznehmer}}
Lizenz-Nr.: {{lizenz_nr}}
Edition: {{edition}}
Teilnehmer: {{max_teilnehmer}}
Gültig bis: {{gueltig_bis}}

Aktivierung: Im Admin-Bereich unter Einstellungen → Lizenz auf „Lizenzdatei laden“ klicken und die angehängte Datei wählen – oder den folgenden Schlüssel einfügen und auf „Aktivieren“ klicken:

{{lizenzschluessel}}

Bei Fragen antworten Sie einfach auf diese E-Mail.`,
  },
  admincode: {
    label: 'Neuer Admin-Code',
    hint: 'Optional nach „Neuen Admin-Code vergeben“.',
    subject: 'Neuer Admin-Code für Ihren Event Manager',
    body: `Guten Tag {{anrede_name}},

für Ihren Event-Manager-Bereich wurde ein neuer Admin-Code vergeben. Der bisherige Code ist nicht mehr gültig.

Admin-Bereich: {{admin_url}}
Neuer Admin-Code: {{admin_code}}

Falls Sie diese Änderung nicht veranlasst haben, melden Sie sich bitte umgehend bei uns.`,
  },
  erinnerung: {
    label: 'Lizenz läuft ab (Erinnerung)',
    hint: 'Automatisch vor Ablauf einer Lizenz (Zeitpunkte unter Automatik einstellbar).',
    subject: 'Ihre Event-Manager-Lizenz läuft am {{gueltig_bis}} ab',
    body: `Guten Tag {{anrede_name}},

Ihre Event-Manager-Lizenz {{lizenz_nr}} ({{edition}}) ist noch {{tage}} Tage gültig und läuft am {{gueltig_bis}} ab.

Damit Ihr Team ohne Unterbrechung weiterarbeiten kann, verlängern wir die Lizenz gerne rechtzeitig. Antworten Sie einfach auf diese E-Mail – wir melden uns mit einem Angebot.

Nach Ablauf läuft der Event Manager als Testversion mit höchstens 10 Teilnehmern weiter; Ihre Daten bleiben vollständig erhalten.`,
  },
  frei: {
    label: 'Freie Nachricht',
    hint: 'Für individuelle Nachrichten an einen Kunden.',
    subject: 'Event Manager – {{kunde}}',
    body: `Guten Tag {{anrede_name}},

`,
  },
};

const DEFAULTS = {
  host: '', port: 465, security: 'ssl', user: '', pass: '',
  fromName: 'MOSI Media', fromEmail: '', replyTo: '', adminEmail: '', bccAdmin: true,
  autoWelcome: true, remindersEnabled: true, reminderDays: [30, 7],
  templates: {},
};

const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (tpl, vars) => String(tpl || '').replace(/\{\{\s*([a-z_]+)\s*\}\}/g, (m, k) => (vars[k] == null ? '' : String(vars[k])));

function createMailer({ getSettings, getCompany, onLog }) {
  const cfg = () => Object.assign({}, DEFAULTS, getSettings() || {});
  const configured = () => { const c = cfg(); return !!(c.host && c.fromEmail); };

  function template(id) {
    const base = TEMPLATES[id];
    if (!base) throw new Error('Unbekannte Vorlage');
    const own = cfg().templates[id] || {};
    return { id, label: base.label, hint: base.hint, subject: own.subject || base.subject, body: own.body || base.body, custom: !!(own.subject || own.body) };
  }
  const templates = () => Object.keys(TEMPLATES).map(template);

  function signature() {
    const co = getCompany() || {};
    return [co.name, co.owner, co.street, [co.zip, co.city].filter(Boolean).join(' '), co.phone ? 'Tel. ' + co.phone : '', co.email, co.web].filter(Boolean);
  }

  /** Text → seriöses HTML: Absätze, Links, Schlüsselzeilen hervorgehoben. */
  function toHtml(text, subject) {
    const co = getCompany() || {};
    const paras = String(text).trim().split(/\n{2,}/).map((p) => {
      const lines = p.split('\n');
      if (lines.length > 1 && lines.every((l) => /^[^:]{2,30}: \S/.test(l))) {
        return `<table role="presentation" cellpadding="0" cellspacing="0" style="margin:6px 0 18px;border-collapse:collapse;width:100%;background:#f6f6f7;border-radius:8px">${lines.map((l) => { const i = l.indexOf(': '); return `<tr><td style="padding:9px 14px;color:#6b6b72;font-size:13px;white-space:nowrap;vertical-align:top">${esc(l.slice(0, i))}</td><td style="padding:9px 14px;font-size:14px;color:#111;word-break:break-all">${linkify(esc(l.slice(i + 2)))}</td></tr>`; }).join('')}</table>`;
      }
      if (/^EM1\.[\w.-]{40,}$/.test(p.trim())) return `<div style="font-family:Consolas,Menlo,monospace;font-size:11px;word-break:break-all;background:#f6f6f7;border-radius:8px;padding:12px 14px;margin:6px 0 18px;color:#333">${esc(p.trim())}</div>`;
      return `<p style="margin:0 0 16px;font-size:15px;line-height:1.6;color:#222">${linkify(esc(p)).replace(/\n/g, '<br>')}</p>`;
    }).join('');
    const sig = signature();
    return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#eeeef0;font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#eeeef0;padding:28px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border-radius:12px;overflow:hidden">
<tr><td style="background:#0b0b0c;padding:22px 30px;color:#f4f4f5;font-size:17px;letter-spacing:.01em">
<span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:#f2912c;margin-right:10px"></span>Event Manager<span style="color:#8a8a90;font-size:13px;float:right;line-height:24px">${esc(co.name || '')}</span></td></tr>
<tr><td style="padding:32px 30px 12px">${paras}</td></tr>
<tr><td style="padding:0 30px 30px"><p style="margin:0;font-size:15px;color:#222">Mit freundlichen Grüßen<br>${esc(co.owner || co.name || '')}</p></td></tr>
<tr><td style="padding:18px 30px;background:#f6f6f7;color:#8a8a90;font-size:12px;line-height:1.6">${sig.map(esc).join(' · ')}</td></tr>
</table></td></tr></table></body></html>`;
  }
  const linkify = (s) => s.replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" style="color:#c06a10">$1</a>');

  function render(id, vars, override) {
    const t = template(id);
    const subject = fill((override && override.subject) || t.subject, vars).replace(/\s+/g, ' ').trim();
    const body = fill((override && override.body) || t.body, vars).replace(/\n{3,}/g, '\n\n').trim();
    const sig = signature();
    const text = `${body}\n\nMit freundlichen Grüßen\n${(getCompany() || {}).owner || (getCompany() || {}).name || ''}\n\n--\n${sig.join('\n')}`;
    return { subject, text, html: toHtml(body, subject) };
  }

  function transport() {
    const c = cfg();
    return nodemailer.createTransport({
      host: c.host, port: Number(c.port) || 465, secure: c.security === 'ssl', requireTLS: c.security === 'starttls',
      auth: c.user ? { user: c.user, pass: c.pass } : undefined,
      connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 30000,
    });
  }

  /** Versendet eine Mail. Gibt { ok, error } zurück und protokolliert. */
  async function send({ to, template: id, vars = {}, override, attachments, context }) {
    const c = cfg();
    const entry = { at: Date.now(), to, template: id, subject: '', ok: false, error: '', context: context || '' };
    try {
      if (!configured()) throw new Error('E-Mail-Versand ist nicht eingerichtet (Einstellungen → E-Mail).');
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(to || ''))) throw new Error('Keine gültige Empfängeradresse.');
      const m = render(id, vars, override);
      entry.subject = m.subject;
      await transport().sendMail({
        from: { name: c.fromName || (getCompany() || {}).name || 'Event Manager', address: c.fromEmail },
        to, replyTo: c.replyTo || undefined,
        bcc: c.bccAdmin && c.adminEmail && c.adminEmail !== to ? c.adminEmail : undefined,
        subject: m.subject, text: m.text, html: m.html, attachments,
      });
      entry.ok = true;
    } catch (e) {
      entry.error = String(e.message || e).slice(0, 300);
    }
    onLog(entry);
    return entry;
  }

  async function verify() {
    if (!configured()) throw new Error('Bitte zuerst Server und Absenderadresse eintragen.');
    await transport().verify();
    return true;
  }

  return { TEMPLATES, DEFAULTS, cfg, configured, template, templates, render, send, verify };
}

module.exports = { createMailer, TEMPLATES, DEFAULTS, fill };
