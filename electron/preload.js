'use strict';
const { contextBridge, ipcRenderer } = require('electron');

const call = async (channel, ...args) => {
  const r = await ipcRenderer.invoke(channel, ...args);
  if (!r.ok) throw new Error(r.error);
  return r.data;
};

contextBridge.exposeInMainWorld('em', {
  status: () => call('status'),
  start: (port) => call('start', port),
  stop: () => call('stop'),
  setupAdmin: (code) => call('setup-admin', code),
  updateConfig: (patch) => call('update-config', patch),
  qr: (text) => call('qr', text),
  logs: () => call('logs'),
  openAdmin: () => call('open-admin'),
  openBrowser: (url) => call('open-browser', url),
  openDataDir: (sub) => call('open-data-dir', sub),
  copy: (text) => call('copy', text),
  openManual: () => call('open-manual'),
  backupNow: () => call('backup-now'),
  firewallStatus: () => call('firewall-status'),
  firewallAdd: () => call('firewall-add'),
  onStatus: (fn) => { const h = (_e, s) => fn(s); ipcRenderer.on('status', h); return () => ipcRenderer.off('status', h); },
  onLog: (fn) => { const h = (_e, l) => fn(l); ipcRenderer.on('log', h); return () => ipcRenderer.off('log', h); },
});
