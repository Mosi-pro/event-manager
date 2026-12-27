// Geräteprofile für die Vorschau. Maße in CSS-Pixeln (Punkte) wie auf dem echten Gerät.
// top/bottom = Bereich, den Statusleiste bzw. Home-Indikator belegen (Safe Area).
export const DEVICES = {
  'iphone-se': { label: 'iPhone SE', os: 'ios', w: 375, h: 667, top: 20, bottom: 0, radius: 0, bezel: 'home' },
  'iphone-15': { label: 'iPhone 15', os: 'ios', w: 393, h: 852, top: 54, bottom: 34, radius: 55, bezel: 'island' },
  'iphone-15-pro-max': { label: 'iPhone 15 Pro Max', os: 'ios', w: 430, h: 932, top: 54, bottom: 34, radius: 55, bezel: 'island' },
  'pixel-8': { label: 'Android (Pixel 8)', os: 'android', w: 412, h: 915, top: 40, bottom: 24, radius: 38, bezel: 'punch' },
  'galaxy-a54': { label: 'Android (Galaxy A54)', os: 'android', w: 384, h: 854, top: 36, bottom: 24, radius: 34, bezel: 'punch' },
};

export const CODES = ['TECHNIK', 'TECHNIKLEITUNG', 'ORGANISATION', 'HELFER', 'GAST'];

export const DEFAULT_SETUP = [
  { model: 'iphone-15', name: 'Mia Becker', code: 'TECHNIK' },
  { model: 'pixel-8', name: 'Tom Schulz', code: 'HELFER' },
];
