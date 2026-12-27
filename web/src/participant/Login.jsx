import React, { useEffect, useState } from 'react';
import { api, deviceId, storage } from '../lib/api.js';
import { Icon } from '../lib/icons.jsx';
import { applyBranding, BrandMark } from '../lib/brand.jsx';
import { Field } from '../lib/ui.jsx';

export function AuthBackdrop() {
  // Dezente Höhenlinien als Hintergrund (inline SVG, keine Bilder aus dem Netz)
  const rings = [];
  for (let i = 0; i < 14; i++) {
    const r = 60 + i * 38;
    rings.push(<ellipse key={i} cx="78%" cy="18%" rx={r * 1.35} ry={r} fill="none" stroke="rgba(255,255,255,0.045)" strokeWidth="1" />);
  }
  return (
    <svg className="auth-bg" width="100%" height="100%" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <radialGradient id="g1" cx="80%" cy="12%" r="65%">
          <stop offset="0" stopColor="#6f7f6c" stopOpacity="0.30" />
          <stop offset="0.5" stopColor="#2b332b" stopOpacity="0.12" />
          <stop offset="1" stopColor="#0a0a0b" stopOpacity="0" />
        </radialGradient>
        <radialGradient id="g2" cx="8%" cy="100%" r="55%">
          <stop offset="0" stopColor="#f2912c" stopOpacity="0.10" />
          <stop offset="1" stopColor="#0a0a0b" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="100%" height="100%" fill="url(#g1)" />
      <rect width="100%" height="100%" fill="url(#g2)" />
      {rings}
    </svg>
  );
}

export default function Login({ onJoined, notice }) {
  const [name, setName] = useState(() => storage.get('em_last_name') || '');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [info, setInfo] = useState(null);
  const [brand, setBrand] = useState(null);

  useEffect(() => {
    api('/api/info').then(setInfo).catch(() => setInfo(null));
    api('/api/branding').then((b) => { setBrand(b); applyBranding(b); }).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    if (name.trim().length < 2) return setError('Bitte gib einen Anzeigenamen mit mindestens 2 Zeichen ein.');
    if (!code.trim()) return setError('Bitte gib deinen Veranstaltungscode ein.');
    setBusy(true);
    try {
      const r = await api('/api/join', { method: 'POST', body: { name: name.trim(), code: code.trim(), deviceId: deviceId() } });
      storage.set('em_last_name', name.trim());
      onJoined(r.token);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-page">
      <AuthBackdrop />
      <div className="auth-card glass fade-in">
        <div className="row" style={{ gap: 12, marginBottom: 26 }}>
          <span className={`logo ${brand && brand.logo ? 'custom' : ''}`}><BrandMark branding={brand} size={32} /></span>
          <span className="label">{brand && brand.company ? brand.company : 'Event Manager'}</span>
        </div>
        <h1 className="display">{info ? info.eventName : 'Willkommen'}</h1>
        {info && info.subtitle ? <p className="muted mt-8" style={{ margin: '8px 0 0' }}>{info.subtitle}</p> : null}
        <p className="muted" style={{ margin: '14px 0 24px', fontSize: 14 }}>
          Melde dich mit deinem Namen und dem Veranstaltungscode an, den du vom Organisationsteam erhalten hast.
        </p>
        {notice ? <div className="form-error" style={{ marginBottom: 14 }}>{notice}</div> : null}
        <form className="col gap-14" onSubmit={submit} noValidate>
          <Field label="Anzeigename">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoComplete="nickname" placeholder="z. B. Alex M." autoFocus={!name} />
          </Field>
          <Field label="Veranstaltungscode">
            <input className="input code" value={code} onChange={(e) => setCode(e.target.value)} maxLength={40} autoCapitalize="characters" autoCorrect="off" spellCheck={false} autoComplete="off" placeholder="CODE" autoFocus={!!name} />
          </Field>
          {error ? <div className="form-error" role="alert">{error}</div> : null}
          <button className="btn primary block" style={{ height: 50, marginTop: 6 }} disabled={busy} type="submit">
            {busy ? <span className="spinner" style={{ borderTopColor: '#0b0b0c' }} /> : <>Beitreten <Icon name="arrowUpRight" size={16} /></>}
          </button>
        </form>
        <p className="dim tiny" style={{ marginTop: 18, marginBottom: 0 }}>
          Läuft komplett im lokalen Veranstaltungs-WLAN. Deine Anmeldung bleibt auf diesem Gerät gespeichert.
        </p>
      </div>
    </div>
  );
}
