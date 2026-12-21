'use strict';
/* v3 + v3.1 tests: plan/approve/reject/replan, progress+cancel, deep-scan
   incremental + end-to-end queue->labels->search on demo photos (stub
   labels, clearly stubbed), face merge/delete/name/rescan-incremental,
   settings, ALO chat parser, updater pure logic, face-model status.
   Synthetic embeddings via stub engine — no fake recognition. */
const assert = require('assert'), fs = require('fs'), os = require('os'), path = require('path');
const core = require('../app/core');
const { parseExif } = require('../app/exif');
(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'magician-v3-'));
  const src = path.join(tmp, 'photos'); fs.mkdirSync(path.join(src, 'sub'), { recursive: true });
  // tiny valid JPEGs (1x1) with distinct bytes
  const jpg = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==', 'base64');
  for (let i = 0; i < 6; i++) fs.writeFileSync(path.join(src, `p${i}.jpg`), Buffer.concat([jpg, Buffer.from([i])]));
  fs.writeFileSync(path.join(src, 'sub', 'p6.jpg'), Buffer.concat([jpg, Buffer.from([6])]));
  fs.copyFileSync(path.join(src, 'p0.jpg'), path.join(src, 'dup.jpg'));
  fs.writeFileSync(path.join(src, 'notes.txt'), 'ignore me');

  // progress events + scan
  const events = [];
  const photos = await core.scanFolder(src, { onProgress: p => events.push(p) });
  assert.strictEqual(photos.length, 8, '8 images incl subfolder+dup');
  assert.ok(events.some(e => e.phase === 'scanning' && e.total === 8), 'progress with total');
  assert.strictEqual(events.at(-1).phase, 'done');
  assert.ok(photos.some(p => p.dup_of), 'duplicate flagged');

  // cancel never hangs
  const cancel = { cancelled: false };
  const partial = await core.scanFolder(src, { cancel,
    onProgress: p => { if (p.done >= 2) cancel.cancelled = true; } });
  assert.ok(partial.length < 8, 'cancel stops scan');

  // PLAN ONLY: moves nothing
  const plan = core.makePlan(photos, { mode: 'date' }, { source_folder: src });
  const planPath = await core.writePlan(plan, path.join(tmp, 'sort-plan.json'));
  assert.ok(fs.existsSync(planPath));
  assert.strictEqual(plan.status, 'planned-not-executed');
  assert.ok(fs.existsSync(path.join(src, 'p0.jpg')), 'originals untouched by plan');
  const saved = JSON.parse(fs.readFileSync(planPath, 'utf8'));
  assert.strictEqual(saved.items.length, 8);
  assert.ok(saved.folders['Review before deleting/Duplicates'] >= 1);

  // REJECT -> replan with different mode
  const plan2 = core.makePlan(photos, { mode: 'location' }, {});
  assert.ok(Object.keys(plan2.folders).some(f => f.startsWith('Places/')));

  // APPROVE copy: originals stay, index written, progress
  const dest = path.join(tmp, 'sorted');
  const res = await core.applyPlan(plan, dest, { action: 'copy' });
  assert.strictEqual(res.done, 8); assert.ok(fs.existsSync(path.join(dest, 'index.json')));
  assert.ok(fs.existsSync(path.join(src, 'p0.jpg')), 'copy keeps originals');

  // Deep Scan incremental
  const idx = new core.LibraryIndex(path.join(tmp, 'library-index.json'));
  let q = await idx.buildQueue(photos, {});
  assert.strictEqual(q.queued, 7, 'unique hashes queued (dup shares hash)');
  const labels = {}; q.photos.forEach((p, i) =>
    labels[p.sha256] = { cat: 'Family', description: i === 0 ? 'boy in yellow jacket' : 'photo ' + i });
  idx.importLabels(labels); idx.attach(photos);
  q = await idx.buildQueue(photos, {});
  assert.strictEqual(q.queued, 0, 'deep scan once per image, incremental');
  assert.strictEqual(core.searchDescription(photos, 'yellow jacket').length, 2, 'hit + its duplicate');

  // Faces: stub embeddings, 2 people + stranger
  const store = new core.FaceStore(path.join(tmp, 'faces.json'));
  const emb = base => base.map((v, i) => v + (Math.sin(i * 7) * 0.01));
  const A = [1, 0, 0, 0], B = [0, 1, 0, 0], C = [0, 0, 1, 0];
  const engine = async photo => {
    const n = photo.filename;
    if (['p0.jpg', 'p1.jpg', 'p2.jpg', 'dup.jpg'].includes(n)) return [{ box: { x: 1, y: 1, w: 9, h: 9 }, embedding: emb(A) }];
    if (['p3.jpg', 'p4.jpg'].includes(n)) return [{ box: { x: 1, y: 1, w: 9, h: 9 }, embedding: emb(B) }];
    if (n === 'p5.jpg') return [{ box: { x: 1, y: 1, w: 9, h: 9 }, embedding: emb(C) }];
    return []; };
  let r = await store.process(photos, engine, { onProgress: p => events.push(p) });
  assert.strictEqual(r.faces_found, 6);
  let people = store.cluster(photos);
  assert.strictEqual(people.length, 3, '3 people clustered');
  // name once -> tags all
  const big = people[0]; store.nameCluster(big.cluster_id, 'Bentley');
  store.attach(photos);
  assert.strictEqual(photos.filter(p => p.people_names.includes('Bentley')).length, 4, '3 + duplicate');
  // delete stranger
  const stranger = store.cluster(photos).find(p => p.photo_count === 1);
  store.ignoreCluster(stranger.cluster_id);
  assert.strictEqual(store.cluster(photos).length, 2, 'stranger deleted from people');
  // merge
  const two = store.cluster(photos);
  store.mergeClusters(two[0].cluster_id, two[1].cluster_id);
  assert.strictEqual(store.cluster(photos).length, 1, 'merged into one person');
  assert.strictEqual(store.cluster(photos)[0].photo_count, 5);
  // rescan incremental: 0 new processed
  r = await store.process(photos, engine, {});
  assert.strictEqual(r.processed, 0, 'rescan only new photos');
  // people index: no files moved
  const pi = store.peopleIndex(photos);
  assert.ok(pi.note.includes('no files were moved'));
  // arrange by names uses named cluster
  store.attach(photos);
  assert.ok(photos.some(p => core.folderFor(p, { mode: 'people' }) === 'People/Bentley'));

  // EXIF parser on non-EXIF input degrades gracefully
  assert.deepStrictEqual(parseExif(jpg), { date: null, lat: null, lon: null });


  /* ================= v3.1 ================= */
  assert.strictEqual(core.VERSION, '3.1.0');

  // Settings: defaults, normalize junk, merge, persist round-trip
  const settingsStore = require('../app/settings');
  assert.strictEqual(settingsStore.DEFAULT_SETTINGS.default_action, 'copy');
  const norm = settingsStore.normalizeSettings(
    { arrange_mode: 'bogus', face_threshold: 99, font_scale: 0.1,
      photo_folder: '  ', evil: 'x', llm_connected: 'yes' });
  assert.strictEqual(norm.arrange_mode, 'date');
  assert.strictEqual(norm.face_threshold, 0.9, 'threshold clamped');
  assert.strictEqual(norm.font_scale, 0.85, 'font clamped');
  assert.strictEqual(norm.photo_folder, null);
  assert.strictEqual(norm.llm_connected, false, 'only true counts');
  assert.ok(!('evil' in norm), 'unknown keys dropped');
  const setFile = path.join(tmp, 'settings.json');
  settingsStore.saveSettings(setFile, { photo_folder: src, arrange_mode: 'topic' });
  const loaded = settingsStore.loadSettings(setFile);
  assert.strictEqual(loaded.photo_folder, src);
  assert.strictEqual(loaded.arrange_mode, 'topic');
  assert.strictEqual(settingsStore.mergeSettings(loaded, { font_scale: 1.2 }).photo_folder, src,
    'merge keeps other fields');
  assert.deepStrictEqual(settingsStore.loadSettings(path.join(tmp, 'missing.json')),
    { ...settingsStore.DEFAULT_SETTINGS }, 'missing file -> defaults');

  // ALO chat parser: real commands, honest queue for free-form
  const { parseAloCommand } = require('../app/alo-chat');
  assert.strictEqual(parseAloCommand('help').action, 'help');
  assert.deepStrictEqual(
    (({ action, mode }) => ({ action, mode }))(parseAloCommand('sort by dates')),
    { action: 'sort', mode: 'date' });
  assert.strictEqual(parseAloCommand('sort by names').mode, 'people');
  assert.strictEqual(parseAloCommand('arrange by locations please').mode, 'location');
  assert.strictEqual(parseAloCommand('sort').action, 'sort');
  const find = parseAloCommand('find yellow jacket');
  assert.strictEqual(find.action, 'find'); assert.strictEqual(find.query, 'yellow jacket');
  assert.strictEqual(parseAloCommand('find me the picture of the dog').query, 'dog');
  assert.strictEqual(parseAloCommand('scan faces').action, 'scan-faces');
  assert.strictEqual(parseAloCommand('deep scan my photos').action, 'deep-scan');
  assert.strictEqual(parseAloCommand('choose folder').action, 'choose-folder');
  assert.strictEqual(parseAloCommand('open settings').action, 'settings');
  assert.strictEqual(parseAloCommand('update').action, 'update');
  assert.strictEqual(parseAloCommand('approve').action, 'approve');
  const free = parseAloCommand('what is the meaning of life?');
  assert.strictEqual(free.action, 'llm-queue', 'free-form never fakes an answer');
  assert.ok(free.reply.includes('alo-request.json'));
  assert.strictEqual(parseAloCommand('').action, 'empty');

  // Updater pure logic
  const updater = require('../app/update');
  assert.strictEqual(updater.chooseUpdateMethod({ hasGitDir: true }), 'git');
  assert.strictEqual(updater.chooseUpdateMethod({ hasGitDir: false }), 'zip');
  assert.ok(updater.isPreservedPath('node_modules/electron/dist/electron.exe'));
  assert.ok(updater.isPreservedPath('.git/config'));
  assert.ok(!updater.isPreservedPath('app/main.js'));
  assert.ok(updater.isSafeEntry('tnet-photos-magician-main/app/main.js'));
  assert.ok(!updater.isSafeEntry('../evil.js'));
  assert.ok(!updater.isSafeEntry('/abs/evil.js'));
  assert.strictEqual(updater.extractRootName(
    [{ name: 'tnet-photos-magician-main', isDirectory: true }]),
    'tnet-photos-magician-main');
  assert.strictEqual(updater.extractRootName(
    [{ name: 'app', isDirectory: true }, { name: 'package.json', isDirectory: false }]), null);
  assert.ok(updater.compareVersions('3.1.0', '3.0.0') > 0);
  assert.ok(updater.compareVersions('3.1.0', '3.1.0') === 0);
  assert.ok(updater.compareVersions('3.1.0', '3.2.0') < 0);
  assert.ok(updater.isAllowedExternal('https://www.transformaiton.net/tools/tnet-photos-magician'));
  assert.ok(!updater.isAllowedExternal('https://evil.example.com/'));
  assert.ok(!updater.isAllowedExternal('http://www.transformaiton.net/'));

  // Face models: installer contract (exact bytes + sha256), status dirs
  const facesOnnx = require('../app/faces-onnx');
  assert.strictEqual(facesOnnx.MODELS.length, 2);
  assert.strictEqual(facesOnnx.MODELS[0].bytes, 232589);
  assert.strictEqual(facesOnnx.MODELS[1].bytes, 38696353);
  assert.ok(facesOnnx.MODELS.every(m => /^[0-9a-f]{64}$/.test(m.sha256)
    && m.url.startsWith('https://github.com/opencv/opencv_zoo/')));
  const emptyModels = path.join(tmp, 'no-models'); fs.mkdirSync(emptyModels);
  const stMissing = facesOnnx.status([emptyModels]);
  assert.strictEqual(stMissing.models_downloaded, false);
  assert.strictEqual(stMissing.ready, false);
  assert.ok(/Repair|install\.bat/.test(stMissing.hint), 'missing models -> clear repair path');
  // wrong-size file must NOT count as installed (partial download guard)
  fs.writeFileSync(path.join(emptyModels, facesOnnx.MODELS[0].file), 'partial');
  assert.strictEqual(facesOnnx.status([emptyModels]).models[0].present, false);
  // resolveModelsDir picks the dir that actually has both models
  const fullModels = path.join(tmp, 'full-models'); fs.mkdirSync(fullModels);
  for (const m of facesOnnx.MODELS)
    fs.writeFileSync(path.join(fullModels, m.file), Buffer.alloc(m.bytes));
  assert.strictEqual(facesOnnx.resolveModelsDir([emptyModels, fullModels]), fullModels);
  assert.strictEqual(facesOnnx.status([emptyModels, fullModels]).models_downloaded, true);

  // Deep Scan end-to-end on REAL demo photos: scan -> queue file ->
  // stub labels.json (filename-keyed, as an LLM might return) -> import
  // via normalizeLabels -> search hits. Stub labels are test fixtures.
  const demoDir = path.join(__dirname, '..', 'examples', 'demo-roll');
  const demoTmp = path.join(tmp, 'demo'); fs.mkdirSync(demoTmp);
  const demoFiles = fs.readdirSync(demoDir).filter(f => /\.jpe?g$/i.test(f)).slice(0, 12);
  assert.ok(demoFiles.length >= 8, 'demo photos present');
  demoFiles.forEach(f => fs.copyFileSync(path.join(demoDir, f), path.join(demoTmp, f)));
  const demoPhotos = await core.scanFolder(demoTmp, {});
  assert.strictEqual(demoPhotos.length, demoFiles.length);
  const demoIdx = new core.LibraryIndex(path.join(tmp, 'demo-index.json'));
  const demoEvents = [];
  const demoQueue = await demoIdx.buildQueue(demoPhotos,
    { onProgress: p => demoEvents.push(p) });
  assert.ok(demoQueue.queued > 0 && demoQueue.photos.every(q => q.sha256 && q.src),
    'queue carries sha256 + src for the LLM');
  assert.ok(demoEvents.some(e => e.phase === 'deep-scan-queue' && e.photo && e.total > 0),
    'deep scan progress carries photo + counter for animation');
  const queueFile = path.join(tmp, 'deep-scan-queue.json');
  fs.writeFileSync(queueFile, JSON.stringify(demoQueue, null, 1));
  assert.ok(JSON.parse(fs.readFileSync(queueFile, 'utf8')).instructions.includes('labels.json'));
  // STUB labels (test fixture, not real vision): first photo = yellow jacket
  const stubLabels = {};
  demoQueue.photos.forEach((q, i) => {
    stubLabels[q.filename] = { cat: 'Family',
      description: i === 0 ? 'kid in a yellow jacket at the beach' : 'demo photo ' + i,
      tags: i === 0 ? ['yellow jacket', 'beach'] : ['demo'] };
  });
  stubLabels['no-such-photo.jpg'] = { description: 'unmatched stub' };
  const labelsFile = path.join(tmp, 'labels.json');
  fs.writeFileSync(labelsFile, JSON.stringify(stubLabels));
  const { mapped, unmatched } = core.normalizeLabels(
    JSON.parse(fs.readFileSync(labelsFile, 'utf8')), demoPhotos);
  assert.strictEqual(unmatched.length, 1, 'unmatched label reported, not silent');
  assert.ok(demoIdx.importLabels(mapped) >= 8);
  demoIdx.attach(demoPhotos);
  assert.ok(core.searchDescription(demoPhotos, 'yellow jacket').length >= 1,
    'search hits after queue -> labels -> import');
  const reQueue = await demoIdx.buildQueue(demoPhotos, {});
  assert.strictEqual(reQueue.queued, 0, 'deep scan incremental after import');
  // labels shapes an LLM might return
  assert.strictEqual(core.normalizeLabels(
    [{ filename: demoFiles[0], description: 'x' }], demoPhotos).unmatched.length, 0);
  assert.strictEqual(core.normalizeLabels(
    { labels: { [demoPhotos[0].sha256]: { description: 'x' } } },
    demoPhotos).unmatched.length, 0);

  // Sort scan progress carries live folder guess for flying tiles
  const sortEvents = [];
  await core.scanFolder(src, { rules: { mode: 'date' },
    onProgress: p => sortEvents.push(p) });
  assert.ok(sortEvents.some(e => e.phase === 'scanning' && e.photo && e.photo.folder),
    'scan progress carries folder for folder-card animation');

  console.log('ALL V3 + V3.1 TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
