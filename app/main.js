'use strict';
/* TNet Photos Magician v3.1 — Electron DESKTOP app. No browser, no localhost.
   Brand format (Royal, Dec 20): Warm Cream, navy chunky cards, ALO guide +
   chat, Settings gear, footer logo / Saved on this device / UPDATE / HELP.
   Face models are installed by install.bat into app/models/ — the app
   itself never downloads on first open (Settings > Repair is the only
   in-app download, with progress + timeout, never a stuck spinner). */
const { app, BrowserWindow, ipcMain, dialog, nativeImage, shell } = require('electron');
const fs = require('fs'), path = require('path');
const core = require('./core');
const facesOnnx = require('./faces-onnx');
const settingsStore = require('./settings');
const updater = require('./update');

if (process.env.PHOTOS_MAGICIAN_USERDATA)
  app.setPath('userData', process.env.PHOTOS_MAGICIAN_USERDATA);

let win = null;
const state = { folder: null, photos: [], plan: null, cancel: { cancelled: false } };
const userDir = () => app.getPath('userData');
const settingsFile = () => path.join(userDir(), 'settings.json');
/* Installer puts models in app/models/; older installs used userData. */
const modelDirs = () => [path.join(__dirname, 'models'), path.join(userDir(), 'models')];
let settings = settingsStore.DEFAULT_SETTINGS;
function loadSettings() {
  settings = settingsStore.loadSettings(settingsFile());
  if (settings.photo_folder && fs.existsSync(settings.photo_folder))
    state.folder = settings.photo_folder;
  return settings;
}
function saveSettings(patch) {
  const before = settings;
  settings = settingsStore.mergeSettings(settings, patch || {});
  settingsStore.saveSettings(settingsFile(), settings);
  if (settings.photo_folder !== before.photo_folder) {
    state.folder = settings.photo_folder; state.photos = []; state.plan = null;
  }
  return settings;
}
const index = () => new core.LibraryIndex(path.join(userDir(), 'library-index.json'));
const faceStore = () => {
  const s = new core.FaceStore(path.join(userDir(), 'faces.json'));
  s.data.threshold = settings.face_threshold; // Settings slider wins
  return s;
};
const progress = p => win && win.webContents.send('progress', p);
function attachAll(photos) { return faceStore().attach(index().attach(photos)); }

function createWindow() {
  loadSettings();
  win = new BrowserWindow({ width: 1280, height: 880, minWidth: 1024, minHeight: 700,
    title: 'TNet-Photos-Magician with ALO', backgroundColor: '#FFF6E9',
    icon: path.join(__dirname, 'assets',
      process.platform === 'win32' ? 'alo.ico' : 'alo-magician.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false } });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, 'renderer.html'));
  /* Headless verification hook: PHOTOS_MAGICIAN_SCREENSHOT=/path.png */
  if (process.env.PHOTOS_MAGICIAN_SCREENSHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(process.env.PHOTOS_MAGICIAN_SCREENSHOT, img.toPNG());
      } catch (e) { console.error('screenshot failed', e); }
      app.quit();
    }, 2200));
  }
}
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());

const handle = (name, fn) => ipcMain.handle(name, async (_e, arg) => {
  try { return { ok: true, data: await fn(arg || {}) }; }
  catch (e) { return { ok: false, error: String(e.message || e) }; } });

handle('version', () => core.VERSION);
/* Settings (gear): persisted in userData/settings.json */
handle('settings-get', () => ({ settings, version: core.VERSION, user_data: userDir() }));
handle('settings-set', ({ patch }) => ({ settings: saveSettings(patch) }));
handle('app-info', () => {
  const idx = index();
  return { version: core.VERSION, user_data: userDir(), settings,
    face: facesOnnx.status(modelDirs()),
    deep: { total: state.photos.length, folder: state.folder,
      indexed: state.photos.length
        ? state.photos.length - idx.needsScan(state.photos).length
        : Object.keys(idx.data.photos).length,
      needs_scan: state.photos.length ? idx.needsScan(state.photos).length : null },
    llm: { connected: settings.llm_connected,
      request_path: path.join(userDir(), 'alo-request.json'),
      reply_path: path.join(userDir(), 'alo-reply.json') } };
});
/* Footer: logo/link + HELP open externally (allowlisted domain only) */
handle('open-external', ({ url }) => {
  if (!updater.isAllowedExternal(url)) throw new Error('Blocked external link: ' + url);
  return shell.openExternal(url).then(() => ({ opened: url }));
});
/* Footer: UPDATE TO LATEST (git pull, or zip over app folder) */
handle('update-check', () => updater.checkLatest(core.VERSION));
handle('update-app', () => updater.updateApp({
  appRoot: path.join(__dirname, '..'), userData: userDir(), onProgress: progress }));
handle('restart-app', () => { app.relaunch(); app.exit(0); return { restarting: true }; });
/* ALO chat free-form queue: honest, never fake AI. The user's own
   Claude/GPT reads alo-request.json and writes alo-reply.json. */
let lastAloRequest = null;
handle('alo-ask', ({ question }) => {
  const id = 'alo-' + Date.now().toString(36);
  const req = { id, question: String(question || ''), asked_at: new Date().toISOString(),
    instructions: 'You are the user\'s own Claude/GPT. Answer this Photos Magician ' +
      'question and write alo-reply.json NEXT TO this file as ' +
      '{"id": "' + id + '", "answer": "your answer"}. ' +
      'Photo context is below; never invent photos that are not listed.',
    context: { photo_folder: state.folder, photos_known: state.photos.length,
      plan_folders: state.plan ? state.plan.folders : null } };
  fs.mkdirSync(userDir(), { recursive: true });
  const requestPath = path.join(userDir(), 'alo-request.json');
  fs.writeFileSync(requestPath, JSON.stringify(req, null, 1), 'utf8');
  lastAloRequest = { id, at: Date.now() };
  return { id, request_path: requestPath,
    reply_path: path.join(userDir(), 'alo-reply.json') };
});
handle('alo-reply-check', ({ id }) => {
  const replyPath = path.join(userDir(), 'alo-reply.json');
  try {
    const reply = JSON.parse(fs.readFileSync(replyPath, 'utf8'));
    const tagged = reply.id === id || reply.request_id === id;
    const freshUntagged = !reply.id && lastAloRequest && lastAloRequest.id === id
      && fs.statSync(replyPath).mtimeMs >= lastAloRequest.at;
    if ((tagged || freshUntagged) && reply.answer)
      return { answered: true, answer: String(reply.answer) };
  } catch (_) {}
  return { answered: false };
});
/* 1. Choose folder — LOCATION SETTING ONLY. Nothing is scanned yet. */
handle('choose-folder', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose the folder where all your images are',
    properties: ['openDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { folder: state.folder };
  saveSettings({ photo_folder: r.filePaths[0] });
  return { folder: state.folder, settings };
});
handle('choose-destination', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose where sorted folders will be created',
    properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return { destination: settings.destination_folder };
  saveSettings({ destination_folder: r.filePaths[0] });
  return { destination: settings.destination_folder, settings };
});
handle('cancel', () => { state.cancel.cancelled = true; return { cancelled: true }; });
/* 3. SORT IMAGES — scan (progress) + PLAN ONLY. Moves nothing. */
handle('sort-images', async ({ rules, destination }) => {
  if (!state.folder) throw new Error('Choose your images folder first (step 1).');
  state.cancel = { cancelled: false };
  const photos = await core.scanFolder(state.folder,
    { onProgress: progress, cancel: state.cancel, rules: rules || {} });
  state.photos = attachAll(photos);
  const plan = core.makePlan(state.photos, rules || {},
    { source_folder: state.folder, destination: destination || settings.destination_folder });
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
  destination = destination || settings.destination_folder;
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
/* 5. FIND BY DESCRIPTION — deep scan queue (progress), import, search.
   v3 root-cause fixes: folder persists in settings; opening the tab no
   longer triggers a silent full hash scan; labels import rescans first
   so filename-keyed labels map to hashes even after an app restart;
   every failure throws a readable error the UI shows (no silent no-op). */
handle('deep-scan-status', async () => {
  const idx = index();
  if (!state.photos.length)
    return { total: 0, folder: state.folder,
      indexed: Object.keys(idx.data.photos).length, needs_scan: null };
  return { total: state.photos.length, folder: state.folder,
    indexed: state.photos.length - idx.needsScan(state.photos).length,
    needs_scan: idx.needsScan(state.photos).length };
});
async function ensureScanned() {
  if (!state.folder)
    throw new Error('Choose your images folder first (Sort tab, step 1) — then Deep Scan can run.');
  state.cancel = { cancelled: false };
  state.photos = attachAll(await core.scanFolder(state.folder,
    { onProgress: progress, cancel: state.cancel }));
  if (!state.photos.length)
    throw new Error('No images found in ' + state.folder + ' — check the folder in step 1.');
}
handle('deep-scan-queue', async () => {
  if (!state.photos.length) await ensureScanned();
  state.cancel = { cancelled: false };
  const q = await index().buildQueue(state.photos, { onProgress: progress, cancel: state.cancel });
  const queuePath = path.join(userDir(), 'deep-scan-queue.json');
  fs.mkdirSync(userDir(), { recursive: true });
  fs.writeFileSync(queuePath, JSON.stringify(q, null, 1), 'utf8');
  return { queued: q.queued, already_indexed: q.already_indexed,
    total: state.photos.length, queue_path: queuePath,
    cancelled: state.cancel.cancelled };
});
handle('deep-scan-import', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Choose labels.json from your Claude/GPT',
    filters: [{ name: 'JSON', extensions: ['json'] }], properties: ['openFile'] });
  if (r.canceled) return { imported: 0, cancelled: true };
  let labels;
  try { labels = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8')); }
  catch (e) { throw new Error('That labels file is not valid JSON: ' + e.message); }
  if (!state.photos.length) await ensureScanned(); // filename -> hash mapping
  const { mapped, unmatched } = core.normalizeLabels(labels, state.photos);
  if (!Object.keys(mapped).length)
    throw new Error('No labels matched your photos. Labels must be keyed by the ' +
      'sha256 or filename from deep-scan-queue.json (' + unmatched.length + ' unmatched).');
  const n = index().importLabels(mapped);
  state.photos = attachAll(state.photos);
  return { imported: n, unmatched: unmatched.length,
    indexed: state.photos.length - index().needsScan(state.photos).length,
    total: state.photos.length };
});
handle('deep-scan-reset', async () => {
  const r = await dialog.showMessageBox(win, { type: 'warning',
    buttons: ['Reset Deep Scan index', 'Cancel'], defaultId: 1,
    message: 'Forget everything the Deep Scan learned?',
    detail: 'Your photos are untouched. ALO will need to deep-scan them again (your Claude/GPT tokens) before search by description works.' });
  if (r.response !== 0) return { reset: false };
  for (const f of ['library-index.json', 'deep-scan-queue.json'])
    fs.rmSync(path.join(userDir(), f), { force: true });
  for (const p of state.photos) { p.indexed = false; delete p.description; delete p.cat; }
  return { reset: true, total: state.photos.length, needs_scan: state.photos.length };
});
handle('search', async ({ query }) => {
  if (!state.photos.length) await ensureScanned();
  state.photos = attachAll(state.photos); // pick up labels imported since scan
  const need = index().needsScan(state.photos).length;
  return { hits: core.searchDescription(state.photos, query || ''), unscanned: need,
    indexed: state.photos.length - need, total: state.photos.length };
});
/* 6. FACE RECOGNITION — models come from the installer (app/models/).
   Repair (Settings / Faces tab) is the only in-app download: progress,
   timeout, one retry, size+checksum verify — never a stuck spinner. */
handle('people-status', () => facesOnnx.status(modelDirs()));
handle('people-repair-models', async () => {
  state.cancel = { cancelled: false };
  return facesOnnx.downloadModels(modelDirs(), progress, state.cancel);
});
handle('people-download-models', async () => { // back-compat alias = repair
  state.cancel = { cancelled: false };
  return facesOnnx.downloadModels(modelDirs(), progress, state.cancel);
});
handle('people-scan', async () => {
  if (!state.folder) throw new Error('Choose your images folder first (Sort tab, step 1).');
  const st = facesOnnx.status(modelDirs());
  if (!st.ready) throw new Error(st.hint);
  if (!state.photos.length) await ensureScanned();
  state.cancel = { cancelled: false };
  const store = faceStore();
  const engine = facesOnnx.makeEngine(st.models_dir, nativeImage);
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
