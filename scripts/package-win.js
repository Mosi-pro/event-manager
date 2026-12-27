'use strict';
/**
 * Stellt die Auslieferungsordner zusammen:
 *   release/EventManager/                 → portable Einzeldatei
 *       EventManager.exe
 *       EventManager_Data/{database,backups,config,logs}
 *       README.txt
 *   release/EventManager-Ordnerversion/   → entpackte Version (schnellerer Start)
 *       EventManager.exe + Laufzeitdateien
 *       EventManager_Data/…
 *       README.txt
 * und ZIP-Archive davon.
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const root = path.join(__dirname, '..');
const dist = path.join(root, 'dist');
const out = path.join(root, 'release');
const readme = path.join(root, 'README.txt');

function dataDirs(base) {
  for (const d of ['database', 'backups', 'config', 'logs']) {
    fs.mkdirSync(path.join(base, 'EventManager_Data', d), { recursive: true });
  }
}

/** README mit Windows-Zeilenenden (für den Windows-Editor). */
function copyReadme(dir) {
  const txt = fs.readFileSync(readme, 'utf8').replace(/\r?\n/g, '\r\n');
  fs.writeFileSync(path.join(dir, 'README.txt'), '\uFEFF' + txt);
}

function zip(dir, file) {
  try { fs.unlinkSync(file); } catch (_) { /* ignore */ }
  if (process.platform === 'win32') {
    execFileSync('powershell', ['-NoProfile', '-Command', `Compress-Archive -Path '${dir}' -DestinationPath '${file}' -Force`]);
  } else {
    execFileSync('zip', ['-r', '-q', '-X', file, path.basename(dir)], { cwd: path.dirname(dir) });
  }
}

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

// 1) Portable Einzeldatei
const portableExe = path.join(dist, 'EventManager.exe');
if (fs.existsSync(portableExe)) {
  const dir = path.join(out, 'EventManager');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(portableExe, path.join(dir, 'EventManager.exe'));
  dataDirs(dir);
  copyReadme(dir);
  zip(dir, path.join(out, 'EventManager-Windows-portable.zip'));
  console.log('✓ release/EventManager (portable EXE)');
} else {
  console.warn('! dist/EventManager.exe (portable) nicht gefunden');
}

// 2) Ordnerversion
const unpacked = path.join(dist, 'win-unpacked');
if (fs.existsSync(unpacked)) {
  const dir = path.join(out, 'EventManager-Ordnerversion');
  fs.cpSync(unpacked, dir, { recursive: true });
  dataDirs(dir);
  copyReadme(dir);
  zip(dir, path.join(out, 'EventManager-Windows-Ordnerversion.zip'));
  console.log('✓ release/EventManager-Ordnerversion');
} else {
  console.warn('! dist/win-unpacked nicht gefunden');
}
