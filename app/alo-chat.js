'use strict';
/* ALO chat command parser — pure, shared by renderer (browser global
   window.AloChat) and Node tests. ALO is NOT a fake AI: known commands
   trigger real app actions; anything else is honestly queued for the
   user's own Claude/GPT via alo-request.json (see main.js 'alo-ask'). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AloChat = api;
})(typeof self !== 'undefined' ? self : this, function () {

  const HELP_REPLY = [
    'Here is my real magic — type any of these and I do it:',
    '• "sort by dates" (or locations / names / topics)',
    '• "find yellow jacket" — search what is inside your photos',
    '• "scan faces" — group your people',
    '• "deep scan" — learn what every photo shows (one time)',
    '• "choose folder", "settings", "update", "approve", "reject"',
    'Anything else, I write to alo-request.json for your own Claude/GPT — I never pretend to be an AI I am not.',
  ].join('\n');

  const MODE_WORDS = [
    ['date', /\b(dates?|years?|months?|when|chronolog)/],
    ['location', /\b(locations?|places?|where|gps|cities|city|countries)/],
    ['people', /\b(names?|people|persons?|faces?|who)\b/],
    ['topic', /\b(topics?|subjects?|what'?s in|contents?|categories)/],
  ];

  function modeFrom(text) {
    for (const [mode, re] of MODE_WORDS) if (re.test(text)) return mode;
    return null;
  }

  /* parseAloCommand(text) -> { action, mode?, query?, reply }
     action: help | sort | find | scan-faces | deep-scan | choose-folder |
             settings | update | approve | reject | llm-queue | empty */
  function parseAloCommand(raw) {
    const text = String(raw || '').trim();
    const t = text.toLowerCase().replace(/\s+/g, ' ');
    if (!t) return { action: 'empty', reply: 'Ask me something — try "help".' };

    if (/^(help|what can you do|commands?|menu|\?)\s*[.!?]*$/.test(t) || /^help me\s*[.!?]*$/.test(t))
      return { action: 'help', reply: HELP_REPLY };

    if (/\b(settings|preferences|options|gear)\b/.test(t))
      return { action: 'settings', reply: 'Opening Settings — everything lives behind the gear. ⚙️' };

    if (/\b(update|upgrade|latest version)\b/.test(t))
      return { action: 'update', reply: 'Checking for the latest Photos Magician… ✨' };

    if (/\b(choose|pick|change|set)\b.*\bfolder\b/.test(t) || t === 'folder')
      return { action: 'choose-folder', reply: 'Pick your folder, I\'ll do the magic! 🪄' };

    if (/\bdeep[ -]?scan\b/.test(t) || /\blearn\b.*\b(photos|images|pictures)\b/.test(t))
      return { action: 'deep-scan',
        reply: 'Deep Scan time — I learn what is inside every photo, once. Only new photos ever scan again.' };

    if (/\b(scan|find|group|recognize|recognise)\b.*\b(faces?|people|persons?)\b/.test(t)
        || t === 'faces' || /\bface recognition\b/.test(t))
      return { action: 'scan-faces',
        reply: 'Scanning for people — faces never leave this computer. 🧑' };

    if (/^(approve|do it|yes do it|go ahead|execute)\b/.test(t))
      return { action: 'approve', reply: 'Approving the plan — watch the folders fill! 🎉' };

    if (/^(reject|no,? adjust|start over|redo)\b/.test(t))
      return { action: 'reject', reply: 'Plan rejected — nothing moved. Adjust step 2 and sort again.' };

    if (/\b(sort|arrange|organize|organise|group)\b/.test(t)) {
      const mode = modeFrom(t);
      const label = { date: 'dates', location: 'locations', people: 'names', topic: 'topics' }[mode];
      return { action: 'sort', mode,
        reply: mode ? `Sorting by ${label} — plan first, nothing moves until you approve. ✨`
                    : 'Sorting with your current step-2 choice — plan first, nothing moves until you approve. ✨' };
    }

    const find = t.match(/^(?:alo[, ]*)?(?:please |help me )?(?:find|search|show me|look for|where is|get me)\s+(?:me\s+)?(?:the\s+|a\s+|my\s+)?(.+)$/);
    if (find) {
      const query = find[1].replace(/\b(photo|picture|image)s?\b/g, ' ')
        .replace(/\s+/g, ' ').trim().replace(/^(?:of|the|a|my)\s+/, '')
        .replace(/^(?:of|the|a|my)\s+/, '');
      if (query) return { action: 'find', query, reply: `Searching your photos for "${query}"… 🔎` };
    }

    /* Free-form: never fake an answer. Queue it for the user's own LLM. */
    return { action: 'llm-queue', query: text,
      reply: 'That one needs a real brain, and I won\'t fake it. I\'ve written your question to ' +
        'alo-request.json for your own Claude/GPT (Settings explains the 1-minute setup). ' +
        'When it writes alo-reply.json next to it, I\'ll show you the answer here. ' +
        'Meanwhile try "help" for magic I can do right now.' };
  }

  return { parseAloCommand, HELP_REPLY };
});
