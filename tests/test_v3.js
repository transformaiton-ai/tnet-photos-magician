'use strict';
/* v3 tests: plan/approve/reject/replan, progress+cancel, deep-scan
   incremental, face merge/delete/name/rescan-incremental. Synthetic
   embeddings via stub engine — clearly stubbed, no fake recognition. */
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

  console.log('ALL V3 TESTS PASSED');
})().catch(e => { console.error(e); process.exit(1); });
