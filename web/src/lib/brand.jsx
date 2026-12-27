// Kunden-Branding: Akzentfarbe und Logo (vom Admin festgelegt).
import React from 'react';
import { Logo } from './icons.jsx';

const DEFAULT = '#f2912c';

function hexToRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex || '');
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Setzt die Akzentfarbe der Oberfläche. Ohne Farbe gilt das Standard-Orange. */
export function applyBranding(b) {
  const root = document.documentElement;
  const rgb = hexToRgb(b && b.color);
  if (!rgb) {
    for (const k of ['--orange', '--orange-soft', '--accent-rgb']) root.style.removeProperty(k);
    return;
  }
  root.style.setProperty('--orange', b.color);
  root.style.setProperty('--orange-soft', `rgba(${rgb.join(', ')}, 0.14)`);
  root.style.setProperty('--accent-rgb', rgb.join(', '));
}

/** Logo des Kunden (falls hochgeladen), sonst das Event-Manager-Zeichen. */
export function BrandMark({ branding, size = 30 }) {
  if (branding && branding.logo) {
    return <img src={branding.logo} alt={branding.company || 'Logo'} style={{ height: size, width: 'auto', maxWidth: size * 3.2, objectFit: 'contain', display: 'block' }} />;
  }
  return <Logo size={size} />;
}

export const DEFAULT_ACCENT = DEFAULT;
