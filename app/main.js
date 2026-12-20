'use strict';
/* TNet Photos Magician v3 — Electron DESKTOP app. No browser, no localhost. */
const { app, BrowserWindow, ipcMain, dialog, nativeImage, shell } = require('electron');
const fs = require('fs'), path = require('path');
const core = require('./core');
const facesOnnx = require('./faces-onnx');
let win = null;
const state = { folder: null, photos: [], plan: null, cancel: { cancelled: false } };
const userDir = () => app.getPath('userData');
const index = () => new core.LibraryIndex(path.join(userDir(), 'library-index.json'));
const faceStore = () => new core.FaceStore(path.join(userDir(), 'faces.json'));
const progress = p => win && win.webContents.send('progress', p);
function attachAll(photos) { return faceStore().attach(index().attach(photos)); }

function createWindow() {
  win = new BrowserWindow({ width: 1240, height: 860, minWidth: 980, minHeight: 680,
    title: 'Transformation Photos Magician', backgroundColor: '#0a1633',
    icon: path.join(__dirname, 'assets', 'alo-magician.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer.html'));
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

const handle = (name, fn) => ipcMain.handle(name, async (_e, arg) => {
  try { return { ok: true, data: await fn(arg || {}) }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; } });

handle('version', () => core.VERSION);
/* 1. Choose folder — LOCATION SETTING ONLY. Nothing is scanned yet. */
handle('choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder where all your images are',
    properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { folder: state.folder };
  state.folder = r.filePaths[0]; state.photos = []; state.plan = null;
  return { folder: state.folder };
});
handle('choose-destination', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where sorted folders will be created',
    properties: ['openDirectory', 'createDirectory'] });
  return { destination: r.canceled ? null : r.filePaths[0] };
});
handle('cancel', () => { state.cancel.cancelled = true; return { cancelled: true }; });
/* 3. SORT IMAGES — scan (progress) + PLAN ONLY. Moves nothing. */
handle('sort-images', async ({ rules, destination }) => {
  if (!state.folder) throw new Error('Choose your images folder first (step 1).');
  state.cancel = { cancelled: false };
  const photos = await core.scanFolder(state.folder,
    { onProgress: progress, cancel: state.cancel });
  state.photos = attachAll(photos);
  const plan = core.makePlan(state.photos, rules || {},
    { source_folder: state.folder, destination });
  state.plan = plan;
  const planPath = path.join(userDir(), 'sort-plan.json');
  await core.writePlan(plan, planPath);
  return { plan, plan_path: planPath, total: plan.total,
    errors: photos.filter(p => p.error).length, cancelled: state.cancel.cancelled,
    preview: previewOf(plan) };
});
function previewOf(plan, perFolder = 24) {
  const byFolder = {};
  for (const it of plan.items) (byFolder[it.folder] = byFolder[it.folder] || []).push(it);
  return Object.entries(byFolder).sort().map(([folder, items]) => ({
    folder, count: items.length,
    thumbs: items.slice(0, perFolder).map(i => ({ src: i.src, filename: i.filename })) }));
}
/* 4a. APPROVE — actually copy/move. 4b. REJECT — discard plan, re-sort. */
handle('approve-plan', async ({ destination, action }) => {
  if (!state.plan) throw new Error('Click SORT IMAGES first to make a plan.');
  if (!destination) throw new Error('Choose a destination folder first.');
  if (action === 'move') {
    const r = await dialog.showMessageBox(win, { type: 'warning', buttons: ['Move them', 'Cancel'],
      defaultId: 1, message: 'Move (not copy) ' + state.plan.total + ' photos?',
      detail: 'Originals will leave ' + state.folder + '. Copy is safer. Nothing is ever deleted.' });
    if (r.response !== 0) return { aborted: true };
  }
  state.cancel = { cancelled: false };
  const res = await core.applyPlan(state.plan, destination,
    { action: action || 'copy', onProgress: progress, cancel: state.cancel });
  return res;
});
handle('reject-plan', () => { state.plan = null; return { rejected: true }; });
handle('open-path', ({ p }) => shell.openPath(p));
/* 5. FIND BY DESCRIPTION — deep scan queue (progress), import, search. */
handle('deep-scan-status', async () => {
  if (!state.photos.length && state.folder) await ensureScanned();
  const idx = index();
  return { total: state.photos.length, indexed: state.photos.length - idx.needsScan(state.photos).length,
    needs_scan: idx.needsScan(state.photos).length };
});
async function ensureScanned() {
  state.cancel = { cancelled: false };
  state.photos = attachAll(await core.scanFolder(state.folder,
    { onProgress: progress, cancel: state.cancel }));
}
handle('deep-scan-queue', async () => {
  if (!state.folder) throw new Error('Choose your images folder first (Sort tab, step 1).');
  if (!state.photos.length) await ensureScanned();
  state.cancel = { cancelled: false };
  const q = await index().buildQueue(state.photos, { onProgress: progress, cancel: state.cancel });
  const queuePath = path.join(userDir(), 'deep-scan-queue.json');
  fs.mkdirSync(userDir(), { recursive: true });
  fs.writeFileSync(queuePath, JSON.stringify(q, null, 1), 'utf8');
  return { queued: q.queued, already_indexed: q.already_indexed, queue_path: queuePath };
});
handle('deep-scan-import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose labels.json from your Claude/GPT',
    filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled) return { imported: 0 };
  const labels = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
  const byName = new Map(state.photos.filter(p => p.sha256).map(p => [p.filename, p.sha256]));
  const mapped = {}; for (const [k, v] of Object.entries(labels)) mapped[byName.get(k) || k] = v;
  const n = index().importLabels(mapped);
  state.photos = attachAll(state.photos);
  return { imported: n };
});
handle('search', async ({ query }) => {
  if (!state.photos.length && state.folder) await ensureScanned();
  const need = index().needsScan(state.photos).length;
  return { hits: core.searchDescription(state.photos, query || ''), unscanned: need,
    total: state.photos.length };
});
/* 6. FACE RECOGNITION — scan, people visually, merge/delete/name, rescan. */
handle('people-status', () => facesOnnx.status(path.join(userDir(), 'models')));
handle('people-download-models', async () => {
  state.cancel = { cancelled: false };
  return facesOnnx.downloadModels(path.join(userDir(), 'models'), progress);
});
handle('people-scan', async () => {
  if (!state.folder) throw new Error('Choose your images folder first (Sort tab, step 1).');
  const st = facesOnnx.status(path.join(userDir(), 'models'));
  if (!st.ready) throw new Error(st.hint);
  if (!state.photos.length) await ensureScanned();
  state.cancel = { cancelled: false };
  const store = faceStore();
  const engine = facesOnnx.makeEngine(path.join(userDir(), 'models'), nativeImage);
  const res = await store.process(state.photos, engine, { onProgress: progress, cancel: state.cancel });
  state.photos = attachAll(state.photos);
  const people = store.cluster(state.photos);
  const idxPath = path.join(userDir(), 'people-index.json');
  fs.writeFileSync(idxPath, JSON.stringify(store.peopleIndex(state.photos), null, 1), 'utf8');
  return { ...res, people, people_index_path: idxPath };
});
handle('people-list', () => ({ people: faceStore().cluster(state.photos) }));
handle('people-name', ({ cluster_id, name }) => {
  const s = faceStore(); s.nameCluster(cluster_id, name);
  state.photos = attachAll(state.photos); return { people: s.cluster(state.photos) }; });
handle('people-merge', ({ keep, other }) => {
  const s = faceStore(); s.mergeClusters(keep, other);
  state.photos = attachAll(state.photos); return { people: s.cluster(state.photos) }; });
handle('people-ignore', ({ cluster_id }) => {
  const s = faceStore(); s.ignoreCluster(cluster_id);
  state.photos = attachAll(state.photos); return { people: s.cluster(state.photos) }; });
handle('people-unignore', () => {
  const s = faceStore(); s.unignoreAll(); return { people: s.cluster(state.photos) }; });
handle('thumb', async ({ src, size }) => {
  const img = nativeImage.createFromPath(src);
  if (img.isEmpty()) return { data_url: null };
  const t = img.resize({ width: size || 240 });
  return { data_url: 'data:image/jpeg;base64,' + t.toJPEG(72).toString('base64') };
});
handle('face-thumb', async ({ src, box }) => {
  const img = nativeImage.createFromPath(src);
  if (img.isEmpty() || !box) return { data_url: null };
  const pad = 0.35, x = Math.max(0, Math.round(box.x - box.w * pad)),
    y = Math.max(0, Math.round(box.y - box.h * pad));
  const c = img.crop({ x, y, width: Math.round(box.w * (1 + 2 * pad)),
    height: Math.round(box.h * (1 + 2 * pad)) });
  return { data_url: 'data:image/jpeg;base64,' + c.resize({ width: 180 }).toJPEG(78).toString('base64') };
});
