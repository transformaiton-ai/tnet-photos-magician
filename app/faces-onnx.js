'use strict';
/* Local face engine: YuNet detection + SFace embeddings via onnxruntime-node.
   Models are downloaded by install.bat / install.sh during SETUP into
   app/models/ (38.9 MB, OpenCV Zoo, size + SHA-256 verified) so the app
   works offline on first open. The app never downloads on its own; the
   only in-app download is Settings > Repair, with progress, a stall
   timeout, one retry, and checksum verify — never a stuck spinner.
   Faces never leave this computer. */
const fs = require('fs'), path = require('path'), https = require('https');
const crypto = require('crypto');
const MODELS = [
  { file: 'face_detection_yunet_2023mar.onnx', bytes: 232589,
    sha256: '8f2383e4dd3cfbb4553ea8718107fc0423210dc964f9f4280604804ed2552fa4',
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx' },
  { file: 'face_recognition_sface_2021dec.onnx', bytes: 38696353,
    sha256: '0ba9fbfa01b5270c96627c4ef784da859931e02f04419c829e83484087c34e79',
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx' }];
const TOTAL_MB = Math.round(MODELS.reduce((a, m) => a + m.bytes, 0) / 1e5) / 10; // 38.9

/* First candidate dir that contains BOTH models at the exact byte size,
   else the first candidate (installer target). Accepts string or array. */
function resolveModelsDir(dirs) {
  const list = Array.isArray(dirs) ? dirs : [dirs];
  for (const d of list) if (d && MODELS.every(m => modelOk(path.join(d, m.file), m))) return d;
  return list[0];
}
function modelOk(file, model) {
  try { return fs.statSync(file).size === model.bytes; } catch (_) { return false; }
}
function status(dirs) {
  let ort = false; try { require.resolve('onnxruntime-node'); ort = true; } catch (_) {}
  const dir = resolveModelsDir(dirs);
  const models = MODELS.map(m => ({ file: m.file, bytes: m.bytes,
    present: modelOk(path.join(dir, m.file), m),
    actual_bytes: (() => { try { return fs.statSync(path.join(dir, m.file)).size; }
      catch (_) { return 0; } })() }));
  const have = models.every(m => m.present);
  return { runtime_installed: ort, models_downloaded: have, models_dir: dir,
    models, ready: ort && have, download_mb: TOTAL_MB,
    hint: !ort ? 'Face engine (onnxruntime) is missing — re-run install.bat, it installs everything during setup.'
      : !have ? 'Face models are missing or incomplete in ' + dir +
          '. They normally download during setup (install.bat). ' +
          'Click Repair to download them now (' + TOTAL_MB + ' MB), or re-run install.bat.'
        : 'Face models ready — works offline. Faces never leave this computer.' };
}
function sha256File(file) {
  return new Promise((res, rej) => {
    const h = crypto.createHash('sha256'), s = fs.createReadStream(file);
    s.on('data', d => h.update(d)); s.on('end', () => res(h.digest('hex'))); s.on('error', rej);
  });
}
/* One download attempt: follows redirects, progress, 30s stall timeout,
   cancel token, exact-size check. Rejects with a readable message. */
function downloadOnce(model, dest, onProgress, cancel, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects downloading ' + model.file));
    const req = https.get(model.url, { headers: { 'User-Agent': 'TNet-Photos-Magician' } }, r => {
      if ([301, 302, 307, 308].includes(r.statusCode)) {
        r.resume();
        return resolve(downloadOnce(model, dest, onProgress, cancel, redirects + 1));
      }
      if (r.statusCode !== 200) { r.resume();
        return reject(new Error('Download of ' + model.file + ' failed: HTTP ' + r.statusCode)); }
      const total = +r.headers['content-length'] || model.bytes; let done = 0;
      const out = fs.createWriteStream(dest + '.part');
      const stall = setTimeout(() => { req.destroy(new Error(
        'Download stalled (no data for 30s): ' + model.file)); }, 30000);
      const tick = () => { stall.refresh && stall.refresh(); };
      r.on('data', d => { done += d.length; tick();
        if (cancel && cancel.cancelled) { req.destroy(new Error('Download cancelled.')); return; }
        onProgress && onProgress({ phase: 'downloading-models', current: model.file,
          done, total, percent: Math.round(1000 * done / total) / 10 }); });
      r.pipe(out);
      out.on('finish', () => { clearTimeout(stall);
        if (done !== model.bytes) { fs.rmSync(dest + '.part', { force: true });
          return reject(new Error(model.file + ' downloaded ' + done +
            ' bytes, expected ' + model.bytes + ' — incomplete, not installed.')); }
        fs.renameSync(dest + '.part', dest); resolve(dest); });
      out.on('error', e => { clearTimeout(stall); reject(e); });
      r.on('error', e => { clearTimeout(stall); reject(e); });
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error(
      'Download timed out connecting for ' + model.file)));
  });
}
/* Repair: download missing/corrupt models into the first writable
   candidate dir, retry each once, verify SHA-256 before declaring ready. */
async function downloadModels(dirs, onProgress = () => {}, cancel = { cancelled: false }) {
  const list = Array.isArray(dirs) ? dirs : [dirs];
  let dir = resolveModelsDir(list);
  try { fs.mkdirSync(dir, { recursive: true }); fs.accessSync(dir, fs.constants.W_OK); }
  catch (_) { dir = list[list.length - 1]; fs.mkdirSync(dir, { recursive: true }); }
  for (const m of MODELS) {
    const dest = path.join(dir, m.file);
    if (modelOk(dest, m) && await sha256File(dest) === m.sha256) continue;
    let lastErr = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        onProgress({ phase: 'downloading-models', current: m.file, done: 0,
          total: m.bytes, percent: 0 });
        await downloadOnce(m, dest, onProgress, cancel);
        const sum = await sha256File(dest);
        if (sum !== m.sha256) throw new Error(m.file + ' checksum mismatch — file removed.');
        lastErr = null; break;
      } catch (e) { lastErr = e; fs.rmSync(dest + '.part', { force: true });
        if (cancel.cancelled) break; }
    }
    if (lastErr) throw new Error('Could not download face model ' + m.file + ': ' +
      lastErr.message + ' Check your internet, then click Repair again or re-run install.bat.');
  }
  onProgress({ phase: 'done', percent: 100 });
  return status(list);
}
/* Decode JPEG/PNG to RGB pixels using Electron nativeImage (main process). */
function makeEngine(modelsDir, nativeImage) {
  const ort = require('onnxruntime-node');
  let det = null, rec = null;
  async function sessions() {
    if (!det) det = await ort.InferenceSession.create(path.join(modelsDir, MODELS[0].file));
    if (!rec) rec = await ort.InferenceSession.create(path.join(modelsDir, MODELS[1].file));
    return { det, rec };
  }
  return async function engine(photo) {
    const { det, rec } = await sessions();
    const img = nativeImage.createFromPath(photo.src);
    if (img.isEmpty()) return [];
    const { width: W, height: H } = img.getSize();
    /* YuNet 2023mar has a FIXED 640x640 input — v3 fed it aspect-sized
       tensors and the engine threw "invalid dimensions" on every photo.
       Letterbox: scale to fit 640x640, pad with gray, map boxes back. */
    const S = 640, scale = Math.min(S / W, S / H);
    const rw = Math.max(1, Math.round(W * scale)), rh = Math.max(1, Math.round(H * scale));
    const padX = Math.floor((S - rw) / 2), padY = Math.floor((S - rh) / 2);
    const bmp = img.resize({ width: rw, height: rh }).toBitmap(); // BGRA
    const data = new Float32Array(3 * S * S).fill(114);
    for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
      const src = (y * rw + x) * 4, dst = (y + padY) * S + (x + padX);
      data[dst] = bmp[src + 2]; data[S * S + dst] = bmp[src + 1];
      data[2 * S * S + dst] = bmp[src]; }
    const input = new ort.Tensor('float32', data, [1, 3, S, S]);
    const out = await det.run({ input });
    const faces = decodeYuNet(out, S, S, 0.6)
      .map(f => ({ ...f, x: (f.x - padX) / scale, y: (f.y - padY) / scale,
        w: f.w / scale, h: f.h / scale }))
      .filter(f => f.x + f.w > 0 && f.y + f.h > 0 && f.x < W && f.y < H);
    const results = [];
    for (const f of faces.slice(0, 20)) {
      const crop = cropAlign(img, f, 1, 1);
      if (!crop) continue;
      const cb = crop.resize({ width: 112, height: 112 }).toBitmap();
      const cd = new Float32Array(3 * 112 * 112);
      for (let i = 0; i < 112 * 112; i++) {
        cd[i] = cb[i * 4 + 2]; cd[112 * 112 + i] = cb[i * 4 + 1]; cd[2 * 112 * 112 + i] = cb[i * 4]; }
      const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', cd, [1, 3, 112, 112]) });
      const emb = Array.from(r[rec.outputNames[0]].data);
      results.push({ box: { x: f.x, y: f.y, w: f.w, h: f.h, score: f.score },
        embedding: emb });
    }
    return results;
  };
}
function decodeYuNet(out, w, h, thresh) {
  // YuNet outputs cls/obj/bbox/kps at strides 8/16/32.
  const faces = [];
  for (const stride of [8, 16, 32]) {
    const cls = out['cls_' + stride], obj = out['obj_' + stride],
          bbox = out['bbox_' + stride], kps = out['kps_' + stride];
    if (!cls || !bbox) continue;
    const cols = Math.floor(w / stride), rows = Math.floor(h / stride);
    for (let i = 0; i < rows * cols; i++) {
      const score = Math.sqrt(Math.max(0, cls.data[i]) * Math.max(0, obj ? obj.data[i] : 1));
      if (score < thresh) continue;
      const cx = (i % cols) * stride, cy = Math.floor(i / cols) * stride;
      const bx = bbox.data[i * 4], by = bbox.data[i * 4 + 1],
            bw = Math.exp(bbox.data[i * 4 + 2]) * stride, bh = Math.exp(bbox.data[i * 4 + 3]) * stride;
      const landmarks = [];
      if (kps) for (let k = 0; k < 5; k++)
        landmarks.push([cx + kps.data[i * 10 + k * 2] * stride, cy + kps.data[i * 10 + k * 2 + 1] * stride]);
      faces.push({ x: cx + bx * stride - bw / 2, y: cy + by * stride - bh / 2, w: bw, h: bh, score, landmarks });
    }
  }
  faces.sort((a, b) => b.score - a.score);
  const kept = [];
  for (const f of faces) if (!kept.some(k => iou(k, f) > 0.3)) kept.push(f);
  return kept;
}
const iou = (a, b) => { const x = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const y = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return x * y / (a.w * a.h + b.w * b.h - x * y || 1); };
function cropAlign(img, f, sx, sy) {
  try { const pad = 0.35, x = Math.max(0, Math.round((f.x - f.w * pad) * sx)),
      y = Math.max(0, Math.round((f.y - f.h * pad) * sy)),
      w = Math.round(f.w * (1 + 2 * pad) * sx), h = Math.round(f.h * (1 + 2 * pad) * sy);
    const c = img.crop({ x, y, width: Math.min(w, img.getSize().width - x),
      height: Math.min(h, img.getSize().height - y) });
    return c.isEmpty() ? null : c; } catch (_) { return null; }
}
module.exports = { MODELS, TOTAL_MB, status, downloadModels, makeEngine, decodeYuNet,
  resolveModelsDir, modelOk };
