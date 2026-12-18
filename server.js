'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseCharacterPage } = require('./demiplane-character-parser.js');
const rules = require('./rules.js');
const effects = require('./effects.js');
const outbound = require('./outbound.js');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '127.0.0.1';
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DEMIPLANE_BASE = (process.env.DEMIPLANE_BASE || 'https://app.demiplane.com').replace(/\/+$/, '');
const PROXY = outbound.parseProxy(process.env.DEMIPLANE_PROXY);

const AVATAR_HOST = 'demiplane-prod-app-avatar.s3.us-west-2.amazonaws.com';
const AVATAR_BASE = (process.env.AVATAR_BASE || `https://${AVATAR_HOST}`).replace(/\/+$/, '');
const MAX_AVATAR_BYTES = 3 * 1024 * 1024;
const MAX_ROOMS = 300;
const MAX_LOG = 200;
const MAX_CHARACTERS = 30;
const MAX_NPCS = 80;
const MAX_CLIENTS_PER_ROOM = 40;
const MAX_SHEET_BYTES = 8 * 1024 * 1024;
const ROOM_IDLE_DAYS = 60;
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

function httpError(status, message, extra) {
  const e = new Error(message);
  e.status = status;
  if (extra && typeof extra === 'object') e.extra = extra;
  return e;
}

const INVISIBLE = /[\u0000-\u001f\u007f-\u009f\u00ad\u061c\u180e\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;
function clean(value, max = 60) {
  const s = typeof value === 'string' || typeof value === 'number' ? String(value) : '';
  return s.replace(INVISIBLE, '').trim().slice(0, max);
}

function visibleText(value, max = 60) {
  const s = clean(value, max);
  return /[\p{L}\p{N}\p{P}\p{S}]/u.test(s) ? s : '';
}

function intIn(value, min, max, fallback) {
  const n = Math.trunc(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

const CATALOG_FILE = process.env.CATALOG_FILE || path.join(__dirname, 'powers-catalog.json');
const MAX_CATALOG_BYTES = 1024 * 1024;
const MAX_CATALOG_ENTRIES = 2000;
const MAX_FOCUS = 999;
const MAX_TRACK = 999;
const TRACKS = { health: { cur: 'health', max: 'healthMax' }, focus: { cur: 'focus', max: 'focusMax' }, karma: { cur: 'karma', max: 'karmaMax' } };
const TRACK_NAMES = { health: 'Health', focus: 'Focus', karma: 'Karma' };
const abilityOf = (ch, a) => intIn(ch.abilities && typeof ch.abilities === 'object' ? ch.abilities[a] : 0, -10, 30, 0);
const AUTO_MAX = {
  health: (ch) => Math.max(10, 30 * abilityOf(ch, 'resilience')) + statsOf(ch).hpBonus,
  focus: (ch) => Math.max(10, 30 * abilityOf(ch, 'vigilance')) + statsOf(ch).fpBonus,
  karma: (ch) => { const r = intIn(ch.rank, 0, 20, 0); return r >= 1 ? (Array.isArray(ch.traits) && ch.traits.includes('heroic') ? r : 0) : null; },
};
const CAPPED = { health: true, focus: true, karma: false };
const SLUG = /^[a-z0-9][a-z0-9-]{0,59}$/;

function emptyCatalog() {
  return { powers: Object.create(null), traits: Object.create(null) };
}

const STUNT_KINDS = ['fantastic', 'alternate', 'passive'];
const STUNT_USES = ['reaction', 'movement', 'standard'];
function cleanStunt(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (!STUNT_KINDS.includes(raw.kind)) return null;
  const s = { kind: raw.kind };
  s.for = Array.isArray(raw.for) ? raw.for.filter((x) => typeof x === 'string' && SLUG.test(x)).slice(0, 8) : [];
  if (raw.plain === true) s.plain = true;
  if (Array.isArray(raw.uses)) {
    const uses = raw.uses.filter((u, i) => STUNT_USES.includes(u) && raw.uses.indexOf(u) === i);
    if (uses.length) s.uses = uses;
  }
  if (raw.focus && typeof raw.focus === 'object' && !Array.isArray(raw.focus) && Number.isInteger(raw.focus.n) && raw.focus.n >= 0 && raw.focus.n <= MAX_FOCUS) {
    s.focus = { n: raw.focus.n, text: visibleText(raw.focus.text, 200) };
  }
  const note = visibleText(raw.note, 200);
  if (note) s.note = note;
  if (raw.follow && typeof raw.follow === 'object' && !Array.isArray(raw.follow) && rules.ATTACK_ABILITIES.includes(raw.follow.ab)) {
    s.follow = raw.follow.own === true ? { ab: raw.follow.ab, own: true } : { ab: raw.follow.ab };
  }
  return s;
}

function cleanCatalogEntry(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = {};
  if (Array.isArray(raw.action)) {
    const tags = raw.action.slice(0, 6).map((t) => visibleText(t, 20)).filter(Boolean);
    if (tags.length) e.action = tags;
  }
  if (typeof raw.ability === 'string' && rules.ABILITIES.includes(raw.ability)) e.ability = raw.ability;
  if (Number.isInteger(raw.focus) && raw.focus >= 0 && raw.focus <= MAX_FOCUS) e.focus = raw.focus;
  const description = visibleText(raw.description, 600);
  if (description) e.description = description;
  if (raw.concentration === true) e.concentration = true;
  const fx = effects.cleanFx(raw.fx);
  if (fx) e.fx = fx;
  if (raw.attack === true) e.attack = true;
  if (typeof raw.vs === 'string' && rules.ABILITIES.includes(raw.vs)) e.vs = raw.vs;
  if (raw.dmg === 'focus') e.dmg = 'focus';
  if (raw.drFrom === 'health') e.drFrom = 'health';
  if (raw.element === true) e.element = true;
  const stunt = cleanStunt(raw.stunt);
  if (stunt) e.stunt = stunt;
  if (raw.mult && typeof raw.mult === 'object' && !Array.isArray(raw.mult)) {
    const mult = {};
    for (const a of rules.ATTACK_ABILITIES) {
      const v = Object.hasOwn(raw.mult, a) ? raw.mult[a] : undefined;
      if (Number.isInteger(v) && Math.abs(v) <= rules.MAX_MULTIPLIER) mult[a] = v;
    }
    if (Object.keys(mult).length) e.mult = mult;
  }
  return Object.keys(e).length ? e : null;
}

function loadCatalog(file = CATALOG_FILE) {
  const out = emptyCatalog();
  let text;
  try {
    if (fs.statSync(file).size > MAX_CATALOG_BYTES) {
      console.error(`${path.basename(file)} больше 1 МБ: каталог сил не загружен.`);
      return out;
    }
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Не удалось прочитать каталог сил:', e.message);
    return out;
  }
  let data;
  try { data = JSON.parse(text); } catch (e) {
    console.error(`Каталог сил: ошибка в JSON (${e.message}). Каталог не загружен, карточки покажут только названия.`);
    return out;
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return out;
  for (const kind of ['powers', 'traits']) {
    const src = data[kind];
    if (!src || typeof src !== 'object' || Array.isArray(src)) continue;
    let seen = 0;
    for (const [slug, raw] of Object.entries(src)) {
      if (++seen > MAX_CATALOG_ENTRIES) break;
      if (!SLUG.test(slug)) continue;
      const entry = cleanCatalogEntry(raw);
      if (entry) out[kind][slug] = entry;
    }
  }
  return out;
}

let catalog = loadCatalog();
let catalogJson = JSON.stringify(catalog);

const squash = (s) => String(s).toLowerCase().replace(/(^|[^a-z0-9])and(?![a-z0-9])/g, '$1').replace(/[^a-z0-9]/g, '');
function squashIndex(map) {
  const idx = new Map(), clash = new Set();
  for (const k of Object.keys(map)) {
    const q = squash(k);
    if (idx.has(q)) clash.add(q); else idx.set(q, k);
  }
  for (const q of clash) idx.delete(q);
  return idx;
}
const powerSquash = squashIndex(catalog.powers);
function catalogPower(slug) {
  if (typeof slug !== 'string') return null;
  if (Object.hasOwn(catalog.powers, slug)) return catalog.powers[slug];
  const k = powerSquash.get(squash(slug));
  return k ? catalog.powers[k] : null;
}

const ELEMENT_WORDS = ['air', 'earth', 'electricity', 'energy', 'fire', 'force', 'hellfire', 'ice', 'iron', 'sound', 'water',
  'chemical', 'chemicals', 'toxin', 'toxins', 'swarm', 'swarms', 'plants'];
const slugOfName = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function powerInfoFor(ch, slug) {
  const direct = catalogPower(slug);
  if (direct || typeof slug !== 'string') return direct;
  const names = ch && ch.powerNames && typeof ch.powerNames === 'object' ? ch.powerNames : null;
  const shown = names && Object.hasOwn(names, slug) && typeof names[slug] === 'string' ? names[slug] : '';
  const m = /^(.*\S)\s*\(([^()]{1,30})\)\s*$/.exec(shown);
  if (m) { const viaName = catalogPower(slugOfName(m[1])); if (viaName) return viaName; }
  const parts = slug.split('-');
  if (parts.length > 2 && ELEMENT_WORDS.includes(parts[parts.length - 1])) {
    const viaSlug = catalogPower(parts.slice(0, -1).join('-'));
    if (viaSlug && viaSlug.element === true) return viaSlug;
  }
  return null;
}

const traitSquash = squashIndex(catalog.traits);
function traitInfoFor(ch, slug) {
  if (typeof slug !== 'string') return null;
  if (Object.hasOwn(catalog.traits, slug)) return catalog.traits[slug];
  const k = traitSquash.get(squash(slug));
  if (k) return catalog.traits[k];
  const names = ch && ch.traitNames && typeof ch.traitNames === 'object' ? ch.traitNames : null;
  const shown = names && Object.hasOwn(names, slug) && typeof names[slug] === 'string' ? names[slug] : '';
  const base = slugOfName(shown.split(':')[0]);
  return base && Object.hasOwn(catalog.traits, base) ? catalog.traits[base] : null;
}
const statsOf = (ch) => effects.computeStats(ch, lookFor(ch), concentrationOf(ch));
const lookFor = (ch) => ({ power: (slug) => powerInfoFor(ch, slug), trait: (slug) => traitInfoFor(ch, slug) });

function titleFromSlug(slug) {
  return String(slug).split('-').filter(Boolean).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

function bookPowerName(ch, slug) {
  const names = ch.powerNames && typeof ch.powerNames === 'object' ? ch.powerNames : null;
  const shown = names && Object.hasOwn(names, slug) ? visibleText(names[slug], 60) : '';
  return shown || titleFromSlug(slug);
}
function powerName(ch, slug) {
  const alias = ch.powerAlias && typeof ch.powerAlias === 'object' && Object.hasOwn(ch.powerAlias, slug) ? visibleText(ch.powerAlias[slug], 60) : '';
  const book = bookPowerName(ch, slug);
  if (!alias || alias.toLowerCase() === book.toLowerCase()) return book;
  return `${alias} (${book.replace(/\s*\(([^()]*)\)/g, ', $1')})`;
}

const hits = new Map();

function clientIp(req) {
  if (TRUST_PROXY) {
    const parts = String(req.headers['x-forwarded-for'] || '').split(',').map((x) => x.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1].slice(0, 64);
  }
  return req.socket.remoteAddress || 'unknown';
}

function limit(req, kind, max, windowMs) {
  const key = `${kind}|${clientIp(req)}`;
  const now = Date.now();
  let h = hits.get(key);
  if (!h || now - h.start > windowMs) {
    h = { start: now, count: 0 };
    hits.set(key, h);
  }
  if (++h.count > max) throw httpError(429, 'Слишком часто. Подождите немного и повторите.');
}

setInterval(() => {
  const now = Date.now();
  for (const [k, h] of hits) if (now - h.start > 3600_000) hits.delete(k);
}, 600_000).unref();

const rooms = new Map();
const ROOMS_FILE = path.join(DATA_DIR, 'rooms.json');

function loadRooms() {
  try {
    const saved = JSON.parse(fs.readFileSync(ROOMS_FILE, 'utf8'));
    for (const r of Array.isArray(saved.rooms) ? saved.rooms : []) {
      const room = reviveRoom(r);
      if (room) rooms.set(room.code, room);
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('Could not read rooms.json:', e.message);
  }
}

function reviveRoom(r) {
  if (!r || typeof r !== 'object' || typeof r.code !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(r.code)) return null;
  const characters = Object.create(null);
  if (r.characters && typeof r.characters === 'object' && !Array.isArray(r.characters)) {
    for (const [id, c] of Object.entries(r.characters)) if (c && typeof c === 'object') characters[id] = c;
  }
  const num = (v, d) => (Number.isFinite(v) ? v : d);
  return {
    code: r.code, created: num(r.created, Date.now()), touched: num(r.touched, Date.now()), seq: num(r.seq, 0),
    characters, log: Array.isArray(r.log) ? r.log.filter((e) => e && typeof e === 'object').slice(-MAX_LOG) : [],
    clients: new Set(),
    mode: r.mode === 'private' ? 'private' : 'open',
    gm: typeof r.gm === 'string' && /^[0-9a-f]{64}$/.test(r.gm) ? r.gm : null,
    logBy: new Map(),
    map: reviveMap(r.map),
    combat: reviveCombat(r.combat),
    combatPrev: reviveCombat(r.combatPrev),
    ...revivePlayers(r),
    ...reviveDrawings(r),
    ...reviveAudio(r),
  };
}
function reviveAudio(r) {
  const a = r.audio && typeof r.audio === 'object' ? r.audio : null;
  if (!a) return {};
  const tracks = [];
  for (const t of Array.isArray(a.tracks) ? a.tracks.slice(0, AUDIO_MAX_TRACKS) : []) {
    if (!t || typeof t.id !== 'string' || !/^[0-9a-f]{8}$/.test(t.id) || !Object.hasOwn(AUDIO_MIME, t.ext) || !Number.isInteger(t.size) || t.size < 1) continue;
    if (!fs.existsSync(path.join(AUDIO_DIR, r.code, t.id + '.' + t.ext))) continue;
    tracks.push({ id: t.id, name: visibleText(t.name, 60) || 'Трек', ext: t.ext, size: t.size });
  }
  const cur = tracks.some((t) => t.id === a.cur) ? a.cur : null;
  const num = (x, lo, hi, d) => (Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
  return { audio: { tracks, cur, playing: false, pos: cur ? num(a.pos, 0, 86400, 0) : 0, at: Date.now(), loop: a.loop === true } };
}
function reviveDrawings(r) {
  const list = [];
  if (Array.isArray(r.drawings)) for (const d of r.drawings.slice(0, MAX_SHAPES)) { const c = cleanShape(d, null); if (c) list.push({ ...c, id: typeof d.id === 'string' && /^[0-9a-f]{6}$/.test(d.id) ? d.id : crypto.randomBytes(3).toString('hex'), by: typeof d.by === 'string' && (d.by === 'gm' || /^[0-9a-f]{64}$/.test(d.by)) ? d.by : 'gm' }); }
  return { drawings: list, drawPlayers: r.drawPlayers !== false };
}
function revivePlayers(r) {
  const out = {};
  const HASH64 = /^[0-9a-f]{64}$/;
  if (r.players && typeof r.players === 'object' && !Array.isArray(r.players)) {
    const book = Object.create(null);
    for (const [id, p] of Object.entries(r.players).slice(0, 60)) {
      if (!HASH64.test(id) || !p || typeof p !== 'object') continue;
      book[id] = { name: typeof p.name === 'string' ? p.name.slice(0, NICK_MAX) : '', first: Number.isFinite(p.first) ? p.first : 0, seen: Number.isFinite(p.seen) ? p.seen : 0, ...(p.gm === true ? { gm: true } : {}) };
    }
    out.players = book;
  }
  if (Array.isArray(r.kicked)) out.kicked = r.kicked.filter((h) => typeof h === 'string' && HASH64.test(h)).slice(0, 200);
  if (r.locked === true) out.locked = true;
  if (typeof r.gmName === 'string' && r.gmName.trim()) out.gmName = r.gmName.slice(0, NICK_MAX);
  return out;
}

function reviveCombat(c) {
  if (!c || typeof c !== 'object' || !['setup', 'bonus', 'round'].includes(c.phase) || !Array.isArray(c.items)) return null;
  const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
  const int = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.trunc(v))) : d);
  const seen = new Set(), items = [];
  for (const it of c.items.slice(0, 60)) {
    if (!it || typeof it !== 'object' || typeof it.id !== 'string' || !/^[A-Za-z0-9]{1,24}$/.test(it.id) || seen.has(it.id)) continue;
    seen.add(it.id);
    const sn = it.snap && typeof it.snap === 'object' ? it.snap : {};
    items.push({
      id: it.id, charId: typeof it.charId === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(it.charId) ? it.charId : null, name: str(it.name, 60) || 'Участник', ord: int(it.ord, 0, 999, 0),
      entryId: Number.isInteger(it.entryId) ? it.entryId : null, ...(it.hideIcon === true ? { hideIcon: true } : {}), ...(it.showHp === true ? { showHp: true } : {}), ...(it.showFocus === true ? { showFocus: true } : {}),
      snap: { total: int(sn.total, -99, 999, 0), fant: sn.fant === true, mod: int(sn.mod, -99, 99, 0), pending: false },
      ...(it.manual && typeof it.manual === 'object' ? { manual: { total: int(it.manual.total, -99, 999, 0), fant: it.manual.fant === true, mod: int(it.manual.mod, -99, 99, 0) } } : {}),
    });
  }
  if (!items.length) return null;
  return { phase: c.phase, round: int(c.round, 0, 9999, 0), cur: typeof c.cur === 'string' && seen.has(c.cur) ? c.cur : null, items };
}

function genderOf(v) {
  if (typeof v !== 'string') return null;
  const t = v.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 40);
  if (/^(f|female|woman|girl|she|she ?\/ ?her|she her|feminine|ж|жен|женский|женщина|девушка|она)$/.test(t)) return 'f';
  if (/^(m|male|man|boy|he|he ?\/ ?him|he him|masculine|м|муж|мужской|мужчина|парень|он)$/.test(t)) return 'm';
  return null;
}

function getChar(room, id) {
  return typeof id === 'string' && Object.hasOwn(room.characters, id) ? room.characters[id] : null;
}

const KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');
function safeEq(a, b) {
  return typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
}
function viewerOf(req) {
  let pk = req.headers['x-player-key'];
  if (pk === undefined) {
    try { pk = new URL(req.url, 'http://x').searchParams.get('pk') ?? undefined; } catch {  }
  }
  let gk = req.headers['x-gm-key'];
  if (gk === undefined) {
    try { gk = new URL(req.url, 'http://x').searchParams.get('gk') ?? undefined; } catch {  }
  }
  return { player: typeof pk === 'string' && KEY_RE.test(pk) ? sha('p:' + pk) : null, gm: typeof gk === 'string' && KEY_RE.test(gk) ? sha('g:' + gk) : null };
}
const isGm = (room, v) => typeof room.gm === 'string' && v.gm !== null && safeEq(room.gm, v.gm);
const isOpen = (room) => room.mode !== 'private';
const isOwner = (ch, v) => typeof ch.owner === 'string' && v.player !== null && safeEq(ch.owner, v.player);
const canSee = (room, v, ch) => isGm(room, v) || (!ch.npc && (isOpen(room) || isOwner(ch, v)));
function needChar(room, v, id) {
  const ch = getChar(room, id);
  if (!ch || !canSee(room, v, ch)) throw httpError(404, 'Персонаж не найден.');
  return ch;
}
function needPlayer(room, v) {
  if (!isOpen(room) && v.player === null) throw httpError(401, 'У браузера нет ключа игрока. Обновите страницу.');
  admit(room, v);
}
const playersOf = (room) => room.players || (room.players = Object.create(null));
const kickedOf = (room) => room.kicked || (room.kicked = []);
const isKicked = (room, v) => v.player !== null && kickedOf(room).includes(v.player);
const ownsAnySheet = (room, hash) => Object.values(room.characters).some((c) => typeof c.owner === 'string' && c.owner === hash);
function admit(room, v) {
  const gm = isGm(room, v);
  if (v.player === null) {
    if (room.locked === true && !gm) throw httpError(403, 'Нарратор закрыл комнату для новых игроков.');
    return;
  }
  if (!gm && isKicked(room, v)) throw httpError(403, 'Нарратор удалил вас из этой комнаты.');
  const book = playersOf(room);
  let rec = book[v.player];
  if (!rec) {
    if (room.locked === true && !gm && !ownsAnySheet(room, v.player)) throw httpError(403, 'Нарратор закрыл комнату для новых игроков.');
    if (Object.keys(book).length >= 60) throw httpError(409, 'В комнате уже записано 60 игроков.');
    rec = book[v.player] = { name: '', first: Date.now(), seen: Date.now() };
    scheduleSave();
    queueMicrotask(() => broadcastPlayers(room));
  }
  rec.seen = Date.now();
  if (gm && rec.gm !== true) { rec.gm = true; scheduleSave(); }
}
const NICK_MAX = 30;
const nickOf = (room, v) => { const r = v.player !== null ? playersOf(room)[v.player] : null; return r && r.name ? r.name : ''; };
const gmNick = (room) => visibleText(room.gmName, NICK_MAX) || 'Нарратор';
function playersList(room) {
  const online = new Set([...room.clients].map((c) => c.v.player).filter((x) => x !== null));
  const heroes = Object.create(null);
  for (const c of Object.values(room.characters)) if (!c.npc && typeof c.owner === 'string') (heroes[c.owner] = heroes[c.owner] || []).push(visibleText(c.name, 60));
  const kicked = new Set(kickedOf(room));
  return Object.entries(playersOf(room)).map(([id, p]) => ({
    id, name: p.name || '', gm: p.gm === true, online: online.has(id), seen: p.seen || 0, first: p.first || 0, heroes: heroes[id] || [], kicked: kicked.has(id),
  })).sort((a, b) => (b.gm - a.gm) || (a.kicked - b.kicked) || (b.online - a.online) || (b.seen - a.seen));
}
function broadcastPlayers(room) {
  for (const c of room.clients) if (isGm(room, c.v)) c.res.write(`event: players\ndata: ${JSON.stringify({ players: playersList(room), locked: room.locked === true })}\n\n`);
}
const heroesOf = (room) => Object.values(room.characters).filter((c) => !c.npc);
const rosterOf = (room) => heroesOf(room).map((c) => ({ id: c.id, name: visibleText(c.name, 60) }));
function tableCharacter(c) {
  return {
    id: c.id, name: visibleText(c.name, 60), rank: Number.isInteger(c.rank) ? c.rank : null,
    avatarV: typeof c.avatarV === 'string' ? c.avatarV.slice(0, 16) : '',
    avatarV0: typeof c.avatarV0 === 'string' ? c.avatarV0.slice(0, 16) : (typeof c.avatarV === 'string' ? c.avatarV.slice(0, 16) : ''),
    claimed: typeof c.owner === 'string',
    snd: sndPublic(c),
    sndVol: sndVolPublic(c),
    nm: c.nextMod && (c.nextMod.edge || c.nextMod.trouble) ? { edge: c.nextMod.edge || 0, trouble: c.nextMod.trouble || 0 } : null,
    fr: frameActive(c),
    theme: validTheme(c.theme),
    health: trackCur(c, 'health'), healthMax: trackMax(c, 'health'),
    focus: trackCur(c, 'focus'), focusMax: trackMax(c, 'focus'),
    conditions: effects.cleanConditions(c.conditions).map((x) => ({ id: x.id, ...(x.n ? { n: x.n } : {}) })),
  };
}
function charactersFor(room, v, cache) {
  const pub = (c) => { let p = cache.get(c); if (!p) { p = publicCharacter(c); cache.set(c, p); } return p; };
  return { characters: Object.values(room.characters).filter((c) => canSee(room, v, c)).map(pub), roster: rosterOf(room), party: heroesOf(room).map(tableCharacter),
    mine: heroesOf(room).filter((c) => isOwner(c, v) || (typeof c.owner !== 'string' && isOpen(room))).map((c) => c.id) };
}

function withIcon(room, e) {
  const c = e.characterId ? getChar(room, e.characterId) : null;
  return c && typeof c.avatarV === 'string' && c.avatarV && e.avatarV !== c.avatarV ? { ...e, avatarV: c.avatarV } : e;
}
function foeView(e) {
  const o = e.outcome;
  return { ...e, attack: { ...e.attack, dr: 0 }, outcome: o && Number.isFinite(o.effMult) ? { ...o, reduction: 0, mult: Math.max(0, o.effMult) } : o, aimDr: { pool: e.aimDr.pool },
    ...(Array.isArray(e.strikes) ? { strikes: e.strikes.map((st) => ({ item: st.item, name: st.name, damage: st.damage, blocked: st.blocked })) } : {}) };
}
function viewEntryBase(room, v, e) {
  const vis = e.vis;
  if (!vis) return withIcon(room, e.aimDr && !isGm(room, v) ? foeView(e) : e);
  const gm = isGm(room, v);
  if (vis === 'hidden') return gm ? withIcon(room, e) : null;
  if (vis === 'whisper') {
    if (!(gm || (v.player !== null && Array.isArray(e.aud) && e.aud.includes(v.player)))) return null;
    const { aud, ...rest } = e;
    return withIcon(room, rest);
  }
  if (vis === 'hero') {
    if (gm) return withIcon(room, e);
    return {
      id: e.id, t: e.t, rev: e.rev, vis: 'hero', stub: true, dice: [], player: e.player, characterId: null, characterName: null,
      label: e.label || '', window: e.window === true,
      targets: (e.targets || []).map((id) => { const c = getChar(room, id); return { id, name: c ? visibleText(c.name, 60) : '?' }; }),
      karmaBy: (e.karmaBy || []).map((id) => { const c = getChar(room, id); return c ? visibleText(c.name, 60) : '?'; }),
      ...(Array.isArray(e.defNames) && e.defNames.length ? { defBy: e.defNames.slice(0, 12), defKeys: (e.defBy || []).slice(0, 12) } : {}),
      ...(Array.isArray(e.aims) && e.window !== true && !(e.edgeLeft > 0) ? { aims: e.aims.map((a) => ({ id: a.id, name: a.name, hit: a.hit === true, dealt: a.dealt || 0, pool: a.pool, ab: a.ab })) } : {}),
      ...(e.aim && e.window !== true && !(e.edgeLeft > 0) ? { aim: { hit: e.aim.hit === true, dealt: e.aim.dealt || 0, pool: e.aim.pool, ab: e.aim.ab } } : {}),
    };
  }
  return withIcon(room, e);
}
function viewEntry(room, v, e) {
  const out = viewEntryBase(room, v, e);
  return out && !out.stub && e.edgeLeft > 0 ? { ...out, canEdit: canEditRoll(room, v, e) } : out;
}
const logFor = (room, v) => room.log.map((e) => viewEntry(room, v, e)).filter(Boolean);
function canEditRoll(room, v, entry) {
  if (entry.vis) return isGm(room, v);
  if (isGm(room, v)) return true;
  const npcRoll = entry.characterId ? getChar(room, entry.characterId) : null;
  if (npcRoll && npcRoll.npc) return false;
  const ch = entry.characterId ? getChar(room, entry.characterId) : null;
  if (ch) return ownsHero(room, v, ch);
  if (isOpen(room)) return true;
  const by = room.logBy.get(entry.id);
  return by === undefined || (v.player !== null && by === v.player);
}

let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow(); }, 500);
}

function saveNow() {
  try {
    fs.mkdirSync(DATA_DIR, { recursive: true, mode: 0o700 });
    try { fs.chmodSync(DATA_DIR, 0o700); } catch {  }
    const payload = {
      rooms: [...rooms.values()].map(({ clients, logBy, ...r }) => r),
    };
    const tmp = ROOMS_FILE + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(payload), { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, ROOMS_FILE);
  } catch (e) {
    console.error('Could not save rooms.json:', e.message);
  }
}

function dropIdleRooms() {
  const cutoff = Date.now() - ROOM_IDLE_DAYS * 86400_000;
  for (const [code, r] of rooms) {
    if (r.clients.size === 0 && r.touched < cutoff) { dropMapFile(r); dropAudioFiles(r); dropRoomPics(r); rooms.delete(code); }
  }
}

function newCode() {
  for (let i = 0; i < 20; i++) {
    let code = '';
    for (let j = 0; j < 6; j++) code += CODE_ALPHABET[crypto.randomInt(CODE_ALPHABET.length)];
    if (!rooms.has(code)) return code;
  }
  throw httpError(503, 'Не удалось создать комнату, попробуйте ещё раз.');
}

const MISS_MAX = 15;
const MISS_WINDOW_MS = 600_000;
function getRoom(req, code) {
  const key = `miss|${clientIp(req)}`;
  const now = Date.now();
  let h = hits.get(key);
  if (h && now - h.start > MISS_WINDOW_MS) { hits.delete(key); h = null; }
  if (h && h.count >= MISS_MAX) throw httpError(429, 'Слишком много неверных кодов комнаты. Подождите несколько минут.');
  const room = rooms.get(String(code || '').toUpperCase());
  if (!room) {
    if (!h) { h = { start: now, count: 0 }; hits.set(key, h); }
    h.count += 1;
    throw httpError(404, 'Комната не найдена. Проверьте код.');
  }
  const viewer = viewerOf(req);
  if (isKicked(room, viewer) && !isGm(room, viewer)) throw httpError(403, 'Нарратор удалил вас из этой комнаты.');
  return room;
}

function legalMultipliers(m) {
  const out = {};
  if (m && typeof m === 'object') {
    for (const a of rules.ATTACK_ABILITIES) {
      if (Object.hasOwn(m, a) && Number.isInteger(m[a]) && m[a] >= 0 && m[a] <= rules.MAX_MULTIPLIER) out[a] = m[a];
    }
  }
  return out;
}
const legalCount = (v, min) => (Number.isInteger(v) && v >= min && v <= MAX_TRACK ? v : null);
function trackStored(ch, stat) {
  const v = legalCount(ch[TRACKS[stat].cur], 0);
  return v !== null ? v : (stat === 'karma' ? legalCount(ch.karmaCurrent, 0) : null);
}
function trackMaxAuto(ch, stat) {
  const v = AUTO_MAX[stat](ch);
  return v === null ? null : Math.min(v, MAX_TRACK);
}
function trackMax(ch, stat) {
  const typed = legalCount(ch[TRACKS[stat].max], 1);
  return typed !== null ? typed : trackMaxAuto(ch, stat);
}
function trackCur(ch, stat) {
  const max = trackMax(ch, stat);
  const v = trackStored(ch, stat);
  if (v === null) return max;
  return CAPPED[stat] && max !== null ? Math.min(v, max) : v;
}
function publicCharacter(c) {
  const { avatarPaths, owner, claim, avatarV0, suit, snd, frame, ...rest } = c;
  const slugsOf = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string') : []);
  const typedMult = legalMultipliers(c.damageMult);
  const hasTyped = Object.keys(typedMult).length > 0;
  const result = {
    ...rest,
    powers: Array.isArray(c.powers) ? effects.topGrades(c.powers) : c.powers,
    size: effects.sizeOf(c) || undefined,
    growMax: effects.topLevel(c.powers, 'grow') || undefined,
    shrinkMax: effects.topLevel(c.powers, 'shrink') || undefined,
    powerNames: slugNames(slugsOf(effects.topGrades(c.powers)), c.powerNames),
    powerAlias: slugNames(slugsOf(effects.topGrades(c.powers)), c.powerAlias),
    traitNames: slugNames(slugsOf(c.traits), c.traitNames),
    health: trackCur(c, 'health'), healthMax: legalCount(c.healthMax, 1), healthMaxAuto: trackMaxAuto(c, 'health'),
    focus: trackCur(c, 'focus'), focusMax: legalCount(c.focusMax, 1), focusMaxAuto: trackMaxAuto(c, 'focus'),
    karma: trackCur(c, 'karma'), karmaMax: legalCount(c.karmaMax, 1), karmaMaxAuto: trackMaxAuto(c, 'karma'),
    damageMultAuto: autoMultipliers(c),
    concentrating: concentrationOf(c), concentrationMax: concLimit(c),
    stats: statsOf(c),
    conditions: effects.cleanConditions(c.conditions),
    effects: Array.isArray(c.effects) ? c.effects.slice(0, 20) : [],
    armed: Array.isArray(c.armed) ? c.armed.filter((a) => a && typeof a.slug === 'string').slice(0, 10) : [],
    used: c.used && typeof c.used === 'object' ? c.used : {},
    reactions: reactionsOf(c),
    reaction: reactionsLeft(c) <= 0,
    theme: validTheme(c.theme),
    suit: suitPublic(c), snd: sndPublic(c), sndVol: sndVolPublic(c),
    avatarV0: typeof avatarV0 === 'string' ? avatarV0 : (typeof c.avatarV === 'string' ? c.avatarV : ''),
    frame: cleanFrames(c), fr: frameActive(c),
  };
  if (hasTyped) result.damageMult = typedMult; else delete result.damageMult;
  delete result.karmaCurrent;
  return result;
}

const MAX_COMBATANTS = 60;
function liveItem(room, it) {
  const e = it.entryId !== undefined && it.entryId !== null ? room.log.find((x) => x.id === it.entryId) : null;
  if (e) it.snap = { total: e.total, fant: e.dice.some((d) => d.fantastic), mod: e.abilityMod || 0, pending: e.edgeLeft > 0 };
  if (it.manual) return { total: it.manual.total, fant: it.manual.fant === true, mod: it.manual.mod || 0, pending: false };
  return it.snap || { total: 0, fant: false, mod: 0, pending: false };
}
function combatOrder(room, items = room.combat ? room.combat.items : []) {
  const rows = items.map((it, i) => { const ch = it.charId ? getChar(room, it.charId) : null; return { it, i, npc: it.charId ? !!(ch && ch.npc) : true, ...liveItem(room, it) }; });
  rows.sort((a, b) => b.total - a.total || (b.fant ? 1 : 0) - (a.fant ? 1 : 0) || b.mod - a.mod || (a.npc ? 1 : 0) - (b.npc ? 1 : 0) || (a.it.ord || 0) - (b.it.ord || 0) || a.i - b.i);
  return rows;
}
const sameRank = (a, b) => a.total === b.total && a.fant === b.fant && a.mod === b.mod && a.npc === b.npc;
function turnOrder(room) {
  const rows = combatOrder(room);
  return room.combat && room.combat.phase === 'bonus' ? rows.filter((r) => r.fant) : rows;
}
function barsOf(it, ch, gm) {
  if (!ch || !ch.npc) return {};
  const one = (stat) => { const m = trackMax(ch, stat); return m === null ? null : { c: trackCur(ch, stat), m }; };
  const hp = gm || it.showHp === true ? one('health') : null, fp = gm || it.showFocus === true ? one('focus') : null;
  return { ...(hp ? { hp } : {}), ...(fp ? { fp } : {}), ...(gm ? { showHp: it.showHp === true, showFocus: it.showFocus === true } : {}) };
}
function combatFor(room, v) {
  const c = room.combat;
  if (!c) return null;
  const gm = isGm(room, v);
  const rows = combatOrder(room);
  let place = 0;
  return {
    phase: c.phase, round: c.round, cur: c.cur,
    items: rows.map((r, k) => {
      const ch = r.it.charId ? getChar(room, r.it.charId) : null;
      const hero = !!ch && !ch.npc;
      const tied = rows.some((o, j) => j !== k && sameRank(o, r));
      return {
        id: r.it.id, charId: hero ? ch.id : null, hero, sheet: !!ch, mine: hero && isOwner(ch, v), name: hero ? visibleText(ch.name, 60) : visibleText(r.it.name, 60),
        ...(gm && ch && ch.npc ? { real: visibleText(ch.name, 60), charId: ch.id } : {}),
        ...(ch && ch.avatarV && (hero || gm || !r.it.hideIcon) ? { avatarV: ch.avatarV, iconId: ch.id, ...(frameActive(ch) ? { fr: frameActive(ch) } : {}) } : { avatarV: '' }), hideIcon: r.it.hideIcon === true,
        total: r.total, fant: r.fant, mod: r.mod, pending: r.pending, tied, rank: ++place, ...(gm && r.it.manual ? { manual: true } : {}),
        ...barsOf(r.it, ch, gm),
      };
    }),
  };
}
const prevInfo = (room) => (room.combatPrev && !room.combat ? { round: room.combatPrev.round, n: room.combatPrev.items.length } : null);
function broadcastCombat(room) {
  for (const cl of room.clients) {
    cl.res.write(`event: combat\ndata: ${JSON.stringify(combatFor(room, cl.v))}\n\n`);
    if (isGm(room, cl.v)) cl.res.write(`event: combatprev\ndata: ${JSON.stringify(prevInfo(room))}\n\n`);
  }
  if (room.map) broadcastMap(room);
}
function enemyName(room, ch) {
  const base = visibleText(ch && ch.name, 60) || 'Враг';
  const used = new Set(room.combat.items.map((i) => i.name));
  if (!used.has(base)) return base;
  for (let n = 2; n < 999; n++) if (!used.has(`${base} ${n}`)) return `${base} ${n}`;
  return base;
}
function combatJoin(room, ch, entry) {
  if (!room.combat) room.combat = { phase: 'setup', round: 0, cur: null, items: [] };
  const c = room.combat;
  let it = c.items.find((x) => x.charId === ch.id);
  if (!it) {
    if (c.items.length >= MAX_COMBATANTS) return;
    it = { id: 'i' + (room.seq || 0) + crypto.randomBytes(2).toString('hex'), charId: ch.id, name: ch.npc ? enemyName(room, ch) : ch.name, ord: 0, entryId: entry.id, ...(ch.npc && ch.hideIcon === true ? { hideIcon: true } : {}) };
    c.items.push(it);
  }
  it.entryId = entry.id;
  delete it.manual;
  liveItem(room, it);
}
function combatFix(room) {
  const c = room.combat;
  if (!c) return;
  if (c.phase === 'setup') { c.cur = null; return; }
  let order = turnOrder(room);
  if (!order.length && c.phase === 'bonus') { c.phase = 'round'; c.round = 1; order = turnOrder(room); }
  if (!order.length) { c.cur = null; return; }
  if (!order.some((r) => r.it.id === c.cur)) c.cur = order[0].it.id;
}
function combatNext(room) {
  const c = room.combat;
  if (c.phase === 'setup') throw httpError(409, 'Бой ещё не начат.');
  const order = turnOrder(room);
  const k = order.findIndex((r) => r.it.id === c.cur);
  if (k !== -1 && k < order.length - 1) { c.cur = order[k + 1].it.id; return; }
  const nextRound = c.phase === 'bonus' ? 1 : c.round + 1;
  c.phase = 'round'; c.round = nextRound;
  const all = combatOrder(room);
  c.cur = all.length ? all[0].it.id : null;
}
function beginTurn(room, id) {
  const it = room.combat && room.combat.items.find((x) => x.id === id);
  const ch = it && it.charId ? getChar(room, it.charId) : null;
  if (!ch) return false;
  const had = reactionsUsedOf(ch) > 0 || ch.reaction === true;
  ch.reactionsUsed = 0; delete ch.reaction;
  return had;
}
function combatAct(room, v, body) {
  const b = room.combat ? { cur: room.combat.cur, round: room.combat.round, phase: room.combat.phase } : null;
  const endIt = body && body.action === 'next' && room.combat ? room.combat.items.find((x) => x.id === room.combat.cur) : null;
  const endCh = endIt && endIt.charId ? getChar(room, endIt.charId) : null;
  combatActInner(room, v, body);
  const changed = endCh ? endOfTurn(room, endCh) : false;
  const c = room.combat, act = body && body.action;
  if (!c || !c.cur) return changed;
  if (!b || c.cur !== b.cur || c.round !== b.round || c.phase !== b.phase || act === 'next' || act === 'set') return beginTurn(room, c.cur) || changed;
  return changed;
}
function endOfTurn(room, ch) {
  let changed = false;
  for (const c of effects.cleanConditions(ch.conditions)) {
    const d = effects.CONDITIONS[c.id];
    const cur = d && d.eot ? trackCur(ch, 'health') : null;
    if (cur === null || cur <= 0) continue;
    const next = Math.max(0, cur - d.eot);
    ch[TRACKS.health.cur] = next;
    addNote(room, ch, `${ch.name}: ${d.ru}: теряет ${cur - next} Health в конце хода (${cur} → ${next})`);
    changed = true;
  }
  for (const slug of effects.topGrades(ch.powers)) {
    if (effects.isDisabled(ch, slug)) continue;
    const info = powerInfoFor(ch, slug), eot = info && info.fx && info.fx.eot;
    if (!eot || eot.health === undefined) continue;
    const amount = eot.health === 'resilience' ? Math.max(0, abilityOf(ch, 'resilience')) : eot.health;
    const before = trackCur(ch, 'health');
    if (before === null || !(amount > 0)) continue;
    addToTrack(ch, 'health', amount);
    if (noteHeal(room, ch, 'health', before, trackCur(ch, 'health'), `(${powerName(ch, slug)}, конец хода)`)) changed = true;
  }
  if (changed) afterChange(room, ch);
  return changed;
}
function iniNumbers(body) {
  if (!Number.isInteger(body.total) || body.total < -20 || body.total > 99) throw httpError(400, 'Итог Initiative: целое число от −20 до 99.');
  const mod = body.mod === undefined || body.mod === null ? 0 : body.mod;
  if (!Number.isInteger(mod) || mod < -20 || mod > 40) throw httpError(400, 'Модификатор Initiative: целое число от −20 до 40.');
  return { total: body.total, fant: body.fantastic === true, mod };
}
function combatActInner(room, v, body) {
  const gm = isGm(room, v);
  const c = room.combat;
  const act = typeof body.action === 'string' ? body.action : '';
  if (act === 'next') {
    if (!c) throw httpError(409, 'Боя нет: никто ещё не бросал Initiative.');
    const it = c.items.find((x) => x.id === c.cur);
    const ch = it && it.charId ? getChar(room, it.charId) : null;
    if (!gm && !(ch && !ch.npc && isOwner(ch, v))) throw httpError(403, 'Свой ход заканчивает игрок, чей это персонаж. Чужие ходы заканчивает только нарратор.');
    combatNext(room);
    return;
  }
  if (!gm) throw httpError(403, 'Это делает только нарратор.');
  if (act === 'add') {
    const total = Number.isFinite(body.total) ? Math.max(-20, Math.min(99, Math.trunc(body.total))) : null;
    const name = visibleText(body.name, 60);
    if (total === null || !name) throw httpError(400, 'Нужны имя и результат Initiative.');
    if (!room.combat) room.combat = { phase: 'setup', round: 0, cur: null, items: [] };
    if (room.combat.items.length >= MAX_COMBATANTS) throw httpError(409, 'В бою уже максимум участников.');
    const mod = Number.isFinite(body.mod) ? Math.max(-20, Math.min(40, Math.trunc(body.mod))) : 0;
    room.combat.items.push({ id: 'i' + (++room.seq) + crypto.randomBytes(2).toString('hex'), charId: null, name, ord: 0, entryId: null, snap: { total, fant: body.fantastic === true, mod, pending: false } });
    combatFix(room);
    return;
  }
  if (act === 'addchar') {
    const ch = typeof body.charId === 'string' ? getChar(room, body.charId) : null;
    if (!ch) throw httpError(404, 'Такого персонажа нет в комнате.');
    if (room.combat && room.combat.items.some((x) => x.charId === ch.id)) throw httpError(409, 'Он уже в трекере: поправьте его число кнопкой ✎.');
    const man = iniNumbers(body);
    if (!room.combat) room.combat = { phase: 'setup', round: 0, cur: null, items: [] };
    if (room.combat.items.length >= MAX_COMBATANTS) throw httpError(409, 'В бою уже максимум участников.');
    room.combat.items.push({ id: 'i' + (++room.seq) + crypto.randomBytes(2).toString('hex'), charId: ch.id, name: ch.npc ? enemyName(room, ch) : ch.name, ord: 0, entryId: null, manual: man, snap: { total: man.total, fant: man.fant, mod: man.mod, pending: false }, ...(ch.npc && ch.hideIcon === true ? { hideIcon: true } : {}) });
    combatFix(room);
    return;
  }
  if (act === 'restore') {
    if (room.combat) throw httpError(409, 'Сейчас уже идёт другой бой: сначала закончите его.');
    if (!room.combatPrev) throw httpError(409, 'Нечего возвращать: закончившийся бой не сохранился.');
    room.combat = room.combatPrev; room.combatPrev = null;
    for (const it of room.combat.items) { const ch = it.charId ? getChar(room, it.charId) : null; if (ch && it.entryId !== null && room.log.some((e) => e.id === it.entryId)) ch.iniEntry = it.entryId; }
    combatFix(room);
    return;
  }
  if (!c) throw httpError(409, 'Боя нет: никто ещё не бросал Initiative.');
  if (act === 'start') {
    if (!c.items.length) throw httpError(409, 'В бою пока никого.');
    const bonus = combatOrder(room).some((r) => r.fant);
    Object.assign(c, bonus ? { phase: 'bonus', round: 0 } : { phase: 'round', round: 1 });
    c.cur = null; combatFix(room);
    return;
  }
  if (act === 'end') { room.combatPrev = c; for (const ch of Object.values(room.characters)) delete ch.iniEntry; room.combat = null; return; }
  const it = c.items.find((x) => x.id === body.id);
  if (act === 'set') { if (!it) throw httpError(404, 'Участника нет.'); if (c.phase === 'setup') throw httpError(409, 'Бой ещё не начат.'); if (!turnOrder(room).some((r) => r.it.id === it.id)) throw httpError(409, 'Этот участник не ходит в бонусном раунде.'); c.cur = it.id; return; }
  if (!it) throw httpError(404, 'Участника нет.');
  if (act === 'remove') {
    const was = turnOrder(room), k = was.findIndex((r) => r.it === it), wasCur = c.cur === it.id;
    c.items = c.items.filter((x) => x !== it);
    if (it.charId) { const ch = getChar(room, it.charId); if (ch) delete ch.iniEntry; }
    if (!c.items.length) { room.combat = null; return; }
    if (wasCur && c.phase !== 'setup') {
      const left = turnOrder(room), after = k !== -1 && was[k + 1] ? left.find((r) => r.it === was[k + 1].it) : null;
      if (after) c.cur = after.it.id;
      else if (left.length) { c.cur = left[left.length - 1].it.id; combatNext(room); }
    }
    combatFix(room);
    return;
  }
  if (act === 'setini') {
    if (body.clear === true) { if (!it.manual) throw httpError(409, 'У него и так число по броску.'); delete it.manual; }
    else it.manual = iniNumbers(body);
    combatFix(room);
    return;
  }
  if (act === 'bars') {
    const nc = it.charId ? getChar(room, it.charId) : null;
    if (!nc || !nc.npc) throw httpError(409, 'Здоровье и Focus открываются только у врага с листом.');
    if (typeof body.hp !== 'boolean' && typeof body.focus !== 'boolean') throw httpError(400, 'Укажите hp или focus: true/false.');
    if (typeof body.hp === 'boolean') { if (body.hp) it.showHp = true; else delete it.showHp; }
    if (typeof body.focus === 'boolean') { if (body.focus) it.showFocus = true; else delete it.showFocus; }
    return;
  }
  if (act === 'rename') {
    if (typeof body.name === 'string') { const nm = visibleText(body.name, 60); if (!nm) throw httpError(400, 'Имя не может быть пустым.'); it.name = nm; }
    if (typeof body.hideIcon === 'boolean') {
      it.hideIcon = body.hideIcon;
      const nc = it.charId ? getChar(room, it.charId) : null;
      if (nc && nc.npc) { if (body.hideIcon) nc.hideIcon = true; else delete nc.hideIcon; }
    }
    return;
  }
  if (act === 'up' || act === 'down') {
    const rows = combatOrder(room);
    const k = rows.findIndex((r) => r.it === it);
    const o = rows[act === 'up' ? k - 1 : k + 1];
    if (!o || !sameRank(rows[k], o)) throw httpError(409, 'Порядок меняется только между участниками с одинаковым результатом, Fantastic и модификатором.');
    const group = rows.filter((r) => sameRank(r, rows[k]));
    const seq = group.map((r) => r.it);
    const a = seq.indexOf(it), b = seq.indexOf(o.it);
    [seq[a], seq[b]] = [seq[b], seq[a]];
    seq.forEach((x, i) => { x.ord = i + 1; });
    return;
  }
  throw httpError(400, 'Неизвестное действие.');
}

function publicState(room, v, cache = new Map()) {
  return {
    code: room.code,
    abilities: rules.ABILITIES,
    notImplemented: rules.NOT_IMPLEMENTED,
    tagChecks: Object.fromEntries(Object.entries(effects.TAG_CHECKS).map(([id, d]) => [id, { ru: d.ru, check: d.check, note: d.note }])),
    conditionDefs: Object.fromEntries(Object.entries(effects.CONDITIONS).map(([id, d]) => [id, { ru: d.ru, note: d.note + effects.condSrc(id), check: d.check || null, counter: d.counter === true,
      ...(d.btn ? { btn: d.btn } : {}), ...(d.escape ? { escape: d.escape } : {}), ...(d.endsOnSuccess ? { endsOnSuccess: true } : {}) }])),
    ...charactersFor(room, v, cache),
    you: { open: isOpen(room), player: v.player !== null, gm: isGm(room, v), hasGm: typeof room.gm === 'string', name: nickOf(room, v) },
    gmName: room.gmName ? gmNick(room) : '',
    locked: room.locked === true,
    ...(isGm(room, v) ? { players: playersList(room) } : {}),
    log: logFor(room, v),
    map: mapFor(room, v),
    drawings: drawingsFor(room, v), drawPlayers: room.drawPlayers !== false,
    audio: audioFor(room),
    combat: combatFor(room, v),
    ...(isGm(room, v) ? { combatPrev: prevInfo(room) } : {}),
  };
}

function touch(room) {
  room.touched = Date.now();
  scheduleSave();
}

function broadcast(room, event, data) {
  const msg = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
  for (const c of room.clients) c.res.write(msg);
}

function broadcastEntry(room, event, entry) {
  for (const c of room.clients) {
    const out = viewEntry(room, c.v, entry);
    if (out) c.res.write(`event: ${event}\ndata: ${JSON.stringify(out)}\n\n`);
  }
  if (entry.initiative && room.combat) { combatFix(room); broadcastCombat(room); }
}

function broadcastFaces(room) {
  if (room.combat) broadcastCombat(room);
  else if (room.map) broadcastMap(room);
}
function areaOf(room, v, body) {
  const ch = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
  if (!ch || !canSee(room, v, ch)) throw httpError(404, 'Персонаж не найден.');
  const pw = typeof body.power === 'string' && SLUG.test(body.power) ? powerInfoFor(ch, body.power) : null;
  const area = pw && pw.fx && pw.fx.area;
  if (!area) throw httpError(400, 'У этой силы нет области.');
  const m = room.map, gm = isGm(room, v);
  let r;
  if (area.reach) {
    const sz = effects.sizeOf(ch), x = sz ? effects.SIZES[sz].x : 1;
    r = Math.floor(x) + (area.plusRank && Number.isInteger(ch.rank) ? ch.rank : 0);
  } else r = area.r;
  const out = { r, point: area.point === true, map: !!m, origin: null, rows: [] };
  if (!m) return out;
  const own = m.tokens.find((t) => t.charId === ch.id) || null;
  let origin = own;
  if (area.point && typeof body.center === 'string') {
    const c = m.tokens.find((t) => t.id === body.center);
    if (c && tokenSeen(room, m, c, gm)) origin = c;
  }
  if (!origin) return out;
  out.origin = { id: origin.id, name: origin.name, col: origin.col, row: origin.row, size: origin.size };
  const dist = (a, b) => {
    const dx = Math.max(0, b.col - (a.col + a.size - 1), a.col - (b.col + b.size - 1)), dy = Math.max(0, b.row - (a.row + a.size - 1), a.row - (b.row + b.size - 1));
    return Math.max(dx, dy);
  };
  const cand = ch.npc
    ? heroesOf(room).map((c) => ({ id: c.id, tok: m.tokens.find((t) => t.charId === c.id) || null }))
    : (room.combat ? room.combat.items.filter((it) => { const c = it.charId ? getChar(room, it.charId) : null; return c && c.npc; }).map((it) => ({ id: it.id, tok: m.tokens.find((t) => t.charId === it.charId) || null })) : []);
  for (const c of cand) {
    if (!c.tok || c.tok === own || !tokenSeen(room, m, c.tok, gm)) { out.rows.push({ id: c.id, dist: null, inside: null }); continue; }
    const d = dist(origin, c.tok);
    out.rows.push({ id: c.id, dist: d, inside: d <= r });
  }
  return out;
}
function broadcastCharacters(room) {
  const cache = new Map();
  for (const c of room.clients) c.res.write(`event: characters\ndata: ${JSON.stringify(charactersFor(room, c.v, cache))}\n\n`);
  if (room.combat && room.combat.items.some((it) => it.showHp || it.showFocus)) broadcastCombat(room);
}


const MAPS_DIR = path.join(DATA_DIR, 'maps');
const AUDIO_DIR = path.join(DATA_DIR, 'audio');
const AUDIO_MAX_BYTES = 25_000_000, AUDIO_MAX_TRACKS = 12, AUDIO_MAX_TOTAL = 120_000_000;
const AUDIO_MIME = { mp3: 'audio/mpeg', ogg: 'audio/ogg', wav: 'audio/wav', m4a: 'audio/mp4', flac: 'audio/flac', webm: 'audio/webm' };
function sniffAudio(buf) {
  if (!buf || buf.length < 12) return '';
  const at = (a, b) => buf.toString('latin1', a, b);
  if (at(0, 3) === 'ID3') return 'mp3';
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
  if (at(0, 4) === 'OggS') return 'ogg';
  if (at(0, 4) === 'RIFF' && at(8, 12) === 'WAVE') return 'wav';
  if (at(4, 8) === 'ftyp') return 'm4a';
  if (at(0, 4) === 'fLaC') return 'flac';
  if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return '';
}
const audioOf = (room) => room.audio || (room.audio = { tracks: [], cur: null, playing: false, pos: 0, at: Date.now(), loop: false });
const audioPos = (a) => (a.playing ? a.pos + (Date.now() - a.at) / 1000 : a.pos);
function audioFor(room) { const a = audioOf(room); return { tracks: a.tracks.map((t) => ({ id: t.id, name: t.name, size: t.size })), cur: a.cur, playing: a.playing, pos: a.pos, loop: a.loop, elapsed: a.playing ? (Date.now() - a.at) / 1000 : 0 }; }
function broadcastAudio(room) { const line = `event: audio\ndata: ${JSON.stringify(audioFor(room))}\n\n`; for (const c of room.clients) c.res.write(line); }
const audioFile = (room, t) => path.join(AUDIO_DIR, room.code, t.id + '.' + t.ext);
function dropAudioFiles(room) { try { fs.rmSync(path.join(AUDIO_DIR, room.code), { recursive: true, force: true }); } catch {  } }

const PICS_DIR = path.join(DATA_DIR, 'pics'), SFX_DIR = path.join(DATA_DIR, 'sfx');
const SUITPIC_MAX = 1_500_000, SFX_MAX = 1_000_000, SFX_KINDS = ['fantastic', 'ultimate'];
const PIC_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const VER = /^[0-9a-f]{8}$/;
const cleanSuit = (c) => (c && c.suit && typeof c.suit === 'object' && VER.test(c.suit.v) && Object.hasOwn(PIC_MIME, c.suit.ext) ? { v: c.suit.v, ext: c.suit.ext, off: c.suit.off === true } : null);
const SND_VOL_MAX = 2;
const cleanSndVol = (n) => (typeof n === 'number' && Number.isFinite(n) ? Math.round(Math.min(SND_VOL_MAX, Math.max(0, n)) * 20) / 20 : 1);
const cleanSnd = (c, kind) => { const x = c && c.snd && typeof c.snd === 'object' && Object.hasOwn(c.snd, kind) ? c.snd[kind] : null; return x && typeof x === 'object' && VER.test(x.v) && Object.hasOwn(AUDIO_MIME, x.ext) ? { v: x.v, ext: x.ext, vol: cleanSndVol(x.vol) } : null; };
const suitFile = (room, c, s) => path.join(PICS_DIR, room.code, `${c.id}.${s.ext}`);
const sndFile = (room, c, kind, x) => path.join(SFX_DIR, room.code, `${c.id}-${kind}.${x.ext}`);
const suitPublic = (c) => { const s = cleanSuit(c); return s ? { has: true, off: s.off, v: s.v } : { has: false, off: false }; };
const FRAME_KINDS = ['tk', 'ic', 'pt'], FRAME_VARIANTS = ['on', 'off'];
const num = (v, lo, hi, d) => { const n = typeof v === 'number' && Number.isFinite(v) ? v : NaN; return Number.isNaN(n) ? null : Math.round(Math.min(hi, Math.max(lo, n)) * d) / d; };
function cleanFrame(f) {
  if (!f || typeof f !== 'object') return null;
  const z = num(f.z, 1, 6, 100), x = num(f.x, 0, 1, 1000), y = num(f.y, 0, 1, 1000);
  return z === null || x === null || y === null ? null : { z, x, y };
}
function cleanFrames(c) {
  const out = {};
  for (const v of FRAME_VARIANTS) {
    const src = c && c.frame && typeof c.frame === 'object' && c.frame[v] && typeof c.frame[v] === 'object' ? c.frame[v] : null;
    if (!src) continue;
    const o = {};
    for (const k of FRAME_KINDS) { const f = cleanFrame(src[k]); if (f) o[k] = f; }
    if (Object.keys(o).length) out[v] = o;
  }
  return out;
}
function frameActive(c) { const s = cleanSuit(c); return cleanFrames(c)[s && s.off ? 'off' : 'on'] || null; }
function sndPublic(c) { const o = {}; for (const k of SFX_KINDS) { const x = cleanSnd(c, k); if (x) o[k] = x.v; } return o; }
function sndVolPublic(c) { const o = {}; for (const k of SFX_KINDS) { const x = cleanSnd(c, k); if (x && x.vol !== 1) o[k] = x.vol; } return o; }
function setSndVol(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  if (!SFX_KINDS.includes(body.kind)) throw httpError(400, 'Нужен kind: fantastic или ultimate.');
  if (typeof body.vol !== 'number' || !Number.isFinite(body.vol) || body.vol < 0 || body.vol > SND_VOL_MAX) throw httpError(400, `Громкость — число от 0 до ${SND_VOL_MAX}.`);
  if (!cleanSnd(ch, body.kind)) throw httpError(409, 'Сначала загрузите свой звук: стандартные звуки не настраиваются.');
  const vol = cleanSndVol(body.vol);
  if (vol === 1) delete ch.snd[body.kind].vol; else ch.snd[body.kind].vol = vol;
  return { ch, msgs: [] };
}
function syncAvatar(c) {
  if (typeof c.avatarV0 !== 'string') c.avatarV0 = typeof c.avatarV === 'string' ? c.avatarV : '';
  const s = cleanSuit(c);
  c.avatarV = s && s.off ? crypto.createHash('sha1').update(c.avatarV0 + ':' + s.v).digest('hex').slice(0, 8) : c.avatarV0;
}
function dropCharFiles(room, id, what = 'all') {
  const rm = (f) => { try { fs.rmSync(f, { force: true }); } catch {  } };
  if (what === 'all' || what === 'suit') for (const ext of Object.keys(PIC_MIME)) rm(path.join(PICS_DIR, room.code, `${id}.${ext}`));
  if (what === 'all') for (const k of SFX_KINDS) for (const ext of Object.keys(AUDIO_MIME)) rm(path.join(SFX_DIR, room.code, `${id}-${k}.${ext}`));
}
function dropRoomPics(room) { for (const d of [PICS_DIR, SFX_DIR]) { try { fs.rmSync(path.join(d, room.code), { recursive: true, force: true }); } catch {  } } }
function writeUpload(file, buf) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, buf, { mode: 0o600 });
  fs.renameSync(tmp, file);
}
function sendFileRanged(req, res, file, type, st) {
  const head = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400' };
  const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
  if (rg && (rg[1] !== '' || rg[2] !== '')) {
    const start = rg[1] === '' ? Math.max(0, st.size - Number(rg[2])) : Number(rg[1]);
    const end = rg[1] === '' || rg[2] === '' ? st.size - 1 : Math.min(Number(rg[2]), st.size - 1);
    if (!(start <= end) || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
    return fs.createReadStream(file, { start, end }).on('error', () => res.destroy()).pipe(res);
  }
  res.writeHead(200, { ...head, 'content-length': st.size });
  return fs.createReadStream(file).on('error', () => res.destroy()).pipe(res);
}
const MAP_MAX_BYTES = 4_500_000;
const MAP_MAX_TOKENS = 80;
const MAP_MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
const COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const mapFile = (room) => path.join(MAPS_DIR, room.code);
const clampInt = (v, lo, hi, d) => (Number.isFinite(v) ? Math.max(lo, Math.min(hi, Math.round(v))) : d);
function sniffImage(buf) {
  if (buf.length < 16) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}
function cleanGrid(g) {
  const size = Number.isFinite(g && g.size) ? Math.max(8, Math.min(800, Math.round(g.size * 100) / 100)) : 50;
  const sh = Number.isFinite(g && g.sh) ? Math.max(8, Math.min(800, Math.round(g.sh * 100) / 100)) : size;
  const out = {
    size,
    ox: Number.isFinite(g && g.ox) ? Math.max(0, Math.min(size, Math.round(g.ox * 100) / 100)) : 0,
    oy: Number.isFinite(g && g.oy) ? Math.max(0, Math.min(sh, Math.round(g.oy * 100) / 100)) : 0,
    show: !g || g.show !== false,
  };
  if (sh !== size) out.sh = sh;
  return out;
}
const cellH = (grid) => grid.sh || grid.size;
const MAX_TOKEN_CELLS = 40;
function clampToken(map, t) {
  const cols = Math.max(1, Math.floor((map.w - map.grid.ox) / map.grid.size));
  const rows = Math.max(1, Math.floor((map.h - map.grid.oy) / cellH(map.grid)));
  t.size = clampInt(t.size, 1, Math.max(1, Math.min(MAX_TOKEN_CELLS, cols, rows)), 1);
  t.col = clampInt(t.col, 0, Math.max(0, cols - t.size), 0);
  t.row = clampInt(t.row, 0, Math.max(0, rows - t.size), 0);
}
function reviveMap(m) {
  const blank = !!m && m.blank === true;
  if (!m || typeof m !== 'object' || !/^[0-9a-f]{8}$/.test(m.v || '') || (!blank && !MAP_MIME[m.ext])) return null;
  const map = { v: m.v, ext: blank ? '' : m.ext, blank, color: COLOR_RE.test(m.color) ? m.color : '#2b2f38', w: clampInt(m.w, 64, 8192, 1000), h: clampInt(m.h, 64, 8192, 1000), grid: cleanGrid(m.grid), tokens: [] };
  for (const t of Array.isArray(m.tokens) ? m.tokens.slice(0, MAP_MAX_TOKENS) : []) {
    if (!t || typeof t !== 'object' || !/^[0-9a-f]{6}$/.test(t.id || '')) continue;
    const tok = { id: t.id, name: visibleText(t.name, 40) || '?', charId: typeof t.charId === 'string' ? t.charId.slice(0, 40) : '', color: COLOR_RE.test(t.color) ? t.color : '#8a8f9c',
      size: 1, col: t.col, row: t.row, hidden: t.hidden === true };
    tok.size = t.size;
    if (Number.isInteger(t.baseSize) && t.baseSize >= 1 && t.baseSize <= 4) tok.baseSize = t.baseSize;
    if (Number.isFinite(t.vis) && t.vis > 0 && t.vis < 1) tok.vis = Math.round(t.vis * 100) / 100;
    clampToken(map, tok);
    map.tokens.push(tok);
  }
  map.fog = cleanFog(m.fog, map);
  return map;
}

const FOG_MAX_RUNS = 6000, FOG_HIST_MAX = 30;
const FOG_HIST = new WeakMap();
const newFog = () => ({ on: false, open: {} });
const gridCols = (m) => Math.max(1, Math.floor((m.w - m.grid.ox) / m.grid.size));
const gridRows = (m) => Math.max(1, Math.floor((m.h - m.grid.oy) / cellH(m.grid)));
function mergeRuns(list) {
  const sorted = list.map((p) => [p[0], p[1]]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const out = [];
  for (const p of sorted) {
    const last = out[out.length - 1];
    if (last && p[0] <= last[1] + 1) last[1] = Math.max(last[1], p[1]); else out.push(p);
  }
  return out;
}
function runsWithout(list, a, b) {
  const out = [];
  for (const [x, y] of list) {
    if (y < a || x > b) { out.push([x, y]); continue; }
    if (x < a) out.push([x, a - 1]);
    if (y > b) out.push([b + 1, y]);
  }
  return out;
}
const fogRunCount = (fog) => Object.values(fog.open).reduce((n, l) => n + l.length, 0);
function cleanFog(f, map) {
  const out = newFog();
  if (!f || typeof f !== 'object') return out;
  out.on = f.on === true;
  const cols = gridCols(map), rows = gridRows(map);
  let total = 0;
  if (f.open && typeof f.open === 'object') {
    for (const [k, list] of Object.entries(f.open)) {
      const r = Number(k);
      if (!Number.isInteger(r) || r < 0 || r >= rows || !Array.isArray(list)) continue;
      const runs = [];
      for (const p of list) {
        if (!Array.isArray(p) || !Number.isInteger(p[0]) || !Number.isInteger(p[1]) || p[1] < 0 || p[0] > cols - 1) continue;
        const a = Math.max(0, p[0]), b = Math.min(cols - 1, p[1]);
        if (a <= b) runs.push([a, b]);
      }
      const merged = mergeRuns(runs);
      total += merged.length;
      if (total > FOG_MAX_RUNS) break;
      if (merged.length) out.open[r] = merged;
    }
  }
  return out;
}
const cellOpen = (fog, c, r) => (fog.open[r] || []).some(([a, b]) => c >= a && c <= b);
const fogRuns = (fog) => Object.keys(fog.open).map(Number).sort((a, b) => a - b).flatMap((r) => fog.open[r].map(([a, b]) => [r, a, b]));
function fogFor(room, m, gm) {
  const f = m.fog;
  if (!f || (!f.on && !gm)) return { on: false, runs: [] };
  return { on: f.on, runs: fogRuns(f), ...(gm ? { undo: (FOG_HIST.get(room) || []).length } : {}) };
}
function tokenSeen(room, m, t, gm) {
  if (gm) return true;
  if (t.hidden) return false;
  if (!m.fog || !m.fog.on) return true;
  const ch = t.charId ? getChar(room, t.charId) : null;
  if (ch && !ch.npc) return true;
  for (let r = t.row; r < t.row + t.size; r++) for (let c = t.col; c < t.col + t.size; c++) if (cellOpen(m.fog, c, r)) return true;
  return false;
}
function drawSeen(room, v, d) {
  const m = room.map;
  if (!m || !m.fog || !m.fog.on || d.by !== 'gm' || isGm(room, v)) return true;
  let pts;
  if (d.kind === 'pen') pts = d.pts;
  else if (d.kind === 'circle') pts = [[d.x, d.y], [d.x - d.r, d.y], [d.x + d.r, d.y], [d.x, d.y - d.r], [d.x, d.y + d.r]];
  else pts = [[d.x, d.y], [d.x + d.w, d.y], [d.x, d.y + d.h], [d.x + d.w, d.y + d.h], [d.x + d.w / 2, d.y + d.h / 2]];
  const cols = gridCols(m), rows = gridRows(m);
  return pts.some(([x, y]) => cellOpen(m.fog, Math.max(0, Math.min(cols - 1, Math.floor((x - m.grid.ox) / m.grid.size))), Math.max(0, Math.min(rows - 1, Math.floor((y - m.grid.oy) / cellH(m.grid))))));
}
function mapFor(room, v) {
  const m = room.map;
  if (!m) return null;
  const gm = isGm(room, v);
  return {
    v: m.v, w: m.w, h: m.h, grid: m.grid, blank: m.blank === true, color: m.color || '#2b2f38',
    fog: fogFor(room, m, gm),
    tokens: m.tokens.filter((t) => tokenSeen(room, m, t, gm)).map((t) => {
      const c = t.charId ? getChar(room, t.charId) : null;
      let icon = {};
      if (c && c.npc && !gm && c.avatarV && c.hideIcon !== true && !(room.combat && room.combat.items.some((it) => it.charId === c.id && it.hideIcon))) icon = { iconId: c.id, avatarV: c.avatarV, ...(frameActive(c) ? { fr: frameActive(c) } : {}) };
      const row = c && c.npc && !gm && room.combat ? room.combat.items.find((it) => it.charId === c.id) : null;
      return { id: t.id, name: c && !c.npc ? visibleText(c.name, 60) : t.name, charId: c && c.npc && !gm ? '' : t.charId, color: t.color, size: t.size, ...(t.vis ? { vis: t.vis } : {}), col: t.col, row: t.row, hidden: t.hidden, movable: gm || ownsHero(room, v, c), ...icon, ...(row ? { foe: row.id } : {}) };
    }),
  };
}
const MAX_SHAPES = 400, MAX_POINTS_TOTAL = 24000, MAX_PTS = 500;
function cleanShape(b, map) {
  if (!b || typeof b !== 'object') return null;
  if (!['pen', 'circle', 'rect'].includes(b.kind) || !COLOR_RE.test(b.color)) return null;
  const sw = Number(b.sw);
  if (!Number.isInteger(sw) || sw < 1 || sw > 40) return null;
  const W = map ? map.w : 8192 * 1.15, Hh = map ? map.h : 8192 * 1.15;
  const num = (x, lo, hi) => (Number.isFinite(x) ? Math.round(Math.max(lo, Math.min(hi, x))) : null);
  const out = { kind: b.kind, color: b.color.toLowerCase(), sw };
  if (b.kind === 'pen') {
    if (!Array.isArray(b.pts) || b.pts.length < 2 || b.pts.length > MAX_PTS) return null;
    out.pts = [];
    for (const pt of b.pts) {
      if (!Array.isArray(pt) || pt.length !== 2) return null;
      const x = num(pt[0], 0, W), y = num(pt[1], 0, Hh);
      if (x === null || y === null) return null;
      out.pts.push([x, y]);
    }
  } else if (b.kind === 'circle') {
    out.x = num(b.x, 0, W); out.y = num(b.y, 0, Hh); out.r = num(b.r, 1, 8192);
    if (out.x === null || out.y === null || out.r === null) return null;
  } else {
    out.x = num(b.x, 0, W); out.y = num(b.y, 0, Hh); out.w = num(b.w, 1, 8192); out.h = num(b.h, 1, 8192);
    if (out.x === null || out.y === null || out.w === null || out.h === null) return null;
  }
  return out;
}
const drawingsOf = (room) => room.drawings || (room.drawings = []);
const shapeFor = (room, v, d) => { const { by, ...rest } = d; return { ...rest, own: isGm(room, v) || (by !== 'gm' && v.player !== null && by === v.player) }; };
const drawingsFor = (room, v) => drawingsOf(room).filter((d) => drawSeen(room, v, d)).map((d) => shapeFor(room, v, d));
function broadcastDraw(room, event, make) {
  const fogOn = !!(room.map && room.map.fog && room.map.fog.on);
  for (const c of room.clients) {
    if (fogOn && event !== 'drawclear' && !isGm(room, c.v)) {
      if (event === 'draw') { const d = make(c.v); if (drawSeen(room, c.v, drawingsOf(room).find((x) => x.id === d.id) || d)) c.res.write(`event: draw\ndata: ${JSON.stringify(d)}\n\n`); }
      else c.res.write(`event: drawsync\ndata: ${JSON.stringify({ drawings: drawingsFor(room, c.v) })}\n\n`);
      continue;
    }
    c.res.write(`event: ${event}\ndata: ${JSON.stringify(make(c.v))}\n\n`);
  }
}
const broadcastDrawSync = (room) => { for (const c of room.clients) if (!isGm(room, c.v)) c.res.write(`event: drawsync\ndata: ${JSON.stringify({ drawings: drawingsFor(room, c.v) })}\n\n`); };
function broadcastMap(room) {
  for (const c of room.clients) c.res.write(`event: map\ndata: ${JSON.stringify(mapFor(room, c.v))}\n\n`);
}
function broadcastTrace(room, tok, to) {
  const msg = to ? { id: tok.id, from: { col: tok.col, row: tok.row }, to } : { id: tok.id, end: true };
  const line = `event: trace\ndata: ${JSON.stringify(msg)}\n\n`;
  for (const c of room.clients) if (isGm(room, c.v) || (room.map && tokenSeen(room, room.map, tok, false))) c.res.write(line);
}
function ownsHero(room, v, c) { return !!c && (isGm(room, v) || (!c.npc && (isOwner(c, v) || (typeof c.owner !== 'string' && isOpen(room))))); }
const canMoveToken = (room, v, t) => isGm(room, v) || (!!t.charId && ownsHero(room, v, getChar(room, t.charId)));
function readRaw(req, maxBytes, tooBigText = 'Картинка слишком большая (до 4 МБ).') {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > maxBytes) { req.resume(); return reject(httpError(413, tooBigText)); }
    const chunks = []; let size = 0; let tooBig = false;
    req.on('data', (c) => { size += c.length; if (size > maxBytes) tooBig = true; else chunks.push(c); });
    req.on('end', () => (tooBig ? reject(httpError(413, tooBigText)) : resolve(Buffer.concat(chunks))));
    req.on('error', reject);
  });
}
function dropMapFile(room) { try { fs.rmSync(mapFile(room), { force: true }); } catch {  } }

const sseByIp = new Map();
const MAX_SSE_PER_IP = 30;

function openEventStream(req, res, room, v) {
  admit(room, v);
  if (room.clients.size >= MAX_CLIENTS_PER_ROOM) throw httpError(503, 'В комнате слишком много подключений.');
  const ip = clientIp(req);
  const open = sseByIp.get(ip) || 0;
  if (open >= MAX_SSE_PER_IP) throw httpError(429, 'С вашего адреса открыто слишком много подключений.');
  sseByIp.set(ip, open + 1);
  res.writeHead(200, {
    'content-type': 'text/event-stream; charset=utf-8',
    'cache-control': 'no-cache, no-transform',
    connection: 'keep-alive',
    'x-accel-buffering': 'no',
  });
  res.write('retry: 3000\n\n');
  const client = { res, v };
  room.clients.add(client);
  broadcastPlayers(room);
  res.write(`event: state\ndata: ${JSON.stringify(publicState(room, v))}\n\n`);
  const keepAlive = setInterval(() => res.write(': ka\n\n'), 25000);
  req.on('close', () => {
    clearInterval(keepAlive);
    room.clients.delete(client);
    broadcastPlayers(room);
    const left = (sseByIp.get(ip) || 1) - 1;
    if (left > 0) sseByIp.set(ip, left); else sseByIp.delete(ip);
  });
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_ONLY = new RegExp(`^${UUID}$`, 'i');
const SHEET_PATH = new RegExp(`^/nexus/marvelrpg/(character|npc)-sheet/(${UUID})/?$`, 'i');

function extractSheet(input) {
  const s = clean(input, 300);
  if (UUID_ONLY.test(s)) return { uuid: s.toLowerCase(), kind: 'character', bare: true };
  let u;
  try { u = new URL(s); } catch { throw httpError(400, 'Это не похоже на ссылку Demiplane.'); }
  if (!/(^|\.)demiplane\.com$/i.test(u.hostname)) throw httpError(400, 'Нужна ссылка с demiplane.com.');
  const m = u.pathname.match(SHEET_PATH);
  if (!m) throw httpError(400, 'Это не ссылка на лист персонажа или NPC Marvel Multiverse RPG.');
  return { uuid: m[2].toLowerCase(), kind: m[1].toLowerCase(), bare: false };
}
const extractUuid = (input) => extractSheet(input).uuid;

const isDemiplaneHost = (h) => h === 'demiplane.com' || h.endsWith('.demiplane.com');
function sameSite(from, to) {
  if (from.protocol !== to.protocol) return false;
  return from.host === to.host || (isDemiplaneHost(from.hostname) && isDemiplaneHost(to.hostname));
}

function logOutbound(what, e) {
  console.error(`[outbound] ${what}: ${e.code || 'ERR'} ${e.message} (выход: ${outbound.describeProxy(PROXY)})`);
}

async function fetchSheet(uuid, kind = 'character') {
  const url = `${DEMIPLANE_BASE}/nexus/marvelrpg/${kind === 'npc' ? 'npc' : 'character'}-sheet/${uuid}`;
  let res;
  try {
    res = await outbound.get(url, {
      proxy: PROXY,
      maxBytes: MAX_SHEET_BYTES,
      timeoutMs: 20000,
      headers: { 'user-agent': 'Mozilla/5.0', accept: 'text/html' },
      allowRedirect: sameSite,
    });
  } catch (e) {
    logOutbound(`лист ${uuid}`, e);
    if (e.code === 'TOO_BIG') throw httpError(502, 'Ответ Demiplane слишком большой.');
    if (String(e.code).startsWith('PROXY')) throw httpError(502, 'Сервер не смог выйти к Demiplane через прокси. Сообщите ведущему.');
    throw httpError(502, 'Не удалось связаться с Demiplane. Попробуйте ещё раз позже.');
  }
  if (res.status === 404) throw httpError(404, 'Demiplane не нашёл такого персонажа. Проверьте ссылку.');
  if (res.status < 200 || res.status >= 300) throw httpError(502, `Demiplane ответил кодом ${res.status}.`);
  return res.body.toString('utf8');
}

const AVATAR_PATH = /^\/[A-Za-z0-9._-]{1,120}$/;
const AVATAR_TYPES = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp' };
const MAX_AVATAR_INFLIGHT = 8;
let avatarInflight = 0;

function avatarPath(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' && u.hostname === AVATAR_HOST && AVATAR_PATH.test(u.pathname) ? u.pathname : null;
  } catch {
    return null;
  }
}

function sniffImage(buf) {
  if (buf.length >= 8 && buf[0] === 0x89 && buf.toString('latin1', 1, 4) === 'PNG') return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 6 && /^GIF8[79]a$/.test(buf.toString('latin1', 0, 6))) return 'gif';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

async function downloadAvatar(p) {
  try {
    const res = await outbound.get(AVATAR_BASE + p, {
      proxy: PROXY, maxBytes: MAX_AVATAR_BYTES, timeoutMs: Number(process.env.AVATAR_TIMEOUT_MS) || 12000,
      headers: { 'user-agent': 'Mozilla/5.0', accept: 'image/*' },
    });
    if (res.status !== 200) return res.status >= 500 ? null : false;
    const ext = sniffImage(res.body);
    return ext ? { ext, bytes: res.body } : false;
  } catch (e) {
    logOutbound(`картинка ${p}`, e);
    return null;
  }
}

const AVATAR_MEM_BYTES = 48 * 1024 * 1024;
const AVATAR_BAD_MS = Number(process.env.AVATAR_BAD_MS) || 10_000;
const AVATAR_TTL_MS = process.env.AVATAR_TTL_MS ? Number(process.env.AVATAR_TTL_MS) : 3600_000;
const avatarMem = new Map();
let avatarMemBytes = 0;
const avatarBad = new Map();
const avatarPending = new Map();
function avatarRemember(p, img) {
  const old = avatarMem.get(p);
  if (old) { avatarMem.delete(p); avatarMemBytes -= old.bytes.length; }
  avatarMem.set(p, img); avatarMemBytes += img.bytes.length;
  for (const [k, v] of avatarMem) { if (avatarMemBytes <= AVATAR_MEM_BYTES || k === p) break; avatarMem.delete(k); avatarMemBytes -= v.bytes.length; }
}
async function getAvatar(p) {
  const hit = avatarMem.get(p);
  if (hit && Date.now() - hit.t < AVATAR_TTL_MS) { avatarRemember(p, hit); return hit; }
  let fresh = null;
  try { fresh = await fetchAvatar(p); } catch (e) { if (!hit) throw e; }
  if (!fresh && hit) { avatarRemember(p, hit); return hit; }
  return fresh;
}
async function fetchAvatar(p) {
  const bad = avatarBad.get(p);
  if (bad && Date.now() - bad < AVATAR_BAD_MS) return null;
  if (avatarPending.has(p)) return avatarPending.get(p);
  if (avatarInflight >= MAX_AVATAR_INFLIGHT) throw httpError(503, 'Сервер занят, попробуйте чуть позже.');
  avatarInflight++;
  const job = (async () => {
    let img = null;
    for (let k = 0; k < 2 && img === null; k++) img = await downloadAvatar(p);
    if (img) { const kept = { ...img, t: Date.now() }; avatarRemember(p, kept); avatarBad.delete(p); return kept; }
    avatarBad.set(p, Date.now());
    return null;
  })().finally(() => { avatarInflight--; avatarPending.delete(p); });
  avatarPending.set(p, job);
  return job;
}
function prefetchAvatars(paths) {
  for (const p of Array.isArray(paths) ? paths : []) getAvatar(p).catch(() => {});
}

async function serveAvatar(req, res, room, id) {
  limit(req, 'avatar', 300, 60_000);
  const ch = getChar(room, id);
  const suit = cleanSuit(ch);
  let pic = '';
  try { pic = new URL(req.url, 'http://x').searchParams.get('pic') || ''; } catch {  }
  if (ch && suit && (pic === 'suit' || (suit.off && pic !== 'base'))) {
    let st; try { st = fs.statSync(suitFile(room, ch, suit)); } catch { st = null; }
    if (st) { res.writeHead(200, { 'content-type': PIC_MIME[suit.ext], 'content-length': st.size, 'cache-control': 'public, max-age=86400' }); return fs.createReadStream(suitFile(room, ch, suit)).on('error', () => res.destroy()).pipe(res); }
  }
  if (!ch || !Array.isArray(ch.avatarPaths) || ch.avatarPaths.length === 0) throw httpError(404, 'Картинки нет.');
  let wantSmall = false;
  try { wantSmall = new URL(req.url, 'http://x').searchParams.get('s') === 'small'; } catch {  }
  const order = wantSmall ? [...ch.avatarPaths].reverse() : ch.avatarPaths;
  let img = null;
  for (const p of order) {
    img = await getAvatar(p);
    if (img) break;
  }
  if (!img) throw httpError(404, 'Картинка недоступна.');
  res.writeHead(200, {
    'content-type': AVATAR_TYPES[img.ext],
    'content-length': img.bytes.length,
    'cache-control': 'public, max-age=86400',
  });
  res.end(img.bytes);
}

function prettyList(list) {
  return (Array.isArray(list) ? list : []).slice(0, 80).map((s) => visibleText(s, 60)).filter(Boolean);
}

function slugNames(slugs, names) {
  const out = Object.create(null);
  if (!names || typeof names !== 'object') return out;
  for (const slug of slugs) {
    if (!SLUG.test(slug) || !Object.hasOwn(names, slug)) continue;
    const shown = visibleText(names[slug], 60);
    if (shown) out[slug] = shown;
  }
  return out;
}

function characterFromSheet(sum) {
  const traits = prettyList(sum.traits);
  const powers = prettyList(sum.powers);
  const avatarPaths = [...new Set([sum.avatarLarge, sum.avatar].map(avatarPath).filter(Boolean))];
  const abilities = {};
  const missing = [];
  for (const a of rules.ABILITIES) {
    const v = sum.boughtAbilities && sum.boughtAbilities[a];
    if (Number.isFinite(v)) abilities[a] = intIn(v, -10, 30, 0);
    else { abilities[a] = 0; missing.push(a); }
  }
  const overridden = {};
  for (const a of rules.ABILITIES) {
    const o = sum.abilityOverride && sum.abilityOverride[a];
    if (Number.isFinite(o)) { overridden[a] = abilities[a]; abilities[a] = intIn(o, -10, 30, 0); }
  }
  const defenses = {};
  for (const a of rules.ABILITIES) { const d = sum.defenseOverride && sum.defenseOverride[a]; if (Number.isFinite(d)) defenses[a] = intIn(d, 0, 60, 0); }
  return {
    ...(Object.keys(overridden).length ? { abilityBought: overridden } : {}),
    ...(Object.keys(defenses).length ? { defenseOverride: defenses } : {}),
    id: sum.uuid,
    source: 'demiplane',
    demiplaneUuid: sum.uuid,
    name: visibleText(sum.name, 60) || 'Без имени',
    realName: clean(sum.realName, 60),
    gender: genderOf(sum.gender),
    rank: intIn(sum.rank, 0, 20, 0),
    avatarPaths,
    avatarV: avatarPaths.length ? crypto.createHash('sha1').update(avatarPaths.join('|')).digest('hex').slice(0, 8) : '',
    abilities,
    abilitySource: 'bought',
    missingAbilities: missing,
    edited: false,
    karma: Number.isFinite(sum.karmaCurrent) ? intIn(sum.karmaCurrent, 0, MAX_TRACK, 0) : null,
    health: Number.isFinite(sum.healthCurrent) ? intIn(sum.healthCurrent, 0, MAX_TRACK, 0) : null,
    focus: Number.isFinite(sum.focusCurrent) ? intIn(sum.focusCurrent, 0, MAX_FOCUS, 0) : null,
    origin: prettyList(sum.origin),
    profession: prettyList(sum.profession),
    traits,
    traitNames: slugNames(traits, sum.traitNames),
    powerSets: prettyList(sum.powerSets),
    powers,
    powerNames: slugNames(powers, sum.powerNames),
    powerAlias: slugNames(powers, sum.powerAlias),
    ...(sum.reliance && Object.keys(sum.reliance).length ? { reliance: Object.fromEntries(Object.entries(sum.reliance).filter(([k, kind]) => powers.includes(k) && effects.RELIANCE.includes(kind))) } : {}),
    sheetUpdated: clean(sum.updated, 40),
    importedAt: new Date().toISOString(),
  };
}

async function importCharacter(room, input, v, wantNpc = false, page = undefined) {
  let pageSummary = null;
  if (page !== undefined) {
    try { pageSummary = parseCharacterPage(page); } catch { pageSummary = null; }
    if (!pageSummary || typeof pageSummary.uuid !== 'string' || !UUID_ONLY.test(pageSummary.uuid)) throw httpError(422, 'В скопированном нет данных листа Demiplane. Откройте страницу NPC на Demiplane, нажмите закладку «→ Roll Room» и вставьте то, что она скопировала.');
  }
  const parsed = pageSummary ? { uuid: pageSummary.uuid.toLowerCase(), kind: 'npc', bare: false } : extractSheet(input);
  const { uuid } = parsed;
  const known = getChar(room, uuid);
  let kind = parsed.kind;
  if (parsed.bare && known && known.sheetKind) kind = known.sheetKind;
  const asNpc = wantNpc === true || kind === 'npc' || (parsed.bare && !!(known && known.npc));
  if (asNpc && !isGm(room, v)) throw httpError(403, 'Листы NPC добавляет только нарратор.');
  const had = getChar(room, uuid);
  if (had && !canSee(room, v, had)) throw httpError(409, 'Этого персонажа уже добавил другой игрок. Попросите этого игрока передать персонажа вам (кнопка «Передать» в его листе).');
  if (had && !!had.npc !== asNpc) throw httpError(409, had.npc ? 'Этот лист уже добавлен в комнату как NPC.' : 'Этот лист уже добавлен в комнату как герой.');
  if (!had) {
    const all = Object.values(room.characters);
    if (asNpc ? all.filter((c) => c.npc).length >= MAX_NPCS : all.filter((c) => !c.npc).length >= MAX_CHARACTERS) throw httpError(409, asNpc ? 'В комнате уже максимум NPC.' : 'В комнате уже максимум персонажей.');
  }
  let html;
  if (!pageSummary && parsed.bare && wantNpc === true && !(known && known.sheetKind)) {
    try { html = await fetchSheet(uuid, 'npc'); kind = 'npc'; } catch (e) { if (e.status !== 404 && e.statusCode !== 404) throw e; }
  }
  if (html === undefined && !pageSummary) html = await fetchSheet(uuid, kind);
  let summary;
  try {
    if (pageSummary) summary = pageSummary; else summary = parseCharacterPage(html);
  } catch {
    throw httpError(
      422,
      asNpc
        ? 'Demiplane не отдал данные листа NPC. Скорее всего, Demiplane просит войти в аккаунт: NPC по ссылке без входа не открываются. Воспользуйтесь закладкой «→ Roll Room» (блок «NPC не загружается по ссылке?» ниже): данные берутся из вашего браузера, где вы уже вошли. Если вход не нужен, проверьте, что ссылка вида …/npc-sheet/…'
        : 'Demiplane не отдал данные листа. Проверьте, что у персонажа включён доступ «по ссылке» (меню персонажа → доступ).'
    );
  }
  const character = characterFromSheet(summary);
  character.id = uuid;
  character.demiplaneUuid = uuid;
  const previous = getChar(room, uuid);
  if (previous && previous.damageMult) character.damageMult = previous.damageMult;
  if (previous && Array.isArray(previous.off)) character.off = previous.off.slice(0, 2);
  if (previous && previous.reliance && !character.reliance) character.reliance = previous.reliance;
  if (previous && typeof previous.size === 'string') character.size = previous.size;
  if (previous && Array.isArray(previous.concentrating)) character.concentrating = previous.concentrating.slice(0, MAX_CONC_LIST);
  if (previous) for (const k of ['conditions', 'effects', 'armed', 'used', 'reaction', 'reactionsUsed', 'reactionMax', 'iniEntry', 'theme', 'owner', 'claim', 'nextMod']) if (previous[k] !== undefined) character[k] = previous[k];
  if (previous) for (const k of ['suit', 'snd', 'frame']) if (previous[k] !== undefined) character[k] = previous[k];
  character.avatarV0 = character.avatarV; syncAvatar(character);
  character.sheetKind = kind;
  if (asNpc) { character.npc = true; delete character.owner; delete character.claim; }
  else if (typeof character.owner !== 'string' && v.player !== null) character.owner = v.player;
  if (previous) {
    for (const stat of Object.keys(TRACKS)) {
      const t = TRACKS[stat];
      const cur = trackStored(previous, stat);
      if (cur !== null) character[t.cur] = cur;
      const max = legalCount(previous[t.max], 1);
      if (max !== null) character[t.max] = max;
    }
  }
  room.characters[uuid] = character;
  prefetchAvatars([...character.avatarPaths].reverse());
  return character;
}

function upsertManual(room, body, v) {
  const name = visibleText(body.name, 60);
  if (!name) throw httpError(400, 'Укажите имя персонажа.');
  const abilities = {};
  const given = body.abilities && typeof body.abilities === 'object' ? body.abilities : {};
  for (const a of rules.ABILITIES) abilities[a] = intIn(Object.hasOwn(given, a) ? given[a] : 0, -10, 30, 0);
  const existing = body.id ? getChar(room, String(body.id)) : null;
  if (body.id && existing && !canSee(room, v, existing)) throw httpError(404, 'Персонаж не найден.');
  if (existing) {
    Object.assign(existing, {
      name,
      realName: clean(body.realName, 60),
      rank: intIn(body.rank, 0, 20, existing.rank),
      abilities,
      abilitySource: existing.source === 'demiplane' ? 'bought' : 'manual',
      missingAbilities: [],
      edited: existing.source === 'demiplane' ? true : existing.edited,
    });
    return existing;
  }
  const asNpc = body.npc === true;
  if (asNpc && !isGm(room, v)) throw httpError(403, 'NPC создаёт только нарратор.');
  const all = Object.values(room.characters);
  if (asNpc ? all.filter((c) => c.npc).length >= MAX_NPCS : all.filter((c) => !c.npc).length >= MAX_CHARACTERS) throw httpError(409, asNpc ? 'В комнате уже максимум NPC.' : 'В комнате уже максимум персонажей.');
  const id = 'm-' + crypto.randomBytes(4).toString('hex');
  const character = {
    id,
    source: 'manual',
    name,
    realName: clean(body.realName, 60),
    rank: intIn(body.rank, 0, 20, 1),
    avatarV: '',
    abilities,
    abilitySource: 'manual',
    missingAbilities: [],
    edited: false,
    health: null, focus: null, karma: null,
    origin: [], profession: [], traits: [], powerSets: [], powers: [],
    importedAt: new Date().toISOString(),
    ...(asNpc ? { npc: true } : (v.player !== null ? { owner: v.player } : {})),
  };
  room.characters[id] = character;
  return character;
}

function autoMultipliers(ch) {
  const rank = intIn(ch.rank, 1, 20, 1);
  const out = {};
  const bonus = {};
  for (const a of rules.ATTACK_ABILITIES) { out[a] = rank; bonus[a] = 0; }
  const sz = effects.sizeOf(ch);
  if (sz) bonus.melee = Math.max(bonus.melee, effects.SIZES[sz].mult);
  for (const slug of new Set(effects.topGrades(ch.powers))) {
    if (effects.isDisabled(ch, slug)) continue;
    const info = powerInfoFor(ch, slug);
    if (info && info.mult) for (const a of rules.ATTACK_ABILITIES) if (Object.hasOwn(info.mult, a)) bonus[a] = Math.max(bonus[a], info.mult[a]);
  }
  for (const a of rules.ATTACK_ABILITIES) out[a] += bonus[a];
  for (const a of rules.ATTACK_ABILITIES) out[a] = intIn(out[a], 0, rules.MAX_MULTIPLIER, 0);
  return out;
}

function damageMultOf(ch, ability) {
  const typed = ch.damageMult && Object.hasOwn(ch.damageMult, ability) ? ch.damageMult[ability] : null;
  return Number.isInteger(typed) && typed >= 0 && typed <= rules.MAX_MULTIPLIER ? typed : autoMultipliers(ch)[ability];
}

function setDamageMult(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const next = { ...(ch.damageMult || {}) };
  for (const a of rules.ATTACK_ABILITIES) {
    if (!Object.hasOwn(body, a)) continue;
    const v = body[a];
    if (v !== null && typeof v !== 'number' && typeof v !== 'string') throw httpError(400, `Множитель — целое число от 0 до ${rules.MAX_MULTIPLIER}.`);
    if (v === null || (typeof v === 'string' && v.trim() === '')) { delete next[a]; continue; }
    const n = typeof v === 'number' ? v : Number(v.trim());
    if (!Number.isInteger(n) || n < 0 || n > rules.MAX_MULTIPLIER) {
      throw httpError(400, `Множитель — целое число от 0 до ${rules.MAX_MULTIPLIER}.`);
    }
    next[a] = n;
  }
  ch.damageMult = next;
  return ch;
}

function applySizeToToken(map, t, ch) {
  const sz = ch ? effects.sizeOf(ch) : '';
  if (sz) {
    if (t.baseSize === undefined) t.baseSize = Math.min(4, Math.max(1, t.size));
    const cells = effects.cellsOfSize(sz);
    t.size = cells > 1 ? cells : t.baseSize;
    if (effects.SIZES[sz].vis) t.vis = effects.SIZES[sz].vis; else delete t.vis;
  } else if (t.baseSize !== undefined || t.vis !== undefined) {
    if (t.baseSize !== undefined) t.size = t.baseSize;
    delete t.baseSize; delete t.vis;
  }
  clampToken(map, t);
}
function syncTokenSizes(room, ch) {
  if (!room.map) return;
  for (const t of room.map.tokens) if (t.charId === ch.id) applySizeToToken(room.map, t, ch);
}

function setRelianceSwitch(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const kind = body && body.kind;
  if (!effects.RELIANCE.includes(kind) || typeof body.off !== 'boolean') throw httpError(400, 'Нужны kind (tech или magic) и off (true или false).');
  const now = new Set(Array.isArray(ch.off) ? ch.off : []);
  const was = now.has(kind);
  if (body.off) now.add(kind); else now.delete(kind);
  ch.off = [...now];
  if (!ch.off.length) delete ch.off;
  if (was !== body.off) {
    const label = kind === 'magic' ? 'Magic Item' : 'Tech';
    const hit = Object.keys(ch.reliance || {}).filter((k) => ch.reliance[k] === kind && Array.isArray(ch.powers) && ch.powers.includes(k)).map((k) => powerName(ch, k));
    addNote(room, ch, `${ch.name}: ${label} ${body.off ? 'отключена (Disabled)' : 'снова работает (Active)'}${hit.length ? `: ${hit.join(', ')}` : ''}`);
  }
  return ch;
}
function setPowerReliance(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const slug = body && body.power;
  if (typeof slug !== 'string' || !SLUG.test(slug) || !Array.isArray(ch.powers) || !ch.powers.includes(slug)) throw httpError(404, 'У персонажа нет такой силы.');
  const kind = body.kind === null || body.kind === '' ? null : body.kind;
  if (kind !== null && !effects.RELIANCE.includes(kind)) throw httpError(400, 'kind: tech, magic или null.');
  const next = { ...(ch.reliance || {}) };
  if (kind === null) delete next[slug]; else next[slug] = kind;
  if (Object.keys(next).length) ch.reliance = next; else delete ch.reliance;
  return ch;
}

function setSize(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const want = body && typeof body.size === 'string' ? body.size : '';
  if (want === '' || want === 'none') { delete ch.size; syncTokenSizes(room, ch); return ch; }
  if (!Object.hasOwn(effects.SIZES, want)) throw httpError(400, 'Размер: Big, Huge, Gigantic, Titanic, Gargantuan (Grow) или Little, Tiny, Miniature, Microscopic (Shrink).');
  const z = effects.SIZES[want], PW = z.fam === 'grow' ? 'Grow' : 'Shrink';
  const lvl = effects.topLevel(ch.powers, z.fam);
  if (z.need > lvl) throw httpError(409, lvl ? `С ${PW} ${lvl} можно дойти только до ${effects.sizesFor(lvl, z.fam).map((k) => effects.SIZES[k].ru).pop()}.` : `У персонажа нет силы ${PW}.`);
  ch.size = want;
  syncTokenSizes(room, ch);
  addNote(room, ch, `${ch.name}: размер ${z.ru} (Melee и Agility defense ${z.def > 0 ? '+' : ''}${z.def}${z.mult ? `, множитель Melee +${z.mult}` : ''})`);
  return ch;
}

function focusValue(v, min) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) n = Number(v.trim());
  else return NaN;
  return Number.isInteger(n) && n >= min && n <= MAX_FOCUS ? n : NaN;
}

function changeFocus(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const spending = Object.hasOwn(body, 'spend');
  if (spending === Object.hasOwn(body, 'set')) throw httpError(400, 'Укажите одно из двух: spend (потратить) или set (задать).');
  const current = trackCur(ch, 'focus');
  const max = trackMax(ch, 'focus');
  if (spending) {
    const n = focusValue(body.spend, 1);
    if (Number.isNaN(n)) throw httpError(400, `Стоимость Focus — целое число от 1 до ${MAX_FOCUS}.`);
    if (current === null) throw httpError(409, 'Текущий Focus не задан. Впишите его в карточке персонажа.');
    if (n > current) throw httpError(409, `Не хватает Focus: осталось ${current}, нужно ${n}.`);
    ch.focus = current - n;
  } else {
    const v = body.set;
    if (v === null || (typeof v === 'string' && v.trim() === '')) {
      ch.focus = null;
    } else {
      const n = focusValue(v, 0);
      if (Number.isNaN(n)) throw httpError(400, `Focus — целое число от 0 до ${MAX_FOCUS}.`);
      ch.focus = max !== null ? Math.min(n, max) : n;
    }
  }
  afterChange(room, ch);
  return ch;
}

const MAX_CONC_LIST = 40;
const concLimitRank = (ch) => (Number.isInteger(ch.rank) && ch.rank >= 1 ? Math.min(ch.rank, 99) : 1);
function concLimit(ch) {
  return Number.isInteger(ch.rank) && ch.rank >= 1 ? Math.min(ch.rank, 99) : 1;
}
function concentrationOf(ch) {
  const have = new Set(Array.isArray(ch.powers) ? ch.powers.filter((x) => typeof x === 'string') : []);
  const list = Array.isArray(ch.concentrating) ? ch.concentrating.slice(0, MAX_CONC_LIST) : [];
  const out = [];
  for (const slug of list) {
    if (typeof slug !== 'string' || out.includes(slug) || !have.has(slug)) continue;
    const info = powerInfoFor(ch, slug);
    if (info && info.concentration === true) out.push(slug);
  }
  return out.slice(0, concLimit(ch));
}
let changeConcentration = function changeConcentration(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const clearing = Object.hasOwn(body, 'clear');
  if (clearing === Object.hasOwn(body, 'power')) throw httpError(400, 'Укажите одно из двух: power (вместе с on) или clear.');
  if (clearing) {
    if (body.clear !== true) throw httpError(400, 'clear может быть только true.');
    ch.concentrating = [];
    return ch;
  }
  const slug = body.power;
  if (typeof slug !== 'string' || !SLUG.test(slug)) throw httpError(400, 'Укажите силу (power).');
  if (typeof body.on !== 'boolean') throw httpError(400, 'on — это true (начать) или false (прекратить).');
  const now = concentrationOf(ch);
  if (!body.on) {
    ch.concentrating = now.filter((x) => x !== slug);
    return ch;
  }
  if (!Array.isArray(ch.powers) || !ch.powers.includes(slug)) throw httpError(404, 'У персонажа нет такой силы.');
  const info = powerInfoFor(ch, slug);
  if (!info || info.concentration !== true) throw httpError(409, 'Эта сила не требует концентрации (по каталогу).');
  if (!now.includes(slug)) {
    const limit = concLimit(ch);
    if (now.length >= limit) throw httpError(409, `Можно концентрироваться не больше чем на ${limit} сил (по rank). Сначала прекратите одну из них.`);
    now.push(slug);
  }
  ch.concentrating = now;
  return ch;
};

function trackNumber(v, min, max) {
  let n;
  if (typeof v === 'number') n = v;
  else if (typeof v === 'string' && /^-?\d{1,3}$/.test(v.trim())) n = Number(v.trim());
  else return NaN;
  return Number.isInteger(n) && n >= min && n <= max ? n : NaN;
}
function changeTracker(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const stat = body.stat;
  if (typeof stat !== 'string' || !Object.hasOwn(TRACKS, stat)) throw httpError(400, 'Неизвестный счётчик: нужен health, focus или karma.');
  const ops = ['delta', 'set', 'max'].filter((k) => Object.hasOwn(body, k));
  if (ops.length !== 1) throw httpError(400, 'Укажите ровно одно из трёх: delta, set, max.');
  const t = TRACKS[stat], name = TRACK_NAMES[stat];
  const healthBefore = trackCur(ch, 'health');
  const snap = snapTracks(ch);
  const cur = trackCur(ch, stat);
  const max = trackMax(ch, stat);
  const cap = CAPPED[stat] && max !== null ? max : MAX_TRACK;
  const empty = (v) => v === null || (typeof v === 'string' && v.trim() === '');
  const op = ops[0];
  if (op === 'delta') {
    const d = trackNumber(body.delta, -MAX_TRACK, MAX_TRACK);
    if (Number.isNaN(d) || d === 0) throw httpError(400, `Изменение ${name} — целое число, не 0, не больше ${MAX_TRACK} по модулю.`);
    if (cur === null) throw httpError(409, `${name}: нечего менять, сначала впишите текущее значение.`);
    ch[t.cur] = Math.max(0, Math.min(cap, cur + d));
  } else if (op === 'set') {
    if (empty(body.set)) ch[t.cur] = null;
    else {
      const n = trackNumber(body.set, 0, MAX_TRACK);
      if (Number.isNaN(n)) throw httpError(400, `${name} — целое число от 0 до ${MAX_TRACK}.`);
      ch[t.cur] = Math.min(n, cap);
    }
  } else if (empty(body.max)) {
    ch[t.max] = null;
  } else {
    const n = trackNumber(body.max, 1, MAX_TRACK);
    if (Number.isNaN(n)) throw httpError(400, `Максимум ${name} — целое число от 1 до ${MAX_TRACK}.`);
    ch[t.max] = n;
    const saved = trackStored(ch, stat);
    if (CAPPED[stat] && saved !== null && saved > n) ch[t.cur] = n;
  }
  if (stat === 'karma') delete ch.karmaCurrent;
  if (stat === 'health') healthWentUp(ch, healthBefore);
  afterChange(room, ch);
  if (op !== 'max') noteTrackDiff(room, ch, snap, '(вручную)');
  return ch;
}

function makeRoll(room, body, internal = null) {
  const custom = body.custom === true;
  let ch = null;
  if (!(custom && (body.characterId === undefined || body.characterId === null || body.characterId === ''))) {
    ch = getChar(room, String(body.characterId));
    if (!ch) throw httpError(404, 'Персонаж не найден.');
  }
  if (custom) {
    if (body.attack === true) throw httpError(400, 'Custom-бросок не считает урон: это просто кубики.');
    if (body.power !== undefined && body.power !== null) throw httpError(400, 'Custom-бросок не связан с силой.');
  }
  const ability = custom ? null : String(body.ability);
  if (!custom && !rules.ABILITIES.includes(ability)) throw httpError(400, 'Неизвестная способность.');
  const extraMod = custom ? (internal && Number.isInteger(internal.gmMod) ? internal.gmMod : 0) : intIn(body.modifier, -30, 30, 0);
  const initiative = !custom && body.initiative === true;
  if (initiative && (ability !== 'vigilance' || body.attack === true || (body.power !== undefined && body.power !== null))) {
    throw httpError(400, 'Initiative бросается Vigilance, без атаки и без силы.');
  }

  let power = null;
  if (!custom && body.power !== undefined && body.power !== null) {
    const slug = body.power;
    if (typeof slug !== 'string' || !SLUG.test(slug) || !Array.isArray(ch.powers) || !ch.powers.includes(slug)) {
      throw httpError(400, 'У персонажа нет такой силы.');
    }
    if (effects.isDisabled(ch, slug)) throw httpError(409, `«${powerName(ch, slug)}» отключена: ${effects.relianceOf(ch, slug) === 'magic' ? 'Magic Item' : 'Tech'} Disabled.`);
    const info = powerInfoFor(ch, slug);
    if (!info || info.ability !== ability) throw httpError(400, 'Эта сила бросается другой способностью.');
    power = { slug, name: powerName(ch, slug) };
  }
  let fxm = null, abilityValue = 0;
  if (!custom && internal && internal.noFx) {
    fxm = { edge: 0, trouble: 0, notes: [], M: false, noTrouble: false, s: 1, f: 2, igDR: false, armed: [], dmgX: 1, warn: [] };
    abilityValue = statsOf(ch).abilities[ability].nc;
  } else if (!custom) {
    const stats = statsOf(ch);
    const fightRoll = !!room.combat && !initiative && !(internal && (internal.noFx || internal.tn !== undefined)) && !(body.attack === true || (power !== null && (powerInfoFor(ch, power.slug) || {}).attack === true));
    fxm = effects.rollMods(ch, lookFor(ch), concentrationOf(ch), {
      fight: fightRoll,
      ability, attack: body.attack === true || (power !== null && (powerInfoFor(ch, power.slug) || {}).attack === true), powerSlug: power ? power.slug : null, initiative,
      sitIds: Array.isArray(body.sit) ? body.sit.filter((x) => typeof x === 'string' && x.length <= 60).slice(0, 12) : [],
      foeRanks: internal && Array.isArray(internal.foeRanks) ? internal.foeRanks : undefined,
      targets: Array.isArray(body.foes) ? body.foes.length : Array.isArray(body.aims) ? body.aims.length : 1,
    });
    const attackLike = body.attack === true || (power !== null && (powerInfoFor(ch, power.slug) || {}).attack === true);
    abilityValue = attackLike || initiative || fightRoll ? stats.abilities[ability].score : stats.abilities[ability].nc;
    if (fightRoll) fxm.notes.push({ k: 'note', text: 'Идёт бой: non-combat не работает. Бросок по Ability score, без урона.' });
  }
  let nextUsed = null;
  if (ch && !custom && fxm && !(internal && internal.noFx) && ch.nextMod && (ch.nextMod.edge || ch.nextMod.trouble)) {
    nextUsed = { edge: ch.nextMod.edge || 0, trouble: ch.nextMod.trouble || 0 };
    if (nextUsed.edge) { fxm.edge += nextUsed.edge; fxm.notes.push({ k: 'edge', n: nextUsed.edge, text: 'Нарратор: Edge на эту проверку' }); }
    if (nextUsed.trouble) { fxm.trouble += nextUsed.trouble; fxm.notes.push({ k: 'trouble', n: nextUsed.trouble, text: 'Нарратор: Trouble на эту проверку' }); }
  }
  const edgeFx = fxm ? fxm.edge : 0, troubleFx = fxm ? fxm.trouble : 0;
  const edge = Math.min(rules.MAX_STACK, intIn(body.edge, 0, rules.MAX_STACK, 0) + edgeFx);
  const trouble = Math.min(rules.MAX_STACK, intIn(body.trouble, 0, rules.MAX_STACK, 0) + troubleFx);
  const net = rules.netEdge(edge, trouble);

  let attack = null;
  if (body.attack === true) {
    if (!rules.ATTACK_ABILITIES.includes(ability)) throw httpError(400, 'Атаковать можно только Melee, Agility, Ego или Logic.');
    let bonus = 0;
    const sc = power && powerInfoFor(ch, power.slug).fx && powerInfoFor(ch, power.slug).fx.scale;
    if (sc && sc.per) {
      const spend = body.spend === undefined ? sc.min : body.spend;
      if (!Number.isInteger(spend) || spend < sc.min || spend > 5 * concLimitRank(ch)) throw httpError(400, `Эта сила тратит от ${sc.min} Focus (не больше 5 × rank).`);
      bonus = Math.floor(spend / sc.per);
    }
    attack = {
      mult: damageMultOf(ch, ability),
      dr: fxm && fxm.igDR ? 0 : Math.abs(intIn(body.dr, -50, 50, 0)),
    };
    if (fxm && fxm.igDR) attack.igDR = true;
    if (fxm && fxm.s !== 1) attack.s = fxm.s;
    if (fxm && fxm.f !== 2) attack.f = fxm.f;
    if (fxm && fxm.dmgX !== 1) attack.abFactor = fxm.dmgX;
    if (bonus) attack.bonus = bonus;
  }

  const pinfo = power ? powerInfoFor(ch, power.slug) : null;
  let pay = null, follow = null;
  if (body.followOf !== undefined) {
    const fs = body.followOf;
    const fi = typeof fs === 'string' && SLUG.test(fs) && Array.isArray(ch.powers) && ch.powers.includes(fs) ? powerInfoFor(ch, fs) : null;
    const f = fi && fi.stunt && fi.stunt.follow;
    if (!f) throw httpError(400, 'У персонажа нет станта, который разрешает такой бросок.');
    if (body.pay === true) throw httpError(400, 'Бросок станта не тратит Focus.');
    if (body.attack !== true || f.ab !== ability) throw httpError(400, `Бросок станта — атака ${cap1(f.ab)}.`);
    if (f.own ? !power || power.slug !== fs : power !== null && !(fi.stunt.for || []).includes(baseSlugOf(ch, power.slug))) throw httpError(400, 'Бросок не подходит к этому станту.');
    follow = { slug: fs, name: powerName(ch, fs) };
  } else if (body.pay === true) {
    const fx = (pinfo && pinfo.fx) || {};
    if (!pinfo || initiative) throw httpError(400, 'Focus тратится только броском силы.');
    if (fx.arm || fx.use || (fx.scale && fx.scale.heal) || !hasFocusCost(pinfo)) {
      throw httpError(400, 'У этой силы бросок и Focus не объединяются: бросок и трата Focus отдельными кнопками.');
    }
    const cost = powerCost(ch, pinfo, body.spend);
    const have = trackCur(ch, 'focus');
    if (cost.total > 0 && (have === null || cost.total > have)) throw httpError(409, `Не хватает Focus: осталось ${have === null ? '?' : have}, нужно ${cost.total}. Бросок не сделан, Focus не потрачен.`);
    if (reactionPower(pinfo)) reactionGuard(ch, body, power.name);
    concentrationPlan(ch, power.slug, pinfo, body, power.name);
    pay = { total: cost.total, extra: cost.extra };
  }
  const rollReacts = !follow && !pay && !!pinfo && ((reactionPower(pinfo) && !hasFocusCost(pinfo)) || stuntUsesReaction(pinfo));
  if (rollReacts) reactionGuard(ch, body, power.name);
  let payOut = null;
  if (pay) payOut = usePower(room, ch.id, { power: power.slug, ...(body.spend !== undefined ? { spend: body.spend } : {}), ...(body.forceReaction === true ? { forceReaction: true } : {}), ...(typeof body.drop === 'string' ? { drop: body.drop } : {}) });
  if (rollReacts) spendReaction(ch);
  if (internal) internal.payOut = payOut;

  const { dice, total } = rules.rollAbility(crypto.randomInt, abilityValue, extraMod);
  room.seq = (room.seq || 0) + 1;
  const entry = {
    id: room.seq,
    t: new Date().toISOString(),
    player: visibleText(body.player, 30) || 'Игрок',
    characterId: ch ? ch.id : null,
    characterName: ch ? ch.name : null,
    ability,
    custom,
    power,
    dice,
    abilityMod: abilityValue,
    extraMod,
    total,
    edge,
    trouble,
    net,
    edgeLeft: 0,
    changes: [],
    rev: 0,
    attack,
    initiative,
    edgeFx, troubleFx,
    fx: fxm ? fxm.notes.slice(0, 14).map((n) => ({ k: n.k, n: n.n, text: visibleText(n.text, 140) })) : [],
    warn: fxm ? fxm.warn.slice(0, 4) : [],
    outcome: null,
  };
  if (typeof body.cn === 'string' && /^[a-z0-9]{6,16}$/.test(body.cn)) entry.cn = body.cn;
  if (nextUsed) { delete ch.nextMod; entry.gmMod = nextUsed; }
  if (entry.attack && pinfo && pinfo.fx && Array.isArray(pinfo.fx.on)) entry.on = pinfo.fx.on;
  if (pay) entry.paid = { focus: pay.total, extra: pay.extra };
  if (follow) entry.follow = follow;
  if (fxm && fxm.M) {
    entry.dice = entry.dice.map((d) => (d.marvel ? { value: 1, marvel: true, counts: rules.FACES, fantastic: true } : d));
    entry.total = rules.totalOf(entry.dice, abilityValue, extraMod);
    entry.forcedM = true;
  }
  if (net.kind === 'trouble' && fxm && (fxm.noTrouble || fxm.M)) {
    entry.troubleIgnored = true;
  } else if (net.kind === 'trouble') {
    const r = rules.applyTrouble(crypto.randomInt, entry.dice, net.count);
    entry.dice = r.dice;
    entry.changes = r.changes;
    entry.troubleIgnored = r.ignored;
    entry.total = rules.totalOf(entry.dice, abilityValue, extraMod);
  } else if (net.kind === 'edge') {
    entry.edgeLeft = net.count;
  }
  if (internal && internal.tn) {
    const m = entry.dice.find((d) => d.marvel);
    entry.check = { tn: internal.tn, label: visibleText(internal.label, 80), success: entry.total >= internal.tn, fantastic: m.fantastic === true };
    if (internal.yes) { entry.check.yes = internal.yes; entry.check.no = internal.no; }
  }
  if (fxm && fxm.armed.length) {
    ch.armed = (Array.isArray(ch.armed) ? ch.armed : []).filter((a) => !fxm.armed.includes(a.slug));
  }
  refreshOutcome(entry);
  if (initiative && ch) { ch.iniEntry = entry.id; combatJoin(room, ch, entry); }
  room.log.push(entry);
  if (room.log.length > MAX_LOG) room.log.splice(0, room.log.length - MAX_LOG);
  return entry;
}

function refreshOutcome(entry) {
  if (!entry.attack) return;
  entry.outcome = {
    ...rules.attackOutcome({ dice: entry.dice, abilityValue: entry.abilityMod, ...entry.attack }),
    pending: entry.edgeLeft > 0,
  };
  if (Array.isArray(entry.strikes) && entry.attack) {
    for (const st of entry.strikes) {
      const o = rules.attackOutcome({ dice: entry.dice, abilityValue: entry.abilityMod, ...entry.attack, dr: st.dr });
      st.damage = o.damage; st.reduction = o.reduction; st.effMult = o.effMult; st.blocked = o.blocked; st.base = o.base;
      st.hit = Number.isFinite(st.def) ? (entry.total >= st.def || rules.isUltimate(entry.dice)) : null;
    }
    if (entry.together === true && entry.strikes.every((x) => x.hit !== null)) {
      const all = entry.strikes.every((x) => x.hit);
      for (const st of entry.strikes) { st.failed = !all; if (!all) st.damage = 0; }
    }
  }
  if (Array.isArray(entry.aims) && entry.attack) {
    const nat = (a) => entry.total >= a.def || rules.isUltimate(entry.dice);
    const all = entry.aims.every(nat);
    for (const a of entry.aims) {
      const o = rules.attackOutcome({ dice: entry.dice, abilityValue: entry.abilityMod, ...entry.attack, dr: a.dr });
      a.damage = o.damage; a.reduction = o.reduction; a.effMult = o.effMult; a.blocked = o.blocked; a.base = o.base;
      a.hit = typeof a.manual === 'boolean' ? a.manual : (entry.together === true ? all : nat(a));
      a.dealt = a.hit ? a.damage : 0;
    }
  }
  if (entry.aim) {
    const a = entry.aim;
    const real = rules.totalOf(entry.dice, entry.abilityMod, entry.extraMod);
    if (a.manual === true && real < a.def) { entry.total = a.def; a.was = real; } else { entry.total = real; delete a.was; }
    a.hit = typeof a.manual === 'boolean' ? a.manual : entry.total >= a.def || rules.isUltimate(entry.dice);
    a.dealt = a.hit ? entry.outcome.damage : 0;
  }
}
function aimRulesOf(ch, power, ability) {
  const pi = power ? powerInfoFor(ch, power.slug) : null;
  const vs = pi && rules.ABILITIES.includes(pi.vs) ? pi.vs : ability;
  const pool = pi && pi.dmg === 'focus' ? 'focus' : 'health';
  const drKind = pool === 'focus' && pi.drFrom !== 'health' ? 'focus' : 'health';
  return { vs, pool, drKind };
}

function resolveEdge(room, id, body) {
  const entry = room.log.find((e) => e.id === id);
  if (!entry) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
  if (!(entry.edgeLeft > 0)) throw httpError(409, 'У этого броска нет ожидающего Edge: его не было, он уже применён или пропущен.');
  if (body.skip === true) {
    entry.edgeLeft = 0;
  } else {
    let r;
    try {
      r = rules.applyEdge(crypto.randomInt, entry.dice, body.indices, entry.edgeLeft);
    } catch (e) {
      throw httpError(400, e.message);
    }
    entry.dice = r.dice;
    entry.changes = [...(entry.changes || []), ...r.changes];
    entry.total = rules.totalOf(entry.dice, entry.abilityMod, entry.extraMod);
    entry.edgeLeft -= body.indices.length;
  }
  refreshOutcome(entry);
  entry.rev += 1;
  return entry;
}

function applyStunt(room, id, body) {
  const entry = room.log.find((e) => e.id === id);
  if (!entry) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
  const ch = entry.characterId ? getChar(room, entry.characterId) : null;
  if (!ch) throw httpError(400, 'Стант применяется к броску персонажа.');
  const slug = body.slug;
  if (typeof slug !== 'string' || !SLUG.test(slug) || !Array.isArray(ch.powers) || !ch.powers.includes(slug)) throw httpError(400, 'У персонажа нет такого станта.');
  const info = powerInfoFor(ch, slug);
  const st = info && info.stunt;
  if (!st) throw httpError(400, 'Это не стант.');
  if (st.kind !== 'fantastic') throw httpError(400, 'Этот стант не добавляется к Fantastic: он меняет, как используется сила, или действует всегда. Прочтите его текст на карточке.');
  const name = powerName(ch, slug);
  if (entry.stunt) throw httpError(409, `На этом броске уже применён стант «${entry.stunt.name}». На Fantastic success действует один особый эффект: обычный или один стант.`);
  if (!entry.dice.some((d) => d.fantastic)) throw httpError(409, 'Стант применяется при Fantastic success: на этом броске нет M.');
  if (entry.edgeLeft > 0) throw httpError(409, 'Сначала выберите кубики для Edge: M ещё может измениться.');
  const base = entry.power ? baseSlugOf(ch, entry.power.slug) : null;
  const fits = st.plain ? !entry.power && entry.ability === 'melee' && !!entry.attack : base !== null && st.for.includes(base);
  if (!fits) throw httpError(400, st.plain ? 'Этот стант — к обычной Melee-атаке без силы.' : 'Этот стант относится к другой силе.');
  const reacts = st.uses && st.uses.includes('reaction');
  if (reacts) reactionGuard(ch, body, name);
  entry.stunt = { slug, name: visibleText(name, 60) };
  const msgs = [`Стант ${name}: применён вместо обычного эффекта Fantastic.`];
  if (reacts) { spendReaction(ch); msgs.push(`${name}: реакция потрачена.`); }
  entry.rev += 1;
  return { ch, entry, msgs };
}

function setReaction(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const given = ['spent', 'delta', 'max'].filter((k) => Object.hasOwn(body, k));
  if (given.length !== 1) throw httpError(400, 'Укажите одно из: spent, delta, max.');
  if (given[0] === 'spent') {
    if (typeof body.spent !== 'boolean') throw httpError(400, 'spent — true или false.');
    ch.reactionsUsed = body.spent ? Math.max(reactionsMax(ch), 1) : 0;
  } else if (given[0] === 'delta') {
    if (body.delta !== 1 && body.delta !== -1) throw httpError(400, 'delta — 1 или -1.');
    ch.reactionsUsed = Math.max(0, Math.min(reactionsMax(ch), reactionsUsedOf(ch) + body.delta));
  } else {
    if (body.max !== null && !(Number.isInteger(body.max) && body.max >= 1 && body.max <= MAX_REACTIONS)) throw httpError(400, `max — целое от 1 до ${MAX_REACTIONS} или null.`);
    if (body.max === null) delete ch.reactionMax; else ch.reactionMax = body.max;
    ch.reactionsUsed = Math.min(reactionsUsedOf(ch), reactionsMax(ch));
  }
  delete ch.reaction;
  return { ch, msgs: [] };
}

const MAX_EFFECTS = 20;
const newId = () => crypto.randomBytes(5).toString('hex');
const condDef = (id) => effects.CONDITIONS[id];

function addNote(room, ch, text) {
  room.seq = (room.seq || 0) + 1;
  const entry = { id: room.seq, t: new Date().toISOString(), note: visibleText(text, 300), characterId: ch ? ch.id : null, characterName: ch ? ch.name : null, dice: [], rev: 0 };
  room.log.push(entry);
  if (room.log.length > MAX_LOG) room.log.splice(0, room.log.length - MAX_LOG);
  broadcastEntry(room, 'roll', entry);
}

const TRACK_RU = { health: 'Health', focus: 'Focus', karma: 'Karma' };
function noteHeal(room, ch, stat, before, after, why = '') {
  if (!ch || !Number.isFinite(before) || !Number.isFinite(after) || after <= before) return false;
  addNote(room, ch, `${ch.name}: восстанавливает ${after - before} ${TRACK_RU[stat]} (${before} → ${after})${why ? ' ' + why : ''}`);
  return true;
}
function noteKarma(room, ch, before, after, why = '') {
  if (!ch || !Number.isFinite(before) || !Number.isFinite(after) || after === before) return false;
  addNote(room, ch, after > before
    ? `${ch.name}: получает Karma +${after - before} (${before} → ${after})${why ? ' ' + why : ''}`
    : `${ch.name}: тратит Karma −${before - after} (${before} → ${after})${why ? ' ' + why : ''}`);
  return true;
}
const snapTracks = (ch) => ({ health: trackCur(ch, 'health'), focus: trackCur(ch, 'focus'), karma: trackCur(ch, 'karma') });
function noteTrackDiff(room, ch, before, why = '') {
  const now = snapTracks(ch), heals = [];
  for (const stat of ['health', 'focus']) if (Number.isFinite(before[stat]) && Number.isFinite(now[stat]) && now[stat] > before[stat]) heals.push(`${now[stat] - before[stat]} ${TRACK_RU[stat]} (${before[stat]} → ${now[stat]})`);
  const kd = Number.isFinite(before.karma) && Number.isFinite(now.karma) ? now.karma - before.karma : 0;
  const parts = [];
  if (heals.length) parts.push(`восстанавливает ${heals.join(', ')}`);
  if (kd) parts.push(kd > 0 ? `получает Karma +${kd} (${before.karma} → ${now.karma})` : `тратит Karma −${-kd} (${before.karma} → ${now.karma})`);
  if (parts.length) addNote(room, ch, `${ch.name}: ${parts.join('; ')}${why ? ' ' + why : ''}`);
}

function takeHit(room, id, body, why = '') {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const stat = body.stat === undefined ? 'health' : body.stat;
  if (stat !== 'health' && stat !== 'focus') throw httpError(400, 'Урон получают Health или Focus.');
  const ops = ['damage', 'heal'].filter((k) => Object.hasOwn(body, k));
  if (ops.length !== 1) throw httpError(400, 'Укажите одно из двух: damage или heal.');
  const n = trackNumber(body[ops[0]], 1, MAX_TRACK);
  if (Number.isNaN(n)) throw httpError(400, `Число — целое от 1 до ${MAX_TRACK}.`);
  const cur = trackCur(ch, stat);
  if (cur === null) throw httpError(409, `${TRACK_NAMES[stat]}: сначала впишите текущее значение (или максимум, если лист ещё не заполнен).`);
  const before = trackCur(ch, 'health');
  const max = trackMax(ch, stat);
  const cap = max !== null ? max : MAX_TRACK;
  const next = ops[0] === 'damage' ? Math.max(0, cur - n) : Math.min(cap, cur + n);
  ch[TRACKS[stat].cur] = next;
  if (stat === 'health') healthWentUp(ch, before);
  afterChange(room, ch);
  const label = TRACK_NAMES[stat];
  const text = ops[0] === 'damage'
    ? `${ch.name}: получает ${n} урона (${label})${why ? ' ' + why : ''}: ${cur} → ${next}` + (next === 0 && cur > 0 ? ' — 0' : '')
    : `${ch.name}: восстанавливает ${next - cur} (${label}): ${cur} → ${next}`;
  addNote(room, ch, text);
  return { ch, msgs: [text] };
}

function rollAnathema(room, id, body = {}) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  if (!Array.isArray(ch.traits) || !ch.traits.some((t) => typeof t === 'string' && /^anathema(-|$)/.test(t))) throw httpError(409, 'У персонажа нет черты Anathema.');
  let die, typed = false;
  if (body && body.die !== undefined) {
    die = body.die;
    if (!Number.isInteger(die) || die < 1 || die > 6) throw httpError(400, 'Marvel die: целое число от 1 до 6 (M считается за 6).');
    typed = true;
  } else die = crypto.randomInt(1, 7);
  return takeHit(room, id, { stat: 'health', damage: die * 3 }, `от Anathema (dMarvel ${typed ? die : die === 6 ? 'M=6' : die} × 3${typed ? ', введён игроком' : ', бросок сервера'}; Damage Reduction не действует)`);
}

function breakConcentration(ch) {
  const ids = new Set(effects.cleanConditions(ch.conditions).map((c) => c.id));
  const all = [...ids].some((id) => condDef(id).endsConc === 'all');
  const now = concentrationOf(ch);
  const keep = [], ended = [];
  for (const slug of now) {
    const fx = (powerInfoFor(ch, slug) || {}).fx || {};
    const needs = fx.needs || [];
    const dies = all || (ids.has('blinded') && needs.includes('sight')) || (ids.has('deafened') && needs.includes('hearing'));
    (dies ? ended : keep).push(slug);
  }
  if (ended.length) ch.concentrating = keep;
  return ended;
}
function purgeConcentrationEffects(room, caster, slugs) {
  if (!slugs.length) return;
  for (const c of Object.values(room.characters)) {
    const conds = effects.cleanConditions(c.conditions);
    if (conds.some((x) => x.hold && x.hold.by === caster.id && slugs.includes(x.hold.slug) && (powerInfoFor(caster, x.hold.slug) || {}).concentration === true)) {
      c.conditions = conds.filter((x) => !(x.hold && x.hold.by === caster.id && slugs.includes(x.hold.slug)));
    }
    if (!Array.isArray(c.effects)) continue;
    c.effects = c.effects.filter((e) => !(e && e.until === 'conc' && e.fromId === caster.id && slugs.includes(e.srcSlug)));
  }
}
function syncZero(ch) {
  let list = effects.cleanConditions(ch.conditions);
  const put = (id, on) => {
    const has = list.some((c) => c.id === id);
    if (on && !has) list.push({ id, auto: true });
    if (!on) list = list.filter((c) => !(c.id === id && c.auto));
  };
  put('unconscious', trackCur(ch, 'health') === 0);
  put('demoralized', trackCur(ch, 'focus') === 0);
  ch.conditions = list;
}
function afterChange(room, ch) {
  syncZero(ch);
  purgeConcentrationEffects(room, ch, breakConcentration(ch));
}
function healthWentUp(ch, before) {
  if (trackCur(ch, 'health') > before) ch.conditions = effects.cleanConditions(ch.conditions).filter((c) => c.id !== 'bleeding');
}
function addToTrack(ch, stat, amount) {
  const before = trackCur(ch, stat);
  const max = trackMax(ch, stat);
  const next = Math.min(max === null ? MAX_TRACK : max, (before === null ? 0 : before) + amount);
  ch[TRACKS[stat].cur] = Math.max(0, next);
  if (stat === 'health') healthWentUp(ch, before === null ? 0 : before);
  return trackCur(ch, stat) - (before === null ? 0 : before);
}

const changeConcentrationRaw = changeConcentration;
changeConcentration = function (room, id, body) {
  const ch = getChar(room, id);
  const before = ch ? concentrationOf(ch) : [];
  const out = changeConcentrationRaw(room, id, body);
  purgeConcentrationEffects(room, out, before.filter((s) => !concentrationOf(out).includes(s)));
  return out;
};

function setCondition(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const cid = body.condition;
  if (typeof cid !== 'string' || !Object.hasOwn(effects.CONDITIONS, cid)) throw httpError(400, 'Неизвестное состояние.');
  if (typeof body.on !== 'boolean') throw httpError(400, 'on — это true (наложить) или false (снять).');
  let list = effects.cleanConditions(ch.conditions);
  const msgs = [];
  if (!body.on) list = list.filter((c) => c.id !== cid);
  else {
    const old = list.find((c) => c.id === cid);
    const e = { id: cid };
    const hd = body.hold ? effects.cleanConditions([{ id: cid, hold: body.hold }])[0] : null;
    if (hd && hd.hold) e.hold = hd.hold;
    else if (old && old.hold) e.hold = old.hold;
    if (condDef(cid).counter) e.n = Number.isInteger(body.n) && body.n >= 1 && body.n <= 99 ? body.n : (old && old.n) || 1;
    list = list.filter((c) => c.id !== cid);
    list.push(e);
  }
  ch.conditions = list;
  const ended = breakConcentration(ch);
  purgeConcentrationEffects(room, ch, ended);
  if (ended.length) msgs.push(`${ch.name}: концентрация прервана (${ended.map((s) => powerName(ch, s)).join(', ')}).`);
  syncZero(ch);
  return { ch, msgs };
}

const reactionPower = (info) => !!info && Array.isArray(info.action) && info.action.length === 1 && info.action[0] === 'Reaction';
const hasFocusCost = (info) => !!info && ((Number.isInteger(info.focus) && info.focus > 0) || !!(info.fx && info.fx.scale));
const stuntUsesReaction = (info) => !!(info && info.stunt && Array.isArray(info.stunt.uses) && info.stunt.uses.includes('reaction'));
const MAX_REACTIONS = 9;
const EXTRA_REACTION_POWERS = ['always-ready', 'fast-hands'];
function reactionsAuto(ch) {
  const have = new Set(Array.isArray(ch.powers) ? ch.powers.filter((x) => typeof x === 'string') : []);
  const reflexes = Array.isArray(ch.traits) && ch.traits.some((t) => typeof t === 'string' && /^combat-reflexes(-|$)/.test(t)) ? 1 : 0;
  return 1 + reflexes + EXTRA_REACTION_POWERS.filter((p) => have.has(p)).length;
}
function reactionsMax(ch) {
  return Number.isInteger(ch.reactionMax) && ch.reactionMax >= 1 && ch.reactionMax <= MAX_REACTIONS ? ch.reactionMax : reactionsAuto(ch);
}
function reactionsUsedOf(ch) {
  const n = Number.isInteger(ch.reactionsUsed) ? ch.reactionsUsed : (ch.reaction === true ? 1 : 0);
  return Math.max(0, Math.min(n, reactionsMax(ch)));
}
const reactionsLeft = (ch) => reactionsMax(ch) - reactionsUsedOf(ch);
const reactionsOf = (ch) => ({ max: reactionsMax(ch), used: reactionsUsedOf(ch), auto: reactionsAuto(ch), manual: Number.isInteger(ch.reactionMax) });
function spendReaction(ch) {
  ch.reactionsUsed = Math.min(reactionsMax(ch), reactionsUsedOf(ch) + 1);
  delete ch.reaction;
}
function reactionGuard(ch, body, label) {
  if (reactionsLeft(ch) <= 0 && body.forceReaction !== true) {
    throw httpError(409, `${label}: реакция уже потрачена. Если она на самом деле есть (например, её вернули), подтвердите «применить всё равно».`);
  }
}
function baseSlugOf(ch, slug) {
  const info = powerInfoFor(ch, slug);
  if (!info) return null;
  for (const k of Object.keys(catalog.powers)) if (catalog.powers[k] === info) return k;
  return null;
}

function powerCost(ch, info, spend) {
  const sc = info.fx && info.fx.scale;
  const cap = 5 * concLimitRank(ch);
  let base = Number.isInteger(info.focus) ? info.focus : 0;
  if (sc && (sc.per || sc.heal || sc.free)) {
    const n = spend === undefined || spend === null ? sc.min : spend;
    if (!Number.isInteger(n) || n < sc.min || n > cap) throw httpError(400, `Эта сила тратит от ${sc.min} Focus, но не больше 5 × rank (${cap}).`);
    if (sc.unit && (n - sc.min) % sc.unit !== 0) throw httpError(400, `Эта сила тратит Focus по ${sc.unit}: ${sc.min}, ${sc.min + sc.unit}, ${sc.min + 2 * sc.unit}…`);
    base = n;
  } else if (base > cap) {
    throw httpError(409, `Нельзя тратить больше 5 × rank (${cap}) Focus за раз.`);
  }
  const ex = effects.cleanConditions(ch.conditions).find((c) => c.id === 'exhausted');
  const extra = base > 0 && ex ? 5 * ex.n : 0;
  return { base, extra, total: base + extra };
}

function usePower(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const slug = body.power;
  if (typeof slug !== 'string' || !SLUG.test(slug) || !Array.isArray(ch.powers) || !ch.powers.includes(slug)) throw httpError(404, 'У персонажа нет такой силы.');
  if (effects.isDisabled(ch, slug)) throw httpError(409, `«${powerName(ch, slug)}» отключена: ${effects.relianceOf(ch, slug) === 'magic' ? 'Magic Item' : 'Tech'} Disabled.`);
  const info = powerInfoFor(ch, slug);
  if (!info) throw httpError(404, 'Этой силы нет в каталоге.');
  const fx = info.fx || {};
  const name = powerName(ch, slug);
  ch.used = ch.used && typeof ch.used === 'object' ? ch.used : {};
  if (fx.arm && fx.arm.once === 'battle' && ch.used[slug]) throw httpError(409, `${name}: уже использовано в этом бою (кнопка «Бой окончен» сбрасывает).`);
  const cost = powerCost(ch, info, body.spend);
  const current = trackCur(ch, 'focus');
  if (cost.total > 0 && (current === null || cost.total > current)) throw httpError(409, `Не хватает Focus: осталось ${current === null ? '?' : current}, нужно ${cost.total}.`);
  const reacts = reactionPower(info);
  if (reacts) reactionGuard(ch, body, name);
  const conc = concentrationPlan(ch, slug, info, body, name);
  const targets = [];
  const wantsTargets = (fx.use && fx.use.to === 'allies') || (fx.scale && fx.scale.other);
  if (wantsTargets) {
    const ids = Array.isArray(body.targets) ? body.targets.filter((x) => typeof x === 'string').slice(0, 12) : [];
    for (const t of ids) { const c = getChar(room, t); if (c && !targets.includes(c)) targets.push(c); }
    if (!targets.length && fx.use && fx.use.to === 'allies') throw httpError(400, 'Выберите, на кого действует сила.');
  }
  const msgs = [];
  const touched = new Set([ch]);
  if (cost.total > 0) {
    ch.focus = current - cost.total;
    msgs.push(`${name}: −${cost.total} Focus${cost.extra ? ` (из них ${cost.extra} за Exhausted)` : ''}. Осталось ${ch.focus}.`);
  }
  if (reacts) { spendReaction(ch); msgs.push(`${name}: реакция потрачена.`); }
  if (conc) {
    if (conc.drop) { ch.concentrating = concentrationOf(ch).filter((x) => x !== conc.drop); purgeConcentrationEffects(room, ch, [conc.drop]); msgs.push(`Концентрация на «${powerName(ch, conc.drop)}» прекращена: место нужно для «${name}».`); }
    ch.concentrating = [...concentrationOf(ch).filter((x) => x !== slug), slug];
    msgs.push(`${name}: концентрация началась.`);
  }
  if (fx.arm) {
    ch.armed = (Array.isArray(ch.armed) ? ch.armed : []).filter((a) => a.slug !== slug);
    ch.armed.push({ slug });
    if (fx.arm.once === 'battle') ch.used[slug] = true;
    msgs.push(`${name}: готово к следующему броску (${fx.arm.l || 'эффект'}).`);
  }
  const u = fx.use;
  if (u) {
    if (u.cure) {
      const before = effects.cleanConditions(ch.conditions);
      ch.conditions = before.filter((c) => !u.cure.includes(c.id));
      const gone = before.filter((c) => u.cure.includes(c.id)).map((c) => effects.CONDITIONS[c.id].ru);
      if (gone.length) msgs.push(`${name}: снято — ${gone.join(', ')}.`); else msgs.push(`${name}: снимать было нечего.`);
    }
    if (u.heal && u.heal.focus) {
      const amount = u.heal.focus === 'vigilance' ? Math.max(0, abilityOf(ch, 'vigilance')) : u.heal.focus;
      const fb = trackCur(ch, 'focus');
      const got = addToTrack(ch, 'focus', amount);
      msgs.push(`${name}: +${got} Focus.`);
      noteHeal(room, ch, 'focus', fb, trackCur(ch, 'focus'), `(${name})`);
    }
    if (u.edge || u.inc) {
      const list = u.to === 'allies' ? targets : [ch];
      for (const t of list) {
        t.effects = (Array.isArray(t.effects) ? t.effects : []).filter((e) => !(e && e.fromId === ch.id && e.srcSlug === slug));
        const e = { id: newId(), src: visibleText(name, 40), srcSlug: slug, from: visibleText(ch.name, 30), fromId: ch.id, until: u.until || 'turn' };
        if (u.edge) e.edge = u.edge;
        if (u.inc) e.inc = u.inc;
        t.effects.push(e);
        if (t.effects.length > MAX_EFFECTS) t.effects.splice(0, t.effects.length - MAX_EFFECTS);
        touched.add(t);
      }
      msgs.push(`${name}: ${u.edge ? `edge на все проверки у ${list.map((c) => c.name).join(', ')}` : 'эффект наложен'} (${u.until === 'conc' ? 'пока длится концентрация' : 'пока игрок не снимет эффект'}).`);
    }
  }
  const sc = fx.scale;
  if (sc && sc.heal) {
    const who = sc.other && targets.length ? targets : [ch];
    for (const t of who) {
      for (const [stat, per] of Object.entries(sc.heal)) {
        const hb = trackCur(t, stat);
        const got = addToTrack(t, stat, per * cost.base);
        msgs.push(`${name}: ${t.name} +${got} ${stat === 'health' ? 'Health' : 'Focus'}.`);
        noteHeal(room, t, stat, hb, trackCur(t, stat), `(${name}${t !== ch ? ', от ' + ch.name : ''})`);
      }
      touched.add(t);
    }
  } else if (sc && sc.per) {
    msgs.push(`${name}: +${Math.floor(cost.base / sc.per)} к бонусу урона (бросьте силу с тем же числом Focus).`);
  } else if (sc && sc.free) {
    const steps = sc.unit ? Math.floor(cost.base / sc.unit) : 0;
    msgs.push(`${name}: потрачено ${cost.base} Focus${sc.each && steps ? `: ${steps} × (${sc.each})` : ''}.`);
  }
  for (const t of touched) afterChange(room, t);
  return { ch, touched: [...touched], msgs };
}

function concentrationPlan(ch, slug, info, body, name) {
  if (!info || info.concentration !== true) return null;
  const now = concentrationOf(ch);
  if (now.includes(slug)) return null;
  const limit = concLimit(ch);
  if (now.length < limit) return { drop: null };
  if (typeof body.drop === 'string' && now.includes(body.drop)) return { drop: body.drop };
  throw httpError(409, `${name}: все места концентрации заняты (${now.length} из ${limit}). Выберите, какую концентрацию прекратить.`,
    { needDrop: now.map((s) => ({ slug: s, name: powerName(ch, s) })), forPower: slug });
}

function removeEffect(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  if (body.all === true) ch.effects = [];
  else if (typeof body.effectId === 'string') ch.effects = (Array.isArray(ch.effects) ? ch.effects : []).filter((e) => e && e.id !== body.effectId);
  else if (typeof body.armedSlug === 'string') ch.armed = (Array.isArray(ch.armed) ? ch.armed : []).filter((a) => a && a.slug !== body.armedSlug);
  else throw httpError(400, 'Укажите effectId, armedSlug или all.');
  return ch;
}

function conditionCheck(room, ch, cid) {
  const def = condDef(cid);
  if (!def || !def.check) throw httpError(400, 'У этого состояния нет проверки.');
  const entry = makeRoll(room, { characterId: ch.id, ability: def.check.ab, player: 'Состояние' }, { tn: def.check.tn, label: `${def.ru}: ${cap1(def.check.ab)} vs TN ${def.check.tn}` });
  broadcastEntry(room, 'roll', entry);
  return entry;
}
const cap1 = (s) => s.charAt(0).toUpperCase() + s.slice(1);

function holdFor(entry, attacker) {
  const pi = entry.power && entry.power.slug ? powerInfoFor(attacker, entry.power.slug) : null;
  const h = pi && pi.fx && pi.fx.hold;
  if (!h) return null;
  const cap = h.step ? Math.floor((h.max - h.tn) / h.step) : 0;
  const boost = Math.min(cap, entry.holdBoost ? entry.holdBoost.n : 0);
  return { tn: h.tn + (h.step || 0) * boost, base: h.tn, ...(h.step ? { step: h.step, max: h.max } : {}), boost, src: visibleText(entry.power.name || '', 60), slug: entry.power.slug, by: attacker.id, byName: visibleText(attacker.name, 60), entry: entry.id };
}
function escapeFree(room, ch, ctx) {
  const hold = ctx.hold || null;
  const list = effects.cleanConditions(ch.conditions);
  const next = list.filter((c) => !(c.id === 'grabbed' || c.id === 'pinned' || (c.id === 'paralyzed' && c.hold && hold && c.hold.slug === hold.slug && c.hold.by === hold.by)));
  if (next.length === list.length) return [];
  ch.conditions = next;
  const msgs = [`${ch.name}: вырвался${hold && hold.src ? ` (${hold.src}${hold.byName ? ', ' + hold.byName : ''})` : ''}.`];
  const holder = hold && hold.by ? getChar(room, hold.by) : ctx.holderCh || null;
  if (holder) {
    const stillHeld = hold ? Object.values(room.characters).some((c) => c !== ch && effects.cleanConditions(c.conditions).some((x) => x.hold && x.hold.by === holder.id && x.hold.slug === hold.slug)) : false;
    if (!stillHeld && effects.cleanConditions(holder.conditions).some((c) => c.id === 'grabbing')) {
      holder.conditions = effects.cleanConditions(holder.conditions).filter((c) => c.id !== 'grabbing');
      msgs.push(`${holder.name}: Grabbing снято, цель вырвалась.`);
    }
    if (hold && hold.slug && !stillHeld && concentrationOf(holder).includes(hold.slug)) {
      holder.concentrating = concentrationOf(holder).filter((x) => x !== hold.slug);
      purgeConcentrationEffects(room, holder, [hold.slug]);
      msgs.push(`${holder.name}: концентрация на «${hold.src}» прервана, цель вырвалась.`);
    }
  }
  syncZero(ch);
  addNote(room, ch, msgs.join(' '));
  return msgs;
}
function entryTargets(room, entry) {
  const ofItem = (id) => { const it = room.combat && room.combat.items.find((x) => x.id === id); return it && it.charId ? getChar(room, it.charId) : null; };
  if (Array.isArray(entry.strikes)) return entry.strikes.map((st) => ({ ch: ofItem(st.item), name: st.name, pool: st.pool, damage: st.damage, hit: st.hit }));
  if (Array.isArray(entry.aims)) return entry.aims.map((a) => ({ ch: getChar(room, a.id), name: a.name, pool: a.pool, damage: a.dealt || 0, hit: a.hit }));
  if (entry.aimDr) return [{ ch: ofItem(entry.aimDr.item), name: entry.at || '', pool: entry.aimDr.pool, damage: entry.outcome ? entry.outcome.damage : 0, hit: null }];
  if (entry.aim) { const c = getChar(room, entry.aim.id); return [{ ch: c, name: c ? c.name : '', pool: entry.aim.pool, damage: entry.aim.dealt || 0, hit: entry.aim.hit }]; }
  return [];
}
function applyAfter(room, v, entry, body) {
  if (!entry.attack || !entry.outcome) throw httpError(409, 'Это не атака.');
  if (entry.edgeLeft > 0) throw httpError(409, 'Сначала примите решение по Edge: результат ещё не окончателен.');
  const gm = isGm(room, v);
  const attacker = entry.characterId ? getChar(room, entry.characterId) : null;
  const i = Number.isInteger(body.i) ? body.i : 0;
  const t = entryTargets(room, entry)[i] || null;
  const what = body.what;
  entry.applied = Array.isArray(entry.applied) ? entry.applied : [];
  const who = `${entry.characterName || entry.player || 'атака'}${entry.power ? ': ' + entry.power.name : ''}`;
  let key;
  if (what === 'dmg') {
    if (!gm) throw httpError(403, 'Урон по цели с листа записывает нарратор.');
    if (!t || !t.ch) throw httpError(409, 'У цели нет листа: впишите урон на её счётчике вручную.');
    key = `${i}:dmg`;
    if (entry.applied.includes(key)) throw httpError(409, 'Этот урон уже нанесён.');
    if (t.hit === false) throw httpError(409, 'Эта атака промахнулась по цели (Result ниже Defense). Если нарратор решил иначе, впишите урон вручную.');
    if (!(t.damage > 0)) throw httpError(409, 'Урона нет: он поглощён Damage Reduction.');
    takeHit(room, t.ch.id, { stat: t.pool === 'focus' ? 'focus' : 'health', damage: t.damage }, `(${who})`);
  } else if (what === 'on') {
    const e = Array.isArray(entry.on) && Number.isInteger(body.k) ? entry.on[body.k] : null;
    if (!e) throw httpError(404, 'У этой атаки нет такого эффекта.');
    if (e.w === 'fant' && !entry.dice.some((d) => d.fantastic)) throw httpError(409, 'Этот эффект даёт только Fantastic, а здесь его нет.');
    if (e.w === 'succ' && entry.dice.some((d) => d.fantastic)) throw httpError(409, 'Этот эффект — для обычного успеха: при Fantastic действует другой.');
    key = `${i}:on${body.k}`;
    if (entry.applied.includes(key)) throw httpError(409, 'Этот эффект уже применён.');
    const label = e.cond ? condDef(e.cond).ru : '';
    if (e.to === 'target') {
      if (!gm) throw httpError(403, 'Эффекты на цели накладывает нарратор.');
      if (!t || !t.ch) throw httpError(409, 'У цели нет листа: отметьте состояние вручную.');
      if (t.hit === false) throw httpError(409, 'Эта атака промахнулась по цели (Result ниже Defense).');
      const hd = ['grabbed', 'pinned', 'paralyzed'].includes(e.cond) && attacker ? holdFor(entry, attacker) : null;
      setCondition(room, t.ch.id, { condition: e.cond, on: true, ...(hd ? { hold: hd } : {}) });
      addNote(room, t.ch, `${t.ch.name}: ${label}${e.l ? ' (' + e.l + ')' : ''}${hd ? `, вырваться: Melee TN ${hd.tn}` : ''} — ${who}`);
    } else {
      if (!attacker) throw httpError(409, 'Не знаю, кто бросал.');
      if (!(gm || ownsHero(room, v, attacker))) throw httpError(403, 'Свои эффекты применяет игрок этого персонажа или нарратор.');
      if (e.cond) {
        setCondition(room, attacker.id, { condition: e.cond, on: true });
        addNote(room, attacker, `${attacker.name}: ${label}${e.l ? ' (' + e.l + ')' : ''} — ${who}`);
      } else {
        const dmg = t ? t.damage : (entry.outcome ? entry.outcome.damage : 0);
        const amount = Math.floor(dmg * (e.drain === 'half' ? 0.5 : 1));
        if (!(amount > 0)) throw httpError(409, 'Урона нет, лечить нечем.');
        const before = trackCur(attacker, e.stat);
        if (before === null) throw httpError(409, `${TRACK_NAMES[e.stat]}: сначала впишите текущее значение.`);
        addToTrack(attacker, e.stat, amount);
        afterChange(room, attacker);
        noteHeal(room, attacker, e.stat, before, trackCur(attacker, e.stat), `(${who}: ${e.drain === 'half' ? 'половина' : 'весь'} урон)`);
      }
    }
  } else throw httpError(400, 'what — dmg или on.');
  entry.applied.push(key);
  entry.rev += 1;
  return entry;
}

const TROUBLE_REACTIONS = ['spider-dodge', 'slow-motion-dodge', 'shield-deflection', 'shrinking-dodge'];
const ANY_ATTACK_REACTIONS = ['shrinking-dodge'];
function defendTrouble(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const slug = typeof body.power === 'string' ? body.power : '';
  const base = (ch.powers || []).includes(slug) ? baseSlugOf(ch, slug) : null;
  if (!base || !TROUBLE_REACTIONS.includes(base)) throw httpError(400, 'Эта сила не даёт trouble атаке.');
  const entry = room.log.find((e) => e.id === body.entryId);
  if (!entry || entry.vis !== 'hero' || !Array.isArray(entry.dice) || !entry.dice.length) throw httpError(404, 'Бросок не найден.');
  if (entry.window !== true) throw httpError(409, 'Нарратор закрыл окно: реакция «до броска» уже не успевает.');
  if (!(entry.targets || []).includes(ch.id)) throw httpError(409, 'Этот бросок не против вашего персонажа.');
  const av = (Array.isArray(entry.aims) && entry.aims.find((a) => a.id === ch.id)) || entry.aim;
  if (av && av.vs !== 'agility' && !ANY_ATTACK_REACTIONS.includes(base)) throw httpError(409, `Эта реакция отвечает на атаку по Agility defense, а этот бросок бьёт по ${cap1(av.vs)}.`);
  entry.defBy = Array.isArray(entry.defBy) ? entry.defBy : [];
  const key = `${ch.id}:${base}`;
  if (entry.defBy.includes(key)) throw httpError(409, 'Эта реакция уже применена к этому броску.');
  const used = usePower(room, ch.id, { power: slug, ...(body.forceReaction === true ? { forceReaction: true } : {}) });
  entry.defBy.push(key);
  entry.defNames = [...(entry.defNames || []), `${visibleText(ch.name, 40)}: ${visibleText(powerName(ch, slug) || base, 60)}`];
  const r = rules.applyTrouble(crypto.randomInt, entry.dice, 1);
  if (r.ignored) entry.karmaTroubleIgnored = true;
  else {
    entry.dice = r.dice; entry.changes = [...(entry.changes || []), ...r.changes];
    entry.total = rules.totalOf(entry.dice, entry.abilityMod, entry.extraMod);
  }
  refreshOutcome(entry);
  entry.rev += 1;
  return { ch: used.ch || ch, touched: used.touched, entry, msgs: [...(used.msgs || []), `${ch.name}: Trouble атакующему отправлен. Результат знает только нарратор.`] };
}

function spendKarma(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const have = trackCur(ch, 'karma');
  if (!(have >= 1)) throw httpError(409, 'У персонажа нет Karma.');
  const kind = body.kind;
  const msgs = [];
  if (kind === 'recover') {
    const stat = body.stat;
    if (stat !== 'health' && stat !== 'focus') throw httpError(400, 'stat — health или focus.');
    const ability = stat === 'health' ? 'resilience' : 'vigilance';
    const entry = makeRoll(room, { characterId: ch.id, ability, player: 'Karma' }, { tn: 10, label: `Recovery (${stat === 'health' ? 'Health' : 'Focus'}): ${cap1(ability)} vs TN 10`, noFx: true });
    ch[TRACKS.karma.cur] = have - 1;
    noteKarma(room, ch, have, have - 1, `на Recovery (${stat === 'health' ? 'Health' : 'Focus'})`);
    const marvel = entry.dice.find((d) => d.marvel);
    let gain = 0;
    const rb = trackCur(ch, stat);
    if (entry.check.success) {
      gain = marvel.counts * concLimitRank(ch) * (marvel.fantastic ? 2 : 1);
      gain = addToTrack(ch, stat, gain);
    }
    noteHeal(room, ch, stat, rb, trackCur(ch, stat), '(Recovery за Karma)');
    entry.check.recovered = gain; entry.check.stat = stat;
    msgs.push(entry.check.success ? `${ch.name}: Karma −1, +${gain} ${stat === 'health' ? 'Health' : 'Focus'} (Marvel die ${marvel.counts} × rank ${concLimitRank(ch)}${marvel.fantastic ? ' × 2' : ''}).` : `${ch.name}: Karma −1, проверка не прошла.`);
    afterChange(room, ch);
    broadcastEntry(room, 'roll', entry);
    return { ch, entry: null, msgs };
  }
  if (kind !== 'edge' && kind !== 'trouble') throw httpError(400, 'kind — edge, trouble или recover.');
  const entry = room.log.find((e) => e.id === body.entryId);
  if (!entry || !Array.isArray(entry.dice) || !entry.dice.length || entry.note) throw httpError(404, 'Бросок не найден.');
  if (entry.vis === 'hidden' || entry.vis === 'whisper') throw httpError(404, 'Бросок не найден.');
  const blind = entry.vis === 'hero';
  if (entry.karmaLocked === true) throw httpError(409, 'Бросок уже раскрыт нарратором: Karma на нём недоступна.');
  if (blind) {
    if (kind !== 'trouble') throw httpError(409, 'На такой бросок можно потратить только Karma-Trouble.');
    if (entry.window !== true) throw httpError(409, 'Нарратор закрыл окно Karma для этого броска.');
    if (!(entry.targets || []).includes(ch.id)) throw httpError(409, 'Этот бросок не против вашего персонажа.');
  }
  entry.karmaBy = Array.isArray(entry.karmaBy) ? entry.karmaBy : [];
  if (entry.karmaBy.includes(ch.id)) throw httpError(409, 'На одну проверку нельзя потратить больше 1 Karma одним персонажем.');
  if (kind === 'edge') {
    if (entry.characterId !== ch.id || entry.custom) throw httpError(409, 'Karma-Edge работает на собственной проверке персонажа.');
    ch[TRACKS.karma.cur] = have - 1;
    noteKarma(room, ch, have, have - 1, 'на Edge своей проверки');
    entry.karmaBy.push(ch.id);
    entry.edgeLeft = (entry.edgeLeft || 0) + 1;
    msgs.push(`${ch.name}: Karma −1, Edge на этой проверке: перебросьте один кубик.`);
  } else if (kind === 'trouble') {
    if (entry.characterId === ch.id) throw httpError(409, 'Karma-Trouble даётся чужой проверке, а не своей.');
    ch[TRACKS.karma.cur] = have - 1;
    noteKarma(room, ch, have, have - 1, blind ? 'на Trouble (бросок нарратора)' : `на Trouble чужой проверке (${visibleText(entry.characterName || entry.player || '', 40)})`);
    entry.karmaBy.push(ch.id);
    const r = rules.applyTrouble(crypto.randomInt, entry.dice, 1);
    if (r.ignored) { entry.karmaTroubleIgnored = true; if (!blind) msgs.push(`${ch.name}: Karma −1; на 6 M 6 Trouble не действует.`); }
    else {
      entry.dice = r.dice; entry.changes = [...(entry.changes || []), ...r.changes];
      entry.total = rules.totalOf(entry.dice, entry.abilityMod, entry.extraMod);
      if (!blind) msgs.push(`${ch.name}: Karma −1, лучший кубик чужой проверки перебросили.`);
    }
    if (blind) msgs.push(`${ch.name}: Karma −1, Trouble отправлен. Результат знает только нарратор.`);
    entry.karmaTrouble = visibleText(ch.name, 30);
  } else throw httpError(400, 'kind — edge, trouble или recover.');
  refreshOutcome(entry);
  entry.rev += 1;
  return { ch, entry, msgs };
}

const HEX6 = /^#[0-9a-fA-F]{6}$/;
function validTheme(t) {
  if (!(t && typeof t === 'object' && typeof t.main === 'string' && typeof t.acc === 'string' && HEX6.test(t.main) && HEX6.test(t.acc))) return null;
  const out = { main: t.main.toLowerCase(), acc: t.acc.toLowerCase() };
  if (typeof t.pan === 'string' && HEX6.test(t.pan)) out.pan = t.pan.toLowerCase();
  return out;
}
function setTheme(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  if (body.reset === true) { delete ch.theme; return ch; }
  const t = validTheme(body);
  if (!t) throw httpError(400, 'Нужны два цвета вида #rrggbb: main и acc.');
  ch.theme = t;
  return ch;
}

function setSuit(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const s = cleanSuit(ch);
  if (!s) throw httpError(409, 'Сначала загрузите картинку без костюма (меню листа «Костюм и звуки»).');
  ch.suit = { v: s.v, ext: s.ext, off: body.off === true };
  syncAvatar(ch);
  return { ch, msgs: [] };
}

function setFrame(room, id, body) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  if (!FRAME_VARIANTS.includes(body.variant) || !FRAME_KINDS.includes(body.kind)) throw httpError(400, 'Нужно variant (on или off) и kind (tk, ic или pt).');
  const all = cleanFrames(ch);
  const cur = { ...(all[body.variant] || {}) };
  if (body.reset === true) delete cur[body.kind];
  else { const f = cleanFrame(body); if (!f) throw httpError(400, 'Нужны числа z (1–6), x и y (0–1).'); cur[body.kind] = f; }
  if (Object.keys(cur).length) all[body.variant] = cur; else delete all[body.variant];
  if (Object.keys(all).length) ch.frame = all; else delete ch.frame;
  return { ch, msgs: [] };
}

function sleep(room, id) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  const rest0 = snapTracks(ch);
  delete ch[TRACKS.health.cur]; delete ch[TRACKS.focus.cur];
  const base = trackMaxAuto(ch, 'karma');
  ch[TRACKS.karma.cur] = base === null ? null : base;
  delete ch.karmaCurrent;
  noteTrackDiff(room, ch, rest0, '(долгий отдых)');
  const conc = concentrationOf(ch);
  ch.concentrating = []; purgeConcentrationEffects(room, ch, conc);
  ch.conditions = []; ch.effects = [];
  ch.used = {}; ch.armed = []; ch.reactionsUsed = 0; delete ch.reaction;
  return { ch, msgs: [`${ch.name}: долгий отдых. Health и Focus полные, Karma ${base === null ? 'сброшена' : base}, состояния и эффекты сняты, силы и реакции восстановлены.`] };
}
function battleEnd(room, id) {
  const ch = getChar(room, id);
  if (!ch) throw httpError(404, 'Персонаж не найден.');
  ch.used = {}; ch.armed = []; ch.effects = []; ch.reactionsUsed = 0; delete ch.reaction; delete ch.iniEntry;
  if (room.combat) { room.combat.items = room.combat.items.filter((x) => x.charId !== id); combatFix(room); if (!room.combat.items.length) room.combat = null; broadcastCombat(room); }
  return ch;
}

function readJson(req, maxBytes = 20000) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let tooBig = false;
    req.on('data', (c) => {
      size += c.length;
      if (size > maxBytes) tooBig = true;
      else chunks.push(c);
    });
    req.on('end', () => {
      if (tooBig) return reject(httpError(413, 'Слишком большой запрос.'));
      if (!chunks.length) return resolve({});
      const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
      if (type !== 'application/json') return reject(httpError(415, 'Нужен Content-Type: application/json.'));
      let value;
      try { value = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { return reject(httpError(400, 'Некорректный JSON.')); }
      if (value === null || typeof value !== 'object' || Array.isArray(value)) return reject(httpError(400, 'Ожидался JSON-объект.'));
      resolve(value);
    });
    req.on('error', reject);
  });
}

function checkSameOrigin(req) {
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') throw httpError(403, 'Запрос с другого сайта отклонён.');
  const origin = req.headers.origin;
  if (origin === undefined) return;
  const hosts = [String(req.headers.host || '').toLowerCase()];
  if (TRUST_PROXY) {
    const fwd = String(req.headers['x-forwarded-host'] || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
    if (fwd.length) hosts.push(fwd[fwd.length - 1]);
  }
  let ok = false;
  try {
    const o = new URL(origin);
    ok = (o.protocol === 'http:' || o.protocol === 'https:') && hosts.includes(o.host.toLowerCase());
  } catch {  }
  if (!ok) throw httpError(403, 'Запрос с другого сайта отклонён.');
}

function sendJson(res, status, data) {
  const body = JSON.stringify(data);
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(body);
}

function setSecurityHeaders(req, res) {
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('referrer-policy', 'no-referrer');
  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('cross-origin-opener-policy', 'same-origin');
  res.setHeader('cross-origin-resource-policy', 'same-origin');
  res.setHeader('permissions-policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader(
    'content-security-policy',
    "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; media-src 'self'; font-src 'self'; connect-src 'self'; " +
      "object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  );
  if (TRUST_PROXY && /^https\b/i.test(String(req.headers['x-forwarded-proto'] || '').split(',').pop().trim())) {
    res.setHeader('strict-transport-security', 'max-age=15552000');
  }
}

const STATIC_FILES = {
  index: { file: 'index.html', type: 'text/html; charset=utf-8' },
  '/app.js': { file: 'app.js', type: 'text/javascript; charset=utf-8' },
  '/app.css': { file: 'app.css', type: 'text/css; charset=utf-8' },
  '/troubleside.woff': { file: 'troubleside.woff', type: 'font/woff' },
  '/tech-chip.png': { file: 'tech-chip.png', type: 'image/png' },
  '/marvel-die-tex.png': { file: 'marvel-die-tex.png', type: 'image/png' },
  '/favicon.ico': { file: 'favicon.ico', type: 'image/x-icon' },
  '/favicon.png': { file: 'favicon.png', type: 'image/png' },
  '/apple-touch-icon.png': { file: 'apple-touch-icon.png', type: 'image/png' },
  '/marvel-logo.png': { file: 'marvel-logo.png', type: 'image/png' },
  '/fantastic.ogg': { file: 'fantastic.ogg', type: 'audio/ogg', ranges: true },
  '/ultimate.ogg': { file: 'ultimate.ogg', type: 'audio/ogg', ranges: true },
};

function sendStatic(req, res, key) {
  const entry = STATIC_FILES[key];
  fs.readFile(path.join(__dirname, entry.file), (err, buf) => {
    if (err) return sendJson(res, 500, { error: `${entry.file} не найден рядом с server.js` });
    const etag = '"' + crypto.createHash('sha1').update(buf).digest('hex').slice(0, 20) + '"';
    const headers = { 'content-type': entry.type, 'cache-control': 'no-cache', etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    if (entry.ranges) {
      headers['accept-ranges'] = 'bytes';
      const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
      if (rg && (rg[1] !== '' || rg[2] !== '')) {
        let a = rg[1] === '' ? Math.max(0, buf.length - Number(rg[2])) : Number(rg[1]);
        let b = rg[1] === '' || rg[2] === '' ? buf.length - 1 : Math.min(Number(rg[2]), buf.length - 1);
        if (!(a <= b) || a >= buf.length) { res.writeHead(416, { 'content-range': `bytes */${buf.length}` }); return res.end(); }
        res.writeHead(206, { ...headers, 'content-range': `bytes ${a}-${b}/${buf.length}`, 'content-length': b - a + 1 });
        return res.end(req.method === 'HEAD' ? undefined : buf.subarray(a, b + 1));
      }
    }
    res.writeHead(200, { ...headers, 'content-length': buf.length });
    res.end(req.method === 'HEAD' ? undefined : buf);
  });
}

async function handleApi(req, res, pathname) {
  const m = (re) => pathname.match(re);
  const v = viewerOf(req);
  let r;

  if (req.method === 'POST' && pathname === '/api/rooms') {
    limit(req, 'create', 10, 3600_000);
    if (rooms.size >= MAX_ROOMS) throw httpError(503, 'Слишком много комнат на сервере.');
    const body = await readJson(req);
    const open = body.open === true;
    const gm = typeof body.gmKey === 'string' && KEY_RE.test(body.gmKey) ? sha('g:' + body.gmKey) : null;
    const code = newCode();
    const room = { code, created: Date.now(), touched: Date.now(), seq: 0, characters: Object.create(null), log: [], clients: new Set(), mode: open ? 'open' : 'private', gm, logBy: new Map() };
    rooms.set(code, room);
    scheduleSave();
    return sendJson(res, 201, { code, open, gm: gm !== null });
  }

  if (req.method === 'GET' && pathname === '/api/catalog') {
    limit(req, 'catalog', 120, 60_000);
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-cache' });
    return res.end(catalogJson);
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})$/)) && req.method === 'GET') {
    const room = getRoom(req, r[1]);
    admit(room, v);
    return sendJson(res, 200, publicState(room, v));
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/join$/)) && req.method === 'POST') {
    limit(req, 'join', 60, 600_000);
    const room = getRoom(req, r[1]);
    if (v.player === null) throw httpError(401, 'У браузера нет ключа игрока. Обновите страницу.');
    admit(room, v);
    const body = await readJson(req, 1000);
    const name = typeof body.name === 'string' ? visibleText(body.name, NICK_MAX) : '';
    if (!name) throw httpError(400, 'Напишите никнейм: от 1 до 30 символов.');
    playersOf(room)[v.player].name = name;
    if (isGm(room, v)) room.gmName = name;
    touch(room);
    broadcastPlayers(room);
    return sendJson(res, 200, { name, gmName: room.gmName ? gmNick(room) : '' });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/players$/)) && req.method === 'POST') {
    limit(req, 'players', 60, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Список игроков ведёт только нарратор.');
    const body = await readJson(req, 1000);
    const book = playersOf(room);
    if (body.action === 'lock') room.locked = body.locked === true;
    else if (body.action === 'kick' || body.action === 'unkick') {
      const id = typeof body.id === 'string' ? body.id : '';
      if (!book[id]) throw httpError(404, 'Такого игрока нет в списке.');
      if (book[id].gm === true || id === v.player) throw httpError(400, 'Нарратора удалить нельзя.');
      const list = kickedOf(room);
      if (body.action === 'kick') {
        if (!list.includes(id)) list.push(id);
        for (const cl of [...room.clients]) if (cl.v.player === id) { try { cl.res.write('event: kicked\ndata: {}\n\n'); cl.res.end(); } catch {  } room.clients.delete(cl); }
      } else room.kicked = list.filter((x) => x !== id);
    } else throw httpError(400, 'action — kick, unkick или lock.');
    touch(room);
    broadcastPlayers(room);
    return sendJson(res, 200, { players: playersList(room), locked: room.locked === true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/events$/)) && req.method === 'GET') {
    return openEventStream(req, res, getRoom(req, r[1]), v);
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/import$/)) && req.method === 'POST') {
    limit(req, 'import', 20, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const body = await readJson(req);
    if (body.npc === true) limit(req, 'importnpc', 60, 600_000);
    const character = await importCharacter(room, body.url, v, body.npc === true);
    touch(room);
    broadcastCharacters(room); broadcastFaces(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/import-page$/)) && req.method === 'POST') {
    limit(req, 'importnpc', 60, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Листы NPC добавляет только нарратор.');
    const body = await readJson(req, 700_000);
    if (typeof body.page !== 'string' || !body.page) throw httpError(400, 'Нет данных страницы.');
    const character = await importCharacter(room, null, v, true, body.page);
    touch(room);
    broadcastCharacters(room); broadcastFaces(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const character = upsertManual(room, await readJson(req), v);
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/damage$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const character = setDamageMult(room, r[2], await readJson(req));
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/(reliance|reliance-power)$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const body = await readJson(req);
    const character = (r[3] === 'reliance' ? setRelianceSwitch : setPowerReliance)(room, r[2], body);
    afterChange(room, character);
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/size$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const character = setSize(room, r[2], await readJson(req));
    touch(room);
    broadcastCharacters(room);
    broadcastMap(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/track$/)) && req.method === 'POST') {
    limit(req, 'track', 300, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const character = changeTracker(room, r[2], await readJson(req));
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/focus$/)) && req.method === 'POST') {
    limit(req, 'focus', 120, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const character = changeFocus(room, r[2], await readJson(req));
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/concentration$/)) && req.method === 'POST') {
    limit(req, 'focus', 120, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    const character = changeConcentration(room, r[2], await readJson(req));
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(character) });
  }

  const actionRoutes = { use: usePower, condition: setCondition, karma: spendKarma, defend: defendTrouble, 'effect-remove': removeEffect, theme: setTheme, suit: setSuit, frame: setFrame, sndvol: setSndVol, sleep, 'battle-end': battleEnd, reaction: setReaction, hit: takeHit, anathema: rollAnathema };
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/(use|condition|karma|defend|effect-remove|theme|suit|frame|sndvol|sleep|battle-end|reaction|hit|anathema)$/)) && req.method === 'POST') {
    limit(req, 'act', 240, 600_000);
    const room = getRoom(req, r[1]);
    const actor = needChar(room, v, r[2]);
    if ((r[3] === 'karma' || r[3] === 'defend') && !ownsHero(room, v, actor)) throw httpError(403, 'Karma и реакции тратит игрок этого персонажа или нарратор.');
    if (r[3] === 'suit' && !ownsHero(room, v, actor)) throw httpError(403, 'Костюм надевает и снимает игрок этого персонажа или нарратор.');
    if (r[3] === 'sndvol' && !ownsHero(room, v, actor)) throw httpError(403, 'Громкость звуков меняет игрок этого персонажа или нарратор.');
    if (r[3] === 'frame' && !ownsHero(room, v, actor)) throw httpError(403, 'Кадр картинки меняет игрок этого персонажа или нарратор.');
    const out = actionRoutes[r[3]](room, r[2], r[3] === 'sleep' || r[3] === 'battle-end' ? {} : await readJson(req));
    const ch = out.ch || out;
    const touched = out.touched || [ch];
    touch(room);
    broadcastCharacters(room);
    if (r[3] === 'suit' || r[3] === 'frame') broadcastFaces(room);
    if (out.entry) broadcastEntry(room, 'rollupdate', out.entry);
    return sendJson(res, 200, { character: publicCharacter(ch), characters: touched.filter((c) => canSee(room, v, c)).map(publicCharacter), messages: out.msgs || [], entry: out.entry ? viewEntry(room, v, out.entry) : null });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/handover$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    const ch = needChar(room, v, r[2]);
    if (ch.npc) throw httpError(403, 'NPC нельзя передать игроку.');
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    const code = Array.from(crypto.randomBytes(8), (b) => alphabet[b % alphabet.length]).join('');
    ch.claim = { code, until: Date.now() + 3600_000 };
    touch(room);
    return sendJson(res, 200, { code, minutes: 60 });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/next-mod$/)) && req.method === 'POST') {
    limit(req, 'edit', 120, 600_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Edge и Trouble на следующую проверку накидывает нарратор.');
    const ch = getChar(room, r[2]);
    if (!ch) throw httpError(404, 'Персонаж не найден.');
    const b = await readJson(req, 1000);
    const edge = intIn(b.edge, 0, 3, 0), trouble = intIn(b.trouble, 0, 3, 0);
    if (edge || trouble) ch.nextMod = { edge, trouble }; else delete ch.nextMod;
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(ch) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/clone$/)) && req.method === 'POST') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const src = needChar(room, v, r[2]);
    if (!src.npc) throw httpError(403, 'Дублировать можно только NPC.');
    if (Object.values(room.characters).filter((c) => c.npc).length >= MAX_NPCS) throw httpError(409, 'В комнате уже максимум NPC.');
    const copy = JSON.parse(JSON.stringify(src));
    let id; do { id = 'n-' + crypto.randomBytes(4).toString('hex'); } while (Object.hasOwn(room.characters, id));
    const base = String(src.name).replace(/\s+\d{1,3}$/, '');
    let n = 2; const taken = new Set(Object.values(room.characters).map((c) => c.name));
    while (taken.has(`${base} ${n}`) && n < 999) n++;
    if (typeof copy.avatarV0 === 'string') copy.avatarV = copy.avatarV0;
    for (const k of ['conditions', 'effects', 'armed', 'used', 'reaction', 'reactionsUsed', 'reactionMax', 'iniEntry', 'nextMod', 'concentrating', 'claim', 'owner', 'demiplaneUuid', 'sheetKind', 'suit', 'snd', 'frame', 'avatarV0']) delete copy[k];
    Object.assign(copy, { id, source: 'manual', name: visibleText(`${base} ${n}`, 60), health: null, focus: null, karma: null, npc: true, importedAt: new Date().toISOString() });
    room.characters[id] = copy;
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(copy) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/combat$/)) && req.method === 'POST') {
    limit(req, 'combat', 120, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const restored = combatAct(room, v, await readJson(req));
    combatFix(room);
    touch(room);
    broadcastCombat(room);
    if (restored) broadcastCharacters(room);
    return sendJson(res, 200, { combat: combatFor(room, v), ...(isGm(room, v) ? { combatPrev: prevInfo(room) } : {}) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/claim$/)) && req.method === 'POST') {
    limit(req, 'claim', 15, 600_000);
    const room = getRoom(req, r[1]);
    if (v.player === null) throw httpError(401, 'У браузера нет ключа игрока. Обновите страницу.');
    const body = await readJson(req);
    const code = typeof body.code === 'string' ? body.code.trim().toUpperCase() : '';
    const ch = /^[A-Z0-9]{8}$/.test(code) ? Object.values(room.characters).find((c) => !c.npc && c.claim && typeof c.claim.code === 'string' && safeEq(c.claim.code, code) && c.claim.until > Date.now()) : null;
    if (!ch) throw httpError(404, 'Код не подошёл или устарел.');
    ch.owner = v.player;
    delete ch.claim;
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { character: publicCharacter(ch) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})$/)) && req.method === 'DELETE') {
    limit(req, 'edit', 60, 600_000);
    const room = getRoom(req, r[1]);
    needChar(room, v, r[2]);
    dropCharFiles(room, r[2]);
    delete room.characters[r[2]];
    if (room.map) { room.map.tokens = room.map.tokens.filter((t) => t.charId !== r[2]); broadcastMap(room); }
    touch(room);
    broadcastCharacters(room);
    return sendJson(res, 200, { ok: true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    const body = await readJson(req);
    if (body.nonce !== undefined) {
      if (typeof body.nonce !== 'string' || !/^[A-Za-z0-9_-]{8,64}$/.test(body.nonce)) throw httpError(400, 'Неверный nonce.');
      const memo = room.rollNonces || (room.rollNonces = new Map());
      const now = Date.now();
      for (const [k, x] of memo) if (now - x.at > 120_000) memo.delete(k);
      const nk = `${v.player || ''}|${v.gm ? 1 : 0}|${body.nonce}`;
      const seen = memo.get(nk);
      if (seen) { res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-repeat': '1' }); return res.end(seen.body); }
      const end = res.end.bind(res);
      res.end = (chunk, ...rest) => {
        if (res.statusCode === 200 && typeof chunk === 'string') { memo.set(nk, { at: Date.now(), body: chunk }); while (memo.size > 400) memo.delete(memo.keys().next().value); }
        return end(chunk, ...rest);
      };
    }
    let internal = null, escapeCtx = null;
    if (body.check !== undefined) {
      const tagId = typeof body.check === 'string' && body.check.startsWith('tag:') ? body.check.slice(4) : null;
      const t = tagId && Object.hasOwn(effects.TAG_CHECKS, tagId) ? effects.TAG_CHECKS[tagId] : null;
      const d = t || (typeof body.check === 'string' && Object.hasOwn(effects.CONDITIONS, body.check) ? effects.CONDITIONS[body.check] : null);
      if (!d || !(d.check || d.escape)) throw httpError(400, 'У этого состояния нет проверки.');
      if (d.escape) {
        const ab = d.escape.ab;
        const rch0 = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
        const cond0 = rch0 ? effects.cleanConditions(rch0.conditions).find((c) => c.id === body.check) : null;
        let tn = null, who = '';
        if (cond0 && cond0.hold) {
          tn = cond0.hold.tn;
          who = ` (${cond0.hold.src}${cond0.hold.byName ? ', ' + cond0.hold.byName : ''})`;
          escapeCtx = { hold: cond0.hold };
        } else if (d.needsHold) {
          throw httpError(409, 'Этот паралич не держит сила с известным числом: вырваться проверкой нельзя. Состояние снимается по тексту того, что его вызвало.');
        } else if (typeof body.holder === 'string' && body.holder) {
          const it = room.combat ? room.combat.items.find((x) => x.id === body.holder) : null;
          const hch = it && it.charId ? getChar(room, it.charId) : getChar(room, body.holder);
          if (!hch || (typeof body.characterId === 'string' && hch.id === body.characterId)) throw httpError(400, 'Этого персонажа нет за столом.');
          tn = statsOf(hch).abilities[ab].def;
          who = ` (Melee defense: ${it ? visibleText(it.name, 40) : visibleText(hch.name, 40)})`;
          escapeCtx = { holderCh: hch };
        } else if (Number.isInteger(body.tn)) { tn = intIn(body.tn, 1, 40, 0) || null; escapeCtx = {}; }
        if (!tn) throw httpError(400, 'Укажите, кто держит, или TN, который назвал нарратор.');
        body.ability = ab;
        internal = { tn, label: `${d.ru}: ${cap1(ab)} vs TN ${tn}${who}`, yes: d.yes || null, no: d.no || null };
      } else {
        body.ability = d.check.ab;
        internal = { tn: d.check.tn, label: `${d.ru}: ${cap1(d.check.ab)} vs TN ${d.check.tn}`, yes: t ? t.yes : (d.yes || null), no: t ? t.no : (d.no || null) };
      }
    }
    if (typeof body.characterId === 'string' && body.characterId) needChar(room, v, body.characterId);
    const rolling = typeof body.characterId === 'string' ? room.characters[body.characterId] : null;
    const stateOf = (c) => (c ? JSON.stringify([c.armed || [], c.focus, reactionsUsedOf(c), reactionsMax(c), c.iniEntry || null]) : '');
    const before = stateOf(rolling);
    if (body.pay === true) internal = internal || {};
    const gm = isGm(room, v);
    let visInfo = null;
    if (body.vis !== undefined && body.vis !== 'open') {
      if (!gm) throw httpError(403, 'Скрытые броски делает только нарратор.');
      if (body.vis === 'hidden') visInfo = { vis: 'hidden' };
      else if (body.vis === 'hero') {
        const ids = Array.isArray(body.targets) ? [...new Set(body.targets.filter((id) => typeof id === 'string' && getChar(room, id) && !getChar(room, id).npc))].slice(0, 12) : [];
        if (!ids.length) throw httpError(400, 'Для броска против героев выберите хотя бы одного героя.');
        visInfo = { vis: 'hero', targets: ids, window: true };
      } else throw httpError(400, 'vis — open, hidden или hero.');
    }
    let aim = null, friendlyAim = null;
    if (body.target !== undefined) {
      const atk0 = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
      const friendly = body.friendly === true && !!atk0 && !atk0.npc;
      if (!gm && !friendly) throw httpError(403, 'Цель-героя указывает нарратор. Игрок может бить героя партии только как Friendly fire.');
      if (body.friendly === true && !friendly) throw httpError(400, 'Friendly fire — это атака героя по герою: у монстра для этого есть цель-герой нарратора.');
      if (body.attack !== true) throw httpError(400, 'Цель указывается только у атаки.');
      if (friendly && (body.foe !== undefined || body.foes !== undefined || body.aims !== undefined)) throw httpError(400, 'Friendly fire — один герой, без противников и без нескольких целей.');
      const tch = typeof body.target === 'string' ? getChar(room, body.target) : null;
      if (!tch || tch.npc) throw httpError(400, 'Цель — герой этой комнаты.');
      if (friendly && atk0 && tch.id === atk0.id) throw httpError(400, 'Нельзя выбрать целью самого себя.');
      const atk = atk0;
      const pw = typeof body.power === 'string' && atk ? { slug: body.power } : null;
      const ar = aimRulesOf(atk, pw, typeof body.ability === 'string' ? body.ability : '');
      if (!rules.ABILITIES.includes(ar.vs)) throw httpError(400, 'Неизвестная способность.');
      const ts = statsOf(tch);
      aim = { id: tch.id, ab: body.ability, vs: ar.vs, pool: ar.pool, drKind: ar.drKind, def: ts.abilities[ar.vs].def, dr: ts.dr[ar.drKind] };
      if (friendly) friendlyAim = visibleText(tch.name, 60);
      else visInfo = { vis: 'hero', targets: [tch.id], window: true };
      body.dr = aim.dr;
    }
    let aims = null, aimsTogether = false;
    if (body.aims !== undefined) {
      if (!gm) throw httpError(403, 'Цели атаки указывает только нарратор.');
      if (body.attack !== true) throw httpError(400, 'Цели указываются только у атаки.');
      if (body.target !== undefined || body.foes !== undefined || body.foe !== undefined) throw httpError(400, 'Цель — либо один герой, либо несколько героев, либо противник.');
      const ids = Array.isArray(body.aims) ? body.aims.filter((x) => typeof x === 'string') : [];
      if (ids.length < 2 || new Set(ids).size !== ids.length || ids.length !== body.aims.length) throw httpError(400, 'Нужно двух или больше разных героев.');
      const atk = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
      const pwi = atk && typeof body.power === 'string' ? powerInfoFor(atk, body.power) : null;
      const sp = pwi && pwi.fx && pwi.fx.split;
      if (!sp) throw httpError(400, 'Эта сила не бьёт по нескольким целям.');
      if (ids.length > sp) throw httpError(409, `Эта сила бьёт не больше чем по ${sp} целям.`);
      aimsTogether = !!(pwi.fx && pwi.fx.together);
      const ar = aimRulesOf(atk, { slug: body.power }, typeof body.ability === 'string' ? body.ability : '');
      if (!rules.ABILITIES.includes(ar.vs)) throw httpError(400, 'Неизвестная способность.');
      aims = ids.map((id) => {
        const tch = getChar(room, id);
        if (!tch || tch.npc) throw httpError(400, 'Цели — герои этой комнаты.');
        const ts = statsOf(tch);
        return { id: tch.id, name: visibleText(tch.name, 60), ab: body.ability, vs: ar.vs, pool: ar.pool, drKind: ar.drKind, def: ts.abilities[ar.vs].def, dr: ts.dr[ar.drKind] };
      });
      visInfo = { vis: 'hero', targets: ids, window: true };
      body.dr = aims[0].dr;
    }
    let foe = null, strikes = null, togetherFlag = false;
    if (body.foes !== undefined) {
      if (body.attack !== true) throw httpError(400, 'Цели указываются только у атаки.');
      const ids = Array.isArray(body.foes) ? body.foes.filter((x) => typeof x === 'string') : [];
      if (ids.length < 2 || new Set(ids).size !== ids.length || ids.length !== body.foes.length) throw httpError(400, 'Нужно две или больше разных целей.');
      const atk = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
      const pwi = atk && typeof body.power === 'string' ? powerInfoFor(atk, body.power) : null;
      const sp = pwi && pwi.fx && pwi.fx.split;
      togetherFlag = !!(pwi && pwi.fx && pwi.fx.together);
      if (!sp) throw httpError(400, 'Эта сила не делит атаку между целями.');
      if (ids.length > sp) throw httpError(409, `Эта сила делит атаку не больше чем между ${sp} целями.`);
      const ar = aimRulesOf(atk, { slug: body.power }, typeof body.ability === 'string' ? body.ability : '');
      strikes = ids.map((id) => {
        const it = room.combat ? room.combat.items.find((x) => x.id === id) : null;
        if (!it) throw httpError(400, 'Такого противника нет в трекере инициативы.');
        const nch = it.charId ? getChar(room, it.charId) : null;
        if (nch && !nch.npc) throw httpError(400, 'Героя нельзя выбрать целью атаки.');
        const sts = nch ? statsOf(nch) : null;
        return { item: it.id, name: visibleText(it.name, 60), kind: ar.drKind, pool: ar.pool, dr: sts ? sts.dr[ar.drKind] : intIn(body.dr, 0, 50, 0), def: sts && rules.ABILITIES.includes(ar.vs) ? sts.abilities[ar.vs].def : null, sheet: !!nch };
      });
      body.foe = ids[0];
    }
    if (body.foe !== undefined) {
      if (body.attack !== true) throw httpError(400, 'Цель указывается только у атаки.');
      const it = room.combat && typeof body.foe === 'string' ? room.combat.items.find((x) => x.id === body.foe) : null;
      if (!it) throw httpError(400, 'Такого противника нет в трекере инициативы.');
      const nch = it.charId ? getChar(room, it.charId) : null;
      if (nch && !nch.npc) throw httpError(400, 'Героя нельзя выбрать целью атаки.');
      if (nch) {
        const atk = typeof body.characterId === 'string' ? getChar(room, body.characterId) : null;
        const ar = aimRulesOf(atk, typeof body.power === 'string' && atk ? { slug: body.power } : null, typeof body.ability === 'string' ? body.ability : '');
        foe = { item: it.id, kind: ar.drKind, pool: ar.pool, name: visibleText(it.name, 60), ...(rules.ABILITIES.includes(ar.vs) ? { vs: ar.vs, def: statsOf(nch).abilities[ar.vs].def } : {}) };
        body.dr = statsOf(nch).dr[ar.drKind];
      }
    }
    if (!gm && (strikes || foe)) {
      const rk = (itemId) => { const it = room.combat ? room.combat.items.find((x) => x.id === itemId) : null; const n = it && it.charId ? getChar(room, it.charId) : null; return n && Number.isInteger(n.rank) && n.rank >= 1 ? n.rank : null; };
      internal = { ...(internal || {}), foeRanks: strikes ? strikes.map((x) => rk(x.item)) : [rk(foe ? foe.item : body.foe)] };
    }
    if (gm && body.custom === true && Number.isInteger(body.mod)) internal = { ...(internal || {}), gmMod: intIn(body.mod, -30, 30, 0) };
    body.player = gm ? gmNick(room) : (nickOf(room, v) || body.player);
    const entry = makeRoll(room, body, internal);
    let freedMsgs = [];
    if (escapeCtx && rolling && entry.check && entry.check.success) freedMsgs = escapeFree(room, rolling, escapeCtx);
    if (gm) {
      entry.byGm = true;
      if (!entry.characterId) entry.player = gmNick(room);
      if (typeof body.label === 'string' && visibleText(body.label, 80)) entry.label = visibleText(body.label, 80);
      if (visInfo) Object.assign(entry, visInfo);
      if (aim && entry.attack) { entry.aim = aim; refreshOutcome(entry); }
      if (aims && entry.attack) { entry.aims = aims; if (aimsTogether) entry.together = true; refreshOutcome(entry); }
    }
    if (friendlyAim && aim && entry.attack) { entry.aim = aim; entry.friendly = true; entry.at = friendlyAim; refreshOutcome(entry); }
    if (foe && entry.attack) entry.aimDr = foe;
    if (strikes && entry.attack) { entry.strikes = strikes; if (togetherFlag) entry.together = true; entry.aimDr = entry.aimDr || { item: strikes[0].item, kind: strikes[0].kind, pool: strikes[0].pool, name: strikes[0].name }; refreshOutcome(entry); }
    if (foe && entry.attack && foe.name) entry.at = strikes && entry.strikes ? strikes.map((x) => x.name).join(', ') : foe.name;
    if (v.player !== null) {
      room.logBy.set(entry.id, v.player);
      if (room.logBy.size > 2 * MAX_LOG) { const keep = new Set(room.log.map((e) => e.id)); for (const k of room.logBy.keys()) if (!keep.has(k)) room.logBy.delete(k); }
    }
    touch(room);
    broadcastEntry(room, 'roll', entry);
    if ((rolling && stateOf(rolling) !== before) || freedMsgs.length) broadcastCharacters(room);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry), ...(rolling ? { character: publicCharacter(rolling), characters: [publicCharacter(rolling)] } : {}), messages: [...((internal && internal.payOut && internal.payOut.msgs) || []), ...freedMsgs] });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/edge$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    const mine = room.log.find((e) => e.id === Number(r[2]));
    if (mine && viewEntry(room, v, mine) === null) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
    if (mine && !canEditRoll(room, v, mine)) throw httpError(403, 'Это чужой бросок: Edge на нём выбирает игрок, который бросал.');
    const entry = resolveEdge(room, Number(r[2]), await readJson(req));
    touch(room);
    broadcastEntry(room, 'rollupdate', entry);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/dr$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const entry = room.log.find((e) => e.id === Number(r[2]));
    if (!entry || viewEntry(room, v, entry) === null) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
    if (!canEditRoll(room, v, entry)) throw httpError(403, 'Это чужой бросок: Damage Reduction на нём указывает тот, кто бросал, или нарратор.');
    if ((entry.aimDr || entry.aim) && !isGm(room, v)) throw httpError(403, 'Damage Reduction этой цели взят с её листа: поправить его может нарратор.');
    const body = await readJson(req);
    if (!entry.attack || !entry.outcome) throw httpError(409, 'Это не атака: у неё нет урона.');
    if (entry.attack.igDR) throw httpError(409, 'Эта сила игнорирует Damage Reduction.');
    if (entry.edgeLeft > 0) throw httpError(409, 'Сначала примите решение по Edge: урон ещё не посчитан.');
    if (!Number.isInteger(body.dr) || body.dr < 0 || body.dr > 50) throw httpError(400, 'Damage Reduction — целое число от 0 до 50.');
    let was = entry.attack.dr;
    if (Array.isArray(entry.strikes) && Number.isInteger(body.i)) {
      const st = entry.strikes[body.i];
      if (!st) throw httpError(404, 'Такой цели в этой атаке нет.');
      was = st.dr; st.dr = body.dr;
      if (body.i === 0) entry.attack.dr = body.dr;
    } else if (Array.isArray(entry.aims) && Number.isInteger(body.i)) {
      const a = entry.aims[body.i];
      if (!a) throw httpError(404, 'Такого героя в этой атаке нет.');
      was = a.dr; a.dr = body.dr;
      if (body.i === 0) entry.attack.dr = body.dr;
    } else entry.attack.dr = body.dr;
    refreshOutcome(entry);
    entry.drLate = true;
    entry.rev += 1;
    touch(room);
    broadcastEntry(room, 'rollupdate', entry);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry), was });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/apply$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const mine = room.log.find((e) => e.id === Number(r[2]));
    if (!mine || viewEntry(room, v, mine) === null) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
    const out = applyAfter(room, v, mine, await readJson(req));
    touch(room);
    broadcastEntry(room, 'rollupdate', out);
    broadcastCharacters(room);
    return sendJson(res, 200, { entry: viewEntry(room, v, out) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/hold$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const entry = room.log.find((e) => e.id === Number(r[2]));
    if (!entry || viewEntry(room, v, entry) === null) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
    const attacker = entry.characterId ? getChar(room, entry.characterId) : null;
    if (!attacker) throw httpError(404, 'Не знаю, кто бросал.');
    if (!(isGm(room, v) || ownsHero(room, v, attacker))) throw httpError(403, 'Паутину усиливает игрок того, кто её плетёт, или нарратор.');
    const body = await readJson(req);
    const pi = entry.power && entry.power.slug ? powerInfoFor(attacker, entry.power.slug) : null;
    const hd = pi && pi.fx && pi.fx.hold;
    if (!hd || !hd.step) throw httpError(409, 'Эту хватку усилить нельзя: у неё число фиксированное.');
    const cap = Math.floor((hd.max - hd.tn) / hd.step);
    const a = Number.isInteger(body.actions) ? body.actions : 0, rc = Number.isInteger(body.reactions) ? body.reactions : 0;
    if (a < 0 || rc < 0 || a > 9 || rc > 9) throw httpError(400, 'Действий и реакций: целые числа от 0 до 9.');
    const old = entry.holdBoost || { a: 0, r: 0, n: 0 };
    if (a < old.a || rc < old.r) throw httpError(409, `Уже заявлено: действий ${old.a}, реакций ${old.r}. Потраченное не вернуть, заявку можно только увеличить.`);
    if (a + rc > cap) throw httpError(409, `Паутина доходит до ${hd.max}: это ${cap} усилений (по ${hd.step}). Заявлено больше.`);
    const spend = rc - old.r;
    if (spend > 0) {
      if (reactionsLeft(attacker) < spend && body.forceReaction !== true) throw httpError(409, `Не хватает реакций: осталось ${reactionsLeft(attacker)}, а нужно ${spend}. Если реакция на самом деле есть, подтвердите.`);
      attacker.reactionsUsed = Math.min(reactionsMax(attacker), reactionsUsedOf(attacker) + spend);
    }
    entry.holdBoost = { a, r: rc, n: a + rc };
    const held = [];
    for (const c of Object.values(room.characters)) {
      let hit = false;
      c.conditions = effects.cleanConditions(c.conditions).map((x) => (x.hold && x.hold.entry === entry.id ? (hit = true, { ...x, hold: { ...x.hold, boost: a + rc, tn: x.hold.base + (x.hold.step || 0) * (a + rc) } }) : x));
      if (hit) held.push(c.name);
    }
    if (a + rc > old.n) addNote(room, attacker, `${attacker.name}: усиливает «${visibleText(entry.power.name || '', 60)}» (действий ${a}, реакций ${rc}): вырваться Melee TN ${hd.tn + hd.step * (a + rc)}${held.length ? ` (держит: ${held.join(', ')})` : ''}.`);
    entry.rev += 1;
    touch(room);
    broadcastEntry(room, 'rollupdate', entry);
    broadcastCharacters(room);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry), character: publicCharacter(attacker), characters: [publicCharacter(attacker)] });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/stunt$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    const mine = room.log.find((e) => e.id === Number(r[2]));
    if (mine && viewEntry(room, v, mine) === null) throw httpError(404, 'Бросок не найден (он мог выпасть из журнала).');
    if (mine && !canEditRoll(room, v, mine)) throw httpError(403, 'Это чужой бросок: стант на нём выбирает игрок, который бросал.');
    const out = applyStunt(room, Number(r[2]), await readJson(req));
    touch(room);
    broadcastEntry(room, 'rollupdate', out.entry);
    broadcastCharacters(room);
    return sendJson(res, 200, { entry: viewEntry(room, v, out.entry), character: publicCharacter(out.ch), characters: [publicCharacter(out.ch)], messages: out.msgs });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/gm$/)) && req.method === 'POST') {
    limit(req, 'gm', 10, 3600_000);
    const room = getRoom(req, r[1]);
    const body = await readJson(req);
    if (typeof body.gmKey !== 'string' || !KEY_RE.test(body.gmKey)) throw httpError(400, 'Ключ нарратора: 16–64 знака, буквы, цифры, - и _.');
    const h = sha('g:' + body.gmKey);
    if (typeof room.gm === 'string') {
      if (!safeEq(room.gm, h)) throw httpError(403, 'У этой комнаты уже есть нарратор.');
    } else { room.gm = h; touch(room); }
    return sendJson(res, 200, { gm: true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/window$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Только нарратор.');
    const entry = room.log.find((e) => e.id === Number(r[2]));
    if (!entry || !(entry.vis === 'hero' || entry.vis === 'hidden')) throw httpError(404, 'Скрытый бросок не найден.');
    const body = await readJson(req);
    if (body.action === 'close') {
      if (entry.vis !== 'hero') throw httpError(409, 'У этого броска нет окна Karma.');
      if ((entry.aim || entry.aims) && entry.edgeLeft > 0) throw httpError(409, 'Сначала решите Edge на этом броске: результат ещё не известен.');
      entry.window = false;
    } else if (body.action === 'reveal') {
      delete entry.vis; delete entry.targets; entry.window = false; entry.karmaLocked = true; entry.revealed = true;
    } else throw httpError(400, 'action — close или reveal.');
    entry.rev += 1;
    touch(room);
    broadcastEntry(room, 'rollupdate', entry);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/area$/)) && req.method === 'POST') {
    limit(req, 'area', 120, 600_000);
    const room = getRoom(req, r[1]);
    return sendJson(res, 200, areaOf(room, v, await readJson(req)));
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/roll\/(\d{1,9})\/aim$/)) && req.method === 'POST') {
    limit(req, 'roll', 120, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Только нарратор.');
    const entry = room.log.find((e) => e.id === Number(r[2]));
    if (!entry || !(entry.aim || entry.aims)) throw httpError(404, 'Это не атака по герою.');
    const body = await readJson(req);
    let tgt = entry.aim;
    if (!tgt) {
      tgt = typeof body.id === 'string' ? entry.aims.find((a) => a.id === body.id) : null;
      if (!tgt) throw httpError(400, 'id — герой, по которому пришёлся удар.');
    }
    if (body.hit === null) delete tgt.manual;
    else if (typeof body.hit === 'boolean') tgt.manual = body.hit;
    else throw httpError(400, 'hit — true, false или null (вернуть расчёт).');
    refreshOutcome(entry);
    entry.rev += 1;
    touch(room);
    broadcastEntry(room, 'rollupdate', entry);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/chat$/)) && req.method === 'POST') {
    limit(req, 'chat', 60, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const body = await readJson(req, 4000);
    const text = visibleText(body.text, 500);
    if (!text) throw httpError(400, 'Пустое сообщение.');
    const gm = isGm(room, v);
    let hero = null;
    if (!gm && v.player !== null) {
      const mine = Object.values(room.characters).filter((c) => !c.npc && typeof c.owner === 'string' && c.owner === v.player);
      hero = (typeof body.characterId === 'string' && mine.find((c) => c.id === body.characterId)) || mine[0] || null;
    }
    const nick = gm ? gmNick(room) : (nickOf(room, v) || visibleText(body.player, NICK_MAX) || 'Игрок');
    room.seq = (room.seq || 0) + 1;
    const entry = { id: room.seq, t: new Date().toISOString(), chat: true, text, from: hero ? visibleText(hero.name, 60) : nick, nick, role: gm ? 'gm' : 'player', characterId: hero ? hero.id : null, characterName: hero ? visibleText(hero.name, 60) : null, dice: [], rev: 0 };
    const to = body.to;
    if (to !== undefined && to !== null && to !== '' && to !== 'all') {
      if (v.player === null) throw httpError(401, 'Для шёпота нужен ключ игрока: обновите страницу.');
      entry.vis = 'whisper';
      if (to === 'gm') {
        if (gm) throw httpError(400, 'Нарратору не нужен шёпот самому себе.');
        if (typeof room.gm !== 'string') throw httpError(409, 'У комнаты нет нарратора.');
        entry.aud = [v.player]; entry.toName = 'Нарратору';
      } else {
        if (!gm) throw httpError(403, 'Шёпотом игрок пишет только нарратору.');
        const target = getChar(room, to);
        if (!target || typeof target.owner !== 'string') throw httpError(400, 'У этого персонажа нет игрока, которому можно шепнуть.');
        entry.aud = [target.owner]; entry.toName = visibleText(target.name, 60);
      }
    }
    room.log.push(entry);
    if (room.log.length > MAX_LOG) room.log.splice(0, room.log.length - MAX_LOG);
    touch(room);
    broadcastEntry(room, 'roll', entry);
    return sendJson(res, 200, { entry: viewEntry(room, v, entry) });
  }


  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/image$/)) && req.method === 'GET') {
    limit(req, 'mapget', 300, 60_000);
    const room = getRoom(req, r[1]);
    if (!room.map || room.map.blank) throw httpError(404, 'Карты нет.');
    let bytes;
    try { bytes = fs.readFileSync(mapFile(room)); } catch { throw httpError(404, 'Картинка карты недоступна.'); }
    res.writeHead(200, { 'content-type': MAP_MIME[room.map.ext], 'content-length': bytes.length, 'cache-control': 'private, max-age=31536000, immutable' });
    return res.end(bytes);
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/image$/)) && req.method === 'POST') {
    limit(req, 'mapimg', 12, 600_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Карту загружает только нарратор.');
    let q;
    try { q = new URL(req.url, 'http://x').searchParams; } catch { q = new URLSearchParams(); }
    const w = Number(q.get('w')), hh = Number(q.get('h'));
    if (!Number.isInteger(w) || !Number.isInteger(hh) || w < 64 || hh < 64 || w > 8192 || hh > 8192) throw httpError(400, 'Размер картинки должен быть от 64 до 8192 точек.');
    const buf = await readRaw(req, MAP_MAX_BYTES);
    const ext = sniffImage(buf);
    if (!ext) throw httpError(415, 'Нужна картинка JPEG, PNG или WebP.');
    fs.mkdirSync(MAPS_DIR, { recursive: true, mode: 0o700 });
    const tmp = mapFile(room) + '.tmp';
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, mapFile(room));
    const old = room.map;
    const grid = cleanGrid({ size: Math.max(16, Math.round(Math.min(w, hh) / 18)), ox: 0, oy: 0, show: true });
    room.map = { v: crypto.randomBytes(4).toString('hex'), ext, blank: false, color: '#2b2f38', w, h: hh, grid, tokens: old ? old.tokens : [], fog: newFog() };
    for (const t of room.map.tokens) clampToken(room.map, t);
    if (drawingsOf(room).length) { room.drawings = []; broadcastDraw(room, 'drawclear', () => ({})); }
    touch(room);
    broadcastMap(room);
    return sendJson(res, 200, { map: mapFor(room, v) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/blank$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 60, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Только нарратор.');
    const b = await readJson(req);
    const cell = clampInt(Number(b.cell), 20, 200, 70);
    const cols = clampInt(Number(b.cols), 4, 100, 30), rows = clampInt(Number(b.rows), 4, 100, 20);
    if (cols * cell > 8192 || rows * cell > 8192) throw httpError(400, 'Стол слишком большой: не больше 8192 точек в длину и ширину (клетки × размер клетки).');
    const old = room.map;
    if (!old || !old.blank) dropMapFile(room);
    room.map = { v: crypto.randomBytes(4).toString('hex'), ext: '', blank: true, color: COLOR_RE.test(b.color) ? b.color : '#2b2f38', w: cols * cell, h: rows * cell,
      grid: cleanGrid({ size: cell, ox: 0, oy: 0, show: true }), tokens: old ? old.tokens : [] };
    for (const t of room.map.tokens) clampToken(room.map, t);
    room.map.fog = old && old.fog ? cleanFog(old.fog, room.map) : newFog();
    touch(room);
    broadcastMap(room);
    return sendJson(res, 200, { map: mapFor(room, v) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/ping$/)) && req.method === 'POST') {
    limit(req, 'mapping', 40, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!room.map) throw httpError(409, 'На столе нет карты.');
    const b = await readJson(req);
    const x = Number(b.x), y = Number(b.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) throw httpError(400, 'Нужны координаты.');
    const gm = isGm(room, v);
    const msg = { x: Math.round(Math.max(0, Math.min(room.map.w, x))), y: Math.round(Math.max(0, Math.min(room.map.h, y))), by: visibleText(gm ? gmNick(room) : nickOf(room, v), 40) || '?', gm, id: crypto.randomBytes(3).toString('hex') };
    const line = `event: ping\ndata: ${JSON.stringify(msg)}\n\n`;
    for (const c of room.clients) c.res.write(line);
    return sendJson(res, 200, { ok: true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/fog$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 240, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Туманом управляет только нарратор.');
    if (!room.map) throw httpError(409, 'На столе нет карты.');
    const b = await readJson(req);
    const map = room.map, cols = gridCols(map), rows = gridRows(map);
    const fog = map.fog || (map.fog = newFog());
    const hist = FOG_HIST.get(room) || [];
    const before = JSON.stringify(fog);
    const ints = (a, n) => Array.isArray(a) && a.length === n && a.every((x) => Number.isInteger(x));
    if (b.op === 'undo') {
      const prev = hist.pop();
      if (!prev) throw httpError(409, 'Нечего отменять.');
      map.fog = cleanFog(JSON.parse(prev), map);
    } else {
      if (typeof b.on === 'boolean' && b.op === undefined) fog.on = b.on;
      else if (b.op === 'openall') for (let rr = 0; rr < rows; rr++) fog.open[rr] = [[0, cols - 1]];
      else if (b.op === 'coverall') fog.open = {};
      else if (b.op === 'open' || b.op === 'cover') {
        const put = (rr, a, z) => {
          if (rr < 0 || rr >= rows) return;
          a = Math.max(0, a); z = Math.min(cols - 1, z);
          if (a > z) return;
          const next = b.op === 'open' ? mergeRuns([...(fog.open[rr] || []), [a, z]]) : runsWithout(fog.open[rr] || [], a, z);
          if (next.length) fog.open[rr] = next; else delete fog.open[rr];
        };
        if (ints(b.rect, 4)) {
          const [c0, r0, c1, r1] = b.rect;
          for (let rr = Math.min(r0, r1); rr <= Math.max(r0, r1); rr++) put(rr, Math.min(c0, c1), Math.max(c0, c1));
        } else if (ints(b.circle, 4) && b.circle[2] >= 0 && b.circle[2] <= 40 && b.circle[3] >= 1 && b.circle[3] <= 4) {
          const [c, rr0, rad, size] = b.circle;
          const cx = c + (size - 1) / 2, cy = rr0 + (size - 1) / 2, R2 = rad * rad + rad;
          for (let rr = Math.max(0, Math.floor(cy - rad - 1)); rr <= Math.min(rows - 1, Math.ceil(cy + rad + 1)); rr++) {
            const left = R2 - (rr - cy) * (rr - cy);
            if (left < 0) continue;
            const mm = Math.sqrt(left);
            put(rr, Math.ceil(cx - mm - 1e-9), Math.floor(cx + mm + 1e-9));
          }
        } else throw httpError(400, 'Нужны область (rect) или круг (circle).');
      } else throw httpError(400, 'Неизвестное действие тумана.');
      if (fogRunCount(fog) > FOG_MAX_RUNS) { map.fog = cleanFog(JSON.parse(before), map); throw httpError(409, 'Туман слишком раздроблен: откройте или закройте большие области разом.'); }
      if (JSON.stringify(map.fog) !== before) { hist.push(before); if (hist.length > FOG_HIST_MAX) hist.shift(); FOG_HIST.set(room, hist); }
    }
    touch(room);
    broadcastMap(room);
    broadcastDrawSync(room);
    return sendJson(res, 200, { map: mapFor(room, v), canUndo: (FOG_HIST.get(room) || []).length > 0 });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/clear$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 60, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Только нарратор.');
    dropMapFile(room);
    room.map = null;
    room.drawings = [];
    broadcastDraw(room, 'drawclear', () => ({}));
    touch(room);
    broadcastMap(room);
    return sendJson(res, 200, { ok: true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/audio\/([0-9a-f]{8})$/)) && req.method === 'GET') {
    limit(req, 'audioget', 600, 60_000);
    const room = getRoom(req, r[1]);
    const t = audioOf(room).tracks.find((x) => x.id === r[2]);
    if (!t) throw httpError(404, 'Трека нет.');
    let st;
    try { st = fs.statSync(audioFile(room, t)); } catch { throw httpError(404, 'Файл трека недоступен.'); }
    const head = { 'content-type': AUDIO_MIME[t.ext], 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=86400' };
    const rg = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    if (rg && (rg[1] !== '' || rg[2] !== '')) {
      let start = rg[1] === '' ? Math.max(0, st.size - Number(rg[2])) : Number(rg[1]);
      let end = rg[1] === '' || rg[2] === '' ? st.size - 1 : Math.min(Number(rg[2]), st.size - 1);
      if (!(start <= end) || start >= st.size) { res.writeHead(416, { 'content-range': `bytes */${st.size}` }); return res.end(); }
      res.writeHead(206, { ...head, 'content-range': `bytes ${start}-${end}/${st.size}`, 'content-length': end - start + 1 });
      return fs.createReadStream(audioFile(room, t), { start, end }).on('error', () => res.destroy()).pipe(res);
    }
    res.writeHead(200, { ...head, 'content-length': st.size });
    return fs.createReadStream(audioFile(room, t)).on('error', () => res.destroy()).pipe(res);
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/audio\/upload$/)) && req.method === 'POST') {
    limit(req, 'audioup', 40, 600_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Музыку загружает только нарратор.');
    const a = audioOf(room);
    if (a.tracks.length >= AUDIO_MAX_TRACKS) throw httpError(409, `В комнате уже ${AUDIO_MAX_TRACKS} треков: удалите ненужные.`);
    let q;
    try { q = new URL(req.url, 'http://x').searchParams; } catch { q = new URLSearchParams(); }
    const buf = await readRaw(req, AUDIO_MAX_BYTES, `Файл слишком большой (до ${AUDIO_MAX_BYTES / 1_000_000} МБ).`);
    const ext = sniffAudio(buf);
    if (!ext) throw httpError(415, 'Нужен аудиофайл: MP3, OGG, WAV, M4A, FLAC или WebM.');
    if (a.tracks.reduce((n, t) => n + t.size, 0) + buf.length > AUDIO_MAX_TOTAL) throw httpError(409, `Все треки комнаты вместе не больше ${AUDIO_MAX_TOTAL / 1_000_000} МБ: удалите ненужные.`);
    const name = visibleText(String(q.get('name') || '').replace(/\.[A-Za-z0-9]{2,5}$/, ''), 60) || 'Трек';
    const t = { id: crypto.randomBytes(4).toString('hex'), name, ext, size: buf.length };
    fs.mkdirSync(path.join(AUDIO_DIR, room.code), { recursive: true, mode: 0o700 });
    const tmp = audioFile(room, t) + '.tmp';
    fs.writeFileSync(tmp, buf, { mode: 0o600 });
    fs.renameSync(tmp, audioFile(room, t));
    a.tracks.push(t);
    touch(room);
    broadcastAudio(room);
    return sendJson(res, 201, { audio: audioFor(room), id: t.id });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/audio\/control$/)) && req.method === 'POST') {
    limit(req, 'audioctl', 300, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Музыкой управляет только нарратор.');
    const b = await readJson(req, 1000);
    const a = audioOf(room);
    const now = Date.now();
    if (b.action === 'play') {
      if (b.id !== undefined) {
        const t = a.tracks.find((x) => x.id === b.id);
        if (!t) throw httpError(404, 'Такого трека нет.');
        if (a.cur !== t.id) { a.cur = t.id; a.pos = 0; }
      } else if (!a.cur) throw httpError(409, 'Сначала выберите трек.');
      if (!a.playing) { a.playing = true; a.at = now; }
    } else if (b.action === 'pause') {
      if (a.playing) { a.pos = audioPos(a); a.playing = false; a.at = now; }
    } else if (b.action === 'stop' || b.action === 'ended') {
      if (b.action === 'ended' && (a.loop || !a.playing)) return sendJson(res, 200, { audio: audioFor(room) });
      a.playing = false; a.pos = 0; a.at = now;
    } else if (b.action === 'seek') {
      if (!a.cur) throw httpError(409, 'Сначала выберите трек.');
      if (!Number.isFinite(b.pos) || b.pos < 0 || b.pos > 86400) throw httpError(400, 'pos — секунды от 0 до 86400.');
      a.pos = b.pos; a.at = now;
    } else if (b.action === 'loop') {
      a.loop = b.loop === true;
    } else throw httpError(400, 'action — play, pause, stop, seek, loop или ended.');
    touch(room);
    broadcastAudio(room);
    return sendJson(res, 200, { audio: audioFor(room) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/audio\/([0-9a-f]{8})\/delete$/)) && req.method === 'POST') {
    limit(req, 'audioctl', 300, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Музыкой управляет только нарратор.');
    const a = audioOf(room);
    const t = a.tracks.find((x) => x.id === r[2]);
    if (!t) throw httpError(404, 'Такого трека нет.');
    a.tracks = a.tracks.filter((x) => x !== t);
    try { fs.rmSync(audioFile(room, t), { force: true }); } catch {  }
    if (a.cur === t.id) { a.cur = null; a.playing = false; a.pos = 0; a.at = Date.now(); }
    touch(room);
    broadcastAudio(room);
    return sendJson(res, 200, { audio: audioFor(room) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/draw$/)) && req.method === 'POST') {
    limit(req, 'draw', 600, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const gm = isGm(room, v);
    if (!room.map) throw httpError(409, 'Карты нет: рисовать негде.');
    if (!gm && room.drawPlayers === false) throw httpError(403, 'Нарратор запретил игрокам рисовать на карте.');
    const body = await readJson(req, 60_000);
    const shape = cleanShape(body, room.map);
    if (!shape) throw httpError(400, 'Фигура не принята: вид (pen, circle, rect), цвет #rrggbb, толщина 1–40, точки в пределах карты.');
    const list = drawingsOf(room);
    if (list.length >= MAX_SHAPES) throw httpError(409, `На карте уже ${MAX_SHAPES} фигур: сотрите лишние.`);
    const pts = list.reduce((n, d) => n + (d.pts ? d.pts.length : 0), 0) + (shape.pts ? shape.pts.length : 0);
    if (pts > MAX_POINTS_TOTAL) throw httpError(409, 'Рисунков на карте слишком много: сотрите часть.');
    const d = { ...shape, id: crypto.randomBytes(3).toString('hex'), by: gm ? 'gm' : v.player };
    list.push(d);
    touch(room);
    broadcastDraw(room, 'draw', (cv) => shapeFor(room, cv, d));
    return sendJson(res, 201, { shape: shapeFor(room, v, d) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/draw\/([0-9a-f]{6})\/delete$/)) && req.method === 'POST') {
    limit(req, 'draw', 600, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const list = drawingsOf(room);
    const d = list.find((x) => x.id === r[2]);
    if (!d) throw httpError(404, 'Такой фигуры уже нет.');
    if (!isGm(room, v) && !(d.by !== 'gm' && v.player !== null && d.by === v.player)) throw httpError(403, 'Стереть чужой рисунок может только нарратор.');
    room.drawings = list.filter((x) => x !== d);
    touch(room);
    broadcastDraw(room, 'drawdel', () => ({ id: d.id }));
    return sendJson(res, 200, { ok: true });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/draw\/([0-9a-f]{6})\/edit$/)) && req.method === 'POST') {
    limit(req, 'draw', 600, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Двигать и менять размер рисунков может только нарратор.');
    if (!room.map) throw httpError(409, 'Карты нет.');
    const d = drawingsOf(room).find((x) => x.id === r[2]);
    if (!d) throw httpError(404, 'Такой фигуры уже нет.');
    const body = await readJson(req, 60_000);
    const geom = d.kind === 'pen' ? { pts: body.pts } : d.kind === 'circle' ? { x: body.x, y: body.y, r: body.r } : { x: body.x, y: body.y, w: body.w, h: body.h };
    const shape = cleanShape({ kind: d.kind, color: d.color, sw: d.sw, ...geom }, room.map);
    if (!shape) throw httpError(400, 'Новое положение не принято: числа в пределах карты (радиус и размеры от 1).');
    if (d.kind === 'pen' && shape.pts.length !== d.pts.length) throw httpError(400, 'У штриха нельзя менять число точек: его можно только двигать и растягивать.');
    Object.assign(d, shape);
    touch(room);
    broadcastDraw(room, 'drawedit', (cv) => shapeFor(room, cv, d));
    return sendJson(res, 200, { shape: shapeFor(room, v, d) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/drawset$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 60, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!isGm(room, v)) throw httpError(403, 'Только нарратор.');
    const b = await readJson(req, 1000);
    if (b.clear === true) { room.drawings = []; broadcastDraw(room, 'drawclear', () => ({})); }
    if (typeof b.players === 'boolean') { room.drawPlayers = b.players; broadcastDraw(room, 'drawset', () => ({ players: room.drawPlayers })); }
    touch(room);
    return sendJson(res, 200, { drawings: drawingsFor(room, v), drawPlayers: room.drawPlayers !== false });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/grid$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 240, 60_000);
    const room = getRoom(req, r[1]);
    if (!isGm(room, v)) throw httpError(403, 'Сетку настраивает только нарратор.');
    if (!room.map) throw httpError(409, 'Сначала загрузите карту.');
    const b = await readJson(req);
    const g = room.map.grid;
    const pick = (v, old) => (typeof v === 'number' && Number.isFinite(v) ? v : old);
    room.map.grid = cleanGrid({ size: pick(b.size, g.size), sh: pick(b.sh, g.sh), ox: pick(b.ox, g.ox), oy: pick(b.oy, g.oy), show: b.show !== undefined ? b.show === true : g.show });
    for (const t of room.map.tokens) clampToken(room.map, t);
    touch(room);
    broadcastMap(room);
    return sendJson(res, 200, { map: mapFor(room, v) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/token$/)) && req.method === 'POST') {
    limit(req, 'mapedit', 240, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    if (!room.map) throw httpError(409, 'На столе нет карты.');
    const b = await readJson(req);
    const gm = isGm(room, v);
    if (room.map.tokens.length >= MAP_MAX_TOKENS) throw httpError(409, 'Слишком много фишек.');
    let charId = '', name = visibleText(b.name, 40);
    if (typeof b.charId === 'string' && b.charId) {
      const c = getChar(room, b.charId);
      if (!c || !canSee(room, v, c)) throw httpError(404, 'Персонаж не найден.');
      if (!ownsHero(room, v, c)) throw httpError(403, 'Фишку героя ставит его владелец или нарратор.');
      if (room.map.tokens.some((t) => t.charId === b.charId)) throw httpError(409, 'Фишка этого героя уже на карте.');
      charId = b.charId; name = (c.npc && visibleText(b.name, 40)) || visibleText(c.name, 40) || '?';
    } else if (!gm) throw httpError(403, 'Игрок ставит только фишку своего героя.');
    if (!name) throw httpError(400, 'У фишки должно быть имя.');
    const nchar = charId ? getChar(room, charId) : null;
    const foeLike = gm && (!charId || !!(nchar && nchar.npc));
    const hidden = b.hidden === undefined ? foeLike : b.hidden === true;
    if (hidden && !gm) throw httpError(403, 'Скрытые фишки только у нарратора.');
    const tok = { id: crypto.randomBytes(3).toString('hex'), name, charId, color: COLOR_RE.test(b.color) ? b.color : (charId && !(getChar(room, charId) || {}).npc ? '#3b8ee0' : '#c0392b'),
      size: clampInt(Number(b.size), 1, 4, 1), col: Number(b.col), row: Number(b.row), hidden };
    if (charId) applySizeToToken(room.map, tok, getChar(room, charId));
    if (!Number.isFinite(tok.col)) tok.col = Math.floor(room.map.w / room.map.grid.size / 2);
    if (!Number.isFinite(tok.row)) tok.row = Math.floor(room.map.h / cellH(room.map.grid) / 2);
    clampToken(room.map, tok);
    room.map.tokens.push(tok);
    touch(room);
    broadcastMap(room);
    return sendJson(res, 201, { map: mapFor(room, v), id: tok.id });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/token\/([0-9a-f]{1,12})\/trace$/)) && req.method === 'POST') {
    limit(req, 'maptrace', 1500, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const tok = room.map ? room.map.tokens.find((t) => t.id === r[2]) : null;
    if (!tok || (tok.hidden && !isGm(room, v))) throw httpError(404, 'Фишка не найдена.');
    if (!canMoveToken(room, v, tok)) throw httpError(403, 'Это чужая фишка.');
    const b = await readJson(req);
    if (b.end === true) broadcastTrace(room, tok, null);
    else {
      const col = Number(b.col), row = Number(b.row);
      if (!Number.isInteger(col) || !Number.isInteger(row)) throw httpError(400, 'Клетка указана неверно.');
      const probe = { ...tok, col, row };
      clampToken(room.map, probe);
      broadcastTrace(room, tok, { col: probe.col, row: probe.row });
    }
    return sendJson(res, 200, { ok: true });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/map\/token\/([0-9a-f]{1,12})(\/delete)?$/)) && req.method === 'POST') {
    limit(req, 'maptoken', 400, 60_000);
    const room = getRoom(req, r[1]);
    needPlayer(room, v);
    const gm = isGm(room, v);
    const tok = room.map ? room.map.tokens.find((t) => t.id === r[2]) : null;
    if (!tok || (tok.hidden && !gm)) throw httpError(404, 'Фишка не найдена.');
    if (!canMoveToken(room, v, tok)) throw httpError(403, 'Это чужая фишка.');
    if (r[3]) {
      room.map.tokens = room.map.tokens.filter((t) => t !== tok);
    } else {
      const b = await readJson(req);
      if (!gm && ['name', 'color', 'size', 'hidden'].some((k) => b[k] !== undefined)) throw httpError(403, 'Имя, цвет, размер и скрытность фишки меняет только нарратор.');
      if (b.col !== undefined) tok.col = Number(b.col);
      if (b.row !== undefined) tok.row = Number(b.row);
      if (b.name !== undefined && (!tok.charId || (getChar(room, tok.charId) || {}).npc)) tok.name = visibleText(b.name, 40) || tok.name;
      if (COLOR_RE.test(b.color)) tok.color = b.color;
      if (b.size !== undefined) { tok.size = clampInt(Number(b.size), 1, 4, tok.size); delete tok.baseSize; delete tok.vis; }
      if (b.hidden !== undefined) tok.hidden = b.hidden === true;
      clampToken(room.map, tok);
    }
    touch(room);
    broadcastTrace(room, tok, null);
    broadcastMap(room);
    return sendJson(res, 200, { map: mapFor(room, v) });
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/characters\/([A-Za-z0-9-]{1,40})\/(suitpic|sound\/(?:fantastic|ultimate))(\/delete)?$/)) && req.method === 'POST') {
    limit(req, 'upfile', 40, 600_000);
    const room = getRoom(req, r[1]);
    const ch = needChar(room, v, r[2]);
    if (!ownsHero(room, v, ch)) throw httpError(403, 'Картинку и звуки меняет игрок этого персонажа или нарратор.');
    const del = r[4] === '/delete';
    const isPic = r[3] === 'suitpic';
    const kind = isPic ? null : r[3].slice(6);
    if (del) {
      if (isPic) { dropCharFiles(room, ch.id, 'suit'); delete ch.suit; if (ch.frame) { delete ch.frame.off; if (!Object.keys(ch.frame).length) delete ch.frame; } syncAvatar(ch); }
      else if (ch.snd && ch.snd[kind]) { for (const ext of Object.keys(AUDIO_MIME)) { try { fs.rmSync(path.join(SFX_DIR, room.code, `${ch.id}-${kind}.${ext}`), { force: true }); } catch {  } } delete ch.snd[kind]; }
    } else if (isPic) {
      const buf = await readRaw(req, SUITPIC_MAX, `Картинка слишком большая (до ${SUITPIC_MAX / 1_000_000} МБ).`);
      const ext = sniffImage(buf);
      if (!ext || !Object.hasOwn(PIC_MIME, ext)) throw httpError(415, 'Нужна картинка JPEG, PNG или WebP.');
      dropCharFiles(room, ch.id, 'suit');
      writeUpload(path.join(PICS_DIR, room.code, `${ch.id}.${ext}`), buf);
      ch.suit = { v: crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8), ext, off: ch.suit && ch.suit.off === true };
      syncAvatar(ch);
    } else {
      const buf = await readRaw(req, SFX_MAX, `Звук слишком большой (до ${SFX_MAX / 1_000_000} МБ: это короткий сигнал, не трек).`);
      const ext = sniffAudio(buf);
      if (!ext) throw httpError(415, 'Нужен аудиофайл: MP3, OGG, WAV, M4A, FLAC или WebM.');
      for (const e2 of Object.keys(AUDIO_MIME)) { try { fs.rmSync(path.join(SFX_DIR, room.code, `${ch.id}-${kind}.${e2}`), { force: true }); } catch {  } }
      writeUpload(path.join(SFX_DIR, room.code, `${ch.id}-${kind}.${ext}`), buf);
      if (!ch.snd || typeof ch.snd !== 'object') ch.snd = {};
      ch.snd[kind] = { v: crypto.createHash('sha1').update(buf).digest('hex').slice(0, 8), ext };
    }
    touch(room);
    broadcastCharacters(room);
    if (isPic) broadcastFaces(room);
    return sendJson(res, 200, { character: publicCharacter(ch) });
  }
  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/sound\/([A-Za-z0-9-]{1,40})\/(fantastic|ultimate)$/)) && req.method === 'GET') {
    limit(req, 'sndget', 300, 60_000);
    const room = getRoom(req, r[1]);
    const ch = getChar(room, r[2]);
    const x = ch ? cleanSnd(ch, r[3]) : null;
    if (!x) throw httpError(404, 'Своего звука нет.');
    let st;
    try { st = fs.statSync(sndFile(room, ch, r[3], x)); } catch { throw httpError(404, 'Файл звука недоступен.'); }
    return sendFileRanged(req, res, sndFile(room, ch, r[3], x), AUDIO_MIME[x.ext], st);
  }

  if ((r = m(/^\/api\/rooms\/([A-Za-z0-9]{1,12})\/avatar\/([A-Za-z0-9-]{1,40})$/)) && req.method === 'GET') {
    return serveAvatar(req, res, getRoom(req, r[1]), r[2]);
  }

  throw httpError(404, 'Неизвестный адрес.');
}

const server = http.createServer({ connectionsCheckingInterval: 2000 }, async (req, res) => {
  try {
    setSecurityHeaders(req, res);
    if (typeof req.url !== 'string' || req.url[0] !== '/') throw httpError(400, 'Некорректный адрес.');
    const cut = req.url.search(/[?#]/);
    const pathname = cut === -1 ? req.url : req.url.slice(0, cut);
    const isRead = req.method === 'GET' || req.method === 'HEAD';
    if (isRead && (pathname === '/' || /^\/r\/[A-Za-z0-9]{1,12}\/?$/.test(pathname))) return sendStatic(req, res, 'index');
    if (isRead && (pathname === '/app.js' || pathname === '/app.css' || pathname === '/troubleside.woff' || pathname === '/tech-chip.png' || pathname === '/marvel-die-tex.png' || pathname === '/favicon.ico' || pathname === '/favicon.png' || pathname === '/apple-touch-icon.png' || pathname === '/marvel-logo.png' || pathname === '/fantastic.ogg' || pathname === '/ultimate.ogg')) return sendStatic(req, res, pathname);
    if (isRead && pathname === '/healthz') return sendJson(res, 200, { ok: true, rooms: rooms.size });
    if (pathname.startsWith('/api/')) {
      if (!isRead) checkSameOrigin(req);
      return await handleApi(req, res, pathname);
    }
    return sendJson(res, 404, { error: 'Не найдено.' });
  } catch (e) {
    if (res.headersSent) return res.end();
    const status = e.status || 500;
    if (status === 500) console.error(e);
    sendJson(res, status, { error: status === 500 ? 'Ошибка сервера.' : e.message, ...(status !== 500 && e.extra ? e.extra : {}) });
  }
});

server.requestTimeout = 15_000;
server.headersTimeout = 8_000;
server.keepAliveTimeout = 5_000;
server.maxHeadersCount = 60;

loadRooms();
dropIdleRooms();
setTimeout(async () => {
  const seen = new Set();
  for (const room of rooms.values()) for (const c of Object.values(room.characters || {})) for (const p of [...(c.avatarPaths || [])].reverse()) {
    if (seen.has(p) || seen.size >= 200) continue;
    seen.add(p);
    try { await getAvatar(p); } catch {  }
  }
}, 1500).unref();
setInterval(dropIdleRooms, 6 * 3600_000).unref();

function shutdown() {
  saveNow();
  process.exit(0);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

if (require.main === module) {
  server.listen(PORT, HOST, () => {
    console.log(`Roll Room is listening on http://${HOST}:${PORT}  (data: ${DATA_DIR})`);
    console.log(`Выход к Demiplane: ${outbound.describeProxy(PROXY)}`);
    if (HOST !== '127.0.0.1') console.log('Note: plain HTTP. Put Caddy/nginx with HTTPS in front before sharing widely.');
  });
}

module.exports = { server, extractUuid, clean, characterFromSheet, sniffImage, loadCatalog, autoMultipliers, damageMultOf };
