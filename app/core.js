'use strict';
/* TNet Photos Magician v3.1 core — pure Node, no dependencies.
   Workflow (Royal, Dec 19): choose folder (setting only) -> choose arrange
   mode -> SORT IMAGES scans with progress and only PLANS (writes plan file,
   moves nothing) -> visual preview -> Approve executes / Reject re-plans.
   Deep Scan + Face Recognition are separate tabs, incremental, progress
   always, cancellable, never stuck: every long loop yields, reports, and
   surfaces per-file errors instead of hanging. */
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const { parseExif } = require('./exif');
const VERSION = '3.1.0';
const IMAGE_EXT = new Set(['.jpg', '.jpeg', '.png', '.heic', '.heif', '.webp', '.gif', '.bmp']);
const REVIEW = 'Review before deleting';
const yieldLoop = () => new Promise(r => setImmediate(r));

function sha256File(p) {
  return new Promise((res, rej) => {
    const h = crypto.createHash('sha256'), s = fs.createReadStream(p);
    s.on('data', d => h.update(d)); s.on('end', () => res(h.digest('hex'))); s.on('error', rej);
  });
}
async function listImages(root) {
  const out = [], stack = [root];
  while (stack.length) {
    const dir = stack.pop();
    let entries; try { entries = await fs.promises.readdir(dir, { withFileTypes: true }); }
    catch (e) { out.push({ src: dir, filename: path.basename(dir), error: String(e.message || e) }); continue; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) stack.push(full);
      else if (e.isFile() && IMAGE_EXT.has(path.extname(e.name).toLowerCase())) out.push(full);
    }
  }
  return out.sort();
}
/* Scan with progress. onProgress({phase,done,total,current,percent}).
   cancel: {cancelled:false} token. Per-file timeout via Promise.race so one
   bad/locked file can never freeze the scan (v2.1 root cause: synchronous
   full-hash of every file in one request, no progress, UI waited forever). */
async function scanFolder(root, opts = {}) {
  const { onProgress = () => {}, cancel = { cancelled: false }, hash = true } = opts;
  root = path.resolve(root);
  const st = await fs.promises.stat(root).catch(() => null);
  if (!st || !st.isDirectory()) throw new Error('Not a folder: ' + root);
  onProgress({ phase: 'listing', done: 0, total: 0, current: root, percent: 0 });
  const files = (await listImages(root)).filter(f => typeof f === 'string');
  const photos = [];
  for (let i = 0; i < files.length; i++) {
    if (cancel.cancelled) { onProgress({ phase: 'cancelled', done: i, total: files.length, percent: pct(i, files.length) }); break; }
    const p = files[i];
    onProgress({ phase: 'scanning', done: i, total: files.length, current: p, percent: pct(i, files.length) });
    try {
      const photo = await withTimeout(readPhoto(p, root, hash), 30000, p);
      photos.push(photo);
      // Live folder guess for the flying-tiles animation (preview is exact).
      onProgress({ phase: 'scanning', done: i + 1, total: files.length, current: p,
        percent: pct(i + 1, files.length),
        photo: { filename: photo.filename, folder: folderFor(photo, opts.rules || {}) } });
    } catch (e) { photos.push({ src: p, filename: path.basename(p), error: String(e.message || e) }); }
    if (i % 8 === 7) await yieldLoop();
  }
  markDuplicates(photos);
  onProgress({ phase: 'done', done: photos.length, total: files.length, percent: 100 });
  return photos;
}
const pct = (d, t) => t ? Math.round(1000 * d / t) / 10 : 100;
function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([promise, new Promise((_, rej) =>
    timer = setTimeout(() => rej(new Error('Timed out reading ' + path.basename(label))), ms))])
    .finally(() => clearTimeout(timer));
}
async function readPhoto(p, root, hash) {
  const st = await fs.promises.stat(p);
  let date = null, lat = null, lon = null;
  if (/\.jpe?g$/i.test(p)) { try { ({ date, lat, lon } = parseExif(await readHead(p, 262144))); } catch (_) {} }
  return { src: p, filename: path.basename(p), rel: path.relative(root, p),
    sha256: hash ? await sha256File(p) : null, mtime: st.mtimeMs, bytes: st.size,
    date: (date || st.mtime).toISOString(), lat, lon };
}
async function readHead(p, n) {
  const fh = await fs.promises.open(p, 'r');
  try { const buf = Buffer.alloc(n); const { bytesRead } = await fh.read(buf, 0, n, 0); return buf.subarray(0, bytesRead); }
  finally { await fh.close(); }
}
function markDuplicates(photos) {
  const byHash = new Map();
  for (const p of photos) { if (!p.sha256) continue;
    if (!byHash.has(p.sha256)) byHash.set(p.sha256, []); byHash.get(p.sha256).push(p); }
  for (const g of byHash.values()) if (g.length > 1)
    g.slice(1).forEach(p => p.dup_of = g[0].filename);
  return photos;
}
const safe = n => String(n).replace(/[\\/:*?"<>|]+/g, '-').trim() || 'Unknown';
function folderFor(photo, rules = {}) {
  if (photo.dup_of) return REVIEW + '/Duplicates';
  const mode = rules.mode || 'date';
  if (mode === 'people' || mode === 'names') {
    const names = (photo.people_names || []).filter(Boolean);
    if (names.length) return 'People/' + safe(names[0]);
    const labels = photo.people_cluster_labels || [];
    if (labels.length) return 'People/' + safe(labels[0]);
    if (photo.faces_processed) return 'People/No face found';
    return photo.indexed ? 'People/No named person' : 'People/Run Face Recognition first';
  }
  if (mode === 'location' || mode === 'locations') {
    if (photo.place) return 'Places/' + safe(photo.place);
    if (photo.lat != null) return `Places/Location ${photo.lat.toFixed(1)}, ${photo.lon.toFixed(1)}`;
    return 'Places/No location in photo';
  }
  if (mode === 'topic' || mode === 'topics')
    return photo.indexed ? safe(photo.cat || 'Needs Deep Scan') : 'Needs Deep Scan';
  const d = (photo.date || '').slice(0, 10);
  if (d.length < 7) return 'Undated';
  const g = rules.date_granularity || 'year-month';
  return g === 'year' ? d.slice(0, 4) : g === 'year/month' ? `${d.slice(0, 4)}/${d.slice(5, 7)}` : d.slice(0, 7);
}
/* PLAN ONLY. Writes plan file, moves nothing. */
function makePlan(photos, rules = {}, meta = {}) {
  const items = photos.filter(p => p.sha256 || p.src).filter(p => !p.error).map(p => ({
    src: p.src, filename: p.filename, sha256: p.sha256, folder: folderFor(p, rules),
    date: p.date, lat: p.lat, lon: p.lon }));
  const folders = {};
  for (const it of items) folders[it.folder] = (folders[it.folder] || 0) + 1;
  return { tool: 'TNet Photos Magician', version: VERSION, kind: 'sort-plan',
    status: 'planned-not-executed', created_at: new Date().toISOString(),
    source_folder: meta.source_folder || null, destination: meta.destination || null,
    rules, total: items.length, folders, items };
}
async function writePlan(plan, planPath) {
  await fs.promises.mkdir(path.dirname(planPath), { recursive: true });
  await fs.promises.writeFile(planPath, JSON.stringify(plan, null, 1), 'utf8');
  return planPath;
}
/* APPROVE: execute a plan. Copy default; move only explicit. Never delete. */
async function applyPlan(plan, dest, opts = {}) {
  const { action = 'copy', onProgress = () => {}, cancel = { cancelled: false } } = opts;
  if (!['copy', 'move'].includes(action)) throw new Error("action must be 'copy' or 'move'");
  dest = path.resolve(dest); await fs.promises.mkdir(dest, { recursive: true });
  const entries = []; let done = 0, skipped = 0;
  for (let i = 0; i < plan.items.length; i++) {
    if (cancel.cancelled) break;
    const it = plan.items[i];
    onProgress({ phase: 'applying', done: i, total: plan.items.length, current: it.src, percent: pct(i, plan.items.length) });
    try {
      if (!fs.existsSync(it.src)) { skipped++; continue; }
      const dir = path.join(dest, ...it.folder.split('/'));
      await fs.promises.mkdir(dir, { recursive: true });
      let target = path.join(dir, path.basename(it.src)), k = 1;
      while (fs.existsSync(target) && path.resolve(target) !== path.resolve(it.src)) {
        const ext = path.extname(it.src);
        target = path.join(dir, `${path.basename(it.src, ext)} (${k++})${ext}`);
      }
      if (path.resolve(target) !== path.resolve(it.src)) {
        if (action === 'copy') await fs.promises.copyFile(it.src, target);
        else { try { await fs.promises.rename(it.src, target); }
               catch (_) { await fs.promises.copyFile(it.src, target); await fs.promises.unlink(it.src); } }
      }
      entries.push({ filename: it.filename, path: path.relative(dest, target), original: it.src,
        sha256: it.sha256, date: it.date, folder: it.folder });
      done++;
    } catch (e) { skipped++; entries.push({ filename: it.filename, error: String(e.message || e) }); }
    if (i % 8 === 7) await yieldLoop();
  }
  const index = { tool: 'TNet Photos Magician', version: VERSION, action,
    executed_at: new Date().toISOString(), rules: plan.rules, photos: entries };
  await fs.promises.writeFile(path.join(dest, 'index.json'), JSON.stringify(index, null, 1), 'utf8');
  onProgress({ phase: 'done', done, total: plan.items.length, percent: 100 });
  return { dest, done, skipped, action, index: path.join(dest, 'index.json') };
}
/* Deep Scan index: once per photo hash, incremental forever. */
class LibraryIndex {
  constructor(file) { this.file = file; this.data = { version: VERSION, photos: {} };
    try { this.data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) {}
    this.data.photos = this.data.photos || {}; }
  save() { fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1), 'utf8'); }
  label(p) { return this.data.photos[p.sha256]; }
  needsScan(photos) { const seen = new Set();
    return photos.filter(p => p.sha256 && !this.label(p) && !seen.has(p.sha256) && seen.add(p.sha256)); }
  importLabels(labels) { let n = 0;
    for (const [key, lab] of Object.entries(labels || {})) { if (!lab || typeof lab !== 'object') continue;
      this.data.photos[key] = { cat: lab.cat || '', tag: lab.tag || '', description: lab.description || '',
        people: lab.people || '', people_names: lab.people_names || [], animals: lab.animals || '',
        clothing: lab.clothing || '', event: lab.event || '', place: lab.place || '',
        objects: lab.objects || '', text: lab.text || '', tags: lab.tags || [],
        scanned_at: new Date().toISOString() }; n++; }
    this.save(); return n; }
  attach(photos) { for (const p of photos) { const l = this.label(p);
      p.indexed = !!l; if (l) Object.assign(p, { cat: l.cat, description: l.description,
        people: l.people, place: l.place, tags: l.tags });
      p.people_names = (l && l.people_names) || p.people_names || []; } return photos; }
  /* Queue for user's own Claude/GPT membership — no API key. Progress over
     queue-building; labelling itself happens in their LLM, import after. */
  async buildQueue(photos, opts = {}) {
    const { onProgress = () => {}, cancel = { cancelled: false } } = opts;
    const need = this.needsScan(photos), queue = [];
    for (let i = 0; i < need.length; i++) { if (cancel.cancelled) break;
      onProgress({ phase: 'deep-scan-queue', done: i + 1, total: need.length, current: need[i].src,
        percent: pct(i + 1, need.length),
        photo: { filename: need[i].filename, src: need[i].src } });
      queue.push({ sha256: need[i].sha256, src: need[i].src, filename: need[i].filename, date: need[i].date });
      if (i % 50 === 49) await yieldLoop(); }
    onProgress({ phase: 'done', done: queue.length, total: need.length, percent: 100 });
    return { instructions: 'Label each photo in photos[] with your own Claude/GPT vision ' +
      '(your plan, no API key). Open each src file, look at it, and return labels.json: an object ' +
      'keyed by sha256 (filename also accepted), each value {cat, tag, description, people, ' +
      'people_names (only names the user gave — never guess), animals, clothing, event, place, ' +
      'objects, text, tags}. Example: {"<sha256>": {"cat":"Family","description":"boy in a ' +
      'yellow jacket at the beach","tags":["beach","yellow jacket"]}}. Then the user clicks ' +
      '"Import labels.json" in Find by Description. Already-indexed photos are never queued again.',
      queued: queue.length, already_indexed: photos.length - need.length, photos: queue };
  }
}

/* Accept labels.json in the shapes an LLM actually returns: object keyed
   by sha256, object keyed by filename, {labels:{...}} / {photos:{...}}
   wrappers, or an array of {sha256|filename, ...label}. Returns labels
   keyed by sha256 plus the keys that matched no photo (never silent). */
function normalizeLabels(labels, photos) {
  let obj = labels;
  if (obj && !Array.isArray(obj) && typeof obj === 'object') {
    if (obj.labels && typeof obj.labels === 'object') obj = obj.labels;
    else if (obj.photos && typeof obj.photos === 'object' && !Array.isArray(obj.photos)) obj = obj.photos;
  }
  const bySha = new Set(), byName = new Map();
  for (const p of photos || []) {
    if (p.sha256) { bySha.add(p.sha256); if (!byName.has(p.filename)) byName.set(p.filename, p.sha256); }
  }
  const entries = Array.isArray(obj)
    ? obj.map(v => [v && (v.sha256 || v.filename || v.file || v.src), v])
    : Object.entries(obj || {});
  const mapped = {}, unmatched = [];
  for (const [key, lab] of entries) {
    if (!key || !lab || typeof lab !== 'object') { if (key) unmatched.push(String(key)); continue; }
    const base = String(key).split(/[\\/]/).pop();
    const sha = bySha.has(key) ? key : byName.get(key) || byName.get(base);
    if (sha) mapped[sha] = lab; else unmatched.push(String(key));
  }
  return { mapped, unmatched };
}
function searchDescription(photos, query) {
  const stop = new Set(['find','me','the','picture','photo','of','a','in','with','from']);
  const words = (query.toLowerCase().match(/[a-z0-9]+/g) || []).filter(w => !stop.has(w));
  if (!words.length) return [];
  return photos.filter(p => { const text = [p.description, p.people, p.place, p.cat, p.filename,
      ...(p.people_names || []), ...(p.tags || [])].join(' ').toLowerCase();
    return words.every(w => text.includes(w)); })
    .map(p => ({ filename: p.filename, src: p.src, date: p.date, description: p.description || '' }));
}
/* Face people store: clusters, names, merge, delete/ignore, rescan-incremental.
   Embeddings come from faces-onnx.js (local YuNet+SFace) or tests. */
const cosine = (a, b) => { let d = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) { d += a[i] * b[i]; na += a[i] * a[i]; nb += b[i] * b[i]; }
  return d / (Math.sqrt(na) * Math.sqrt(nb) || 1); };
class FaceStore {
  constructor(file) { this.file = file;
    this.data = { version: VERSION, threshold: 0.363, photos: {}, names: {}, ignored: [], merges: {} };
    try { Object.assign(this.data, JSON.parse(fs.readFileSync(file, 'utf8'))); } catch (_) {} }
  save() { fs.mkdirSync(path.dirname(this.file), { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify(this.data, null, 1), 'utf8'); }
  /* engine: async (photo) => [{box, embedding}] ; only new hashes processed. */
  async process(photos, engine, opts = {}) {
    const { onProgress = () => {}, cancel = { cancelled: false } } = opts;
    const seen = new Set();
    const todo = photos.filter(p => p.sha256 && !this.data.photos[p.sha256] &&
      !seen.has(p.sha256) && seen.add(p.sha256));
    let faces = 0;
    for (let i = 0; i < todo.length; i++) { if (cancel.cancelled) break;
      onProgress({ phase: 'face-scan', done: i, total: todo.length, current: todo[i].src, percent: pct(i, todo.length) });
      try { const found = await withTimeout(engine(todo[i]), 60000, todo[i].src);
        this.data.photos[todo[i].sha256] = { src: todo[i].src, faces: found };
        faces += found.length;
      } catch (e) { this.data.photos[todo[i].sha256] = { src: todo[i].src, faces: [], error: String(e.message || e) }; }
      if (i % 4 === 3) { this.save(); await yieldLoop(); } }
    this.save();
    onProgress({ phase: 'done', done: todo.length, total: todo.length, percent: 100 });
    return { processed: todo.length, skipped: photos.length - todo.length, faces_found: faces };
  }
  allFaces(photos) { const out = [];
    for (const p of photos) { const rec = this.data.photos[p.sha256]; if (!rec) continue;
      rec.faces.forEach((f, i) => out.push({ face_id: p.sha256 + ':' + i, sha256: p.sha256,
        src: p.src, filename: p.filename, box: f.box, embedding: f.embedding })); }
    return out; }
  cluster(photos, threshold) {
    const t = threshold != null ? threshold : this.data.threshold;
    const faces = this.allFaces(photos), clusters = [];
    for (const f of faces) {
      let best = null, bestScore = -1;
      for (const c of clusters) { const s = Math.max(...c.faces.map(x => cosine(x.embedding, f.embedding)));
        if (s > bestScore) { bestScore = s; best = c; } }
      if (best && bestScore >= t) best.faces.push(f);
      else clusters.push({ faces: [f] });
    }
    // apply merges: union clusters whose representative face ids were merged
    const rep = c => c.faces[0].face_id;
    let changed = true;
    while (changed) { changed = false;
      for (let i = 0; i < clusters.length && !changed; i++)
        for (let j = i + 1; j < clusters.length; j++) {
          const idsI = new Set(clusters[i].faces.map(f => f.face_id));
          const linked = clusters[j].faces.some(f => idsI.has(this.data.merges[f.face_id]) ||
            clusters[i].faces.some(x => this.data.merges[x.face_id] === f.face_id));
          if (linked) { clusters[i].faces.push(...clusters[j].faces); clusters.splice(j, 1); changed = true; break; } } }
    clusters.sort((a, b) => b.faces.length - a.faces.length);
    return clusters.map((c, i) => { const id = rep(c);
      const photoSet = [...new Set(c.faces.map(f => f.sha256))];
      return { cluster_id: id, name: this.data.names[id] || null,
        label: this.data.names[id] || ('Person ' + (i + 1)),
        ignored: this.data.ignored.includes(id),
        face_count: c.faces.length, photo_count: photoSet.length, photos: photoSet,
        faces: c.faces.map(f => ({ face_id: f.face_id, src: f.src, filename: f.filename, box: f.box })) }; })
      .filter(c => !c.ignored);
  }
  nameCluster(clusterId, name) { if (name) this.data.names[clusterId] = name; else delete this.data.names[clusterId];
    this.save(); return { cluster_id: clusterId, name: name || null }; }
  mergeClusters(keepId, otherId) { this.data.merges[otherId] = keepId;
    if (!this.data.names[keepId] && this.data.names[otherId]) this.data.names[keepId] = this.data.names[otherId];
    this.save(); return { merged: otherId, into: keepId }; }
  ignoreCluster(clusterId) { if (!this.data.ignored.includes(clusterId)) this.data.ignored.push(clusterId);
    this.save(); return { ignored: clusterId }; }
  unignoreAll() { this.data.ignored = []; this.save(); }
  /* Attach people_names/labels to photos for arrange-by-names + index file. */
  attach(photos) { const people = this.cluster(photos);
    const bySha = new Map();
    for (const person of people) for (const sha of person.photos) {
      if (!bySha.has(sha)) bySha.set(sha, []); bySha.get(sha).push(person); }
    for (const p of photos) { const rec = this.data.photos[p.sha256];
      p.faces_processed = !!rec; p.faces_found = rec ? rec.faces.length : 0;
      const ps = bySha.get(p.sha256) || [];
      p.people_cluster_labels = ps.map(x => x.label);
      const named = ps.filter(x => x.name).map(x => x.name);
      p.people_names = [...new Set([...(p.people_names || []), ...named])]; }
    return photos; }
  peopleIndex(photos) { return { tool: 'TNet Photos Magician', version: VERSION, kind: 'people-index',
    generated_at: new Date().toISOString(),
    note: 'Index only — no files were moved by Face Recognition.',
    people: this.cluster(photos).map(p => ({ name: p.name, label: p.label,
      photo_count: p.photo_count, face_count: p.face_count,
      photos: p.faces.map(f => ({ src: f.src, filename: f.filename })) })) }; }
}
module.exports = { VERSION, IMAGE_EXT, scanFolder, listImages, folderFor, makePlan, writePlan,
  applyPlan, LibraryIndex, normalizeLabels, searchDescription, FaceStore, cosine, safe };
