'use strict';
const { app, BrowserWindow, ipcMain, safeStorage, shell, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const net = require('./net');
const updater = require('./updater');

const API_BASE = process.env.XT_API_BASE || net.DEFAULT_BASE;
let win = null;

/* ----------------------------------------------------------- session store */
function sessionFile() { return path.join(app.getPath('userData'), 'session.bin'); }

function readSession() {
  try {
    const buf = fs.readFileSync(sessionFile());
    const json = safeStorage.isEncryptionAvailable() ? safeStorage.decryptString(buf) : buf.toString('utf8');
    return JSON.parse(json);
  } catch (e) { return null; }
}
function writeSession(data) {
  try {
    const json = JSON.stringify(data);
    const buf = safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(json) : Buffer.from(json, 'utf8');
    fs.writeFileSync(sessionFile(), buf, { mode: 0o600 });
    return true;
  } catch (e) { return false; }
}
function clearSession() { try { fs.unlinkSync(sessionFile()); } catch (e) {} }

/* ------------------------------------------------------------------ window */
function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 1080, minHeight: 680,
    backgroundColor: '#f6f8fc',
    show: false,
    title: 'XTravel',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false
    }
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, '..', 'src', 'index.html'));
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(({ url }) => { shell.openExternal(url); return { action: 'deny' }; });
}

/* --------------------------------------------------------------------- ipc */
ipcMain.handle('api:call', async (_e, req) => {
  const started = Date.now();
  try {
    const res = await net.call({ ...req, base: API_BASE });
    return { ...res, ms: Date.now() - started, at: new Date().toISOString() };
  } catch (e) {
    return { status: 0, data: { error: 'network', message: 'تعذر الوصول للخادم. تأكد من الاتصال بالإنترنت.' }, ms: Date.now() - started, at: new Date().toISOString() };
  }
});
ipcMain.handle('session:get', () => readSession());
ipcMain.handle('session:set', (_e, data) => writeSession(data));
ipcMain.handle('session:clear', () => { clearSession(); return true; });
ipcMain.handle('media:get', async (_e, req) => {
  try {
    const site = new URL(API_BASE).origin;
    const url = String(req && req.url ? req.url : '');
    if (!url.startsWith('/media.php')) return { ok: false, error: 'bad_url' };
    const res = await net.fetchBinary(site + url, req && req.token ? req.token : null);
    if (res.status !== 200 || !/^image\//.test(res.contentType)) return { ok: false, error: 'status_' + res.status };
    return { ok: true, dataUrl: 'data:' + res.contentType + ';base64,' + res.body.toString('base64') };
  } catch (e) {
    return { ok: false, error: 'network' };
  }
});
ipcMain.handle('app:info', () => ({ version: app.getVersion(), api: API_BASE, platform: process.platform, electron: process.versions.electron }));
ipcMain.handle('update:check', async () => {
  const res = await updater.check(app.getVersion());
  return { ...res, current: app.getVersion() };
});
ipcMain.handle('update:download', async (_e, info) => {
  try { return { ok: true, path: await updater.download(info) }; }
  catch (e) { return { ok: false, error: e.message }; }
});
ipcMain.handle('app:open-external', (_e, url) => { if (/^https:\/\//.test(String(url))) shell.openExternal(String(url)); });

/* Silent background update: check a few seconds after start, download and verify in the
   background, then install when the user quits. No dialogs, no interruption. */
let pendingInstaller = null;
async function silentUpdate() {
  try {
    const info = await updater.check(app.getVersion());
    if (!info || !info.update || !info.update.url) return;
    if (process.env.XT_NO_AUTO_UPDATE) return;
    const file = await updater.download(info.update);
    pendingInstaller = file;
    if (win && !win.isDestroyed()) win.webContents.send('update:ready', info.update);
  } catch (e) { /* stay quiet: the manual update button still works */ }
}
app.on('before-quit', () => {
  if (!pendingInstaller) return;
  try {
    const { spawn } = require('child_process');
    spawn(pendingInstaller, [], { detached: true, stdio: 'ignore' }).unref();
  } catch (e) { /* ignore */ }
  pendingInstaller = null;
});

app.whenReady().then(async () => {
  createWindow();
  setTimeout(() => { silentUpdate(); }, 8000);
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });

  // Headless capture used for visual verification during the build.
  if (process.env.XT_SHOT) {
    const target = process.env.XT_SHOT;
    const creds = { email: process.env.XT_EMAIL || '', password: process.env.XT_PASSWORD || '', view: process.env.XT_VIEW || '', act: process.env.XT_ACT || '' };
    win.webContents.once('did-finish-load', async () => {
      try {
        const res = await win.webContents.executeJavaScript(`window.__xtAuto(${JSON.stringify(creds)})`);
        console.log('AUTO_RESULT ' + JSON.stringify(res));
        await new Promise((r) => setTimeout(r, Number(process.env.XT_WAIT || 6000)));
        const img = await win.webContents.capturePage();
        fs.writeFileSync(target, img.toPNG());
        console.log('SHOT_SAVED ' + target);
      } catch (e) { console.error('SHOT_FAILED', e && e.message); }
      app.quit();
    });
  }
});

app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
