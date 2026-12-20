'use strict';
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const M = window.magician;
let mode = 'date', destination = null, queuePath = null, peopleCache = [];
const unwrap = r => { if (!r.ok) throw new Error(r.error); return r.data; };
function toast(msg, err) { const t = $('#toast'); t.hidden = false;
  t.className = err ? 'error' : ''; t.textContent = msg;
  if (!err) setTimeout(() => t.hidden = true, 9000); }
async function run(fn) { try { return unwrap(await fn()); }
  catch (e) { toast(e.message, true); hideProgress(); throw e; } }
/* Progress: ALWAYS visible during any scan, with % + count + current file. */
let lastProgressAt = 0;
M.onProgress(p => { lastProgressAt = Date.now();
  $('#progress-wrap').hidden = false;
  const label = { listing: 'Finding your images…', scanning: 'Scanning images',
    applying: 'Sorting into folders', 'deep-scan-queue': 'Deep Scan — indexing what each image shows',
    'face-scan': 'Face Recognition — finding every person',
    'downloading-models': 'Downloading face models (one time)', cancelled: 'Cancelled' }[p.phase] || 'Working';
  $('#progress-label').textContent = label + (p.total ? ` — ${p.done} of ${p.total} (${p.percent}%)` : '');
  $('#progress-bar').style.width = (p.percent || 0) + '%';
  $('#progress-detail').textContent = p.current || '';
  if (p.phase === 'done' || p.phase === 'cancelled') setTimeout(hideProgress, 700);
});
function hideProgress() { $('#progress-wrap').hidden = true; }
$('#cancel-btn').onclick = () => M.cancel();
/* Tabs */
$$('.tab').forEach(b => b.onclick = () => {
  $$('.tab').forEach(x => x.classList.toggle('active', x === b));
  ['sort', 'find', 'faces'].forEach(t => $('#tab-' + t).hidden = t !== b.dataset.tab);
  if (b.dataset.tab === 'find') refreshDeepStatus();
  if (b.dataset.tab === 'faces') refreshPeopleStatus();
});
/* Step 1: folder = setting only */
$('#choose-folder').onclick = async () => {
  const d = await run(() => M.chooseFolder());
  if (d.folder) { $('#folder-path').textContent = d.folder;
    toast('Folder set. Nothing scanned yet — pick how to arrange (step 2), then SORT IMAGES.'); }
};
/* Step 2: mode */
const hints = { date: 'Folders by when the photo was taken, from the photo itself.',
  location: 'Folders by where the photo was taken (GPS in the photo), or learned place after Deep Scan.',
  people: 'Folders by person. Run Face Recognition first and name your people — then sort by Names.',
  topic: 'Folders by what is in the photo. Needs the Deep Scan (Find by Description tab) first.' };
function setMode(m) { mode = m; $$('.mode').forEach(b => b.classList.toggle('active', b.dataset.mode === m));
  $('#gran-wrap').style.display = m === 'date' ? '' : 'none'; $('#mode-hint').textContent = hints[m]; }
$$('.mode').forEach(b => b.onclick = () => setMode(b.dataset.mode)); setMode('date');
/* Step 3: SORT = scan visually + plan only */
function flyThumbs(items) { const box = $('#flying'); box.innerHTML = '';
  items.slice(0, 14).forEach((it, i) => setTimeout(async () => {
    const d = unwrap(await M.thumb({ src: it.src, size: 140 })); if (!d.data_url) return;
    const img = document.createElement('img'); img.src = d.data_url; img.className = 'fly';
    img.style.left = (i * 26) + 'px'; box.appendChild(img);
    setTimeout(() => img.remove(), 1200); }, i * 130)); }
$('#sort-btn').onclick = async () => {
  $('#sort-btn').disabled = true;
  try {
    const d = await run(() => M.sortImages({ destination,
      rules: { mode, date_granularity: $('#granularity').value } }));
    flyThumbs(d.plan.items);
    $('#preview-step').hidden = false;
    $('#preview-summary').textContent =
      `${d.total} images planned into ${Object.keys(d.plan.folders).length} folders. ` +
      `Nothing has moved yet — this is only the plan.` +
      (d.errors ? ` ${d.errors} files could not be read and were skipped.` : '') +
      (d.cancelled ? ' (scan was cancelled — plan covers what was scanned)' : '');
    const prev = $('#preview'); prev.innerHTML = '';
    for (const f of d.preview) {
      const div = document.createElement('div'); div.className = 'folder';
      div.innerHTML = `<h3>📁 ${escapeHtml(f.folder)} <span>· ${f.count} images</span></h3>`;
      const grid = document.createElement('div'); grid.className = 'grid'; div.appendChild(grid);
      prev.appendChild(div);
      for (const t of f.thumbs) { const fig = document.createElement('figure');
        fig.innerHTML = `<img alt=""><figcaption>${escapeHtml(t.filename)}</figcaption>`;
        grid.appendChild(fig);
        M.thumb({ src: t.src, size: 240 }).then(r => { if (r.ok && r.data.data_url)
          fig.querySelector('img').src = r.data.data_url; }); }
    }
    $('#preview-step').scrollIntoView({ behavior: 'smooth' });
  } finally { $('#sort-btn').disabled = false; }
};
/* Step 4: approve / reject */
$('#choose-dest').onclick = async () => { const d = await run(() => M.chooseDestination());
  if (d.destination) { destination = d.destination; $('#dest-path').textContent = destination; } };
$('#approve-btn').onclick = async () => {
  const action = document.querySelector('input[name=action]:checked').value;
  const dest = destination || await defaultDest();
  const d = await run(() => M.approvePlan({ destination: dest, action }));
  if (d.aborted) return toast('Move cancelled — nothing changed.');
  toast(`Done! ${d.done} images ${action === 'copy' ? 'copied' : 'moved'} to ${d.dest}` +
    (d.skipped ? ` (${d.skipped} skipped)` : ''));
  M.openPath({ p: d.dest });
};
async function defaultDest() { const d = await run(() => M.chooseDestination());
  if (d.destination) { destination = d.destination; $('#dest-path').textContent = destination; }
  return destination; }
$('#reject-btn').onclick = async () => { await run(() => M.rejectPlan());
  $('#preview-step').hidden = true;
  toast('Plan rejected — nothing moved. Adjust step 2, then click SORT IMAGES again.'); };
/* Find by Description */
async function refreshDeepStatus() { try { const d = unwrap(await M.deepScanStatus());
  $('#deep-status').textContent = d.total
    ? `${d.indexed} of ${d.total} images learned · ${d.needs_scan} still need the one-time Deep Scan`
    : 'Choose your folder in the Sort tab first.'; } catch (_) {} }
$('#deep-scan-btn').onclick = async () => {
  if (!confirm('Deep Scan looks at every image once and indexes what is inside it.\n' +
    'It may take a long time on thousands of photos, and uses your own Claude/GPT membership.\n' +
    'It only has to be done once per image — later, only new images scan. Continue?')) return;
  const d = await run(() => M.deepScanQueue()); queuePath = d.queue_path;
  $('#deep-open-queue').hidden = false;
  $('#deep-next').innerHTML = d.queued
    ? `<b>${d.queued} images queued</b> (${d.already_indexed} already learned, skipped forever). ` +
      `Next: give the queue file to your Claude/GPT and ask it to label every photo, ` +
      `then click "Import labels.json…". The queue file tells it exactly what to return.`
    : 'Every image is already learned. Search below — instant.';
  refreshDeepStatus();
};
$('#deep-open-queue').onclick = () => queuePath && M.openPath({ p: queuePath });
$('#deep-import-btn').onclick = async () => { const d = await run(() => M.deepScanImport());
  if (d.imported) toast(`Learned ${d.imported} images. Search by description is ready.`); refreshDeepStatus(); };
async function doSearch() { const q = $('#search-input').value.trim(); if (!q) return;
  const d = await run(() => M.search({ query: q }));
  const box = $('#search-results'); box.innerHTML = '';
  if (!d.hits.length) box.innerHTML = `<p class="hint">No matches yet.` +
    (d.unscanned ? ` ${d.unscanned} images still need the Deep Scan.` : '') + '</p>';
  for (const h of d.hits) { const fig = document.createElement('figure');
    fig.innerHTML = `<img alt=""><figcaption>${escapeHtml(h.filename)} — ${escapeHtml(h.description)}</figcaption>`;
    box.appendChild(fig);
    M.thumb({ src: h.src, size: 300 }).then(r => { if (r.ok && r.data.data_url)
      fig.querySelector('img').src = r.data.data_url; }); } }
$('#search-btn').onclick = doSearch;
$('#search-input').addEventListener('keydown', e => e.key === 'Enter' && doSearch());
/* Face Recognition */
async function refreshPeopleStatus() { try { const d = unwrap(await M.peopleStatus());
  $('#people-status').textContent = d.hint;
  $('#people-download').hidden = d.models_downloaded || !d.runtime_installed;
  $('#people-scan-btn').disabled = !d.ready; } catch (_) {} }
$('#people-download').onclick = async () => { await run(() => M.peopleDownloadModels());
  toast('Face models ready.'); refreshPeopleStatus(); };
$('#people-scan-btn').onclick = async () => {
  $('#people-scan-btn').disabled = true;
  try { const d = await run(() => M.peopleScan());
    toast(`Found ${d.faces_found} faces in ${d.processed} new photos ` +
      `(${d.skipped} already known). ${d.people.length} people below — name the ones you know.`);
    renderPeople(d.people);
  } finally { $('#people-scan-btn').disabled = false; } };
$('#people-unignore').onclick = async () => renderPeople((await run(() => M.peopleUnignore())).people);
function renderPeople(people) { peopleCache = people;
  const box = $('#people'); box.innerHTML = '';
  if (!people.length) { box.innerHTML = '<p class="hint">No people yet — click "Scan for people".</p>'; return; }
  for (const p of people) {
    const card = document.createElement('div'); card.className = 'person';
    const others = people.filter(x => x.cluster_id !== p.cluster_id);
    card.innerHTML = `<img class="face" alt="">
      <div class="thumbs"></div>
      <b>${escapeHtml(p.label)}</b> · ${p.photo_count} photos
      <input placeholder="Give this person a name…" value="${escapeHtml(p.name || '')}">
      <div class="row"><button class="primary save-name">Save name</button>
      <button class="danger ignore">Delete (don't care)</button></div>
      ${others.length ? `<select class="merge"><option value="">Same person as… (merge)</option>` +
        others.map(o => `<option value="${o.cluster_id}">${escapeHtml(o.label)} · ${o.photo_count} photos</option>`).join('') +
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
  } }
const escapeHtml = s => String(s ?? '').replace(/[&<>"']/g,
  c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
M.version().then(r => { if (r.ok) $('#ver').textContent = 'v' + r.data; });
