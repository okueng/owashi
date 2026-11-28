// What the band's mixer hears: the XR18's inputs over USB, read by the bridge (audio-in.swift). Each channel's
// level arrives 20 times a second, and a hit the moment a channel jumps. Each channel gets a role (kick, snare,
// a guitar…) so the show knows what it's listening to. The roles stay in this browser: it's the laptop at the gig.

const ROLE_STORE = 'owashi-sim:input-roles';
const NAMES_STORE = 'owashi-sim:input-names';   // the track names those roles were given to, when a recording is playing

export const ROLES = [
  ['', '—'], ['kick', 'Kick'], ['snare', 'Snare'], ['toms', 'Toms'], ['overheads', 'Overheads'],
  ['bass', 'Bass'], ['gtr-left', 'Guitar, left'], ['gtr-right', 'Guitar, right'], ['other', 'Other'],
];

export const inputs = {
  device: null,      // the interface's name, while the bridge is listening to one
  channels: 0,
  names: [],         // channel names, when they're known (a recording's tracks)
  note: '',          // why there's nothing, when there isn't
  levels: [],        // dBFS per channel, -90 is silence
  hitAt: [],         // performance.now() of each channel's last hit
  hitV: [],          // and how hard, 0–1
  roles: [],         // role id per channel
  onChange: () => {},   // the device or the roles changed
  onLevels: () => {},   // new levels arrived (the Inputs sheet)
  levelListeners: new Set(),   // and whoever else wants them (live.js)
  hitListeners: new Set(),     // (channel, strength, role, band): band is 'hi' for a hit in the band above 5 kHz alone
};
try { inputs.roles = JSON.parse(localStorage.getItem(ROLE_STORE)) || []; } catch { inputs.roles = []; }

// The mixer sends no channel names, so its roles can't be guessed. This is how the band's XR18 is plugged at the
// December 2026 gig (confirmed by Olivier on 2026-11-28): kick on 1, one overhead on 9, bass on 13, guitar on 14,
// nothing else. It's put in place once per browser (and whenever the mixer comes up with no role at all); after
// that the Inputs sheet can change it as before. No channel is the snare: live.js takes it from the overhead.
const GIG_LAYOUT = 'xr18-2026-11-28', LAYOUT_STORE = 'owashi-sim:input-layout';
const GIG_ROLES = { 0: 'kick', 8: 'overheads', 12: 'bass', 13: 'gtr-right' };
function applyGigLayout() {
  let stamp = null;
  try { stamp = localStorage.getItem(LAYOUT_STORE); } catch { /* no storage: only fills an empty list */ }
  if (stamp === GIG_LAYOUT && inputs.roles.some(Boolean)) return;
  inputs.roles = Array.from({ length: Math.max(inputs.channels, 14) }, (_, i) => GIG_ROLES[i] || '');
  try { localStorage.setItem(ROLE_STORE, JSON.stringify(inputs.roles)); localStorage.setItem(LAYOUT_STORE, GIG_LAYOUT); } catch { /* for this visit */ }
}

export function setRole(ch, role) {
  inputs.roles[ch] = role;
  try { localStorage.setItem(ROLE_STORE, JSON.stringify(inputs.roles)); } catch { /* kept for this visit only */ }
  inputs.onChange();
}

// A channel without a role gets one from its name, when the name says it ("01 Kick", "OH L", "Gtr Fab"…).
// Which guitar is left or right can't be told from a name: the first guitar is taken as left. Check them.
// Romain names the band's own tracks after the players: Cyril is the guitar, Olivier plays bass. ("Fab" is the second
// guitar on the stems of 8 Nov 2026, from before the band became a trio.)
const GUESS = [[/kick|bd\b|bass ?drum/i, 'kick'], [/snare|sn\b/i, 'snare'], [/tom/i, 'toms'], [/\boh\b|overhead|cymbal|crash|ride/i, 'overheads'],
  [/\bbass\b|\bbs\b|basse|olivier/i, 'bass'], [/\bfab\b/i, 'gtr-left'], [/cyril/i, 'gtr-right'], [/gu?i?ta?r|gtr/i, 'gtr']];
function guessRoles() {
  let guitars = inputs.roles.filter(r => r?.startsWith('gtr')).length, changed = false;
  inputs.names.forEach((name, i) => {
    if (inputs.roles[i]) return;
    const hit = GUESS.find(([re]) => re.test(name));
    if (!hit) return;
    inputs.roles[i] = hit[1] === 'gtr' ? (guitars++ % 2 ? 'gtr-right' : 'gtr-left') : hit[1];
    changed = true;
  });
  if (changed) try { localStorage.setItem(ROLE_STORE, JSON.stringify(inputs.roles)); } catch { /* for this visit */ }
}

// messages from the bridge
export function onBridgeMessage(m) {
  if (m.type === 'lv' && Array.isArray(m.v)) {
    inputs.levels = m.v;
    inputs.onLevels();
    for (const f of inputs.levelListeners) f();
  } else if (m.type === 'on') {
    inputs.hitAt[m.ch] = performance.now(); inputs.hitV[m.ch] = m.v;
    for (const f of inputs.hitListeners) f(m.ch, m.v, inputs.roles[m.ch] || '', '');
  } else if (m.type === 'hi') {
    for (const f of inputs.hitListeners) f(m.ch, m.v, inputs.roles[m.ch] || '', 'hi');
  } else if (m.type === 'audio' || (m.type === 'hello' && m.audio)) {
    const a = m.type === 'audio' ? m : m.audio;
    inputs.device = a.device; inputs.channels = a.channels || 0; inputs.note = a.note || '';
    inputs.names = a.names || [];
    if (!a.device) inputs.levels = [];
    // another recording with its tracks in another order, or the mixer after a recording: the old roles would sit
    // on the wrong channels, so they start again (the mixer has no names: its roles are kept under '')
    if (a.device) {
      const key = inputs.names.length ? JSON.stringify(inputs.names) : '';
      try {
        if ((localStorage.getItem(NAMES_STORE) ?? '') !== key) { inputs.roles = []; localStorage.setItem(NAMES_STORE, key); }
      } catch { /* no storage: the roles are guessed afresh each visit anyway */ }
    }
    if (a.device && !inputs.names.length) applyGigLayout();
    guessRoles();
    inputs.onChange();
  }
}
