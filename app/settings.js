'use strict';
/* Photos Magician settings — pure normalize/merge + JSON persistence.
   Stored as settings.json in Electron userData (never in the app folder,
   so UPDATE TO LATEST can replace app files without touching settings). */
const fs = require('fs'), path = require('path');

const MODES = ['date', 'location', 'people', 'topic'];
const ACTIONS = ['copy', 'move'];
const GRANULARITIES = ['year-month', 'year/month', 'year'];

const DEFAULT_SETTINGS = Object.freeze({
  photo_folder: null,          // step 1 location setting
  destination_folder: null,    // where sorted folders are created
  arrange_mode: 'date',        // date | location | people | topic
  date_granularity: 'year-month',
  default_action: 'copy',      // copy (safe) | move (confirmed each time)
  face_threshold: 0.363,       // SFace cosine threshold for same-person
  font_scale: 1,               // A- / A+ in Settings (0.85 .. 1.3)
  llm_connected: false,        // honest flag: no LLM is wired in-app;
                               // ALO chat uses the alo-request.json queue
});

const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));
const strOrNull = v => (typeof v === 'string' && v.trim() ? v : null);

/* Accept anything (old file, renderer patch, hand-edited JSON) and return
   a complete, valid settings object. Unknown keys are dropped. */
function normalizeSettings(input) {
  const s = (input && typeof input === 'object') ? input : {};
  const out = { ...DEFAULT_SETTINGS };
  out.photo_folder = strOrNull(s.photo_folder);
  out.destination_folder = strOrNull(s.destination_folder);
  if (MODES.includes(s.arrange_mode)) out.arrange_mode = s.arrange_mode;
  if (GRANULARITIES.includes(s.date_granularity)) out.date_granularity = s.date_granularity;
  if (ACTIONS.includes(s.default_action)) out.default_action = s.default_action;
  const t = Number(s.face_threshold);
  if (Number.isFinite(t)) out.face_threshold = Math.round(clamp(t, 0.1, 0.9) * 1000) / 1000;
  const f = Number(s.font_scale);
  if (Number.isFinite(f)) out.font_scale = Math.round(clamp(f, 0.85, 1.3) * 100) / 100;
  out.llm_connected = s.llm_connected === true;
  return out;
}

function mergeSettings(current, patch) {
  return normalizeSettings({ ...normalizeSettings(current), ...(patch || {}) });
}

function loadSettings(file) {
  try { return normalizeSettings(JSON.parse(fs.readFileSync(file, 'utf8'))); }
  catch (_) { return { ...DEFAULT_SETTINGS }; }
}

function saveSettings(file, settings) {
  const clean = normalizeSettings(settings);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(clean, null, 1) + '\n', 'utf8');
  return clean;
}

module.exports = { DEFAULT_SETTINGS, MODES, ACTIONS, GRANULARITIES,
  normalizeSettings, mergeSettings, loadSettings, saveSettings };
