'use strict';
// Führt die Integrationstests mit der Node-Version aus, die in Electron steckt
// (dieselbe Laufzeit wie in EventManager.exe). Findet z. B. Abhängigkeiten,
// die nur als ES-Modul vorliegen und im Hauptprozess nicht geladen werden können.
const { spawnSync } = require('child_process');
const path = require('path');
const electron = require('electron');
const test = path.join(__dirname, '..', 'test', 'server.test.js');
const r = spawnSync(electron, ['--test', test], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } });
process.exit(r.status === null ? 1 : r.status);
