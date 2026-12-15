// Wiederverwendbare UI-Bausteine.
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Icon } from './icons.jsx';

// ---- Toasts -----------------------------------------------------------------
const ToastCtx = createContext(() => {});
export const useToast = () => useContext(ToastCtx);

export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const push = useCallback((t) => {
    const id = Math.random().toString(36).slice(2);
    const item = typeof t === 'string' ? { id, body: t } : { id, ...t };
    setItems((x) => [...x.slice(-3), item]);
    setTimeout(() => setItems((x) => x.filter((y) => y.id !== id)), item.duration || (item.type === 'error' ? 6000 : 4000));
  }, []);
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="toasts" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.type || ''}`} onClick={() => setItems((x) => x.filter((y) => y.id !== t.id))}>
            {t.title ? <div className="t-title">{t.title}</div> : null}
            {t.body ? <div className="pre muted">{t.body}</div> : null}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  );
}

// ---- Modal ------------------------------------------------------------------
export function Modal({ title, onClose, children, footer, wide }) {
  const ref = useRef(null);
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose && onClose(); };
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);
  return (
    <div className="modal-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget && onClose) onClose(); }}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="row-between" style={{ marginBottom: 18 }}>
          <h2 className="h1" style={{ fontSize: 24 }}>{title}</h2>
          {onClose ? <button className="icon-btn sm" onClick={onClose} aria-label="Schließen"><Icon name="x" size={16} /></button> : null}
        </div>
        {children}
        {footer ? <div className="row mt-24" style={{ justifyContent: 'flex-end', flexWrap: 'wrap' }}>{footer}</div> : null}
      </div>
    </div>
  );
}

// ---- Bestätigung ------------------------------------------------------------
const ConfirmCtx = createContext(null);
export const useConfirm = () => useContext(ConfirmCtx);

export function ConfirmProvider({ children }) {
  const [state, setState] = useState(null);
  const confirm = useCallback((opts) => new Promise((resolve) => setState({ ...opts, resolve })), []);
  const close = (v) => { state && state.resolve(v); setState(null); };
  return (
    <ConfirmCtx.Provider value={confirm}>
      {children}
      {state ? (
        <Modal title={state.title || 'Bist du sicher?'} onClose={() => close(false)}
          footer={<>
            <button className="btn ghost" onClick={() => close(false)}>Abbrechen</button>
            <button className={`btn ${state.danger ? 'danger' : 'primary'}`} onClick={() => close(true)} autoFocus>{state.confirmLabel || 'Bestätigen'}</button>
          </>}>
          <p className="muted pre" style={{ margin: 0 }}>{state.body}</p>
        </Modal>
      ) : null}
    </ConfirmCtx.Provider>
  );
}

// ---- Formularelemente --------------------------------------------------------
export function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint ? <small className="dim tiny" style={{ paddingLeft: 4 }}>{hint}</small> : null}
    </label>
  );
}

export function Switch({ checked, onChange, disabled, label }) {
  return (
    <label className="switch" title={label}>
      <input type="checkbox" checked={!!checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} aria-label={label} />
      <span className="track" /><span className="thumb" />
    </label>
  );
}

export function Empty({ icon = 'info', title, children }) {
  return (
    <div className="empty">
      <div className="empty-ico"><Icon name={icon} /></div>
      {title ? <div style={{ color: 'var(--text-2)', marginBottom: 4 }}>{title}</div> : null}
      {children}
    </div>
  );
}

export function Spinner() { return <div className="spinner" aria-label="Lädt" />; }

/** Große Kennzahl mit abgedimmten Nachkommastellen ("78.3") wie in der Referenz. */
export function BigNum({ value, decimals = 0, unit, className = 'num' }) {
  const v = Number(value) || 0;
  const s = v.toFixed(decimals);
  const [i, f] = s.split('.');
  const intPart = Number(i).toLocaleString('de-DE');
  return (
    <span className={className}>
      {intPart}{f !== undefined ? <span className="frac">,{f}</span> : null}{unit ? <span className="unit">{unit}</span> : null}
    </span>
  );
}

/** Dünne Linienkurve mit gestrichelter Durchschnittslinie (SVG, ohne Bibliothek). */
export function Sparkline({ data, height = 120, labels = [], accentLast = true }) {
  const w = 600;
  const h = height;
  const pad = { l: 4, r: 30, t: 10, b: 20 };
  const max = Math.max(1, ...data);
  const avg = data.length ? data.reduce((a, b) => a + b, 0) / data.length : 0;
  const x = (i) => pad.l + (i / Math.max(1, data.length - 1)) * (w - pad.l - pad.r);
  const y = (v) => pad.t + (1 - v / max) * (h - pad.t - pad.b);
  const pts = data.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
  const peak = data.indexOf(Math.max(...data));
  return (
    <svg className="spark" viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" style={{ height }}>
      {peak > 0 && data[peak] > 0 ? (
        <rect x={x(Math.max(0, peak - 1))} y={pad.t} width={Math.max(8, x(Math.min(data.length - 1, peak + 1)) - x(Math.max(0, peak - 1)))} height={h - pad.t - pad.b} fill="rgba(255,255,255,0.05)" />
      ) : null}
      <line x1={pad.l} x2={w - pad.r} y1={y(avg)} y2={y(avg)} stroke="rgba(255,255,255,0.35)" strokeDasharray="4 5" strokeWidth="1" vectorEffect="non-scaling-stroke" />
      <polyline points={pts} fill="none" stroke="#f2f2f3" strokeWidth="1.4" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      {accentLast && data.length ? <circle cx={x(data.length - 1)} cy={y(data[data.length - 1])} r="3.5" fill="var(--orange)" /> : null}
      {peak >= 0 && data[peak] > 0 ? <circle cx={x(peak)} cy={y(data[peak])} r="3.5" fill="#fff" /> : null}
      <text x={w - pad.r + 6} y={y(max) + 4}>{max}</text>
      <text x={w - pad.r + 6} y={y(0)}>0</text>
      {labels.map((l, i) => l ? <text key={i} x={x(i)} y={h - 4} textAnchor={i === 0 ? 'start' : 'middle'}>{l}</text> : null)}
    </svg>
  );
}

export function initials(name) {
  const parts = String(name || '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0] || '?')[0] + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export function useInterval(fn, ms) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => { const t = setInterval(() => ref.current(), ms); return () => clearInterval(t); }, [ms]);
}

/** Erzwingt regelmäßiges Neurendern (z. B. für Uhr und aktuellen Programmpunkt). */
export function useTick(ms = 15000) {
  const [, set] = useState(0);
  useInterval(() => set((x) => x + 1), ms);
}
