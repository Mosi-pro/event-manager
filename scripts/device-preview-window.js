'use strict';
// Eigenes Fenster für die Geräte-Vorschau (wird von scripts/device-preview.js gestartet).
const { app, BrowserWindow, shell } = require('electron');

const url = process.argv[process.argv.length - 1];

app.whenReady().then(() => {
  const win = new BrowserWindow({
    width: 1100,
    height: 1000,
    backgroundColor: '#0d0d0f',
    title: 'Event Manager – Geräte-Vorschau',
    autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // Links mit target=_blank (z. B. Admin-Bereich) in einem weiteren Vorschau-Fenster öffnen,
  // externe Adressen im Standardbrowser.
  win.webContents.setWindowOpenHandler(({ url: u }) => {
    if (/^http:\/\/([a-z0-9-]+\.)?localhost:\d+\//.test(u)) return { action: 'allow', overrideBrowserWindowOptions: { width: 1280, height: 860, autoHideMenuBar: true, backgroundColor: '#0a0a0b' } };
    shell.openExternal(u);
    return { action: 'deny' };
  });
  // Wie auf dem Handy: keine Desktop-Scrollleisten, Ziehen mit der Maus scrollt wie ein Finger
  const phoneLike = async () => {
    try {
      if (!win.webContents.debugger.isAttached()) win.webContents.debugger.attach('1.3');
      await win.webContents.debugger.sendCommand('Emulation.setScrollbarsHidden', { hidden: true });
      await win.webContents.debugger.sendCommand('Emulation.setEmitTouchEventsForMouse', { enabled: true, configuration: 'mobile' });
    } catch (_) { /* Vorschau funktioniert auch ohne */ }
  };
  win.webContents.on('did-start-loading', phoneLike);
  // Scrollleisten in den Geräten ausblenden (Handys haben keine sichtbaren Leisten)
  const css = "const s=document.createElement('style');s.textContent='::-webkit-scrollbar{display:none}html{scrollbar-width:none}';document.documentElement.appendChild(s);";
  win.webContents.on('did-frame-finish-load', () => {
    for (const f of win.webContents.mainFrame.framesInSubtree) {
      if (f !== win.webContents.mainFrame) f.executeJavaScript(css).catch(() => {});
    }
  });
  win.loadURL(url);
});

app.on('window-all-closed', () => app.quit());
