'use strict';
const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('xt', {
  api: (req) => ipcRenderer.invoke('api:call', req),
  media: (url, token) => ipcRenderer.invoke('media:get', { url, token }),
  onUpdateReady: (cb) => { ipcRenderer.on('update:ready', (_e, info) => { try { cb(info); } catch (err) {} }); },
  session: {
    get: () => ipcRenderer.invoke('session:get'),
    set: (d) => ipcRenderer.invoke('session:set', d),
    clear: () => ipcRenderer.invoke('session:clear')
  },
  info: () => ipcRenderer.invoke('app:info'),
  openExternal: (u) => ipcRenderer.invoke('app:open-external', u),
  update: {
    check: () => ipcRenderer.invoke('update:check'),
    download: (info) => ipcRenderer.invoke('update:download', info)
  }
});
