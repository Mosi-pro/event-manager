'use strict';
/**
 * Erstellt release/EventManager-Cloud.tar.gz für den VPS.
 *   npm run build:web && node scripts/pack-cloud.js
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const out = path.join(root, 'release');
const stage = path.join(out, 'EventManager-Cloud');
if (!fs.existsSync(path.join(root, 'web', 'dist', 'index.html'))) { console.error('web/dist fehlt – zuerst npm run build:web'); process.exit(1); }
fs.rmSync(stage, { recursive: true, force: true });
fs.mkdirSync(path.join(stage, 'web'), { recursive: true });
const copy = (rel, dest = rel) => fs.cpSync(path.join(root, rel), path.join(stage, dest), { recursive: true, filter: (src) => !/\.pem$|\.emlicense$|cloud-data/.test(src) });
['server', 'cloud', 'package.json', 'package-lock.json'].forEach((r) => copy(r));
copy('web/dist');
fs.copyFileSync(path.join(root, 'cloud', 'ANLEITUNG-VPS.md'), path.join(stage, 'ANLEITUNG-VPS.md'));
const tgz = path.join(out, 'EventManager-Cloud.tar.gz');
execFileSync('tar', ['-czf', tgz, '-C', out, 'EventManager-Cloud']);
console.log('Cloud-Paket: ' + tgz + ` (${Math.round(fs.statSync(tgz).size / 1024)} KB)`);
