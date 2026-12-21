'use strict';
/* UPDATE TO LATEST — main-process updater + pure helpers (unit-tested).
   Git checkout  -> `git pull --ff-only` in the app folder.
   Zip install   -> download main.zip from GitHub, extract to userData,
                    copy over the app folder PRESERVING node_modules
                    (Electron + face engine), .git, and any userData
                    that happens to live inside the app folder.
   Settings/indexes live in Electron userData, outside the app folder,
   so an update never touches them. */
const fs = require('fs'), path = require('path'), https = require('https');
const { spawn } = require('child_process');

const REPO = 'transformaiton-ai/tnet-photos-magician';
const ZIP_URL = `https://github.com/${REPO}/archive/refs/heads/main.zip`;
const VERSION_URL = `https://raw.githubusercontent.com/${REPO}/main/package.json`;
const TOOL_PAGE = 'https://www.transformaiton.net/tools/tnet-photos-magician';
const HOME_PAGE = 'https://www.transformaiton.net';

/* ---- pure helpers ---------------------------------------------------- */
function chooseUpdateMethod({ hasGitDir }) {
  return hasGitDir ? 'git' : 'zip';
}
/* Paths (relative to app root, forward slashes) an update must never touch. */
function isPreservedPath(rel) {
  const p = String(rel || '').replace(/\\/g, '/').replace(/^\.\//, '');
  return p === 'node_modules' || p.startsWith('node_modules/')
      || p === '.git' || p.startsWith('.git/')
      || p === 'userData' || p.startsWith('userData/');
}
/* Zip-slip guard: entry must stay inside the extraction folder. */
function isSafeEntry(name) {
  const p = String(name || '').replace(/\\/g, '/');
  if (!p || p.startsWith('/') || /^[a-zA-Z]:/.test(p)) return false;
  return !p.split('/').includes('..');
}
/* GitHub archive zips contain one top folder (repo-main/). Given the
   extracted dir's entries, return that folder name or null (= copy as-is). */
function extractRootName(entries) {
  const dirs = entries.filter(e => e.isDirectory);
  const files = entries.filter(e => !e.isDirectory);
  return (dirs.length === 1 && files.length === 0) ? dirs[0].name : null;
}
function compareVersions(a, b) {
  const pa = String(a).split('.').map(n => parseInt(n, 10) || 0);
  const pb = String(b).split('.').map(n => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) { if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1; }
  return 0;
}
function isAllowedExternal(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:'
      && (u.hostname === 'www.transformaiton.net' || u.hostname === 'transformaiton.net');
  } catch (_) { return false; }
}

/* ---- main-process work ----------------------------------------------- */
function download(url, dest, onProgress, redirects = 0) {
  return new Promise((resolve, reject) => {
    if (redirects > 5) return reject(new Error('Too many redirects downloading update.'));
    https.get(url, { headers: { 'User-Agent': 'TNet-Photos-Magician' } }, r => {
      if ([301, 302, 307, 308].includes(r.statusCode)) {
        r.resume();
        return resolve(download(r.headers.location, dest, onProgress, redirects + 1));
      }
      if (r.statusCode !== 200) { r.resume(); return reject(new Error('Update download failed: HTTP ' + r.statusCode)); }
      const total = +r.headers['content-length'] || 0; let done = 0;
      const out = fs.createWriteStream(dest + '.part');
      r.on('data', d => { done += d.length;
        onProgress && onProgress({ phase: 'update', step: 'download', done, total,
          percent: total ? Math.round(1000 * done / total) / 10 : 0,
          current: 'Downloading latest Photos Magician…' }); });
      r.pipe(out);
      out.on('finish', () => { fs.renameSync(dest + '.part', dest); resolve(dest); });
      out.on('error', reject); r.on('error', reject);
    }).on('error', reject);
  });
}

function run(cmd, args, opts, onLine) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { ...opts, windowsHide: true });
    let tail = '';
    const feed = d => { tail = (tail + d).slice(-4000);
      String(d).split(/\r?\n/).filter(Boolean).forEach(l => onLine && onLine(l)); };
    child.stdout && child.stdout.on('data', feed);
    child.stderr && child.stderr.on('data', feed);
    child.on('error', reject);
    child.on('close', code => code === 0 ? resolve(tail)
      : reject(new Error(`${cmd} ${args[0] || ''} failed (${code}): ${tail.trim().slice(-500)}`)));
  });
}

async function extractZip(zipPath, destDir, onProgress) {
  fs.rmSync(destDir, { recursive: true, force: true });
  fs.mkdirSync(destDir, { recursive: true });
  onProgress({ phase: 'update', step: 'extract', percent: 0, current: 'Unpacking update…' });
  if (process.platform === 'win32') {
    // Built into Windows — no extra dependency. Paths passed via env so
    // quotes/spaces in folder names cannot break the command.
    await run('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command',
      'Expand-Archive -LiteralPath $env:PM_UPDATE_ZIP -DestinationPath $env:PM_UPDATE_DEST -Force'],
      { env: { ...process.env, PM_UPDATE_ZIP: zipPath, PM_UPDATE_DEST: destDir } });
  } else {
    await run('unzip', ['-o', '-q', zipPath, '-d', destDir], {});
  }
  // Zip-slip check on what actually landed (defense in depth).
  const entries = fs.readdirSync(destDir, { withFileTypes: true });
  for (const e of entries) if (!isSafeEntry(e.name)) throw new Error('Unsafe path in update zip: ' + e.name);
  const root = extractRootName(entries.map(e => ({ name: e.name, isDirectory: e.isDirectory() })));
  return root ? path.join(destDir, root) : destDir;
}

async function copyOver(srcDir, appRoot, onProgress) {
  let copied = 0;
  async function walk(src, rel) {
    for (const e of await fs.promises.readdir(src, { withFileTypes: true })) {
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (isPreservedPath(childRel)) continue;
      const from = path.join(src, e.name), to = path.join(appRoot, ...childRel.split('/'));
      if (e.isDirectory()) { await fs.promises.mkdir(to, { recursive: true }); await walk(from, childRel); }
      else if (e.isFile()) {
        await fs.promises.mkdir(path.dirname(to), { recursive: true });
        await fs.promises.copyFile(from, to); copied++;
        if (copied % 20 === 0) onProgress({ phase: 'update', step: 'install',
          percent: 0, current: 'Installing ' + childRel });
      }
    }
  }
  await walk(srcDir, '');
  return copied;
}

/* checkLatest(currentVersion) -> { current, latest|null, update_available, note } */
function checkLatest(currentVersion) {
  return new Promise(resolve => {
    const req = https.get(VERSION_URL, { headers: { 'User-Agent': 'TNet-Photos-Magician' } }, r => {
      if (r.statusCode !== 200) { r.resume();
        return resolve({ current: currentVersion, latest: null, update_available: false,
          note: 'Could not check online (HTTP ' + r.statusCode + '). UPDATE TO LATEST still works.' }); }
      let body = ''; r.on('data', d => body += d);
      r.on('end', () => {
        try {
          const latest = JSON.parse(body).version;
          resolve({ current: currentVersion, latest,
            update_available: compareVersions(currentVersion, latest) < 0,
            note: compareVersions(currentVersion, latest) < 0
              ? `v${latest} is available — press UPDATE TO LATEST.`
              : 'You are on the latest version.' });
        } catch (_) { resolve({ current: currentVersion, latest: null, update_available: false,
          note: 'Could not read the latest version online.' }); }
      });
    });
    req.on('error', () => resolve({ current: currentVersion, latest: null,
      update_available: false, note: 'No internet connection — update check skipped.' }));
    req.setTimeout(8000, () => { req.destroy();
      resolve({ current: currentVersion, latest: null, update_available: false,
        note: 'Update check timed out.' }); });
  });
}

/* updateApp({ appRoot, userData, onProgress }) -> { method, files?, output? } */
async function updateApp({ appRoot, userData, onProgress = () => {} }) {
  const method = chooseUpdateMethod({ hasGitDir: fs.existsSync(path.join(appRoot, '.git')) });
  if (method === 'git') {
    onProgress({ phase: 'update', step: 'git', percent: 0, current: 'git pull --ff-only…' });
    const output = await run('git', ['pull', '--ff-only'], { cwd: appRoot },
      line => onProgress({ phase: 'update', step: 'git', percent: 0, current: line }));
    onProgress({ phase: 'done', percent: 100 });
    return { method, output: output.trim().slice(-1000),
      already_latest: /already up.to.date/i.test(output) };
  }
  fs.mkdirSync(userData, { recursive: true });
  const zipPath = path.join(userData, 'photos-magician-update.zip');
  await download(ZIP_URL, zipPath, onProgress);
  const srcDir = await extractZip(zipPath, path.join(userData, 'photos-magician-update'), onProgress);
  const files = await copyOver(srcDir, appRoot, onProgress);
  onProgress({ phase: 'done', percent: 100 });
  return { method, files, already_latest: false };
}

module.exports = { REPO, ZIP_URL, VERSION_URL, TOOL_PAGE, HOME_PAGE,
  chooseUpdateMethod, isPreservedPath, isSafeEntry, extractRootName,
  compareVersions, isAllowedExternal, checkLatest, updateApp };
