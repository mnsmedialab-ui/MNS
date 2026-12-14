// Bridge between the page and the main process: only these calls are available to the page.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('mns', {
  openImages: () => ipcRenderer.invoke('open-images'),
  openFolderImages: () => ipcRenderer.invoke('open-folder-images'),
  allowDropped: (files) => ipcRenderer.invoke('allow-dropped', [...files].map((f) => webUtils.getPathForFile(f)).filter(Boolean)),
  chooseFolder: (title) => ipcRenderer.invoke('choose-folder', title),
  chooseImage: () => ipcRenderer.invoke('choose-image'),
  readFile: (p) => ipcRenderer.invoke('read-file', p),
  stat: (p) => ipcRenderer.invoke('stat', p),
  writeFile: (p, data) => ipcRenderer.invoke('write-file', p, data),
  exists: (p) => ipcRenderer.invoke('exists', p),
  dataPath: () => ipcRenderer.invoke('data-path'),
  saveProjectDialog: (name) => ipcRenderer.invoke('save-project-dialog', name),
  openProjectDialog: () => ipcRenderer.invoke('open-project-dialog'),
  allowProjectPhotos: (paths) => ipcRenderer.invoke('allow-project-photos', paths),
  saveJsonDialog: (name) => ipcRenderer.invoke('save-json-dialog', name),
  openJsonDialog: () => ipcRenderer.invoke('open-json-dialog'),
  reveal: (p) => ipcRenderer.invoke('reveal', p),
  watchFolder: (dir) => ipcRenderer.invoke('watch-folder', dir),
  unwatchFolder: () => ipcRenderer.invoke('unwatch-folder'),
  onTetherFile: (cb) => { const h = (_e, p) => cb(p); ipcRenderer.on('tether-file', h); return () => ipcRenderer.removeListener('tether-file', h); },
  sep: process.platform === 'win32' ? '\\' : '/'
});
