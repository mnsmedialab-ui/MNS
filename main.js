// Lumora Studio — Electron main process.
// Serves the app from the lumora:// protocol, gives the page safe file access
// (only to files and folders the photographer picked) and watches a tether folder.
const { app, BrowserWindow, protocol, net, shell, Menu, ipcMain, dialog, webContents } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const { pathToFileURL } = require('node:url');

protocol.registerSchemesAsPrivileged([
  { scheme: 'lumora', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }
]);
// keep WebGL (needed by the AI models) available even when a graphics driver is blocklisted
app.commandLine.appendSwitch('ignore-gpu-blocklist');
app.commandLine.appendSwitch('enable-unsafe-swiftshader');
// fully offline: no background downloads of browser components
app.commandLine.appendSwitch('disable-component-update');

const ROOT = path.join(__dirname, 'app');
const DATA = () => app.getPath('userData');
const IMG_EXT = /\.(jpe?g|png|webp|tiff?|cr3|cr2|crw|arw|srf|sr2|nef|nrw|dng|raf|orf|rw2|pef|srw|3fr|iiq|x3f|erf|mrw|raw|rwl)$/i;

// Paths the photographer chose through a dialog, drop, project file or tether folder.
const allowedFiles = new Set();
const allowedDirs = new Set();
const norm = (p) => path.resolve(String(p));
const inAllowedDir = (p) => { for (const d of allowedDirs) if (p === d || p.startsWith(d + path.sep)) return true; return false; };
const canRead = (p) => allowedFiles.has(p) || inAllowedDir(p) || p.startsWith(DATA() + path.sep);
const canWrite = (p) => inAllowedDir(p) || p.startsWith(DATA() + path.sep);

function createWindow() {
  const win = new BrowserWindow({
    width: 1500, height: 940, minWidth: 980, minHeight: 640,
    backgroundColor: '#0f1012', title: 'Lumora Studio', show: false,
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.once('ready-to-show', () => { win.maximize(); win.show(); });
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!url.startsWith('lumora://')) e.preventDefault(); });
  win.loadURL('lumora://app/index.html');
}

function registerIpc() {
  const allowList = (paths) => { const out = []; for (const p of paths || []) { const n = norm(p); allowedFiles.add(n); out.push(n); } return out; };
  ipcMain.handle('open-images', async () => {
    const r = await dialog.showOpenDialog({ title: 'Import photos', properties: ['openFile', 'multiSelections'],
      filters: [{ name: 'Photos and RAW files', extensions: ['jpg', 'jpeg', 'png', 'webp', 'tif', 'tiff', 'cr3', 'cr2', 'arw', 'nef', 'nrw', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw'] }] });
    return r.canceled ? [] : allowList(r.filePaths);
  });
  ipcMain.handle('open-folder-images', async () => {
    const r = await dialog.showOpenDialog({ title: 'Import a folder of photos', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return [];
    const dir = norm(r.filePaths[0]); allowedDirs.add(dir);
    const names = (await fsp.readdir(dir)).filter((n) => IMG_EXT.test(n)).sort();
    return names.map((n) => path.join(dir, n));
  });
  ipcMain.handle('allow-dropped', (_e, paths) => allowList((paths || []).filter((p) => IMG_EXT.test(p))));
  ipcMain.handle('choose-folder', async (_e, title) => {
    const r = await dialog.showOpenDialog({ title: title || 'Choose a folder', properties: ['openDirectory', 'createDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const dir = norm(r.filePaths[0]); allowedDirs.add(dir); return dir;
  });
  ipcMain.handle('choose-image', async () => {
    const r = await dialog.showOpenDialog({ title: 'Choose an image', properties: ['openFile'], filters: [{ name: 'Images', extensions: ['jpg', 'jpeg', 'png', 'webp'] }] });
    return r.canceled ? null : allowList(r.filePaths)[0];
  });
  ipcMain.handle('read-file', async (_e, p) => {
    const n = norm(p); if (!canRead(n)) throw new Error('Not allowed: ' + n);
    const b = await fsp.readFile(n); return new Uint8Array(b.buffer, b.byteOffset, b.byteLength);
  });
  ipcMain.handle('stat', async (_e, p) => { try { const s = await fsp.stat(norm(p)); return { size: s.size, mtime: s.mtimeMs }; } catch { return null; } });
  ipcMain.handle('write-file', async (_e, p, data) => {
    const n = norm(p); if (!canWrite(n)) throw new Error('Not allowed: ' + n);
    await fsp.mkdir(path.dirname(n), { recursive: true });
    // never overwrite an original photo: refuse paths the photographer imported
    if (allowedFiles.has(n) && IMG_EXT.test(n)) throw new Error('Refusing to overwrite an original photo');
    await fsp.writeFile(n, Buffer.from(data)); return true;
  });
  ipcMain.handle('exists', async (_e, p) => { try { await fsp.access(norm(p)); return true; } catch { return false; } });
  ipcMain.handle('data-path', () => DATA());
  ipcMain.handle('save-project-dialog', async (_e, name) => {
    const r = await dialog.showSaveDialog({ title: 'Save project', defaultPath: (name || 'My shoot') + '.lumora', filters: [{ name: 'Lumora project', extensions: ['lumora'] }] });
    if (r.canceled || !r.filePath) return null; const n = norm(r.filePath); allowedDirs.add(path.dirname(n)); return n;
  });
  ipcMain.handle('open-project-dialog', async () => {
    const r = await dialog.showOpenDialog({ title: 'Open project', properties: ['openFile'], filters: [{ name: 'Lumora project', extensions: ['lumora'] }] });
    if (r.canceled || !r.filePaths[0]) return null;
    const n = norm(r.filePaths[0]); allowedFiles.add(n); allowedDirs.add(path.dirname(n));
    return { path: n, text: await fsp.readFile(n, 'utf8') };
  });
  ipcMain.handle('allow-project-photos', (_e, paths) => { allowList(paths); return true; });
  ipcMain.handle('save-json-dialog', async (_e, name) => {
    const r = await dialog.showSaveDialog({ title: 'Save', defaultPath: name, filters: [{ name: 'Lumora look', extensions: ['json'] }] });
    if (r.canceled || !r.filePath) return null; const n = norm(r.filePath); allowedDirs.add(path.dirname(n)); return n;
  });
  ipcMain.handle('open-json-dialog', async () => {
    const r = await dialog.showOpenDialog({ title: 'Import looks', properties: ['openFile'], filters: [{ name: 'Lumora look', extensions: ['json'] }] });
    if (r.canceled || !r.filePaths[0]) return null; return fsp.readFile(r.filePaths[0], 'utf8');
  });
  ipcMain.handle('reveal', (_e, p) => { const n = norm(p); if (inAllowedDir(n)) shell.openPath(n); return true; });

  // Tethering through a hot folder: the camera maker's tether app saves here, Lumora picks each shot up.
  const watchers = new Map();
  ipcMain.handle('watch-folder', (e, dir) => {
    const id = e.sender.id; const n = norm(dir); if (!allowedDirs.has(n)) throw new Error('Choose the folder first');
    watchers.get(id)?.close();
    const seen = new Set(fs.readdirSync(n));
    const pending = new Map();
    const settle = (file) => {
      let last = -1, tries = 0;
      const tick = () => {
        fs.stat(file, (err, st) => {
          if (err) return; tries++;
          if (st.size > 0 && st.size === last) { allowedFiles.add(file); webContents.fromId(id)?.send('tether-file', file); pending.delete(file); return; }
          last = st.size; if (tries < 120) setTimeout(tick, 400);
        });
      };
      tick();
    };
    const w = fs.watch(n, (_ev, name) => {
      if (!name || seen.has(name) || !IMG_EXT.test(name)) return;
      const file = path.join(n, name);
      if (pending.has(file)) return; seen.add(name); pending.set(file, 1); settle(file);
    });
    watchers.set(id, w); return true;
  });
  ipcMain.handle('unwatch-folder', (e) => { watchers.get(e.sender.id)?.close(); watchers.delete(e.sender.id); return true; });
}

app.whenReady().then(() => {
  protocol.handle('lumora', async (req) => {
    const u = new URL(req.url);
    const p = path.normalize(path.join(ROOT, decodeURIComponent(u.pathname)));
    if (!p.startsWith(ROOT)) return new Response('Not found', { status: 404 });
    const r = await net.fetch(pathToFileURL(p).toString());
    // cross-origin isolation lets the RAW decoder use several CPU threads
    const h = new Headers(r.headers);
    h.set('Cross-Origin-Opener-Policy', 'same-origin');
    h.set('Cross-Origin-Embedder-Policy', 'require-corp');
    h.set('Cross-Origin-Resource-Policy', 'same-origin');
    if (p.endsWith('.wasm')) h.set('Content-Type', 'application/wasm');
    if (p.endsWith('.mjs') || p.endsWith('.js')) h.set('Content-Type', 'text/javascript');
    return new Response(r.body, { status: r.status, headers: h });
  });
  registerIpc();
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
});
app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
