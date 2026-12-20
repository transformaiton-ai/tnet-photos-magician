'use strict';
/* Local face engine: YuNet detection + SFace embeddings via onnxruntime-node.
   OPTIONAL dependency — app runs fully without it; Face Recognition tab then
   shows the one install step. Faces never leave this computer.
   Models (38.9 MB total) download once into userData/models on user click. */
const fs = require('fs'), path = require('path'), https = require('https');
const MODELS = [
  { file: 'face_detection_yunet_2023mar.onnx', mb: 0.2,
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx' },
  { file: 'face_recognition_sface_2021dec.onnx', mb: 36.9,
    url: 'https://github.com/opencv/opencv_zoo/raw/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx' }];
function status(modelsDir) {
  let ort = false; try { require.resolve('onnxruntime-node'); ort = true; } catch (_) {}
  const have = MODELS.map(m => fs.existsSync(path.join(modelsDir, m.file)));
  return { runtime_installed: ort, models_downloaded: have.every(Boolean),
    ready: ort && have.every(Boolean), download_mb: 38.9,
    hint: !ort ? 'Run install.bat (or: npm install onnxruntime-node) once, then reopen the app.'
      : !have.every(Boolean) ? 'Click "Download face models (38.9 MB, one time)".' : 'Ready.' };
}
function download(url, dest, onProgress) {
  return new Promise((res, rej) => {
    https.get(url, r => {
      if ([301, 302, 307, 308].includes(r.statusCode)) return res(download(r.headers.location, dest, onProgress));
      if (r.statusCode !== 200) return rej(new Error('Download failed: HTTP ' + r.statusCode));
      const total = +r.headers['content-length'] || 0; let done = 0;
      const out = fs.createWriteStream(dest + '.part');
      r.on('data', d => { done += d.length; onProgress && onProgress({ done, total }); });
      r.pipe(out); out.on('finish', () => { fs.renameSync(dest + '.part', dest); res(dest); });
      out.on('error', rej); r.on('error', rej);
    }).on('error', rej);
  });
}
async function downloadModels(modelsDir, onProgress = () => {}) {
  fs.mkdirSync(modelsDir, { recursive: true });
  for (const m of MODELS) { const dest = path.join(modelsDir, m.file);
    if (!fs.existsSync(dest)) await download(m.url, dest,
      p => onProgress({ phase: 'downloading-models', current: m.file, ...p,
        percent: p.total ? Math.round(1000 * p.done / p.total) / 10 : 0 })); }
  return status(modelsDir);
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
    const scale = Math.min(1, 640 / Math.max(W, H));
    const w = Math.max(32, Math.round(W * scale / 32) * 32), h = Math.max(32, Math.round(H * scale / 32) * 32);
    const bmp = img.resize({ width: w, height: h }).toBitmap(); // BGRA
    const data = new Float32Array(3 * w * h);
    for (let i = 0; i < w * h; i++) {
      data[i] = bmp[i * 4 + 2]; data[w * h + i] = bmp[i * 4 + 1]; data[2 * w * h + i] = bmp[i * 4]; }
    const input = new ort.Tensor('float32', data, [1, 3, h, w]);
    const out = await det.run({ input });
    const faces = decodeYuNet(out, w, h, 0.6);
    const results = [];
    for (const f of faces.slice(0, 20)) {
      const crop = cropAlign(img, f, W / w, H / h);
      if (!crop) continue;
      const cb = crop.resize({ width: 112, height: 112 }).toBitmap();
      const cd = new Float32Array(3 * 112 * 112);
      for (let i = 0; i < 112 * 112; i++) {
        cd[i] = cb[i * 4 + 2]; cd[112 * 112 + i] = cb[i * 4 + 1]; cd[2 * 112 * 112 + i] = cb[i * 4]; }
      const r = await rec.run({ [rec.inputNames[0]]: new ort.Tensor('float32', cd, [1, 3, 112, 112]) });
      const emb = Array.from(r[rec.outputNames[0]].data);
      results.push({ box: { x: f.x * W / w, y: f.y * H / h, w: f.w * W / w, h: f.h * H / h, score: f.score },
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
module.exports = { MODELS, status, downloadModels, makeEngine, decodeYuNet };
