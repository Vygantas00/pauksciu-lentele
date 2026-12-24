'use strict';

const TEAMS_KEY = 'lb.teams.v1';   // { teamKey: { key, name, exportedAt, importedAt, fileName, species[], families[], custom[], warnings[] } }
const PER_COLUMN = 10;             // teams per column on the leaderboard
const ROW_GAP = 12;
// One column keeps PER_COLUMN rows; with more columns the teams are spread evenly (15 teams: 8 + 7, not 10 + 5).
const rowsPerCol = () => {
  const cols = Math.ceil(teamList.length / PER_COLUMN);
  return cols <= 1 ? PER_COLUMN : Math.ceil(teamList.length / cols);
};
const COL_GAP = 18;
const MAX_CARD_H = 96;

// Page labels are placeholders; rename them here.
const PAGES = [
  { id: 'import', label: 'Duomenys', icon: '<svg viewBox="0 0 24 24"><path d="M12 4v10M8 10l4 4 4-4M5 19h14"/></svg>' },
  { id: 'board', label: 'Lentelė', icon: '<svg viewBox="0 0 24 24"><path d="M6 20v-8M12 20V5M18 20v-10"/></svg>' },
  { id: 'stats', label: 'Statistika', icon: '<svg viewBox="0 0 24 24"><path d="M4 18l5-6 4 3 7-9"/></svg>' },
];

const ICON_FULLSCREEN = '<svg viewBox="0 0 24 24"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/></svg>';
const ICON_PREV = '<svg viewBox="0 0 24 24"><path d="M15 5l-7 7 7 7"/></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';

const $ = (id) => document.getElementById(id);
const collator = new Intl.Collator('lt');
const norm = (s) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function el(tag, className, text) {
  const e = document.createElement(tag);
  if (className) e.className = className;
  if (text !== undefined) e.textContent = text;
  return e;
}

// Lithuanian plural: 1, 21 → one · 2-9, 22-29 → few · 0, 10-20, 30… → many
function plural(n, one, few, many) {
  const last = n % 10;
  if (n % 100 >= 10 && n % 100 <= 20 || last === 0) return many;
  return last === 1 ? one : few;
}

const load = (key, fallback) => {
  try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch (e) { return fallback; }
};
// `knownTeams` is what this window last read or wrote; if storage holds something else, another window changed it.
const raw = (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } };
let knownTeams = raw(TEAMS_KEY);
let saveFailed = false;
function saveTeams() {
  try {
    const text = JSON.stringify(teams);
    localStorage.setItem(TEAMS_KEY, text);
    knownTeams = text;
    saveFailed = false;
  } catch (e) { saveFailed = true; }
  $('saveWarn').hidden = !saveFailed;
}
// A second open window takes over the changes instead of later overwriting them with its older copy.
function syncTeams() {
  if (saveFailed || raw(TEAMS_KEY) === knownTeams) return;
  knownTeams = raw(TEAMS_KEY);
  teams = sanitizeStored(load(TEAMS_KEY, {}));
  hideToast();                    // its "Atšaukti" would bring back the older data
  renderTeams();
  renderAdjust();
  rebuildBoard();
}

let toastTimer;
function hideToast() { clearTimeout(toastTimer); $('toast').hidden = true; }
// onUndo adds an "Atšaukti" button that reverts the change.
function toast(message, onUndo) {
  const t = $('toast');
  t.replaceChildren(el('span', 'toast-text', message));
  if (onUndo) {
    const undo = el('button', 'toast-undo', 'Atšaukti');
    undo.type = 'button';
    undo.addEventListener('click', () => { t.hidden = true; onUndo(); });
    t.append(undo);
  }
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, onUndo ? 7000 : 3000);
}

// ---------------------------------------------------------------- master species list
const master = { species: new Map(), families: new Map(), known: new Set(), genera: new Map() };
const genusOf = (id) => master.species.get(id).la.trim().split(/\s+/)[0];

function indexMaster(data) {
  let sIdx = 0;
  let fIdx = 0;
  for (const [prefix, orders] of [['m', data.main], ['x', data.extra]]) {
    for (const o of orders) {
      for (const f of o.families) {
        master.families.set(`${prefix}:${o.name}:${f.name}`, {
          name: f.name, order: o.name, idx: fIdx++, ids: new Set(f.species.map((s) => s.id)), tickable: prefix === 'm',
        });
        for (const sp of f.species) {
          master.species.set(sp.id, { ...sp, idx: sIdx++, nlt: norm(sp.lt), nla: norm(sp.la), family: `${prefix}:${o.name}:${f.name}` });
          master.known.add(norm(sp.lt));
          master.known.add(norm(sp.la));
          if (prefix === 'm') master.genera.set(norm(sp.la.trim().split(/\s+/)[0]), sp.la.trim().split(/\s+/)[0]);
        }
      }
    }
  }
}

// ---------------------------------------------------------------- teams
let teams = {};
const teamTotal = (t) => t.species.length + t.families.length + t.custom.length;

// A team keeps what its file said (`base`) and the organiser's corrections (`edits`);
// `species / families / custom` are derived from both, so the rest of the app just reads those.
const emptyEdits = () => ({ addedSpecies: [], removedSpecies: [], removedFamilies: [], removedCustom: [] });
const hasEdits = (t) => Object.values(t.edits).some((l) => l.length);
const editCount = (t) => Object.values(t.edits).reduce((n, l) => n + l.length, 0);

function applyEdits(t) {
  const e = t.edits;
  // bird numbers that are not in the current list (e.g. a backup made with another list) are dropped
  t.base.species = t.base.species.filter((id) => master.species.has(id));
  e.addedSpecies = e.addedSpecies.filter((id) => master.species.has(id));
  t.base.families = [];   // family ticks were removed from the game
  const removedSp = new Set(e.removedSpecies);
  const removedFam = new Set(e.removedFamilies);
  const removedCus = new Set(e.removedCustom);
  t.families = t.base.families.filter((k) => !removedFam.has(k));
  const species = t.base.species.filter((id) => !removedSp.has(id));
  for (const id of e.addedSpecies) if (!species.includes(id)) species.push(id);
  // same rule as on the phone: species inside a ticked family are not counted
  t.species = species.filter((id) => !t.families.some((k) => master.families.get(k).ids.has(id)));
  t.custom = t.base.custom.filter((c) => !removedCus.has(norm(c.name)));
  t.species = t.species.filter((id) => !t.custom.some((c) => c.name === genusOf(id)));
}

// Where and when each find was made (keys: species id, family key, "own:<name>").
// x = northing, y = easting in LKS-94, as sent by the phone app.
function placeOf(item) {
  const num = (v) => (Number.isFinite(v) ? v : null);
  if (!item || typeof item !== 'object') return null;
  const p = { seenAt: Date.parse(item.seenAt) || null, x: num(item.x), y: num(item.y), lat: num(item.lat), lon: num(item.lon) };
  return p.seenAt || p.x !== null ? p : null;
}
const placeText = (p) => (p && p.x !== null && p.y !== null ? `LKS-94: X ${p.x}, Y ${p.y}` : 'vieta nepažymėta');

// Teams are stored by name; "constructor", "__proto__" and the like must not hit built-in properties.
const teamKey = (name) => { const k = norm(name); return k in Object.prototype ? `~${k}` : k; };

function sanitizeStored(stored) {
  const out = {};
  const list = (v) => (Array.isArray(v) ? v : []);
  for (const [k, t] of Object.entries(stored || {})) {
    if (!t || typeof t.name !== 'string') continue;
    const b = t.base || t;   // teams saved before corrections existed keep their numbers as the base
    const e = t.edits || {};
    const key = teamKey(t.name);
    out[key] = {
      key, name: t.name, exportedAt: t.exportedAt ?? null, importedAt: t.importedAt ?? 0, fileName: t.fileName || '',
      base: { species: list(b.species), families: list(b.families), custom: list(b.custom), loc: b.loc && typeof b.loc === 'object' ? b.loc : {} },
      edits: { addedSpecies: list(e.addedSpecies), removedSpecies: list(e.removedSpecies), removedFamilies: list(e.removedFamilies), removedCustom: list(e.removedCustom) },
      species: [], families: [], custom: [], warnings: list(t.warnings),
    };
    applyEdits(out[key]);
  }
  return out;
}

// Highest score first; equal scores share a place and are ordered by name (so the order never flickers).
// Places are not skipped after a tie: 1, 1, 2, 3 (not 1, 1, 3, 4).
function rank(items) {
  const sorted = [...items].sort((a, b) => b.score - a.score || collator.compare(a.name, b.name));
  let place = 1;
  sorted.forEach((it, i) => {
    if (i > 0 && it.score !== sorted[i - 1].score) place++;
    it.place = place;
  });
  return sorted;
}

// Number of list species that only this team found (own added birds and families are not counted).
// Tie-break only, never shown to the teams: rarer species are worth more (data/rarity.json, 1-3).
let rarity = {};
const rarityPoints = (t) => t.species.reduce((n, id) => n + (rarity[id] || 1), 0);

// Final standings (used in the final stage and in the exports). Equal totals are separated by
//   1. rarity points of the species found (more goes first; never shown), then
//   2. the time the team was first imported (earlier goes first). Places are never shared.
function rankFinal(items) {
  items.forEach((it) => {
    it.rarity = teams[it.key] ? rarityPoints(teams[it.key]) : 0;
    it.imported = teams[it.key]?.importedAt ?? Infinity;       // first import: teams back at base earlier win the tie
  });
  const sorted = [...items].sort((a, b) =>
    b.score - a.score || b.rarity - a.rarity || a.imported - b.imported || collator.compare(a.name, b.name));
  sorted.forEach((it, i) => { it.place = i + 1; });      // no shared places in the final order
  return sorted;
}

// ---------------------------------------------------------------- import
async function readSubmission(file) {
  let bytes;
  if (/\.json$/i.test(file.name)) {
    bytes = new Uint8Array(await file.arrayBuffer());
  } else {
    const entries = ZipReader.read(await file.arrayBuffer());
    const entry = entries.find((e) => /\.json$/i.test(e.name) && !/(^|\/)__MACOSX\//.test(e.name) && !/(^|\/)\._/.test(e.name));
    if (!entry) throw new Error('ZIP viduje nerastas .json failas');
    bytes = await entry.data();
  }
  const text = new TextDecoder('utf-8').decode(bytes).replace(/^﻿/, '');
  try { return JSON.parse(text); } catch (e) { throw new Error('Sugadintas JSON failas'); }
}

function parseSubmission(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Failo turinys neatitinka formato');
  if (data.type === 'lb-backup') throw new Error('Tai atsarginė kopija – naudokite mygtuką „Įkelti kopiją“');
  const warnings = [];
  const name = typeof data.teamName === 'string' ? data.teamName.replace(/\s+/g, ' ').trim().slice(0, 80) : '';
  if (!name) throw new Error('Trūksta komandos pavadinimo');
  if (data.version !== 1) warnings.push('Nežinoma failo versija – skaitoma kaip 1 versija');

  let exportedAt = Date.parse(data.exportedAt);
  if (Number.isNaN(exportedAt)) { exportedAt = null; warnings.push('Trūksta eksportavimo laiko'); }

  if (!Array.isArray(data.species)) warnings.push('Trūksta rūšių sąrašo');
  const species = [];
  const seenIds = new Set();
  let unknownSp = 0;
  let dupSp = 0;
  for (const s of Array.isArray(data.species) ? data.species : []) {
    const id = String(s && typeof s === 'object' ? s.id : s);
    if (!master.species.has(id)) { unknownSp++; continue; }
    if (seenIds.has(id)) { dupSp++; continue; }
    seenIds.add(id);
    species.push(id);
  }
  if (unknownSp) warnings.push(`${unknownSp} nežinomų rūšių numerių ignoruota`);
  if (dupSp) warnings.push(`${dupSp} pasikartojančių rūšių ignoruota`);

  const families = [];   // whole-family ticks are no longer part of the game
  if (Array.isArray(data.families) && data.families.length) warnings.push(`Šeimų žymėjimo nebėra – ${data.families.length} šeimų neįskaityta`);

  const custom = [];
  const seenNames = new Set();
  for (const c of Array.isArray(data.custom) ? data.custom : []) {
    const nm = String(c && typeof c === 'object' ? c.name : c).replace(/\s+/g, ' ').trim().slice(0, 60);
    if (!nm || seenNames.has(norm(nm))) continue;
    seenNames.add(norm(nm));
    const genus = master.genera.get(norm(nm));
    if (!genus) { warnings.push(`„${nm}“ nėra sąrašo gentis – neįskaityta`); continue; }
    custom.push({ name: genus });
  }

  // A team's genus excludes its species.
  const speciesKept = species.filter((id) => !custom.some((c) => c.name === genusOf(id)));
  if (speciesKept.length < species.length) warnings.push(`${species.length - speciesKept.length} rūšių, priklausančių pridėtoms gentims, neįskaityta`);

  const loc = {};
  const keep = (key, item) => { const p = placeOf(item); if (p) loc[key] = p; };
  const items = (v) => (Array.isArray(v) ? v.filter((i) => i && typeof i === 'object') : []);
  // only for accepted entries, so a faulty file cannot fill the storage
  for (const s of items(data.species)) if (master.species.has(String(s.id))) keep(String(s.id), s);
  const genusKeys = new Set(custom.map((c) => `own:${norm(c.name)}`));
  for (const c of items(data.custom)) {
    const key = `own:${norm(String(c.name).replace(/\s+/g, ' ').trim().slice(0, 60))}`;
    if (genusKeys.has(key)) keep(key, c);
  }

  return { name, exportedAt, species: speciesKept, families, custom, loc, warnings };
}

const MAX_FILE = 5 * 1024 * 1024;   // a real team file is far below 1 MB
const contentOf = (d) => JSON.stringify([d.species, d.custom, d.loc || {}]);

// Which team a file belongs to when its name is already used. Identical data updates that team silently;
// different data is always asked about, whatever the export times say (a phone's clock can be wrong).
// Returns { name, existing } or null when the organiser cancels.
function chooseTeam(parsed, when, fileName) {
  const variants = [];
  for (let n = 1; ; n++) {
    const name = n === 1 ? parsed.name : `${parsed.name} (${n})`;
    const existing = teams[teamKey(name)];
    if (!existing) { variants.push({ name }); break; }
    variants.push({ name, existing });
  }
  const free = variants.pop();
  if (!variants.length) return free;
  const same = variants.find((v) => contentOf(v.existing.base) === contentOf(parsed));
  if (same) return same;
  const idsOf = (d) => [...d.species, ...d.custom.map((c) => c.name)];
  for (const v of variants) {
    const was = idsOf(v.existing.base), now = idsOf(parsed);
    const added = now.filter((x) => !was.includes(x)).length, gone = was.filter((x) => !now.includes(x)).length;
    // differences only, no totals: teams may be watching the screen
    if (window.confirm(`Komanda „${v.existing.name}“ jau įkelta. Pakeisti jos duomenis failu „${fileName}“?\n\n`
      + `Įkeltas failas sukurtas: ${fmtTime(v.existing.exportedAt)}\nNaujas failas sukurtas: ${fmtTime(when)}${when < v.existing.exportedAt ? ' (SENESNIS)' : ''}\n`
      + `${added || gone ? `Naujame faile atsirado: ${added}, nebėra: ${gone}` : 'Paukščiai tie patys, skiriasi tik vietos arba laikai.'}\n\nJei tai kita komanda tuo pačiu pavadinimu, spauskite „Atšaukti“.`)) return v;
  }
  return window.confirm(`Ar tai kita komanda tuo pačiu pavadinimu?\n\nGerai – įkelti kaip „${free.name}“.\nAtšaukti – šio failo neįkelti.`) ? free : null;
}

async function importFiles(fileList) {
  const files = [...fileList];
  if (!files.length) return;
  hideToast();   // an older "Atšaukti" would also undo this import
  const lines = [];
  for (const file of files) {
    try {
      if (file.size > MAX_FILE) throw new Error('Failas per didelis – tai ne komandos failas');
      const parsed = parseSubmission(await readSubmission(file));
      const when = parsed.exportedAt ?? file.lastModified ?? Date.now();
      const target = chooseTeam(parsed, when, file.name);
      if (!target) {
        lines.push({ level: 'warn', file: file.name, text: `Praleista: ${parsed.name} – tokia komanda jau įkelta` });
        continue;
      }
      const { name, existing } = target;
      const key = teamKey(name);
      if (existing && existing.name !== name) {
        lines.push({ level: 'warn', file: file.name, text: `Pavadinimas „${name}“ sutapo su jau esama komanda „${existing.name}“ (didžiosios raidės ir diakritikai nesvarbūs) – duomenys pakeisti` });
      }
      teams[key] = {
        key, name, exportedAt: when, importedAt: existing?.importedAt || Date.now(), fileName: file.name,
        base: { species: parsed.species, families: parsed.families, custom: parsed.custom, loc: parsed.loc },
        edits: existing ? existing.edits : emptyEdits(),       // the organiser's corrections stay on top of the new file
        species: [], families: [], custom: [], warnings: parsed.warnings,
      };
      applyEdits(teams[key]);
      saveTeams();   // after every file, so a problem with a later one loses nothing
      const kept = existing && hasEdits(existing) ? ` · išsaugota taisymų: ${editCount(existing)}` : '';
      lines.push({ level: 'ok', file: file.name, text: `${existing ? 'Atnaujinta' : 'Importuota'}: ${name}${kept}`, value: teamTotal(teams[key]) });
      for (const w of parsed.warnings) lines.push({ level: 'warn', file: file.name, text: w });
    } catch (e) {
      lines.push({ level: 'error', file: file.name, text: e.message || 'Nepavyko perskaityti failo' });
    }
  }
  renderTeams();
  renderAdjust();
  rebuildBoard();
  renderReport(lines);
  return lines;
}

// ---------------------------------------------------------------- page 1 rendering
function renderReport(lines) {
  const box = $('report');
  const ok = lines.filter((l) => l.level === 'ok').length;
  const bad = lines.filter((l) => l.level === 'error').length;
  box.replaceChildren(el('h3', '', `Importo ataskaita · ${ok} sėkmingai${bad ? `, ${bad} su klaida` : ''}`));
  for (const l of lines) {
    const row = el('div', 'report-line');
    row.append(el('span', `dot ${l.level === 'ok' ? '' : l.level}`));
    const text = el('span');
    text.append(document.createTextNode(l.text));
    if (l.value !== undefined) {
      text.append(document.createTextNode(' ('), el('span', 'secret', String(l.value)), document.createTextNode(')'));
    }
    if (l.level !== 'ok') text.append(el('span', 'report-file', `  · ${l.file}`));
    row.append(text);
    box.append(row);
  }
  box.hidden = false;
}

function fmtTime(ms) {
  if (!ms) return '–';
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// The tie-break time. Filled in at first import; the organiser can type a different one.
function timeCell(t) {
  const td = el('td');
  const input = el('input', 'time-input');
  input.type = 'datetime-local';
  input.step = '1';   // seconds, so two teams never end up with the same time
  input.setAttribute('aria-label', `Įkėlimo laikas: ${t.name}`);
  const pad = (n) => String(n).padStart(2, '0');
  const local = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
  if (t.importedAt) input.value = local(t.importedAt);
  // saved when the field is left (or Enter), so half-typed values are never applied
  const commit = () => {
    const ms = new Date(input.value).getTime();
    if (Number.isNaN(ms) || (t.importedAt && ms === new Date(local(t.importedAt)).getTime())) return;
    const was = t.importedAt;
    const apply = (v) => { t.importedAt = v; saveTeams(); renderTeams(); rebuildBoard(); };
    apply(ms);
    toast(`Laikas pakeistas: ${t.name}`, () => apply(was));
  };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  td.append(input);
  return td;
}

function renderTeams() {
  const list = Object.values(teams).sort((a, b) => collator.compare(a.name, b.name));
  $('teamCount').textContent = list.length ? `(${list.length})` : '';
  const wrap = $('teamsWrap');
  if (!list.length) {
    wrap.replaceChildren(el('div', 'empty-teams', 'Dar nėra importuotų komandų'));
    return;
  }
  const table = el('table', 'teams-table');
  const head = el('tr');
  [['Komanda', ''], ['Iš viso', 'num'], ['Rūšys', 'num'], ['Gentys', 'num'], ['Įkelta', ''], ['Failas', ''], ['', '']]
    .forEach(([t, c]) => head.append(el('th', c, t)));
  const thead = el('thead');
  thead.append(head);
  table.append(thead);
  const body = el('tbody');
  for (const t of list) {
    const tr = el('tr');
    const nameTd = el('td', '', t.name);
    if (t.warnings.length) {
      const badge = el('button', 'warn-badge', `⚠ ${t.warnings.length}`);
      badge.type = 'button';
      badge.title = 'Rodyti įspėjimus';
      badge.setAttribute('aria-expanded', String(warnOpen.has(t.key)));
      badge.addEventListener('click', () => {
        if (warnOpen.has(t.key)) warnOpen.delete(t.key); else warnOpen.add(t.key);
        renderTeams();
      });
      nameTd.append(badge);
    }
    if (hasEdits(t)) nameTd.append(el('span', 'edit-badge', 'koreguota'));
    if (t.warnings.length && warnOpen.has(t.key)) {
      const ul = el('ul', 'warn-list');
      for (const w of t.warnings) ul.append(el('li', '', w));
      nameTd.append(ul);
    }
    tr.append(nameTd,
      el('td', 'num total-cell secret', String(teamTotal(t))),
      el('td', 'num secret', String(t.species.length)),
      el('td', 'num secret', String(t.custom.length)),
      timeCell(t),
      el('td', 'file', t.fileName));
    const rm = el('button', 'rm', '✕');
    rm.type = 'button';
    rm.title = 'Pašalinti komandą';
    rm.addEventListener('click', () => {
      const before = snapshot();
      delete teams[t.key];
      refreshAll();
      toast(`Pašalinta komanda: ${t.name}`, () => restoreSnapshot(before));
    });
    const rmTd = el('td');
    rmTd.append(rm);
    tr.append(rmTd);
    body.append(tr);
  }
  table.append(body);
  wrap.replaceChildren(table);
}

// A leading = + - @ would make Excel treat a cell as a formula.
const csvCell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;

function exportCsv() {
  const ranked = rankFinal(Object.values(teams).map((t) => ({ t, key: t.key, name: t.name, score: teamTotal(t) })));
  if (!ranked.length) { toast('Nėra ką eksportuoti'); return; }
  const rows = [['Vieta', 'Komanda', 'Iš viso', 'Rūšys', 'Gentys', 'Retumo taškai', 'Įkelta']];
  for (const r of ranked) rows.push([r.place, r.t.name, r.score, r.t.species.length, r.t.custom.length, r.rarity, fmtTime(r.t.importedAt)]);
  const csv = '﻿' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'lyderiu-lentele.csv');
  toast('Išsaugota: lyderiu-lentele.csv');
}

// One line per find with its location, for entering into SRIS after the event.
function exportPlaces() {
  const rows = [['Komanda', 'Tipas', 'Pavadinimas', 'Lotyniškas pavadinimas', 'X (LKS-94)', 'Y (LKS-94)', 'Platuma', 'Ilguma', 'Pažymėta']];
  for (const t of Object.values(teams).sort((a, b) => collator.compare(a.name, b.name))) {
    const add = (type, name, latin, key) => {
      const p = (t.base.loc || {})[key] || {};
      rows.push([t.name, type, name, latin, p.x ?? '', p.y ?? '', p.lat ?? '', p.lon ?? '', p.seenAt ? fmtDate(p.seenAt) : '']);
    };
    for (const s of t.species.map((id) => master.species.get(id)).sort((a, b) => a.idx - b.idx)) add('Rūšis', s.lt, s.la, s.id);
    for (const k of t.families) add('Šeima', master.families.get(k).name, '', k);
    for (const c of t.custom) add('Gentis', c.name, '', `own:${norm(c.name)}`);
  }
  if (rows.length === 1) { toast('Nėra ką eksportuoti'); return; }
  const csv = '\ufeff' + rows.map((r) => r.map(csvCell).join(';')).join('\r\n');
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8' }), 'radimvietes.csv');
  toast('Išsaugota: radimvietes.csv');
}
function fmtDate(ms) {
  const d = new Date(ms), p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

// ---------------------------------------------------------------- undo snapshots and backup file
const snapshot = () => JSON.stringify(teams);

function refreshAll() {
  saveTeams();
  renderTeams();
  renderAdjust();
  rebuildBoard();
}

function restoreSnapshot(json) {
  teams = sanitizeStored(JSON.parse(json));
  refreshAll();
}

// One JSON file with every team, its file data and the organiser's corrections.
function exportBackup() {
  if (!Object.keys(teams).length) { toast('Nėra ką saugoti'); return; }
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  const name = `lentele-kopija-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}.json`;
  const body = JSON.stringify({ type: 'lb-backup', version: 1, savedAt: d.toISOString(), teams }, null, 1);
  downloadBlob(new Blob([body], { type: 'application/json' }), name);
  toast(`Kopija išsaugota: ${name}`);
}

async function restoreBackup(file) {
  let restored;
  try {
    const data = JSON.parse((await file.text()).replace(/^\ufeff/, ''));
    if (!data || data.type !== 'lb-backup' || !data.teams || typeof data.teams !== 'object') throw new Error('bad');
    restored = sanitizeStored(data.teams);
    if (!Object.keys(restored).length) throw new Error('empty');
  } catch (e) {
    toast('Tai nėra tinkamas kopijos failas');
    return;
  }
  const n = Object.keys(restored).length;
  const cur = Object.keys(teams).length;
  if (cur && !confirm(`Pakeisti dabar esančias komandas (${cur}) kopijos duomenimis (${n})?`)) return;
  const before = snapshot();
  teams = restored;
  refreshAll();
  toast(`Atkurta komandų: ${n}`, () => restoreSnapshot(before));
}

function downloadBlob(blob, fileName) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

// ---------------------------------------------------------------- Duomenys: correcting a team's birds
const expandedTeams = new Set();   // teams whose list is open; everything starts collapsed
const warnOpen = new Set();        // teams whose import warnings are shown under the name
let refocusTeam = null;

function commitEdits(t) {
  applyEdits(t);
  saveTeams();
  renderTeams();
  renderAdjust();
  rebuildBoard();
}

// Runs a change on t.edits, refreshes everything and offers "Atšaukti" for it.
function editTeam(t, message, change) {
  const before = JSON.stringify(t.edits);
  change(t.edits);
  commitEdits(t);
  toast(message, () => {
    t.edits = JSON.parse(before);
    commitEdits(t);
  });
}

const without = (list, v) => list.filter((x) => x !== v);

function removeSpecies(t, id) {
  const info = master.species.get(id);
  editTeam(t, `Pašalinta iš ${t.name}: ${info.lt}`, (e) => {
    // a re-imported file may hold a bird the organiser had added by hand: both places must agree
    e.addedSpecies = without(e.addedSpecies, id);
    if (t.base.species.includes(id) && !e.removedSpecies.includes(id)) e.removedSpecies.push(id);
  });
}

function removeFamily(t, key) {
  editTeam(t, `Pašalinta šeima iš ${t.name}: ${master.families.get(key).name}`, (e) => { e.removedFamilies.push(key); });
}

function removeCustom(t, name) {
  editTeam(t, `Pašalinta iš ${t.name}: ${name}`, (e) => { e.removedCustom.push(norm(name)); });
}

function addSpecies(t, id) {
  const info = master.species.get(id);
  if (t.custom.some((c) => c.name === genusOf(id))) { toast(`Komanda pridėjusi gentį ${genusOf(id)} – pirmiausia pašalinkite ją`); return; }
  if (t.species.includes(id)) { toast('Ši rūšis jau yra šios komandos sąraše'); return; }
  if (t.families.some((k) => master.families.get(k).ids.has(id))) {
    toast('Šios šeimos pažymėta visa šeima – pirmiausia pašalinkite šeimą');
    return;
  }
  refocusTeam = t.key;
  editTeam(t, `Pridėta komandai ${t.name}: ${info.lt}`, (e) => {
    e.removedSpecies = without(e.removedSpecies, id);   // it may have been removed earlier
    if (!t.base.species.includes(id) && !e.addedSpecies.includes(id)) e.addedSpecies.push(id);
  });
}

function suggestionsFor(t, query) {
  const q = norm(query.trim());
  if (!q) return [];
  const hits = [];
  for (const sp of master.species.values()) {
    if (t.species.includes(sp.id) || t.custom.some((c) => c.name === genusOf(sp.id))) continue;
    if (t.families.some((k) => master.families.get(k).ids.has(sp.id))) continue;
    const pos = Math.min(...[sp.nlt.indexOf(q), sp.nla.indexOf(q)].map((i) => (i < 0 ? 999 : i)));
    if (pos < 999) hits.push({ sp, pos });
  }
  hits.sort((a, b) => a.pos - b.pos || a.sp.idx - b.sp.idx);
  return hits.slice(0, 8).map((h) => h.sp);
}

function birdRow(name, latin, tagText, tagClass, onRemove, place) {
  const row = el('div', 'adj-row');
  const bird = el('span', 'adj-bird');
  const lt = el('span', 'adj-lt', name);
  if (tagText) lt.append(el('span', `tag ${tagClass}`, tagText));
  bird.append(lt);
  if (latin) bird.append(el('span', 'adj-la', latin));
  bird.append(el('span', 'adj-place', placeText(place)));
  const rm = el('button', 'btn ghost danger small', 'Pašalinti');
  rm.type = 'button';
  rm.addEventListener('click', onRemove);
  row.append(bird, rm);
  return row;
}

function addField(t) {
  const wrap = el('div', 'adj-add');
  const input = el('input');
  input.type = 'text';
  input.placeholder = 'Pridėti paukštį (įveskite pavadinimą)…';
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('aria-label', `Pridėti paukštį komandai ${t.name}`);
  const box = el('div', 'adj-suggest');
  box.hidden = true;
  let items = [];
  let active = -1;
  const paint = () => {
    box.replaceChildren(...items.map((sp, i) => {
      const b = el('button', `adj-opt${i === active ? ' active' : ''}`);
      b.type = 'button';
      b.append(el('span', 'adj-lt', sp.lt), el('span', 'adj-la', sp.la));
      b.addEventListener('mousedown', (e) => { e.preventDefault(); pick(sp); });
      return b;
    }));
    box.hidden = !items.length;
  };
  const pick = (sp) => { input.value = ''; items = []; box.hidden = true; addSpecies(t, sp.id); };
  input.addEventListener('input', () => { items = suggestionsFor(t, input.value); active = items.length ? 0 : -1; paint(); });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' && items.length) { e.preventDefault(); active = (active + 1) % items.length; paint(); }
    else if (e.key === 'ArrowUp' && items.length) { e.preventDefault(); active = (active - 1 + items.length) % items.length; paint(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items[active]) pick(items[active]); }
    else if (e.key === 'Escape') { items = []; box.hidden = true; }
  });
  input.addEventListener('blur', () => { box.hidden = true; });
  wrap.append(input, box);
  return wrap;
}

const CHEVRON = '<svg viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>';

function teamBody(t) {
  const body = el('div', 'adj-body');
  body.append(addField(t));
  const list = el('div', 'adj-list');
  const at = (key) => (t.base.loc || {})[key];
  const added = new Set(t.edits.addedSpecies);
  const spIds = [...t.species].sort((x, y) => master.species.get(x).idx - master.species.get(y).idx);
  for (const id of spIds.filter((i) => added.has(i))) {
    const s = master.species.get(id);
    list.append(birdRow(s.lt, s.la, 'Papildyta', 'org', () => removeSpecies(t, id), at(id)));
  }
  for (const c of t.custom) list.append(birdRow(c.name, '', 'Gentis', 'own', () => removeCustom(t, c.name), at(`own:${norm(c.name)}`)));
  for (const k of t.families) list.append(birdRow(master.families.get(k).name, '', 'Šeima', 'fam', () => removeFamily(t, k), at(k)));
  for (const id of spIds.filter((i) => !added.has(i))) {
    const s = master.species.get(id);
    list.append(birdRow(s.lt, s.la, '', '', () => removeSpecies(t, id), at(id)));
  }
  if (!list.children.length) list.append(el('p', 'adj-empty', 'Šiai komandai nepažymėtas nė vienas paukštis'));
  body.append(list);
  if (hasEdits(t)) {
    const foot = el('div', 'adj-foot');
    const reset = el('button', 'btn ghost small', 'Atstatyti pradinį failą');
    reset.type = 'button';
    reset.addEventListener('click', () => {
      if (!confirm(`Atstatyti „${t.name}“ pagal pradinį failą? Visi jūsų taisymai bus panaikinti.`)) return;
      t.edits = emptyEdits();
      commitEdits(t);
    });
    foot.append(reset);
    body.append(foot);
  }
  return body;
}

function renderAdjust() {
  const wrap = $('adjustWrap');
  const list = Object.values(teams).sort((a, b) => collator.compare(a.name, b.name));
  if (!list.length) {
    wrap.replaceChildren(el('div', 'empty-teams', 'Dar nėra importuotų komandų'));
    return;
  }
  // Keep the page where it is and the keyboard focus on the same row after a change (the whole list is rebuilt).
  const y = window.scrollY;
  const ae = document.activeElement;
  const row = ae && ae.closest ? ae.closest('.adj-row') : null;
  const keep = row && wrap.contains(row)
    ? { team: row.closest('.adj-team').dataset.key, idx: [...row.parentNode.children].indexOf(row) } : null;
  wrap.replaceChildren(...list.map((t) => {
    const open = expandedTeams.has(t.key);
    const box = el('div', `adj-team${open ? ' open' : ''}`);
    box.dataset.key = t.key;
    const head = el('button', 'adj-head');
    head.type = 'button';
    head.setAttribute('aria-expanded', String(open));
    const chev = el('span', 'adj-chev');
    chev.innerHTML = CHEVRON;
    head.append(chev, el('span', 'adj-name', t.name));
    if (hasEdits(t)) head.append(el('span', 'edit-badge', 'koreguota'));
    head.append(el('span', 'adj-total secret', String(teamTotal(t))));
    head.addEventListener('click', () => {
      if (expandedTeams.has(t.key)) expandedTeams.delete(t.key); else expandedTeams.add(t.key);
      renderAdjust();
    });
    box.append(head);
    if (open) box.append(teamBody(t));
    return box;
  }));
  window.scrollTo(0, y);
  if (keep) {
    const box = [...wrap.children].find((b) => b.dataset.key === keep.team);
    const rows = box ? box.querySelectorAll('.adj-row') : [];
    const target = rows.length ? rows[Math.min(keep.idx, rows.length - 1)].querySelector('button') : null;
    if (target) target.focus({ preventScroll: true });
  }
  if (refocusTeam) {
    const idx = list.findIndex((t) => t.key === refocusTeam);
    refocusTeam = null;
    const input = idx >= 0 && wrap.children[idx].querySelector('.adj-add input');
    if (input) input.focus();
  }
}

// ---------------------------------------------------------------- page 2: leaderboard reveal
let teamList = [];          // teams sorted by name
let steps = [];             // reveal steps: { type: 'sp'|'fam'|'cus', title, sub, teams:Set }
let pref = new Map();       // teamKey -> Int32Array(steps+1) cumulative scores
let realPref = [0];         // number of real species revealed after k steps
let cur = 0;                // current step (0 = nothing revealed)
const cards = new Map();    // teamKey -> card element
let currentOrder = [];      // teams in their current board order
let cardW = 0;
let cardH = 0;

function addTo(map, key, teamKey) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key).add(teamKey);
}

function buildSteps() {
  teamList = Object.values(teams).sort((a, b) => collator.compare(a.name, b.name));
  const sp = new Map();
  const fam = new Map();
  const cus = new Map();
  const cusName = new Map();
  for (const t of teamList) {
    t.species.forEach((id) => addTo(sp, id, t.key));
    t.families.forEach((k) => addTo(fam, k, t.key));
    t.custom.forEach((c) => {
      const n = norm(c.name);
      addTo(cus, n, t.key);
      if (!cusName.has(n)) cusName.set(n, c.name);
    });
  }
  const bySize = (a, b) => b.teams.size - a.teams.size;
  const spSteps = [...sp].map(([id, set]) => {
    const info = master.species.get(id);
    return { type: 'sp', title: info.lt, sub: info.la, teams: set, order: info.idx };
  }).sort((a, b) => bySize(a, b) || a.order - b.order);
  const famSteps = [...fam].map(([key, set]) => {
    const info = master.families.get(key);
    return { type: 'fam', title: info.name, sub: '', teams: set, order: info.idx };
  }).sort((a, b) => bySize(a, b) || a.order - b.order);
  const cusSteps = [...cus].map(([n, set]) => ({ type: 'cus', title: cusName.get(n), sub: '', teams: set, order: 0 }))
    .sort((a, b) => bySize(a, b) || collator.compare(a.title, b.title));
  steps = [...spSteps, ...famSteps, ...cusSteps];

  pref = new Map();
  for (const t of teamList) {
    const arr = new Int32Array(steps.length + 1);
    steps.forEach((s, i) => { arr[i + 1] = arr[i] + (s.teams.has(t.key) ? 1 : 0); });
    pref.set(t.key, arr);
  }
  realPref = [0];
  steps.forEach((s, i) => realPref.push(realPref[i] + (s.type === 'sp' ? 1 : 0)));
}

function rebuildBoard() {
  buildSteps();
  renderStats();
  const board = $('board');
  board.replaceChildren();
  cards.clear();
  currentOrder = [];
  for (const t of teamList) {
    const card = el('div', 'card');
    card.append(el('span', 'place'), el('span', 'name', t.name), el('span', 'score', '0'));
    card.title = t.name;
    board.append(card);
    cards.set(t.key, card);
  }
  $('boardEmpty').hidden = teamList.length > 0;
  cur = Math.min(cur, maxStage());
  relayout();
  updateBoard();
  showStep();
}

function relayout() {
  const board = $('board');
  const W = board.clientWidth;
  if (!W) return;                              // page is hidden
  // Height left for the table = page content minus the fixed header; the table always has PER_COLUMN rows
  // so it never changes size while stepping through the birds.
  const pageEl = $('page-board');
  const cs = getComputedStyle(pageEl);
  const content = pageEl.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  const head = $('page-board').querySelector('.board-top').offsetHeight + $('birdPos').offsetHeight + 20;
  const H = Math.max(200, content - head);
  const cols = Math.max(1, Math.ceil(teamList.length / PER_COLUMN));
  const rows = rowsPerCol();
  cardW = (W - (cols - 1) * COL_GAP) / cols;
  cardH = Math.min((H - (rows - 1) * ROW_GAP) / rows, MAX_CARD_H);
  board.style.height = `${rows * cardH + (rows - 1) * ROW_GAP}px`;
  board.style.setProperty('--card-h', `${cardH}px`);
  board.classList.add('no-anim');
  for (const card of cards.values()) {
    card.style.width = `${cardW}px`;
    card.style.height = `${cardH}px`;
  }
  fitNames();
  placeCards();
  void board.offsetWidth;
  requestAnimationFrame(() => board.classList.remove('no-anim'));
}

// Long team names shrink to fit their card; very long ones also wrap to two lines.
// Measured against the team's final score, so a name keeps one size through the whole show.
const MIN_NAME_SCALE = 0.68;
function fitNames() {
  for (const [key, card] of cards) {
    const name = card.querySelector('.name');
    const score = card.querySelector('.score');
    const shown = score.textContent;
    score.textContent = pref.get(key)[steps.length];
    name.classList.remove('two-lines');
    name.style.fontSize = '';
    const scale = name.clientWidth / name.scrollWidth;
    if (scale < 1) {
      name.style.fontSize = `${Math.max(scale * 0.985, MIN_NAME_SCALE)}em`;
      name.classList.toggle('two-lines', name.scrollWidth > name.clientWidth);
    }
    score.textContent = shown;
  }
}

function placeCards() {
  const rows = rowsPerCol();
  currentOrder.forEach((r, i) => {
    const col = Math.floor(i / rows);
    const row = i % rows;
    cards.get(r.key).style.transform = `translate(${col * (cardW + COL_GAP)}px, ${row * (cardH + ROW_GAP)}px)`;
  });
}

// Stages the organiser steps through (cur):
//   0 = start · 1…N-1 = birds · N = "the last bird is coming" teaser (no highlight, standings unchanged)
//   N+1 = the last bird · N+2 = final stage (only the table and the counter, medals for the top 3)
function stageInfo(k) {
  const n = steps.length;
  if (n === 0) return { at: 0, kind: k === 0 ? 'start' : 'final' };
  if (k === 0) return { at: 0, kind: 'start' };
  if (k < n) return { at: k, kind: 'step', step: steps[k - 1] };
  if (k === n) return { at: n - 1, kind: 'teaser' };
  if (k === n + 1) return { at: n, kind: 'step', step: steps[n - 1] };
  return { at: n, kind: 'final' };
}
const maxStage = () => (steps.length ? steps.length + 2 : 1);
const isFinal = () => stageInfo(cur).kind === 'final';

function updateBoard() {
  const info = stageInfo(cur);
  const fin = info.kind === 'final';
  const items = teamList.map((t) => ({ key: t.key, name: t.name, score: pref.get(t.key)[info.at] }));
  // Only the final stage separates equal totals (most species found by that team alone goes first); before it ties just share a place.
  const ranked = fin ? rankFinal(items) : rank(items);
  currentOrder = ranked;
  const anyScore = ranked.length > 0 && ranked[0].score > 0;
  const current = info.kind === 'step' ? info.step : null;   // the bird being shown: its finders stay highlighted
  placeCards();
  ranked.forEach((r, i) => {
    const card = cards.get(r.key);
    card.querySelector('.score').textContent = r.score;
    card.querySelector('.place').textContent = anyScore ? `${r.place}.` : '';
    card.classList.toggle('leader', !fin && anyScore && r.place === 1);
    // medals go to the first three teams of the final order, so there are never more than three winners
    card.classList.toggle('gold', fin && r.score > 0 && i === 0);
    card.classList.toggle('silver', fin && r.score > 0 && i === 1);
    card.classList.toggle('bronze', fin && r.score > 0 && i === 2);
    const found = !!current && current.teams.has(r.key);
    card.classList.remove('gain');
    if (found) {
      void card.offsetWidth;      // restart the little pulse for every new bird
      card.classList.add('gain');
    }
  });
}

let shownTotal = 0;
function showStep() {
  const info = stageInfo(cur);
  document.body.classList.toggle('final-stage', info.kind === 'final');
  const nameEl = $('birdName');
  const latinEl = $('birdLatin');
  nameEl.replaceChildren();
  nameEl.classList.remove('long');
  if (info.kind === 'start') {
    nameEl.textContent = steps.length ? 'Pradžia' : '–';
    latinEl.textContent = steps.length ? 'Spauskite → norėdami atskleisti rūšis' : '';
  } else if (info.kind === 'teaser') {
    nameEl.textContent = 'Paskutinė rūšis jau čia…';
    nameEl.classList.add('long');
    latinEl.textContent = 'Pasiruoškite!';
  } else if (info.kind === 'final') {
    latinEl.textContent = '';
  } else {
    const s = info.step;
    if (s.type === 'fam') nameEl.append(el('span', 'kind fam', 'Šeima'));
    if (s.type === 'cus') nameEl.append(el('span', 'kind cus', 'Gentis'));
    nameEl.append(document.createTextNode(s.title));
    nameEl.classList.toggle('long', s.title.length > 24);
    latinEl.textContent = s.sub;
  }
  $('birdPos').textContent = '';           // no step numbers: the teams must not know how many birds are left
  $('prevBtn').disabled = cur === 0;
  $('nextBtn').disabled = cur >= maxStage();

  const total = realPref[info.at] ?? 0;
  const totalEl = $('totalNum');
  totalEl.textContent = total;
  $('totalLabel').textContent = plural(total, 'Rūšis', 'Rūšys', 'Rūšių');
  if (total > shownTotal) {
    totalEl.classList.remove('bump');
    void totalEl.offsetWidth;
    totalEl.classList.add('bump');
  }
  shownTotal = total;
}

function goto(k) {
  const target = Math.max(0, Math.min(maxStage(), k));
  if (target === cur) return;
  cur = target;
  updateBoard();
  showStep();
}

// ---------------------------------------------------------------- page 3: statistics
// Every bird species that at least one team ticked, in the order of the Excel list.
// Whole-family ticks and the teams' own added species are not included.
function checkedSpecies() {
  const found = new Set();
  for (const t of Object.values(teams)) t.species.forEach((id) => found.add(id));
  return [...found].map((id) => master.species.get(id)).sort((a, b) => a.idx - b.idx);
}

// Two text files: the numbered list of all checked species, and every team with its birds.
function exportBirdList() {
  const birds = checkedSpecies();
  if (!birds.length && !Object.keys(teams).length) { toast('Nėra pažymėtų rūšių'); return; }
  const txt = (lines) => new Blob(['\ufeff' + lines.join('\r\n') + '\r\n'], { type: 'text/plain;charset=utf-8' });
  downloadBlob(txt(birds.map((b, i) => `${i + 1}. ${b.lt} (${b.la})`)), 'pastebetos-rusys.txt');
  // Browsers want a short pause between automatic downloads.
  setTimeout(async () => downloadBlob(await teamFilesZip(), 'komandu-failai.zip'), 500);
  toast('Išsaugota: pastebetos-rusys.txt ir komandu-failai.zip');
}

// One Excel file per team for entering into SRIS: the coordinates are one text cell, "X, Y".
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';
function teamSheet(t) {
  const birds = [
    ...t.species.map((id) => master.species.get(id)).sort((a, b) => a.idx - b.idx).map((s) => [s.lt, s.la, s.id]),
    ...t.families.map((k) => [`Šeima ${master.families.get(k).name}`, '', k]),
    ...t.custom.map((c) => [c.name, 'gentis', `own:${norm(c.name)}`]),
  ];
  const rows = [['Nr.', 'Paukštis', 'Lotyniškas pavadinimas', 'LKS koordinatės', 'Pažymėta']];
  birds.forEach(([name, latin, key], i) => {
    const p = (t.base.loc || {})[key] || {};
    rows.push([i + 1, name, latin, Number.isFinite(p.x) && Number.isFinite(p.y) ? `${p.x}, ${p.y}` : '', p.seenAt ? fmtDate(p.seenAt) : '']);
  });
  const xml = (v) => String(v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const cell = (v, r, c) => {
    const at = `r="${'ABCDE'[c]}${r + 1}"${r === 0 ? ' s="1"' : ''}`;
    return typeof v === 'number' ? `<c ${at}><v>${v}</v></c>` : `<c ${at} t="inlineStr"><is><t>${xml(v)}</t></is></c>`;
  };
  const data = rows.map((row, r) => `<row r="${r + 1}">${row.map((v, c) => cell(v, r, c)).join('')}</row>`).join('');
  const cols = [6, 34, 30, 20, 18].map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('');
  return `${XML_HEAD}<worksheet xmlns="${NS}/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${cols}</cols><sheetData>${data}</sheetData></worksheet>`;
}

function teamWorkbook(t) {
  const enc = new TextEncoder();
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const rel = `${NS}/officeDocument/2006/relationships`;
  const parts = {
    '[Content_Types].xml': `<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${type}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${type}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${type}.styles+xml"/></Types>`,
    '_rels/.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets><sheet name="Radiniai" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="12"/><name val="Calibri"/></font><font><b/><sz val="12"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf/><xf fontId="1" applyFont="1"/></cellXfs></styleSheet>`,
    'xl/worksheets/sheet1.xml': null,
  };
  return Zip.create(Object.entries(parts).map(([name, body]) => ({ name, data: enc.encode(body === null ? teamSheet(t) : XML_HEAD + body) })));
}

async function teamFilesZip() {
  const used = new Set();
  const files = await Promise.all(Object.values(teams).map(async (t) => {
    const base = t.name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').replace(/^[. ]+|[. ]+$/g, '').slice(0, 60) || 'komanda';
    let name = base;
    for (let n = 2; used.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    used.add(name.toLowerCase());
    return { name: `${name}.xlsx`, data: new Uint8Array(await teamWorkbook(t).arrayBuffer()) };
  }));
  return Zip.create(files);
}

let statsMap = false;   // Statistika shows either the species list or the map

function teamFinds() {
  return Object.values(teams).sort((a, b) => collator.compare(a.name, b.name)).map((t) => {
    const finds = [];
    const add = (name, key) => { const p = (t.base.loc || {})[key]; if (p && p.lat !== null && p.lon !== null) finds.push({ name, lat: p.lat, lon: p.lon, x: p.x, y: p.y }); };
    for (const id of t.species) add(master.species.get(id).lt, id);
    for (const k of t.families) add(`Šeima ${master.families.get(k).name}`, k);
    for (const c of t.custom) add(c.name, `own:${norm(c.name)}`);
    return { key: t.key, name: t.name, finds };
  });
}

function renderStats() {
  const box = $('stats');
  $('statsMapBtn').textContent = statsMap ? 'Sąrašas' : 'Žemėlapis';
  if (statsMap) { StatsMap.show(box, teamFinds()); return; }
  const birds = checkedSpecies();
  if (!birds.length) {
    box.replaceChildren(el('p', 'stats-empty', Object.keys(teams).length ? 'Nėra pažymėtų rūšių' : 'Importuokite komandų failus (Duomenys)'));
    return;
  }
  const panel = el('section', 'stat-panel wide');
  panel.append(el('h2', 'stat-title', `Pastebėtos rūšys · ${birds.length}`));
  const cols = el('div', 'stat-cols');
  for (const b of birds) {
    const row = el('div', 'stat-row');
    const bird = el('span', 'stat-bird');
    bird.append(el('span', 'stat-lt', b.lt), el('span', 'stat-la', b.la));
    row.append(bird);
    cols.append(row);
  }
  panel.append(cols);
  box.replaceChildren(panel);
}

// ---------------------------------------------------------------- pages, keys, fullscreen
let page = 'import';

function showPage(id) {
  if (!PAGES.some((p) => p.id === id)) id = 'import';
  page = id;
  for (const p of PAGES) $(`page-${p.id}`).hidden = p.id !== id;
  document.querySelectorAll('.pager button[data-page]').forEach((b) => {
    b.classList.toggle('active', b.dataset.page === id);
    b.setAttribute('aria-current', b.dataset.page === id ? 'page' : 'false');
  });
  window.scrollTo(0, 0);
  if (id === 'board') requestAnimationFrame(relayout);
}

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => toast('Pilno ekrano įjungti nepavyko'));
}

document.addEventListener('fullscreenchange', () => {
  document.body.classList.toggle('fs', !!document.fullscreenElement);
  requestAnimationFrame(relayout);
});
window.addEventListener('resize', () => requestAnimationFrame(relayout));
if (document.fonts) document.fonts.ready.then(() => relayout());   // name widths depend on the font

function toggleHelp(show = $('help').hidden) {
  $('help').hidden = !show;
  if (show) $('helpClose').focus();
  else if (document.activeElement) document.activeElement.blur();
}

document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;   // typing must never switch pages or step the reveal
  if (e.key === 'Escape' && !$('help').hidden) { toggleHelp(false); return; }
  if (e.key === '?') { toggleHelp(); return; }
  if (!$('help').hidden) return;
  const idx = ['1', '2', '3'].indexOf(e.key);
  if (idx >= 0) { showPage(PAGES[idx].id); return; }
  if ((e.key === 'f' || e.key === 'F') && (page === 'board' || page === 'stats')) { toggleFullscreen(); return; }
  if (page !== 'board') return;
  if (e.key === 'ArrowRight' || e.key === ' ' || e.key === 'PageDown') { e.preventDefault(); goto(cur + 1); }
  else if (e.key === 'ArrowLeft' || e.key === 'PageUp') { e.preventDefault(); goto(cur - 1); }
  else if (e.key === 'Home') { e.preventDefault(); goto(0); }
  else if (e.key === 'End') { e.preventDefault(); goto(maxStage() - 1); }   // the last bird; → once more opens the final stage
});

// A focused button would also "click" on Space release and skip a second bird; the reveal handles Space itself.
document.addEventListener('keyup', (e) => { if (e.key === ' ' && page === 'board') e.preventDefault(); });

// Drag & drop anywhere on the window
let dragDepth = 0;
document.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
document.addEventListener('dragover', (e) => e.preventDefault());
document.addEventListener('dragleave', () => { dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) document.body.classList.remove('dragging'); });
document.addEventListener('drop', (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  if (e.dataTransfer && e.dataTransfer.files.length) {
    showPage('import');
    importFiles(e.dataTransfer.files);
  }
});

// Data a team copied as text ("Kopijuoti duomenis") can be pasted on the Duomenys page.
document.addEventListener('paste', (e) => {
  if ($('page-import').hidden || e.target.closest?.('input, textarea')) return;
  const text = (e.clipboardData?.getData('text') || '').trim();
  if (!text.startsWith('{')) return;
  e.preventDefault();
  importFiles([new File([text], 'įklijuota.json', { type: 'application/json' })]);
});

// ---------------------------------------------------------------- init
function init(data) {
  indexMaster(data);
  teams = sanitizeStored(load(TEAMS_KEY, {}));

  const pager = $('pager');
  for (const p of PAGES) {
    const b = el('button');
    b.type = 'button';
    b.dataset.page = p.id;
    b.innerHTML = p.icon;
    b.append(document.createTextNode(p.label));
    b.addEventListener('click', (e) => { showPage(p.id); if (e.detail) b.blur(); });   // mouse clicks must not keep focus (Space would press the button)
    pager.append(b);
  }
  const helpBtn = el('button', 'help-btn', '?');
  helpBtn.type = 'button';
  helpBtn.title = 'Klavišų pagalba (?)';
  helpBtn.setAttribute('aria-label', 'Klavišų pagalba');
  helpBtn.addEventListener('click', () => toggleHelp(true));
  pager.append(helpBtn);
  $('helpClose').addEventListener('click', () => toggleHelp(false));
  $('help').addEventListener('click', (e) => { if (e.target === $('help')) toggleHelp(false); });

  $('fsBtn').innerHTML = ICON_FULLSCREEN;
  $('prevBtn').innerHTML = ICON_PREV;
  $('nextBtn').innerHTML = ICON_NEXT;
  $('fsBtn').addEventListener('click', toggleFullscreen);
  $('statsFsBtn').innerHTML = ICON_FULLSCREEN;
  $('statsFsBtn').addEventListener('click', toggleFullscreen);
  $('exportBirdsBtn').addEventListener('click', exportBirdList);
  $('statsMapBtn').addEventListener('click', () => { statsMap = !statsMap; renderStats(); });
  $('prevBtn').addEventListener('click', (e) => { goto(cur - 1); if (e.detail) e.currentTarget.blur(); });
  $('nextBtn').addEventListener('click', (e) => { goto(cur + 1); if (e.detail) e.currentTarget.blur(); });
  $('backGhost').innerHTML = ICON_PREV;
  $('backGhost').addEventListener('click', (e) => { goto(cur - 1); if (e.detail) e.currentTarget.blur(); });
  $('backupBtn').addEventListener('click', exportBackup);
  $('restoreBtn').addEventListener('click', () => $('restoreInput').click());
  $('restoreInput').addEventListener('change', (e) => { if (e.target.files[0]) restoreBackup(e.target.files[0]); e.target.value = ''; });
  $('pickBtn').addEventListener('click', () => $('fileInput').click());
  $('fileInput').addEventListener('change', (e) => { importFiles(e.target.files); e.target.value = ''; });
  $('csvBtn').addEventListener('click', exportCsv);
  $('placesBtn').addEventListener('click', exportPlaces);
  // The numbers on this page are blurred every time the app opens, so teams can't read them off the screen.
  document.body.classList.add('numbers-hidden');
  $('blurBtn').addEventListener('click', () => {
    const hidden = document.body.classList.toggle('numbers-hidden');
    $('blurBtn').textContent = hidden ? 'Rodyti skaičius' : 'Slėpti skaičius';
    $('blurBtn').setAttribute('aria-pressed', String(hidden));
  });
  $('clearBtn').addEventListener('click', () => {
    const n = Object.keys(teams).length;
    if (!n) return;
    const edits = Object.values(teams).reduce((sum, t) => sum + editCount(t), 0);
    const what = `${n} ${plural(n, 'komandą', 'komandas', 'komandų')}${edits ? ` ir ${edits} ${plural(edits, 'taisymą', 'taisymus', 'taisymų')}` : ''}`;
    if (!confirm(`Išvalyti ${what}?`)) return;
    const before = snapshot();
    teams = {};
    refreshAll();
    $('report').hidden = true;
    toast(`Išvalyta: ${what}`, () => restoreSnapshot(before));
  });

  renderTeams();
  renderAdjust();
  window.addEventListener('storage', syncTeams);
  window.addEventListener('focus', syncTeams);
  window.addEventListener('pageshow', syncTeams);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) syncTeams(); });
  try { localStorage.setItem('lb.test', '1'); localStorage.removeItem('lb.test'); } catch (e) { saveFailed = true; $('saveWarn').hidden = false; }

  showPage('import');                 // the app always opens on the Duomenys page
  rebuildBoard();
}

Promise.all([
  fetch('data/species.json').then((r) => r.json()),
  fetch('data/rarity.json').then((r) => r.json()).catch(() => ({})),   // without it every species is worth 1
]).then(([data, points]) => { rarity = points; init(data); });

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
}
