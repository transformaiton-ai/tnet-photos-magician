'use strict';
/* Photos Magician v3.1 renderer — Warm Cream brand format, guide ALO,
   ALO chat (real commands; free-form queued to user's own Claude/GPT),
   animated scan stages, Settings gear, footer UPDATE / HELP. */
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const M = window.magician;
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)').matches;
let mode = 'date', destination = null, queuePath = null, peopleCache = [];
let settings = null, hasPlan = false, activeJob = null, currentTab = 'sort';
const unwrap = r => { if (!r.ok) throw new Error(r.error); return r.data; };
const escapeHtml = s => String(s ?? '').replace(/[&<>"]/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/* Brand images: embedded data URIs first (can never break), file fallback */
(function brandImages() {
  const A = window.BRAND_ASSETS || {};
  const set = (sel, uri, file) => { const img = $(sel); if (!img) return;
    img.onerror = () => { if (!img.src.endsWith(file)) img.src = file; };
    img.src = uri || file; };
  ['#header-alo', '#guide-alo', '#chat-alo', '#deep-alo']
    .forEach(s => set(s, A.alo, 'assets/alo-magician.png'));
  set('#footer-logo', A.logo, 'assets/transformaiton-logo.png');
})();

function say(text) { $('#alo-say').textContent = text; }
function toast(msg, err) { const t = $('#toast'); t.hidden = false;
  t.className = err ? 'error' : ''; t.textContent = msg;
  if (err) say('Oops — ' + msg);
  if (!err) setTimeout(() => t.hidden = true, 9000); }
async function run(fn) { try { return unwrap(await fn()); }
  catch (e) { toast(e.message, true); hideProgress(); throw e; } }

/* Sparkles around guide ALO while he works */
let sparkleTimer = null;
function sparkles(on) {
  if (reducedMotion) return;
  if (on && !sparkleTimer) {
    sparkleTimer = setInterval(() => {
      const s = document.createElement('span');
      s.className = 'sparkle'; s.textContent = '✨';
      s.style.left = Math.random() * 90 + '%'; s.style.top = Math.random() * 70 + '%';
      $('#sparkles').appendChild(s); setTimeout(() => s.remove(), 1150);
    }, 260);
  } else if (!on && sparkleTimer) { clearInterval(sparkleTimer); sparkleTimer = null; }
}

/* Flying thumbnail tiles into folder cards */
const lastFlyAt = {};
function flyTile(containerSel, srcPath) {
  if (reducedMotion || !srcPath) return;
  const now = Date.now();
  if (now - (lastFlyAt[containerSel] || 0) < 220) return;
  lastFlyAt[containerSel] = now;
  const box = $(containerSel); if (!box) return;
  const tile = document.createElement('div');
  tile.className = 'fly fly-emoji'; tile.textContent = '🖼️';
  tile.style.setProperty('--fly-x', Math.max(180, box.clientWidth - 110) + 'px');
  tile.style.setProperty('--fly-y', (Math.random() * 26 - 16) + 'px');
  box.appendChild(tile);
  M.thumb({ src: srcPath, size: 140 }).then(r => {
    if (r.ok && r.data.data_url && tile.isConnected) {
      const img = document.createElement('img');
      img.className = 'fly'; img.alt = ''; img.src = r.data.data_url;
      img.style.cssText = tile.style.cssText;
      tile.replaceWith(img); setTimeout(() => img.remove(), 1100);
    }
  }).catch(() => {});
  setTimeout(() => tile.remove(), 1100);
}
const folderCards = new Map();
function resetScanStage() {
  folderCards.clear(); $('#scan-folders').innerHTML = '';
  $('#scan-counter').textContent = ''; $('#scan-stage').hidden = false;
}
function bumpFolderCard(folder) {
  if (!folder) return;
  let card = folderCards.get(folder);
  if (!card) {
    if (folderCards.size >= 14) folder = '…and more folders';
    card = folderCards.get(folder);
    if (!card) {
      card = { el: document.createElement('div'), count: 0 };
      card.el.className = 'folder-card';
      card.el.innerHTML = '📁 ' + escapeHtml(folder) + '<span class="count">0</span>';
      $('#scan-folders').appendChild(card.el);
      folderCards.set(folder, card);
    }
  }
  card.count++;
  card.el.querySelector('.count').textContent = card.count;
  card.el.classList.remove('bump'); void card.el.offsetWidth; card.el.classList.add('bump');
}
function confetti() {
  if (reducedMotion) return;
  const box = $('#confetti'), colors = ['#2563EB', '#F59E0B', '#22C55E', '#EC4899', '#16294D'];
  for (let i = 0; i < 70; i++) {
    const p = document.createElement('div');
    p.className = 'confetti-piece';
    p.style.left = Math.random() * 100 + 'vw';
    p.style.background = colors[i % colors.length];
    p.style.animationDelay = (Math.random() * 0.5) + 's';
    box.appendChild(p); setTimeout(() => p.remove(), 3200);
  }
}

/* Progress: ALWAYS visible during any scan/update, % + count + current file */
M.onProgress(p => {
  $('#progress-wrap').hidden = false;
  sparkles(p.phase !== 'done' && p.phase !== 'cancelled');
  const label = { listing: 'Finding your images…', scanning: 'Scanning images',
    applying: 'Sorting into folders', 'deep-scan-queue': 'Deep Scan — ALO is reading your photos',
    'face-scan': 'Face Recognition — finding every person',
    'downloading-models': 'Repair — downloading face models (one time)',
    update: 'Updating Photos Magician', cancelled: 'Cancelled' }[p.phase] || 'Working';
  $('#progress-label').textContent = label +
    (p.total ? ` — ${p.done} of ${p.total} (${p.percent}%)` : '');
  $('#progress-bar').style.width = (p.percent || 0) + '%';
  $('#progress-detail').textContent = p.current || '';
  if (p.phase === 'scanning' && activeJob === 'sort') {
    $('#scan-stage').hidden = false;
    $('#scan-counter').textContent = `ALO is sorting… ${p.done} of ${p.total} photos`;
    if (p.photo) { bumpFolderCard(p.photo.folder); flyTile('#flying', p.current); }
  }
  if ((p.phase === 'scanning' || p.phase === 'deep-scan-queue') && activeJob === 'deep') {
    $('#deep-stage').hidden = false;
    $('#deep-counter').textContent =
      `ALO is reading your photos… ${p.done} of ${p.total} (${p.percent || 0}%)`;
    $('#deep-current').textContent = p.photo ? p.photo.filename : (p.current || '');
    flyTile('#deep-flying', p.current);
  }
  if (p.phase === 'update')
    $('#update-btn').textContent = '⬆ UPDATING… ' + Math.round(p.percent || 0) + '%';
  if (p.phase === 'done' || p.phase === 'cancelled') {
    sparkles(false); setTimeout(hideProgress, 700);
  }
});
function hideProgress() { $('#progress-wrap').hidden = true; sparkles(false); }
$('#cancel-btn').onclick = () => M.cancel();

/* Tabs */
const tabSay = {
  sort: "Pick your folder, I'll do the magic! 🪄",
  find: 'Deep Scan teaches me what is inside every photo — then ask me anything. 🔎',
  faces: 'I group your people by face. Names once, tagged forever. 🧑',
};
function switchTab(name) {
  currentTab = name;
  $$('.tab').forEach(x => x.classList.toggle('active', x.dataset.tab === name));
  ['sort', 'find', 'faces'].forEach(t => {
    const panel = $('#tab-' + t);
    panel.hidden = t !== name;
    if (t === name) { panel.style.animation = 'none'; void panel.offsetWidth; panel.style.animation = ''; }
  });
  say(tabSay[name]);
  if (name === 'find') refreshDeepStatus();
  if (name === 'faces') refreshPeopleStatus();
}
$$('.tab').forEach(b => b.onclick = () => switchTab(b.dataset.tab));

/* Settings */
async function saveSettings(patch) {
  try { settings = unwrap(await M.settingsSet({ patch })).settings; }
  catch (e) { toast('Could not save settings: ' + e.message, true); }
  return settings;
}
function applySettings(s) {
  settings = s;
  document.documentElement.style.setProperty('--font-scale', s.font_scale);
  if (s.photo_folder) $('#folder-path').textContent = s.photo_folder;
  destination = s.destination_folder;
  $('#dest-path').textContent = destination || 'No destination chosen';
  setMode(s.arrange_mode, false);
  $('#granularity').value = s.date_granularity;
  const radio = document.querySelector(`input[name=action][value="${s.default_action}"]`);
  if (radio) radio.checked = true;
}
async function refreshSettingsPanel() {
  const info = unwrap(await M.appInfo());
  const s = info.settings; settings = s;
  $('#set-photo-folder').textContent = s.photo_folder || 'Not chosen';
  $('#set-destination').textContent = s.destination_folder || 'Not chosen';
  $('#set-mode').value = s.arrange_mode;
  $('#set-action').value = s.default_action;
  $('#set-face-threshold').value = s.face_threshold;
  $('#set-face-threshold-value').textContent = Number(s.face_threshold).toFixed(2);
  $('#set-face-status').textContent = info.face.hint +
    (info.face.models ? ' (' + info.face.models.map(m =>
      m.file.split('_')[2] + ': ' + (m.present ? 'ready' : 'missing')).join(' · ') + ')' : '');
  $('#set-deep-status').textContent = info.deep.total
    ? `${info.deep.indexed} of ${info.deep.total} photos learned · ${info.deep.needs_scan} still need Deep Scan`
    : `${info.deep.indexed} photos learned so far.` +
      (s.photo_folder ? ' Folder remembered — Deep Scan counts and learns the rest.'
                      : ' Choose a folder and Deep Scan to count the rest.');
  $('#set-font-value').textContent = Math.round(s.font_scale * 100) + '%';
  $('#set-llm-connected').checked = s.llm_connected;
  $('#set-llm-status').textContent = (s.llm_connected
    ? 'Connected (your Claude/GPT answers alo-request.json). '
    : 'Not connected yet — commands still work; free-form questions queue up. ') +
    'Request file: ' + info.llm.request_path;
  $('#set-version').textContent = 'v' + info.version;
  $('#set-user-data').textContent = info.user_data;
}
$('#settings-btn').onclick = async () => {
  $('#settings-overlay').hidden = false;
  say('Settings — everything lives behind the gear. ⚙️');
  try { await refreshSettingsPanel(); } catch (e) { toast(e.message, true); }
};
$('#settings-close').onclick = () => $('#settings-overlay').hidden = true;
$('#settings-overlay').addEventListener('click', e => {
  if (e.target.id === 'settings-overlay') $('#settings-overlay').hidden = true;
});
$('#set-choose-folder').onclick = async () => { await chooseFolder(); refreshSettingsPanel(); };
$('#set-choose-dest').onclick = async () => { await chooseDestination(); refreshSettingsPanel(); };
$('#set-mode').onchange = e => { setMode(e.target.value); };
$('#set-action').onchange = e => {
  saveSettings({ default_action: e.target.value });
  const radio = document.querySelector(`input[name=action][value="${e.target.value}"]`);
  if (radio) radio.checked = true;
};
$('#set-face-threshold').oninput = e =>
  $('#set-face-threshold-value').textContent = Number(e.target.value).toFixed(2);
$('#set-face-threshold').onchange = async e => {
  await saveSettings({ face_threshold: Number(e.target.value) });
  toast('Face strictness saved — applies to regrouping and the next scan.');
  if (peopleCache.length) {
    try { renderPeople(unwrap(await M.peopleList()).people); } catch (_) {}
  }
};
$('#set-font-down').onclick = () => changeFont(-0.05);
$('#set-font-up').onclick = () => changeFont(0.05);
async function changeFont(delta) {
  const next = Math.round(((settings.font_scale || 1) + delta) * 100) / 100;
  await saveSettings({ font_scale: next });
  document.documentElement.style.setProperty('--font-scale', settings.font_scale);
  $('#set-font-value').textContent = Math.round(settings.font_scale * 100) + '%';
}
$('#set-llm-connected').onchange = async e => {
  await saveSettings({ llm_connected: e.target.checked });
  refreshSettingsPanel();
};
$('#set-deep-reset').onclick = async () => {
  try {
    const d = unwrap(await M.deepScanReset());
    if (d.reset) { toast('Deep Scan index reset — photos untouched.'); say('Forgotten! Deep Scan again whenever you are ready.'); }
    refreshSettingsPanel(); refreshDeepStatus();
  } catch (e) { toast(e.message, true); }
};
$('#set-update-check').onclick = async () => {
  $('#set-update-status').textContent = 'Checking…';
  try { $('#set-update-status').textContent = unwrap(await M.updateCheck()).note; }
  catch (e) { $('#set-update-status').textContent = e.message; }
};
$('#set-face-repair').onclick = () => repairModels();

/* Footer: logo/link, UPDATE TO LATEST, HELP */
$('#footer-home').onclick = () =>
  run(() => M.openExternal({ url: 'https://www.transformaiton.net' })).catch(() => {});
$('#help-btn').onclick = () =>
  run(() => M.openExternal({ url: 'https://www.transformaiton.net/tools/tnet-photos-magician' }))
    .catch(() => {});
async function doUpdate() {
  const btn = $('#update-btn');
  btn.disabled = true; btn.textContent = '⬆ UPDATING…';
  say('Updating to the latest Photos Magician… ✨');
  try {
    const d = unwrap(await M.updateApp());
    if (d.already_latest) { toast('Already on the latest version.'); say('You already have my latest magic! ✨'); }
    else {
      toast('Updated' + (d.files ? ` (${d.files} files)` : '') + ' — restart to use the new version.');
      say('Update done! Restart me and I will be brand new. 🎉');
      if (confirm('Update installed. Restart Photos Magician now?')) await M.restartApp();
    }
  } catch (e) {
    toast('Update failed: ' + e.message, true);
  } finally { btn.disabled = false; btn.textContent = '⬆ UPDATE TO LATEST'; hideProgress(); }
}
$('#update-btn').onclick = doUpdate;

/* Step 1: folder = setting only */
async function chooseFolder() {
  const d = await run(() => M.chooseFolder());
  if (d.folder) { $('#folder-path').textContent = d.folder;
    say('Folder set! Now pick how to arrange them — step 2. 👇');
    toast('Folder set. Nothing scanned yet — pick how to arrange (step 2), then SORT IMAGES.'); }
  return d;
}
$('#choose-folder').onclick = () => chooseFolder().catch(() => {});
async function chooseDestination() {
  const d = await run(() => M.chooseDestination());
  if (d.destination) { destination = d.destination; $('#dest-path').textContent = destination; }
  return d;
}
/* Step 2: mode */
const hints = { date: 'Folders by when the photo was taken, from the photo itself.',
  location: 'Folders by where the photo was taken (GPS in the photo), or learned place after Deep Scan.',
  people: 'Folders by person. Run Face Recognition first and name your people — then sort by Names.',
  topic: 'Folders by what is in the photo. Needs the Deep Scan (Find by Description tab) first.' };
function setMode(m, save = true) {
  mode = m;
  $$('.mode').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $('#gran-wrap').style.display = m === 'date' ? '' : 'none';
  $('#mode-hint').textContent = hints[m];
  if (save && settings) saveSettings({ arrange_mode: m });
}
$$('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode));
$('#granularity').onchange = e => saveSettings({ date_granularity: e.target.value });
$$('input[name=action]').forEach(r =>
  r.onchange = () => saveSettings({ default_action: r.value }));

/* Step 3: SORT = animated scan + plan only */
async function doSort() {
  $('#sort-btn').disabled = true;
  activeJob = 'sort'; resetScanStage();
  say('Scanning… watch your photos fly into folders! ✨');
  try {
    const d = await run(() => M.sortImages({ destination,
      rules: { mode, date_granularity: $('#granularity').value } }));
    hasPlan = true;
    $('#scan-counter').textContent =
      `Plan ready: ${d.total} photos into ${Object.keys(d.plan.folders).length} folders — nothing moved yet.`;
    say('Ta-da! Here is the plan — approve it, or reject and adjust. 🎩');
    $('#preview-step').hidden = false;
    $('#preview-summary').textContent =
      `${d.total} images planned into ${Object.keys(d.plan.folders).length} folders. ` +
      `Nothing has moved yet — this is only the plan.` +
      (d.errors ? ` ${d.errors} files could not be read and were skipped.` : '') +
      (d.cancelled ? ' (scan was cancelled — plan covers what was scanned)' : '');
    const prev = $('#preview'); prev.innerHTML = '';
    let fi = 0;
    for (const f of d.preview) {
      const div = document.createElement('div'); div.className = 'folder';
      div.style.animationDelay = (fi++ * 70) + 'ms';
      div.innerHTML = `<h3>📁 ${escapeHtml(f.folder)} <span>· ${f.count} images</span></h3>`;
      const grid = document.createElement('div'); grid.className = 'grid'; div.appendChild(grid);
      prev.appendChild(div);
      for (const t of f.thumbs) { const fig = document.createElement('figure');
        fig.innerHTML = `<img alt=""><figcaption>${escapeHtml(t.filename)}</figcaption>`;
        grid.appendChild(fig);
        M.thumb({ src: t.src, size: 240 }).then(r => { if (r.ok && r.data.data_url)
          fig.querySelector('img').src = r.data.data_url; }); }
    }
    $('#preview-step').scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' });
    return d;
  } finally { $('#sort-btn').disabled = false; activeJob = null; }
}
$('#sort-btn').onclick = () => doSort().catch(() => {});

/* Step 4: approve / reject */
$('#choose-dest').onclick = () => chooseDestination().catch(() => {});
async function doApprove() {
  if (!hasPlan) { say('Sort first — I need a plan before I can approve anything! ✨');
    throw new Error('Click SORT IMAGES first to make a plan.'); }
  const action = document.querySelector('input[name=action]:checked').value;
  const dest = destination || (await chooseDestination()).destination;
  if (!dest) throw new Error('Choose a destination folder first.');
  activeJob = 'apply';
  try {
    const d = await run(() => M.approvePlan({ destination: dest, action }));
    if (d.aborted) { toast('Move cancelled — nothing changed.'); return d; }
    hasPlan = false; confetti();
    say(`Done! ${d.done} photos ${action === 'copy' ? 'copied' : 'moved'} into their folders! 🎉`);
    toast(`Done! ${d.done} images ${action === 'copy' ? 'copied' : 'moved'} to ${d.dest}` +
      (d.skipped ? ` (${d.skipped} skipped)` : ''));
    M.openPath({ p: d.dest });
    return d;
  } finally { activeJob = null; }
}
$('#approve-btn').onclick = () => doApprove().catch(() => {});
async function doReject() {
  await run(() => M.rejectPlan());
  hasPlan = false; $('#preview-step').hidden = true;
  say('Plan rejected — nothing moved. Adjust step 2 and sort again. 🪄');
  toast('Plan rejected — nothing moved. Adjust step 2, then click SORT IMAGES again.');
}
$('#reject-btn').onclick = () => doReject().catch(() => {});

/* Find by Description — Deep Scan end-to-end, errors always surfaced */
function deepError(msg) {
  const box = $('#deep-error');
  if (!msg) { box.hidden = true; box.textContent = ''; return; }
  box.hidden = false; box.textContent = '⚠️ ' + msg;
}
async function refreshDeepStatus() {
  try {
    const d = unwrap(await M.deepScanStatus());
    $('#deep-status').textContent = !d.folder
      ? 'Choose your folder in the Sort tab first (step 1), then Deep Scan here.'
      : d.total
        ? `${d.indexed} of ${d.total} images learned · ${d.needs_scan} still need the one-time Deep Scan`
        : `${d.indexed} images learned so far · folder: ${d.folder} — press Deep Scan to count and learn the rest.`;
  } catch (e) { deepError(e.message); }
}
async function doDeepScan() {
  deepError(null);
  if (!confirm('Deep Scan looks at every image once and indexes what is inside it.\n' +
    'It may take a long time on thousands of photos, and uses your own Claude/GPT membership.\n' +
    'It only has to be done once per image — later, only new images scan. Continue?'))
    return null;
  $('#deep-scan-btn').disabled = true;
  activeJob = 'deep';
  $('#deep-stage').hidden = false;
  $('#deep-counter').textContent = 'ALO is reading your photos…';
  say('Reading every photo, one by one… watch the counter! 📖');
  try {
    const d = unwrap(await M.deepScanQueue());
    queuePath = d.queue_path;
    $('#deep-open-queue').hidden = false;
    $('#deep-copy-instructions').hidden = false;
    $('#deep-counter').textContent = d.queued
      ? `Queued ${d.queued} of ${d.total} photos for labelling (${d.already_indexed} already learned).`
      : `All ${d.total} photos already learned — search below, instant! 🎉`;
    $('#deep-next').innerHTML = d.queued
      ? `<b>${d.queued} images queued</b> (${d.already_indexed} already learned, skipped forever).` +
        `<ol><li>Give the queue file to your Claude/GPT: <b>${escapeHtml(d.queue_path)}</b> ` +
        `(or press "Copy instructions" and paste).</li>` +
        `<li>It labels every photo and returns <b>labels.json</b>.</li>` +
        `<li>Press <b>Import labels.json…</b> above — then search works instantly.</li></ol>`
      : 'Every image is already learned. Search below — instant.';
    say(d.queued ? 'Queue ready! Your Claude/GPT labels them, then import labels.json. 📨'
                 : 'I already know all these photos. Ask me anything! 🔎');
    refreshDeepStatus();
    return d;
  } catch (e) {
    deepError('Deep Scan did not run: ' + e.message);
    toast('Deep Scan did not run: ' + e.message, true);
    $('#deep-counter').textContent = 'Deep Scan stopped — see the error below.';
    throw e;
  } finally { $('#deep-scan-btn').disabled = false; activeJob = null; hideProgress(); }
}
$('#deep-scan-btn').onclick = () => doDeepScan().catch(() => {});
$('#deep-open-queue').onclick = () => queuePath && M.openPath({ p: queuePath });
$('#deep-copy-instructions').onclick = async () => {
  const text = 'Please label my photos for TNet Photos Magician. Open this queue file: ' +
    queuePath + ' — it lists every photo (src path + sha256) and the exact labels.json ' +
    'format to return. Look at each photo, write labels.json, and tell me where you saved it ' +
    'so I can import it in Find by Description.';
  try { await navigator.clipboard.writeText(text); toast('Instructions copied — paste them to your Claude/GPT.'); }
  catch (_) { toast('Copy failed — queue file: ' + queuePath, true); }
};
$('#deep-import-btn').onclick = async () => {
  deepError(null); activeJob = 'deep';
  try {
    const d = unwrap(await M.deepScanImport());
    if (d.cancelled) return;
    say(`Learned ${d.imported} photos! Now search for anything. 🔎`);
    toast(`Learned ${d.imported} images (${d.indexed} of ${d.total} total)` +
      (d.unmatched ? ` · ${d.unmatched} labels matched no photo and were skipped` : '') +
      '. Search by description is ready.');
    $('#deep-next').innerHTML = '';
    refreshDeepStatus();
  } catch (e) {
    deepError('Import failed: ' + e.message);
    toast('Import failed: ' + e.message, true);
  } finally { activeJob = null; hideProgress(); }
};
async function doSearch(query) {
  const q = (query != null ? query : $('#search-input').value).trim();
  if (!q) return null;
  deepError(null); activeJob = 'deep';
  try {
    const d = unwrap(await M.search({ query: q }));
    const box = $('#search-results'); box.innerHTML = '';
    if (!d.hits.length) box.innerHTML = `<p class="hint">No matches for "${escapeHtml(q)}".` +
      (d.unscanned ? ` ${d.unscanned} of ${d.total} images still need the Deep Scan — press Deep Scan above.`
                   : ' Try different words.') + '</p>';
    d.hits.forEach((h, i) => { const fig = document.createElement('figure');
      fig.style.animation = 'pop-in .35s ease both'; fig.style.animationDelay = (i * 60) + 'ms';
      fig.innerHTML = `<img alt=""><figcaption>${escapeHtml(h.filename)} — ${escapeHtml(h.description)}</figcaption>`;
      box.appendChild(fig);
      M.thumb({ src: h.src, size: 300 }).then(r => { if (r.ok && r.data.data_url)
        fig.querySelector('img').src = r.data.data_url; }); });
    say(d.hits.length ? `Found ${d.hits.length} for "${q}"! 🎩`
      : `No matches for "${q}" yet.` + (d.unscanned ? ' Deep Scan the rest first.' : ''));
    return d;
  } catch (e) {
    deepError('Search failed: ' + e.message);
    toast('Search failed: ' + e.message, true);
    throw e;
  } finally { activeJob = null; hideProgress(); }
}
$('#search-btn').onclick = () => doSearch().catch(() => {});
$('#search-input').addEventListener('keydown', e => e.key === 'Enter' && doSearch().catch(() => {}));

/* Face Recognition — models from installer; Repair is the only download */
async function refreshPeopleStatus() {
  try {
    const d = unwrap(await M.peopleStatus());
    $('#people-status').textContent = d.hint;
    $('#people-error').hidden = d.ready;
    if (!d.ready) $('#people-error-text').textContent = d.hint;
    $('#people-scan-btn').disabled = !d.ready;
    return d;
  } catch (e) {
    $('#people-error').hidden = false;
    $('#people-error-text').textContent = e.message;
    $('#people-scan-btn').disabled = true;
    return null;
  }
}
async function repairModels() {
  const btns = [$('#people-repair'), $('#set-face-repair')];
  btns.forEach(b => b && (b.disabled = true));
  say('Repairing face models — progress bar shows every byte. 🔧');
  try {
    const d = unwrap(await M.peopleRepairModels());
    toast('Face models ready — Face Recognition works offline now.');
    say('Models repaired! Scan for people whenever you are ready. 🧑');
    await refreshPeopleStatus();
    if (!$('#settings-overlay').hidden) refreshSettingsPanel();
    return d;
  } catch (e) {
    toast('Repair failed: ' + e.message, true);
    $('#people-error').hidden = false;
    $('#people-error-text').textContent = e.message;
    throw e;
  } finally { btns.forEach(b => b && (b.disabled = false)); hideProgress(); }
}
$('#people-repair').onclick = () => repairModels().catch(() => {});
async function doPeopleScan() {
  $('#people-scan-btn').disabled = true;
  activeJob = 'faces';
  say('Finding every face… they never leave this computer. 🧑');
  try {
    const d = await run(() => M.peopleScan());
    say(`Found ${d.people.length} people! Name the ones you know. 🎩`);
    toast(`Found ${d.faces_found} faces in ${d.processed} new photos ` +
      `(${d.skipped} already known). ${d.people.length} people below — name the ones you know.`);
    renderPeople(d.people);
    return d;
  } finally { $('#people-scan-btn').disabled = false; activeJob = null; }
}
$('#people-scan-btn').onclick = () => doPeopleScan().catch(() => {});
$('#people-unignore').onclick = async () =>
  renderPeople((await run(() => M.peopleUnignore())).people);
function renderPeople(people) { peopleCache = people;
  const box = $('#people'); box.innerHTML = '';
  if (!people.length) { box.innerHTML = '<p class="hint">No people yet — click "Scan for people".</p>'; return; }
  people.forEach((p, pi) => {
    const card = document.createElement('div'); card.className = 'person';
    card.style.animationDelay = (pi * 70) + 'ms';
    const others = people.filter(x => x.cluster_id !== p.cluster_id);
    card.innerHTML = `<img class="face" alt="">
      <div class="thumbs"></div>
      <b>${escapeHtml(p.label)}</b> · ${p.photo_count} photos
      <input placeholder="Give this person a name…" value="${escapeHtml(p.name || '')}">
      <div class="row"><button class="btn primary small save-name">Save name</button>
      <button class="btn danger small ignore">Delete (don't care)</button></div>
      ${others.length ? `<select class="merge"><option value="">Same person as… (merge)</option>` +
        others.map(o => `<option value="${escapeHtml(o.cluster_id)}">${escapeHtml(o.label)} · ${o.photo_count} photos</option>`).join('') +
        '</select>' : ''}`;
    box.appendChild(card);
    const first = p.faces[0];
    if (first) M.faceThumb({ src: first.src, box: first.box }).then(r => {
      if (r.ok && r.data.data_url) card.querySelector('.face').src = r.data.data_url; });
    const thumbs = card.querySelector('.thumbs');
    p.faces.slice(0, 6).forEach(f => { const img = document.createElement('img');
      thumbs.appendChild(img);
      M.faceThumb({ src: f.src, box: f.box }).then(r => {
        if (r.ok && r.data.data_url) img.src = r.data.data_url; }); });
    card.querySelector('.save-name').onclick = async () => {
      const name = card.querySelector('input').value.trim();
      renderPeople((await run(() => M.peopleName({ cluster_id: p.cluster_id, name }))).people);
      toast(name ? `Named ${name} — every photo of them is now tagged.` : 'Name cleared.'); };
    card.querySelector('.ignore').onclick = async () => {
      renderPeople((await run(() => M.peopleIgnore({ cluster_id: p.cluster_id }))).people);
      toast('Deleted from your people. Their photos are untouched.'); };
    const sel = card.querySelector('.merge');
    if (sel) sel.onchange = async () => { if (!sel.value) return;
      renderPeople((await run(() => M.peopleMerge({ keep: sel.value, other: p.cluster_id }))).people);
      toast('Merged — same person, one group now.'); };
  }); }

/* ALO chat: commands do real actions; free-form queues to user's LLM */
function addMsg(text, who) {
  const div = document.createElement('div');
  div.className = 'msg ' + who; div.textContent = text;
  $('#chat-messages').appendChild(div);
  $('#chat-messages').scrollTop = $('#chat-messages').scrollHeight;
  return div;
}
async function handleChat(raw) {
  const text = String(raw || '').trim();
  if (!text) return;
  addMsg(text, 'user');
  const cmd = window.AloChat.parseAloCommand(text);
  addMsg(cmd.reply, 'alo');
  try {
    switch (cmd.action) {
      case 'help': case 'empty': break;
      case 'settings': $('#settings-btn').click(); break;
      case 'update': await doUpdate(); break;
      case 'choose-folder': switchTab('sort'); await chooseFolder(); break;
      case 'sort': {
        switchTab('sort');
        if (cmd.mode) setMode(cmd.mode);
        const d = await doSort();
        addMsg(`Plan ready: ${d.total} photos into ${Object.keys(d.plan.folders).length} folders. ` +
          'Say "approve" or press Approve — nothing has moved yet.', 'alo');
        break; }
      case 'find': {
        switchTab('find');
        $('#search-input').value = cmd.query;
        const d = await doSearch(cmd.query);
        addMsg(d.hits.length ? `Found ${d.hits.length} photo(s) for "${cmd.query}" — look left! 🎩`
          : `No matches for "${cmd.query}".` +
            (d.unscanned ? ` ${d.unscanned} photos still need the Deep Scan — say "deep scan".` : ''), 'alo');
        break; }
      case 'deep-scan': {
        switchTab('find');
        const d = await doDeepScan();
        if (d) addMsg(d.queued
          ? `Queued ${d.queued} photos. Give deep-scan-queue.json to your Claude/GPT, ` +
            'then Import labels.json — steps are on the left.'
          : 'All photos already learned — ask me to find anything!', 'alo');
        else addMsg('Deep Scan cancelled — nothing changed.', 'alo');
        break; }
      case 'scan-faces': {
        switchTab('faces');
        const st = await refreshPeopleStatus();
        if (!st || !st.ready) {
          addMsg('Face models are missing — press Repair on the left (38.9 MB, one time) ' +
            'or re-run install.bat. I will not hang on a spinner, promise.', 'alo');
          break;
        }
        const d = await doPeopleScan();
        addMsg(`Found ${d.people.length} people. Name the ones you know on the left.`, 'alo');
        break; }
      case 'approve': {
        const d = await doApprove();
        if (d && !d.aborted) addMsg(`Approved! ${d.done} photos sorted. 🎉`, 'alo');
        break; }
      case 'reject': await doReject(); addMsg('Rejected — nothing moved.', 'alo'); break;
      case 'llm-queue': {
        const d = unwrap(await M.aloAsk({ question: text }));
        addMsg('Written to ' + d.request_path + ' — I\'ll keep checking for alo-reply.json…', 'alo');
        pollAloReply(d.id);
        break; }
    }
  } catch (e) {
    addMsg('That did not work: ' + e.message, 'alo');
  }
}
function pollAloReply(id) {
  let tries = 0;
  const timer = setInterval(async () => {
    if (++tries > 150) { clearInterval(timer); return; } // ~10 minutes
    try {
      const d = unwrap(await M.aloReplyCheck({ id }));
      if (d.answered) { clearInterval(timer); addMsg(d.answer, 'alo'); say('Your Claude/GPT answered — check the chat! 💬'); }
    } catch (_) {}
  }, 4000);
}
$('#chat-send').onclick = () => { const v = $('#chat-input').value; $('#chat-input').value = ''; handleChat(v); };
$('#chat-input').addEventListener('keydown', e => { if (e.key === 'Enter') $('#chat-send').click(); });
$$('.chip').forEach(c => c.onclick = () => handleChat(c.dataset.say));

/* Init */
(async function init() {
  setMode('date', false);
  try {
    const d = unwrap(await M.settingsGet());
    applySettings(d.settings);
    $('#ver').textContent = 'v' + d.version;
    if (d.settings.photo_folder)
      say('Welcome back! Folder remembered — SORT IMAGES when ready. 🪄');
  } catch (_) {
    M.version().then(r => { if (r.ok) $('#ver').textContent = 'v' + r.data; });
  }
  addMsg('Hi! I\'m ALO 🎩 Type "help" — or try "sort by dates", "find yellow jacket", "scan faces".', 'alo');
})();
