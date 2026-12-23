(() => {
'use strict';

const $ = (sel, root = document) => root.querySelector(sel);

function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
function svg(tag, props, ...kids) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [k, v] of Object.entries(props || {})) if (v != null && v !== false) el.setAttribute(k, String(v));
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}
function fill(el, ...kids) {
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

const store = {
  get(k, d = '') { try { const v = localStorage.getItem(k); return v === null ? d : v; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch {  } },
};

const KEY_OK = /^[A-Za-z0-9_-]{16,64}$/;
let memoryPlayerKey = null;
const fontOn = () => store.get('rr:font') !== 'std';
const applyFont = () => { const on = fontOn(); document.documentElement.classList.toggle('toon', on); document.documentElement.classList.toggle('std', !on); };
applyFont();
const POP = (() => { const v = new URLSearchParams(location.search).get('sheet'); return v && /^[A-Za-z0-9-]{1,40}$/.test(v) ? v : ''; })();
if (POP) document.documentElement.classList.add('popmode');
const SND = { vol: 0.3, muted: false, el: {} };
{ const v = store.get('rr:sndvol'); if (v !== '' && Number.isFinite(Number(v)) && Number(v) >= 0 && Number(v) <= 1) SND.vol = Number(v); SND.muted = store.get('rr:sndmute') === '1'; }
function rollLevel(e) {
  const d = e && !e.note && Array.isArray(e.dice) && e.dice.length === 3 ? e.dice : null;
  if (!d) return 0;
  if (d.every((x) => (x.marvel ? x.fantastic : x.value === 6))) return 2;
  return d.some((x) => x.fantastic) ? 1 : 0;
}
function ownSoundUrl(kind, charId) {
  if (!charId || store.get('rr:ownsnd') === '0') return null;
  const c = S.party.find((p) => p.id === charId) || S.characters.get(charId);
  const v = c && c.snd && typeof c.snd[kind] === 'string' ? c.snd[kind] : '';
  return /^[0-9a-f]{8}$/.test(v) ? `/api/rooms/${S.code}/sound/${encodeURIComponent(charId)}/${kind}?v=${v}` : null;
}
function ownSoundGain(kind, charId) {
  const c = S.party.find((p) => p.id === charId) || S.characters.get(charId);
  const g = c && c.sndVol && Number(c.sndVol[kind]);
  return Number.isFinite(g) && g >= 0 && g <= 2 ? g : 1;
}
const effVol = (gain, preview) => Math.min(1, Math.max(0, (preview && !(SND.vol > 0) ? 0.3 : SND.vol) * gain));
const SND_MAX_SEC = 8;
function playSound(kind, charId) {
  if (POP || SND.muted || !(SND.vol > 0)) return;
  const dflt = kind === 'ultimate' ? '/ultimate.ogg' : '/fantastic.ogg';
  const own = ownSoundUrl(kind, charId);
  const go = (url, fallback) => {
    try {
      const a = SND.el[url] || (SND.el[url] = new Audio(url));
      a.gain = own && url === own ? ownSoundGain(kind, charId) : 1;
      a.volume = effVol(a.gain); a.currentTime = 0;
      clearTimeout(a.cutTimer);
      if (fallback) a.onerror = () => { a.onerror = null; delete SND.el[url]; go(fallback); };
      a.cutTimer = setTimeout(() => { try { a.pause(); } catch {  } }, SND_MAX_SEC * 1000);
      const p = a.play(); if (p && p.catch) p.catch(() => {  });
    } catch {  }
  };
  go(own || dflt, own ? dflt : null);
}
function rollSound(before, after) {
  const a = rollLevel(before), b = rollLevel(after);
  if (b > a) playSound(b === 2 ? 'ultimate' : 'fantastic', after && after.characterId);
}
{
  let downOn = null;
  const openedAt = new WeakMap();
  new MutationObserver((ms) => { for (const m of ms) if (m.target instanceof HTMLDialogElement && m.target.open) openedAt.set(m.target, performance.now()); }).observe(document, { attributes: true, attributeFilter: ['open'], subtree: true });
  const outside = (d, e) => { const r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
  const fresh = (d) => performance.now() - (openedAt.get(d) || 0) < 400;
  document.addEventListener('pointerdown', (e) => { const d = e.target; downOn = d instanceof HTMLDialogElement && d.open && outside(d, e) && !fresh(d) ? d : null; }, true);
  document.addEventListener('click', (e) => { const d = e.target; if (d instanceof HTMLDialogElement && d.open && downOn === d && outside(d, e)) d.close(); downOn = null; }, true);
}
function fontSwitch() {
  const b = h('button', { class: 'fontsw', type: 'button', text: 'Troubleside', 'aria-pressed': String(fontOn()),
    title: 'Комикс-шрифт Troubleside (по умолчанию); нажмите, чтобы вернуть обычный шрифт на этом устройстве' });
  b.addEventListener('click', () => { store.set('rr:font', fontOn() ? 'std' : 'toon'); applyFont(); b.setAttribute('aria-pressed', String(fontOn())); });
  return b;
}

function soundMenu() {
  const vol = h('input', { class: 'snd-vol', type: 'range', min: '0', max: '1', step: '0.05', value: String(SND.vol), 'aria-label': 'Громкость звуков бросков' });
  const pct = h('span', { class: 'snd-pct', text: Math.round(SND.vol * 100) + '%' });
  vol.addEventListener('input', () => { SND.vol = Number(vol.value); pct.textContent = Math.round(SND.vol * 100) + '%'; store.set('rr:sndvol', String(SND.vol)); for (const a of Object.values(SND.el)) a.volume = effVol(a.gain === undefined ? 1 : a.gain); });
  vol.addEventListener('change', () => playSound('fantastic'));
  const off = h('input', { type: 'checkbox', class: 'snd-off', checked: SND.muted });
  const animBox = h('input', { type: 'checkbox', class: 'snd-anim', checked: store.get('rr:diceanim') !== '0' });
  animBox.addEventListener('change', () => { store.set('rr:diceanim', animBox.checked ? '1' : '0'); });
  const ownBox = h('input', { type: 'checkbox', class: 'snd-own', checked: store.get('rr:ownsnd') !== '0' });
  ownBox.addEventListener('change', () => { store.set('rr:ownsnd', ownBox.checked ? '1' : '0'); });
  off.addEventListener('change', () => { SND.muted = off.checked; store.set('rr:sndmute', SND.muted ? '1' : '0'); sum.classList.toggle('muted', SND.muted); });
  const sum = h('summary', { class: SND.muted ? 'muted' : '', text: 'Звуки', title: 'Звуки Fantastic и Ultimate Fantastic: громкость (только на этом устройстве)' });
  const d = h('details', { class: 'sndset' }, sum,
    h('div', { class: 'snd-pop' },
      h('label', { class: 'snd-row' }, h('span', { text: 'Громкость' }), vol, pct),
      h('label', { class: 'snd-row gt' }, off, h('span', { text: 'Выключить звуки бросков' })),
      h('label', { class: 'snd-row gt', title: 'Кубики летят по экрану у того, кто бросает; остальные видят карточку сразу. Не показывается при «уменьшить движение» в системе.' }, animBox, h('span', { text: 'Показывать полёт кубиков' })),
      h('label', { class: 'snd-row gt', title: 'Игрок может загрузить свой звук для Fantastic на листе. Выключите, если хотите слышать только стандартные' }, ownBox, h('span', { text: 'Свои звуки игроков' })),
      h('div', { class: 'snd-row' },
        h('button', { class: 'ghost', type: 'button', text: 'Fantastic', onclick: () => playSound('fantastic') }),
        h('button', { class: 'ghost', type: 'button', text: 'Ultimate', onclick: () => playSound('ultimate') }))));
  document.addEventListener('pointerdown', (e) => { if (d.open && !d.contains(e.target)) d.open = false; }, true);
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && d.open) d.open = false; });
  return d;
}

function playerKey() {
  let k = store.get('rr:pk');
  if (KEY_OK.test(k)) return k;
  if (memoryPlayerKey) return memoryPlayerKey;
  const b = crypto.getRandomValues(new Uint8Array(18));
  k = btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  memoryPlayerKey = k;
  store.set('rr:pk', k);
  return k;
}
const randomKey = () => {
  const b = crypto.getRandomValues(new Uint8Array(18));
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
};
const roomCodeNow = () => { const m = location.pathname.match(/^\/r\/([A-Za-z0-9]+)/); return m ? m[1].toUpperCase() : ''; };
const gmKeyOf = (code) => { const k = store.get('rr:gk:' + code); return KEY_OK.test(k) ? k : ''; };
const asPlayer = (code) => store.get('rr:asplayer:' + code) === '1';
const gmKeyActive = (code) => (asPlayer(code) ? '' : gmKeyOf(code));
function keyHeaders() {
  const gk = gmKeyActive(roomCodeNow());
  return { 'x-player-key': playerKey(), ...(gk ? { 'x-gm-key': gk } : {}) };
}
function failText(res, data) {
  if (data && data.error) return data.error;
  if (res.status === 413) return 'Прокси перед сервером (nginx) не пропустил файл: ошибка 413. Его предел по умолчанию 1 МБ. Владельцу сервера: добавить `client_max_body_size 30m;` в настройки nginx и перезагрузить его (подробнее в README).';
  return `Ошибка ${res.status}`;
}
const MY_ROLLS = new Set(), MY_MARKS = new Set();
async function api(method, url, body) {
  if (method === 'POST' && /\/roll$/.test(url) && body && typeof body === 'object') {
    const cn = Math.random().toString(36).slice(2, 12);
    MY_MARKS.add(cn); if (MY_MARKS.size > 60) MY_MARKS.delete(MY_MARKS.values().next().value);
    body = { ...body, cn };
  }
  const res = await fetch(url, {
    method,
    headers: { ...keyHeaders(), ...(body ? { 'content-type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  let data = {};
  try { data = await res.json(); } catch {  }
  if (!res.ok) { const err = new Error(failText(res, data)); err.data = data; err.status = res.status; throw err; }
  if (method === 'POST' && /\/roll$/.test(url) && data && data.entry && Number.isInteger(data.entry.id)) { MY_ROLLS.add(data.entry.id); if (MY_ROLLS.size > 60) MY_ROLLS.delete(MY_ROLLS.values().next().value); }
  return data;
}

let toastTimer = null;
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  try { t.hidePopover(); t.showPopover(); } catch {  }
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; try { t.hidePopover(); } catch {  } }, 4500);
}

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const pretty = (slug) => String(slug).split('-').filter(Boolean).map(cap).join(' ');
const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const sign = (n) => (n >= 0 ? '+' + n : String(n));
const own = (obj, key) => !!obj && typeof obj === 'object' && Object.hasOwn(obj, key);
const squash = (s) => String(s).toLowerCase().replace(/(^|[^a-z0-9])and(?![a-z0-9])/g, '$1').replace(/[^a-z0-9]/g, '');
const squashed = new WeakMap();
function lookup(map, slug) {
  if (!map || typeof map !== 'object' || typeof slug !== 'string') return null;
  if (own(map, slug)) return map[slug];
  let idx = squashed.get(map);
  if (!idx) {
    idx = new Map();
    const clash = new Set();
    for (const k of Object.keys(map)) { const q = squash(k); if (idx.has(q)) clash.add(q); else idx.set(q, k); }
    for (const q of clash) idx.delete(q);
    squashed.set(map, idx);
  }
  const k = idx.get(squash(slug));
  return k ? map[k] : null;
}
const nameOf = (names, slug) => (own(names, slug) && typeof names[slug] === 'string' && names[slug]) || pretty(slug);
const powerParts = (c, slug) => {
  const book = nameOf(c.powerNames, slug);
  const alias = own(c.powerAlias, slug) && typeof c.powerAlias[slug] === 'string' ? c.powerAlias[slug] : '';
  return alias && alias.toLowerCase() !== book.toLowerCase() ? { main: alias, orig: book.replace(/\s*\(([^()]*)\)/g, ', $1') } : { main: book, orig: '' };
};
const powerLabel = (c, slug) => { const p = powerParts(c, slug); return p.orig ? `${p.main} (${p.orig})` : p.main; };
const nameBlock = (cls, c, slug) => { const p = powerParts(c, slug); return h('div', { class: cls }, p.main, p.orig ? h('span', { class: 'pw-orig', text: p.orig }) : null); };

const ELEMENTS = {
  air: ['Air', 'цель сбита с ног (prone) на раунд'],
  earth: ['Earth', 'цель движется вдвое медленнее на раунд'],
  electricity: ['Electricity', 'цель оглушена (stunned) на раунд'],
  energy: ['Energy', 'цель ослеплена (blinded) на раунд'],
  fire: ['Fire', 'цель подожжена (ablaze)'],
  force: ['Force', 'у цели trouble на всех действиях на раунд'],
  hellfire: ['Hellfire', 'урон делится поровну между Health и Focus (Hellfire доступен только с тегом Cursed)'],
  ice: ['Ice', 'цель парализована на раунд'],
  iron: ['Iron', 'цель обездвижена (pinned) на раунд'],
  sound: ['Sound', 'цель оглохла (deafened) на раунд'],
  water: ['Water', 'цель застигнута врасплох (surprised) до конца следующего раунда'],
  chemical: ['Chemical', 'цель разъедается (corroding)'],
  toxin: ['Toxin', 'цель отравлена (poisoned)'],
  swarm: ['Swarm', 'цель напугана (frightened)'],
  plants: ['Plants', 'цель схвачена (grabbed)'],
};
const ELEMENT_ALIASES = { chemicals: 'chemical', toxins: 'toxin', swarms: 'swarm' };
const slugOfName = (n) => String(n).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
function powerLookup(c, slug) {
  const direct = lookup(S.catalog.powers, slug);
  const shown = own(c.powerNames, slug) && typeof c.powerNames[slug] === 'string' ? c.powerNames[slug] : '';
  const parens = /^(.*\S)\s*\(([^()]{1,30})\)\s*$/.exec(shown);
  const wordOf = (w) => { const k = ELEMENT_ALIASES[w] || w; return own(ELEMENTS, k) ? k : null; };
  let info = direct, element = null;
  if (parens) element = wordOf(parens[2].trim().toLowerCase());
  if (!info && parens) info = lookup(S.catalog.powers, slugOfName(parens[1]));
  const parts = typeof slug === 'string' ? slug.split('-') : [];
  const tail = parts.length > 2 ? wordOf(parts[parts.length - 1]) : null;
  if (!info && tail) {
    const viaSlug = lookup(S.catalog.powers, parts.slice(0, -1).join('-'));
    if (viaSlug && viaSlug.element === true) { info = viaSlug; element = element || tail; }
  }
  if (!element && tail && info && info.element === true) element = tail;
  return { info, element: info && info.element === true ? element : null };
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch {  }
  const ta = h('textarea', { 'aria-hidden': 'true' });
  ta.value = text;
  ta.style.position = 'fixed'; ta.style.opacity = '0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch {  }
  ta.remove();
  if (!ok) window.prompt('Скопируйте ссылку:', text);
  return ok;
}

const app = $('#app');

function landing() {
  document.title = 'Roll Room';
  const code = h('input', { class: 'field', placeholder: 'КОД', maxlength: '6', 'aria-label': 'Код комнаты' });
  const go = () => { const c = code.value.trim().toUpperCase(); if (c) location.href = '/r/' + encodeURIComponent(c); };
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  const create = h('button', { class: 'primary', type: 'button', text: 'Создать комнату' });
  const openBox = h('input', { type: 'checkbox', 'aria-label': 'Открытая комната: все видят все листы' });
  create.addEventListener('click', async () => {
    create.disabled = true;
    try {
      const gmKey = randomKey();
      const made = await api('POST', '/api/rooms', { open: openBox.checked, gmKey });
      store.set('rr:gk:' + made.code, gmKey);
      location.href = '/r/' + made.code;
    } catch (e) { toast(e.message); create.disabled = false; }
  });
  app.replaceChildren(h('main', {},
    h('section', { class: 'landing' },
      h('h1', {}, 'Roll ', h('b', { class: 'red', text: 'Room' })),
      h('p', { class: 'lead', text: 'Общий стол бросков для Marvel Multiverse RPG. Без регистрации и установки: комната открывается по ссылке, работает на компьютере, телефоне и iPad. Тот, кто создал комнату, становится в ней нарратором: он видит все листы и может делать тайные броски.' }),
      h('div', { class: 'row' }, create),
      h('label', { class: 'openroom' }, openBox, h('span', { text: 'Открытая комната: все видят все листы (по умолчанию игрок видит только своих персонажей)' })),
      h('div', { class: 'join' }, code, h('button', { class: 'ghost', type: 'button', text: 'Войти', onclick: go })))));
}

const S = {
  code: '', abilities: [], characters: new Map(), logIds: new Set(),
  catalog: { powers: {}, traits: {} },
  selected: null, extraMod: 0, notImplemented: [],
  entries: new Map(),
  cards: new Map(),
  sel: null,
  edgeNotes: new Map(),
  spend: new Map(),
  targets: new Map(),
  conditionDefs: {},
  tagChecks: {},
  map: null,
  party: [],
  roster: [],
  you: { open: true, player: true },
  mine: [],
  gmName: '',
  locked: false,
  players: [],
  drawings: [],
  drawPlayers: true,
  audio: { tracks: [], cur: null, playing: false, pos: 0, loop: false },
  handover: new Map(),
  followed: new Set(),
};
let els = {};

function blockedPage(title, text) {
  app.replaceChildren(h('main', {}, h('section', { class: 'landing' },
    h('h1', { text: title }), h('p', { class: 'lead', text }), h('a', { class: 'primary linkbtn', href: '/', text: 'На главную' }))));
}
function askNick(prefill) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'tokdlg nickdlg', 'aria-label': 'Ваш никнейм' });
    const inp = h('input', { class: 'field nick-in', maxlength: '30', autocomplete: 'off', 'aria-label': 'Никнейм' });
    inp.value = prefill || '';
    const err = h('p', { class: 'msg', role: 'alert' });
    const go = () => { const n = inp.value.trim(); if (!n) { err.textContent = 'Напишите никнейм: от 1 до 30 символов.'; return; } dlg.close(); resolve(n); };
    fill(dlg, h('h3', { text: 'Как вас называть за столом?' }),
      h('p', { class: 'hint', text: 'Никнейм увидят все в чате и в списке игроков. Пока вы не загрузили лист, в чате вы пишете под ним, потом от имени персонажа.' }),
      inp, err, h('div', { class: 'row' }, h('button', { class: 'primary nick-go', type: 'button', text: 'Войти за стол', onclick: go })));
    dlg.addEventListener('cancel', (e) => e.preventDefault());
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg); dlg.showModal(); inp.focus(); inp.select();
  });
}

async function enterRoom(code) {
  S.code = code;
  document.title = 'Roll Room · ' + code;
  let state;
  try { state = await api('GET', `/api/rooms/${code}`); }
  catch (e) { return blockedPage(e.status === 403 ? 'Вход закрыт' : 'Комната не найдена', e.message); }
  const known = state.you && typeof state.you.name === 'string' ? state.you.name : '';
  if (known) store.set('rr:player', known);
  else {
    let name = store.get('rr:player').trim();
    for (let tries = 0; ; tries++) {
      if (!name || tries > 0) name = await askNick(name);
      try {
        const j = await api('POST', `/api/rooms/${code}/join`, { name });
        store.set('rr:player', j.name); state.you = { ...state.you, name: j.name }; if (j.gmName) state.gmName = j.gmName;
        break;
      } catch (e) { if (e.status === 403) return blockedPage('Вход закрыт', e.message); toast(e.message); name = ''; }
    }
  }
  try {
    const c = await api('GET', '/api/catalog');
    S.catalog = {
      powers: c.powers && typeof c.powers === 'object' ? c.powers : {},
      traits: c.traits && typeof c.traits === 'object' ? c.traits : {},
    };
  } catch {  }
  buildRoomUi();
  applyState(state);
  connect();
  if (POP) popSheet(POP);
}


function accessPanel() {
  const keyField = (value) => {
    const i = h('input', { class: 'field keyf', readonly: '', 'aria-label': 'Ключ' });
    i.value = value;
    i.addEventListener('focus', () => i.select());
    return i;
  };
  const copyBtn = (field, what) => h('button', { class: 'ghost', type: 'button', text: 'Скопировать', onclick: async () => { if (await copyText(field.value)) toast(what + ' скопирован'); } });
  const rows = [];
  if (gmKeyOf(S.code)) {
    const sw = (label, toPlayer) => h('button', { class: 'vtab' + ((toPlayer ? !S.you.gm : S.you.gm) ? ' on' : ''), type: 'button', text: label, 'aria-pressed': String(toPlayer ? !S.you.gm : S.you.gm),
      onclick: () => { store.set('rr:asplayer:' + S.code, toPlayer ? '1' : '0'); location.reload(); } });
    rows.push(h('div', { class: 'acc-row' }, h('b', { text: 'Роль' }), h('div', { class: 'vtabgrp', role: 'group', 'aria-label': 'Роль в этой комнате' }, sw('Нарратор', false), sw('Игрок', true))),
      h('p', { class: 'hint', text: S.you.gm ? 'Режим игрока покажет комнату так, как её видит игрок: только свои листы, заглушки вместо скрытых бросков. Ключ нарратора останется в браузере.' : 'Сейчас вы смотрите как игрок: ключ нарратора не отправляется. Нажмите «Нарратор», чтобы вернуть права.' }));
  }
  if (S.you.gm) {
    rows.push(h('p', { class: 'hint', text: 'Ключ игрока нужен для ваших собственных персонажей, если они у вас есть. Остальные листы вы видите как нарратор.' }));
  } else if (S.you.open) {
    rows.push(h('p', { class: 'hint', text: 'Открытая комната: все видят листы всех персонажей. Чтобы игрок видел только своих, создайте новую комнату без галочки «Открытая».' }));
  } else {
    rows.push(h('p', { class: 'hint', text: 'Вы видите и меняете только своих персонажей: тех, кого добавили сами или кого вам передали. Список имён и журнал бросков видят все.' }));
  }
  if (!S.you.open) {
    const pf = keyField(playerKey());
    const other = h('input', { class: 'field keyf', placeholder: 'Ключ игрока с другого устройства', 'aria-label': 'Ключ игрока с другого устройства', autocomplete: 'off', spellcheck: 'false' });
    const code = h('input', { class: 'field keyf', placeholder: 'Код передачи (8 знаков)', 'aria-label': 'Код передачи персонажа', maxlength: '8', autocomplete: 'off', spellcheck: 'false' });
    rows.push(
      h('div', { class: 'acc-row' }, h('b', { text: 'Ключ игрока' }), pf, copyBtn(pf, 'Ключ игрока')),
      h('div', { class: 'acc-row' }, other, h('button', { class: 'ghost', type: 'button', text: 'Использовать этот ключ', onclick: () => { const k = other.value.trim(); if (!KEY_OK.test(k)) return toast('Ключ выглядит неверно.'); store.set('rr:pk', k); location.reload(); } })),
      h('p', { class: 'hint', text: 'Ключ игрока открывает ваших персонажей. Чтобы увидеть их на телефоне или другом компьютере, вставьте этот ключ там. Не делитесь им.' }),
      h('div', { class: 'acc-row' }, code, h('button', { class: 'ghost', type: 'button', text: 'Получить персонажа', onclick: async () => {
        try { const { character } = await api('POST', `/api/rooms/${S.code}/claim`, { code: code.value }); code.value = ''; S.characters.set(character.id, character); S.selected = character.id; toast(`${character.name} теперь у вас`); renderChars(); }
        catch (e) { toast(e.message); } } })));
  }
  if (gmKeyOf(S.code)) {
    const gf = keyField(gmKeyOf(S.code));
    rows.push(
      h('div', { class: 'acc-row' }, h('b', { text: 'Ключ нарратора' }), gf, copyBtn(gf, 'Ключ нарратора')),
      h('p', { class: 'hint', text: 'Ключ нарратора: кто его знает, тот ведёт комнату (видит все листы, делает тайные броски, шепчет игрокам). Храните его у себя. Чтобы вести с другого устройства, вставьте этот ключ там.' }));
  } else {
    const gother = h('input', { class: 'field keyf', placeholder: 'Ключ нарратора с другого устройства', 'aria-label': 'Ключ нарратора с другого устройства', autocomplete: 'off', spellcheck: 'false' });
    rows.push(
      h('div', { class: 'acc-row' }, gother, h('button', { class: 'ghost', type: 'button', text: 'Я нарратор', onclick: () => { const k = gother.value.trim(); if (!KEY_OK.test(k)) return toast('Ключ выглядит неверно'); store.set('rr:gk:' + S.code, k); location.reload(); } })),
      S.you.hasGm ? null : h('div', { class: 'acc-row' }, h('button', { class: 'ghost', type: 'button', text: 'Стать нарратором этой комнаты', onclick: async () => {
        const k = randomKey();
        try { await api('POST', `/api/rooms/${S.code}/gm`, { gmKey: k }); store.set('rr:gk:' + S.code, k); location.reload(); }
        catch (e) { toast(e.message); } } }),
      h('span', { class: 'hint', text: 'В комнате пока нет нарратора. Первый, кто нажмёт, получит эту роль.' })));
  }
  return h('div', { class: 'acc-body' }, rows);
}
const roleLabel = () => (S.you.gm ? 'Нарратор' : gmKeyOf(S.code) ? 'Игрок (режим)' : S.you.open ? 'Открытая комната' : 'Игрок');
function accessButton() {
  const icon = svg('svg', { viewBox: '0 0 24 24', width: '20', height: '20', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' },
    svg('circle', { cx: '8', cy: '8', r: '4' }), svg('path', { d: 'M11 11l9 9M16 16l3-3M13.5 13.5l2.5-2.5' }));
  els.accLabel = h('span', { class: 'acc-role' });
  els.accBtn = h('button', { class: 'accbtn', type: 'button', onclick: openAccessDialog }, icon, els.accLabel);
  refreshAccessButton();
  return els.accBtn;
}
function refreshAccessButton() {
  if (!els.accBtn) return;
  els.accLabel.textContent = roleLabel();
  els.accBtn.setAttribute('aria-label', 'Доступ: ' + roleLabel());
  els.accBtn.title = 'Доступ: ключи и роль (' + roleLabel() + ')';
}
function openAccessDialog() {
  const dlg = h('dialog', { class: 'accdlg', 'aria-label': 'Доступ' });
  fill(dlg, h('h3', { text: 'Доступ: ' + roleLabel() }), accessPanel(), h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'Закрыть', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

function buildRoomUi() {
  const player = h('input', { id: 'player', maxlength: '30', placeholder: 'Ваш никнейм', 'aria-label': 'Ваш никнейм' });
  player.value = store.get('rr:player');
  let nickTimer = null;
  player.addEventListener('input', () => {
    store.set('rr:player', player.value);
    refreshChatAs();
    clearTimeout(nickTimer);
    nickTimer = setTimeout(async () => {
      const n = player.value.trim();
      if (!n) return;
      try { const j = await api('POST', `/api/rooms/${S.code}/join`, { name: n }); S.you = { ...S.you, name: j.name }; if (j.gmName) S.gmName = j.gmName; refreshChatAs(); }
      catch (e) { toast(e.message); }
    }, 800);
  });

  els.dot = h('span', { class: 'dot', 'aria-hidden': 'true' });
  els.statusText = h('span', { text: 'подключение…' });

  const copy = h('button', { type: 'button', text: 'Скопировать ссылку' });
  copy.addEventListener('click', async () => { if (await copyText(location.href)) toast('Ссылка скопирована'); });

  els.input = h('input', { class: 'field', placeholder: 'Ссылка на персонажа Demiplane', 'aria-label': 'Ссылка на персонажа Demiplane', autocomplete: 'off', spellcheck: 'false' });
  els.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doImport(els.input.value); });
  els.importBtn = h('button', { class: 'primary', type: 'button', text: 'Импорт' });
  els.importBtn.addEventListener('click', () => doImport(els.input.value));
  els.msg = h('p', { class: 'msg', role: 'status' });
  els.list = h('div', { class: 'sheet' });
  els.roster = h('div', { class: 'rosterbar', role: 'group', 'aria-label': 'Ваши персонажи' });
  els.log = h('div', { class: 'log', 'aria-live': 'polite' });
  els.rules = h('details', { class: 'rules' });

  els.vtabs = h('div', { class: 'vtabs' }, h('div', { class: 'vtabgrp', role: 'group', 'aria-label': 'Раздел' },
    h('button', { class: 'vtab', type: 'button', text: 'Стол', 'data-tab': 'table', onclick: () => setVTab('table') }),
    h('button', { class: 'vtab', type: 'button', text: 'Партия', 'data-tab': 'party', onclick: () => setVTab('party') }),
    h('button', { class: 'vtab', type: 'button', text: 'Нарратор', 'data-tab': 'gm', hidden: true, onclick: () => setVTab('gm') }),
    h('button', { class: 'vtab', type: 'button', text: 'Лист', 'data-tab': 'sheet', onclick: () => setVTab('sheet') })));
  els.gmPanel = h('section', { class: 'panel gmpanel', hidden: true, 'aria-label': 'Панель нарратора' });
  els.npcPanel = h('section', { class: 'panel npcpanel', hidden: true, 'aria-label': 'NPC' });
  els.playersPanel = h('section', { class: 'panel playerspanel', hidden: true, 'aria-label': 'Игроки' });
  els.party = h('div', { class: 'party', 'aria-label': 'Партия' });
  app.replaceChildren(
    h('header', { class: 'top' },
      h('a', { class: 'brand', href: '/' }, 'Roll ', h('b', { text: 'Room' })),
      h('span', { class: 'chip' }, h('code', { text: S.code }), copy),
      h('span', { class: 'status' }, els.dot, els.statusText),
      h('label', { class: 'who' }, 'Ник:', player),
      accessButton(),
      soundMenu(),
      fontSwitch()),
    h('main', {}, h('div', { class: 'layout2' },
      h('section', { class: 'sheetcol' },
        els.vtabs,
        els.ini = h('section', { class: 'initrack', hidden: true, 'aria-label': 'Инициатива' }),
        els.table = h('div', { class: 'tableview', hidden: true }, h('div', { class: 'tablegrid' }, els.mapsec = h('section', { class: 'mapsec', hidden: true, 'aria-label': 'Карта' }), els.dock = buildDock()), els.audio = h('section', { class: 'audiobar', hidden: true, 'aria-label': 'Музыка' })),
        els.partyview = h('div', { class: 'partyview', hidden: true }, els.party),
        els.gmview = h('div', { class: 'gmview', hidden: true }, els.gmPanel, els.playersPanel, els.npcPanel),
        els.sheetview = h('div', { class: 'sheetview' },
          els.roster,
          els.list,
          els.addbox = h('details', { class: 'addchar panel' },
            h('summary', { text: 'Добавить персонажа' }),
            h('div', { class: 'import' },
              els.input,
              h('div', { class: 'row' }, els.importBtn,
                h('button', { class: 'ghost', type: 'button', text: 'Добавить вручную', onclick: () => openEditor(null) })),
              els.msg)))),
      h('aside', { class: 'histcol', id: 'histcol', 'aria-label': 'История бросков и чат' },
        els.histBtn = h('button', { class: 'hist-tab', type: 'button', 'aria-controls': 'histcol', onclick: () => setHist(!histOpen()) },
          h('span', { class: 'hist-chev', 'aria-hidden': 'true' }), els.histBadge = h('span', { class: 'hist-badge', hidden: true })),
        els.histBody = h('div', { class: 'hist-body' },
          h('div', { class: 'loghead' }, h('h2', { text: 'Броски' }),
            h('button', { class: 'ghost', type: 'button', text: 'Бросок без персонажа', title: 'Custom: только три кубика', onclick: () => doCustom(null) }),
            els.rules),
          chatForm(),
          els.log)))));
  applyHist();
}

const histOpen = () => !POP && store.get('rr:hist') === '1';
function setHist(open) { if (POP) return; store.set('rr:hist', open ? '1' : '0'); applyHist(); }
function histTop() {
  const top = document.querySelector('header.top');
  document.documentElement.style.setProperty('--hist-top', Math.max(0, Math.round(top ? top.getBoundingClientRect().bottom : 0)) + 'px');
}
function applyHist() {
  if (!els.histBtn) return;
  const open = histOpen();
  document.body.classList.toggle('hist-open', open);
  els.histBtn.setAttribute('aria-expanded', String(open));
  els.histBtn.setAttribute('aria-label', open ? 'Скрыть историю бросков' : 'Показать историю бросков');
  els.histBtn.title = open ? 'Скрыть историю' : 'Показать историю бросков и чат';
  els.histBody.inert = !open;
  els.histBody.setAttribute('aria-hidden', String(!open));
  histTop();
  if (open) { S.histUnseen = 0; clearNotes(); }
  drawHistBadge();
  if (S.entries) for (const e of S.entries.values()) if (e.edgeLeft > 0 || S.edgeNotes.has(e.id)) edgeNoteSync(e);
}
function drawHistBadge() {
  if (!els.histBadge) return;
  const n = S.histUnseen || 0;
  els.histBadge.hidden = n === 0 || histOpen();
  els.histBadge.textContent = n > 99 ? '99+' : String(n);
}
window.addEventListener('resize', () => histTop());
window.addEventListener('scroll', () => { if (histOpen()) histTop(); }, { passive: true });
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && histOpen() && !document.querySelector('dialog[open]') && els.histBody && els.histBody.contains(document.activeElement)) { setHist(false); els.histBtn.focus(); }
});

function noteHost() {
  if (!els.notes) {
    els.notes = h('div', { class: 'rollnotes', popover: 'manual', role: 'status', 'aria-live': 'polite' });
    document.body.append(els.notes);
  }
  return els.notes;
}
function clearNotes() { if (els.notes) { els.notes.replaceChildren(); try { els.notes.hidePopover(); } catch {  } } }
function previewCard(entry) {
  if (entry.chat) return chatCard(entry);
  if (entry.stub) return stubCard(entry);
  if (entry.note || !Array.isArray(entry.dice)) return null;
  return rollCard({ ...entry, edgeLeft: 0, canEdit: false });
}
function notifyEntry(entry) {
  if (histOpen()) return;
  if (edgeMine(entry)) return;
  const inner = previewCard(entry);
  if (!inner) return;
  S.histUnseen = (S.histUnseen || 0) + 1; drawHistBadge();
  const lvl = !entry.chat && !entry.stub && Array.isArray(entry.dice) ? rollLevel(entry) : 0;
  const host = noteHost();
  const card = h('div', { class: 'rollnote' + (lvl ? ' fant' : '') + (lvl === 2 ? ' ultimate' : ''), role: 'button', tabindex: '0', title: 'Открыть историю',
    onclick: () => { if (POP) card.remove(); else setHist(true); }, onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); if (POP) card.remove(); else setHist(true); } } });
  inner.classList.remove('fresh');
  inner.inert = true;
  card.append(inner);
  const id = entry.characterId, who = id ? (S.characters.get(id) || S.party.find((p) => p.id === id)) : null;
  if (lvl && who) {
    const th = themeOf({ id: who.id, avatarV: who.avatarV || entry.avatarV || '', avatarV0: who.avatarV0, theme: who.theme }).th;
    if (th && /^#[0-9a-f]{6}$/i.test(th.main) && /^#[0-9a-f]{6}$/i.test(th.acc)) { card.style.setProperty('--nc', th.main); card.style.setProperty('--na', th.acc); card.classList.add('themed'); }
  }
  host.prepend(card);
  while (host.children.length > 3) host.lastElementChild.remove();
  try { host.hidePopover(); host.showPopover(); } catch {  }
  setTimeout(() => { card.remove(); if (!host.children.length) { try { host.hidePopover(); } catch {  } } }, 7000);
}

const edgeMine = (e) => !!e && e.edgeLeft > 0 && e.canEdit !== false && !e.stub && !e.note && !e.chat && Array.isArray(e.dice)
  && (MY_ROLLS.has(e.id) || (typeof e.cn === 'string' && MY_MARKS.has(e.cn)) || (!!e.characterId && Array.isArray(S.mine) && S.mine.includes(e.characterId)) || (!!e.byGm && isGmView()));
function edgeHost() {
  if (!els.edgeNotes) {
    els.edgeNotes = h('div', { class: 'edgenotes', popover: 'manual', role: 'region', 'aria-label': 'Edge ждёт вашего выбора', 'aria-live': 'polite' });
    document.body.append(els.edgeNotes);
  }
  return els.edgeNotes;
}
function edgeHostShow() {
  const host = els.edgeNotes;
  if (!host) return;
  if (!host.children.length) { try { host.hidePopover(); } catch {  } return; }
  try { host.hidePopover(); host.showPopover(); } catch {  }
}
const EDGE_MIN = new Set();
function edgeNoteSync(entry) {
  if (!entry || !Number.isInteger(entry.id)) return;
  const old = S.edgeNotes.get(entry.id);
  if (edgeMine(entry) && histOpen()) {
    if (old) { old.remove(); S.edgeNotes.delete(entry.id); edgeHostShow(); }
    return;
  }
  if (edgeMine(entry)) {
    const n = entry.edgeLeft, folded = EDGE_MIN.has(entry.id);
    const fold = (on) => { if (on) EDGE_MIN.add(entry.id); else EDGE_MIN.delete(entry.id); edgeNoteSync(S.entries.get(entry.id) || entry); };
    let node;
    if (folded) {
      node = h('button', { class: 'edgenote min', type: 'button', 'data-id': String(entry.id), title: 'Развернуть: выбрать кубик для Edge', onclick: () => fold(false) },
        h('b', { class: 'en-tag', text: `EDGE ×${n}` }), h('span', { class: 'en-text', text: 'ждёт вашего выбора' }));
    } else {
      const card = rollCard({ ...entry }, null);
      card.classList.remove('fresh', 'updated');
      node = h('div', { class: 'edgenote', 'data-id': String(entry.id) },
        h('div', { class: 'en-head' },
          h('b', { class: 'en-tag', text: `EDGE ×${n}` }),
          h('span', { class: 'en-text', text: n > 1 ? `Выберите кубики, которые перебросить (осталось ${n}), или оставьте бросок как есть.` : 'Нажмите на кубик, который хотите перебросить, или оставьте бросок как есть.' }),
          h('button', { class: 'en-fold', type: 'button', text: '−', title: 'Свернуть (Edge останется ждать)', 'aria-label': 'Свернуть карточку Edge', onclick: () => fold(true) })),
        card);
    }
    const host = edgeHost();
    if (old && old.isConnected) old.replaceWith(node); else host.prepend(node);
    S.edgeNotes.set(entry.id, node);
    edgeHostShow();
    return;
  }
  EDGE_MIN.delete(entry.id);
  if (!old) return;
  S.edgeNotes.delete(entry.id);
  if (!old.isConnected) return;
  const done = h('div', { class: 'edgenote done', 'data-id': String(entry.id) },
    h('div', { class: 'en-head' }, h('b', { class: 'en-tag', text: 'EDGE' }), h('span', { class: 'en-text', text: 'Готово: вот итог броска.' })),
    (() => { const c = rollCard({ ...entry, edgeLeft: 0, canEdit: false }, null); c.classList.remove('fresh', 'updated'); c.inert = true; return c; })());
  old.replaceWith(done);
  setTimeout(() => { done.remove(); edgeHostShow(); }, 4500);
}

function parseInt0(text) {
  const m = /^\s*([+\-\u2212\u2013]?)\s*(\d{1,6})\s*$/.exec(String(text ?? ''));
  if (!m) return null;
  const v = Number(m[2]);
  return m[1] === '-' || m[1] === '\u2212' || m[1] === '\u2013' ? -v : v;
}
const isGmView = () => !!(S.you && S.you.gm);
function vtab() {
  const v = store.get('rr:vtab:' + S.code);
  if (v === 'gm' && !isGmView()) return 'sheet';
  return v === 'table' || v === 'sheet' || v === 'party' || v === 'gm' ? v : (isGmView() ? 'table' : 'sheet');
}
function enterAnim(el) {
  if (!el || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  el.addEventListener('animationend', () => el.classList.remove('enter'), { once: true });
  setTimeout(() => el.classList.remove('enter'), 600);
}
function setVTab(t) { store.set('rr:vtab:' + S.code, t); applyVTab(); }
let lastVTab = null;
function applyVTab() {
  if (!els.table) return;
  const t = vtab();
  const changed = lastVTab !== null && lastVTab !== t;
  lastVTab = t;
  els.sheetview.hidden = t !== 'sheet';
  els.table.hidden = t !== 'table';
  els.partyview.hidden = t !== 'party';
  els.gmview.hidden = t !== 'gm';
  if (t === 'table') renderDock();
  if (t === 'table' && MV.needFit) fitMap();
  if (changed) enterAnim({ sheet: els.sheetview, table: els.table, party: els.partyview, gm: els.gmview }[t]);
  for (const b of els.vtabs.querySelectorAll('.vtab')) { if (b.dataset.tab === 'gm') b.hidden = !isGmView(); const on = b.dataset.tab === t; b.classList.toggle('on', on); b.setAttribute('aria-pressed', String(on)); }
}

function partyNow() {
  const base = S.party.length ? S.party : [...S.characters.values()].filter((c) => !c.npc);
  return base.map((p) => {
    const c = S.characters.get(p.id);
    if (!c) return p;
    return { ...p, rank: c.rank ?? p.rank, health: c.health ?? p.health, healthMax: maxOf(c, 'health').value ?? p.healthMax, focus: c.focus ?? p.focus,
      focusMax: maxOf(c, 'focus').value ?? p.focusMax, conditions: Array.isArray(c.conditions) ? c.conditions : p.conditions,
      theme: c.theme === undefined ? p.theme : c.theme };
  });
}

function meter(label, cur, max, cls) {
  const pct = Number.isInteger(cur) && Number.isInteger(max) && max > 0 ? Math.max(0, Math.min(100, Math.round(cur / max * 100))) : 0;
  const bar = h('span', { class: 'pm-bar', 'aria-hidden': 'true' }, h('span', { class: 'pm-fill' }));
  bar.firstChild.style.setProperty('width', pct + '%');
  return h('div', { class: 'pmeter ' + cls, role: 'group', 'aria-label': `${label}: ${Number.isInteger(cur) ? cur : 'не указано'}${Number.isInteger(max) ? ' из ' + max : ''}` },
    h('span', { class: 'pm-l', text: label }),
    h('span', { class: 'pm-v', text: Number.isInteger(cur) ? `${cur}${Number.isInteger(max) ? '/' + max : ''}` : '—' }), bar);
}

S.quick = new Map();
function partyCard(p) {
  const defs = condDefs();
  const mine = S.characters.has(p.id);
  const gm = isGmView();
  const conds = (Array.isArray(p.conditions) ? p.conditions : []).map((k) => (own(defs, k.id) ? defs[k.id].ru : k.id) + (k.n > 1 ? ' ×' + k.n : ''));
  const q = S.quick.get(p.id) || { stat: 'health', n: '' };
  const kids = [
    h('div', { class: 'pc-head' }, avatarFor(p), h('div', { class: 'pc-who' }, h('b', { class: 'pc-name', text: p.name }),
      h('span', { class: 'pc-sub', text: [Number.isInteger(p.rank) ? 'Rank ' + p.rank : '', p.claimed ? '' : 'без игрока'].filter(Boolean).join(' · ') }))),
    meter('Health', p.health, p.healthMax, 'hp'),
    meter('Focus', p.focus, p.focusMax, 'fp'),
    h('div', { class: 'pc-conds' }, conds.length ? conds.map((n) => h('span', { class: 'ct-chip', text: n })) : h('span', { class: 'ct-none', text: 'Нет состояний' })),
  ];
  const acts = [];
  if (mine) acts.push(h('button', { class: 'ghost', type: 'button', text: 'Открыть лист', onclick: () => { select(p.id); setVTab('sheet'); } }));
  if (gm && mine) {
    acts.push(h('button', { class: 'ghost', type: 'button', text: 'Состояния', onclick: () => openCondDialog(p.id) }));
    const stat = h('select', { class: 'field pq-s', 'aria-label': `Что менять у ${p.name}` },
      h('option', { value: 'health', text: 'Health' }), h('option', { value: 'focus', text: 'Focus' }));
    stat.value = q.stat;
    const n = h('input', { class: 'field pq-n', type: 'text', maxlength: '6', inputmode: 'numeric', autocomplete: 'off', placeholder: '0', 'aria-label': `Сколько у ${p.name}`, 'data-pid': p.id });
    n.value = q.n;
    const keep = () => S.quick.set(p.id, { stat: stat.value, n: n.value });
    stat.addEventListener('change', keep); n.addEventListener('input', keep);
    const go = (dir) => {
      const v = parseInt0(n.value);
      if (v === null || v < 1) return toast('Впишите число больше нуля, например 5 или +5');
      S.quick.set(p.id, { stat: stat.value, n: '' });
      act(S.characters.get(p.id), 'hit', { stat: stat.value, [dir < 0 ? 'damage' : 'heal']: v });
    };
    kids.push(h('div', { class: 'pc-quick' }, stat, n,
      h('button', { class: 'dmg', type: 'button', text: 'Урон', onclick: () => go(-1) }),
      h('button', { class: 'heal', type: 'button', text: 'Лечение', onclick: () => go(1) })));
  }
  const nm = p.nm && (p.nm.edge || p.nm.trouble) ? p.nm : null;
  if (nm) kids.push(h('div', { class: 'pc-nm', title: 'Нарратор накинул: применится к следующей проверке и сгорит' },
    'Следующая проверка: ', nm.edge ? h('span', { class: 'nm-edge', text: `Edge ×${nm.edge}` }) : null, nm.trouble ? h('span', { class: 'nm-trouble', text: `Trouble ×${nm.trouble}` }) : null));
  if (gm && (mine || p.npc)) kids.push(nextModBar(p, nm));
  if (acts.length) kids.push(h('div', { class: 'pc-acts' }, acts));
  return h('article', { class: 'pcard' + (mine ? ' mine' : '') }, kids);
}

async function setNextMod(id, edge, trouble) {
  try { await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(id)}/next-mod`, { edge, trouble }); }
  catch (e) { toast(e.message); }
}
function nextModBar(p, nm) {
  const e = nm ? nm.edge : 0, t = nm ? nm.trouble : 0;
  const step = (kind, d) => h('button', { class: 'ghost nm-step', type: 'button', text: d > 0 ? '+' : '−', 'aria-label': `${d > 0 ? 'Добавить' : 'Убрать'} ${kind === 'edge' ? 'Edge' : 'Trouble'} следующей проверке ${p.name}`,
    onclick: () => setNextMod(p.id, Math.max(0, Math.min(3, e + (kind === 'edge' ? d : 0))), Math.max(0, Math.min(3, t + (kind === 'trouble' ? d : 0)))) });
  return h('div', { class: 'pc-nmbar', 'data-pid': p.id }, h('span', { class: 'nm-l', text: 'Следующей проверке:' }),
    h('span', { class: 'nm-grp' }, 'Edge', step('edge', -1), h('b', { class: 'nm-n', text: String(e) }), step('edge', 1)),
    h('span', { class: 'nm-grp' }, 'Trouble', step('trouble', -1), h('b', { class: 'nm-n', text: String(t) }), step('trouble', 1)),
    e || t ? h('button', { class: 'ghost nm-clear', type: 'button', text: 'Снять', onclick: () => setNextMod(p.id, 0, 0) }) : null);
}

const npcsNow = () => (isGmView() ? [...S.characters.values()].filter((c) => c.npc) : []);
function npcView(c) {
  return { id: c.id, name: c.name, rank: c.rank, avatarV: c.avatarV, claimed: true, npc: true, avatarV0: c.avatarV0, fr: c.fr, nm: c.nextMod || null, health: c.health, healthMax: maxOf(c, 'health').value, focus: c.focus,
    focusMax: maxOf(c, 'focus').value, conditions: Array.isArray(c.conditions) ? c.conditions : [] };
}
function npcRoll(characterId) {
  const c = S.characters.get(characterId);
  if (!c || !c.npc || !isGmView()) return {};
  if (G.npcVis === 'open') return {};
  if (G.npcVis === 'hero') {
    if (!G.targets.size) { toast('Бросок «против героев»: отметьте героев в блоке «Против кого» (панель NPC или лист NPC).'); return null; }
    return { vis: 'hero', targets: [...G.targets] };
  }
  return { vis: 'hidden' };
}
function fillNpcTargets(box) {
  const list = partyNow();
  for (const id of [...G.targets]) if (!list.some((p) => p.id === id)) G.targets.delete(id);
  box.hidden = G.npcVis !== 'hero';
  box.replaceChildren(h('legend', { text: 'Против кого' }), ...list.map((p) => {
    const cb = h('input', { type: 'checkbox', 'aria-label': `Против ${p.name}` });
    cb.checked = G.targets.has(p.id);
    cb.addEventListener('change', () => { if (cb.checked) G.targets.add(p.id); else G.targets.delete(p.id); for (const o of document.querySelectorAll('.npct input')) if (o !== cb && o.getAttribute('aria-label') === cb.getAttribute('aria-label')) o.checked = cb.checked; });
    return h('label', { class: 'gt' }, cb, h('span', { text: p.name }));
  }));
}
function syncNpcVis() {
  for (const sel of document.querySelectorAll('select.npcvis')) sel.value = G.npcVis;
  for (const box of document.querySelectorAll('.npct')) fillNpcTargets(box);
  for (const hint of document.querySelectorAll('.npcvis-hint')) hint.textContent = NPC_VIS_HINT[G.npcVis];
}
const NPC_VIS_HINT = {
  hidden: 'Игроки не узнают, что бросок был. Karma на него потратить нельзя.',
  hero: 'Игроки увидят «Нарратор бросил против …», но не кубики; выбранные герои могут потратить Karma вслепую.',
  open: 'Бросок виден всем, как бросок игрока (с именем NPC).',
};
function npcVisBox() {
  const sel = h('select', { class: 'field npcvis', 'aria-label': 'Кто увидит броски NPC' },
    h('option', { value: 'hidden', text: 'Тайно: видит только нарратор' }),
    h('option', { value: 'hero', text: 'Против героев: заглушка и Karma вслепую' }),
    h('option', { value: 'open', text: 'Открыто: видят все' }));
  sel.value = G.npcVis;
  sel.addEventListener('change', () => { G.npcVis = sel.value; syncNpcVis(); });
  const targets = h('fieldset', { class: 'gtargets npct', hidden: true });
  fillNpcTargets(targets);
  return h('div', { class: 'npcvisbox' }, h('label', { class: 'gf wide' }, h('span', { text: 'Кто видит броски NPC' }), sel), h('p', { class: 'hint npcvis-hint', text: NPC_VIS_HINT[G.npcVis] }), targets);
}

async function placeNpc(c) {
  if (!S.map) return toast('Сначала откройте карту или пустой стол (вкладка «Стол»).');
  const alias = window.prompt('Как назвать фишку? Игроки увидят только это имя, не имя листа.', c.name);
  if (alias === null) return;
  const at = els.mapvp && els.mapvp.clientWidth ? centreCell() : {};
  try { const out = await mapPost('token', { charId: c.id, name: alias.trim() || c.name, ...at }); setMap(out.map); MV.sel = out.id; toast(`Фишка «${alias.trim() || c.name}» на карте, скрыта от игроков: покажите её кнопкой «Показать игрокам».`); }
  catch (e) { toast(e.message); }
}
async function cloneNpc(c) {
  try { const out = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/clone`, {}); S.characters.set(out.character.id, out.character); renderChars(); toast(`Создан «${out.character.name}»: свои Health и Focus.`); }
  catch (e) { toast(e.message); }
}
function npcCard(c) {
  const art = partyCard(npcView(c));
  art.classList.add('npc');
  const st = c.stats && c.stats.abilities ? c.stats.abilities : {};
  const sign = (n) => (n > 0 ? '+' + n : String(n));
  const rolls = h('div', { class: 'npc-rolls', role: 'group', 'aria-label': `Броски: ${c.name}` }, S.abilities.map((a) => {
    const row = st[a] || { score: c.abilities[a] || 0, nc: c.abilities[a] || 0, def: 10 + (c.abilities[a] || 0) };
    const shown = ATTACKERS.includes(a) ? row.score : row.nc;
    return h('div', { class: 'npc-ab' },
      h('button', { class: 'abchip', type: 'button', title: `Проверка ${cap(a)}: бросок d616 + ${sign(row.nc)} (Non-combat). Edge и Trouble листа учитываются.`, onclick: () => doRoll(c.id, a, null, { attack: false }) },
        h('span', { class: 'ab-n', text: cap(a) }), h('b', { class: 'ab-v', text: sign(shown) }), h('span', { class: 'ab-d', text: 'Def ' + row.def })),
      ATTACKERS.includes(a) ? h('button', { class: 'atkchip', type: 'button', text: '⚔', title: `Атака ${cap(a)}: бросок и расчёт урона`, 'aria-label': `Атака ${cap(a)}`, onclick: () => doRoll(c.id, a, null, { attack: true }) }) : null);
  }));
  rolls.append(h('button', { class: 'abchip inichip', type: 'button', title: 'Initiative: d616 + Vigilance. Итог попадёт в трекер под именем NPC (второй такой же: «Rhino 2»); кубики видит тот, кому разрешён бросок.', onclick: () => doRoll(c.id, 'vigilance', null, { initiative: true }) },
    h('span', { class: 'ab-n', text: 'Initiative' }), h('b', { class: 'ab-v', text: sign(((st.vigilance || {}).score ?? c.abilities.vigilance ?? 0)) })));
  const quick = art.querySelector('.pc-quick');
  if (quick) art.insertBefore(rolls, quick); else art.append(rolls);
  const acts = art.querySelector('.pc-acts') || art.appendChild(h('div', { class: 'pc-acts' }));
  acts.append(h('button', { class: 'ghost', type: 'button', text: 'На карту', onclick: () => placeNpc(c) }), h('button', { class: 'ghost', type: 'button', text: 'Дубликат', title: 'Ещё один такой же, со своими Health и Focus', onclick: () => cloneNpc(c) }));
  return art;
}
const NPC_BOOKMARKLET = "javascript:(function(){var s=[].slice.call(document.scripts).map(function(x){return x.textContent}).filter(function(t){return t.indexOf('npcSheetContent')>-1});"
  + "if(!s.length){alert('Roll Room: на этой странице нет листа NPC. Откройте страницу самого NPC, обновите её (F5) и нажмите закладку снова.');return}"
  + "var j=JSON.stringify({rrNpcPage:'<!doctype html><html><body>'+s.map(function(t){return '<script>'+t+'<\\/script>'}).join('')+'</body></html>'});"
  + "function ok(){alert('Roll Room: лист NPC скопирован ('+Math.round(j.length/1024)+' КБ). Вернитесь в Roll Room и нажмите Ctrl+V в поле «Вставьте сюда».')}"
  + "function old(){var a=document.createElement('textarea');a.value=j;a.style.position='fixed';a.style.opacity=0;document.body.appendChild(a);a.select();var r=false;try{r=document.execCommand('copy')}catch(e){}a.remove();r?ok():alert('Roll Room: браузер не дал скопировать. Попробуйте способ с файлом.')}"
  + "(navigator.clipboard&&navigator.clipboard.writeText)?navigator.clipboard.writeText(j).then(ok,old):old()})()";
const NPC_PAGE_MAX = 650_000;
function npcPageFrom(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  if (text[0] === '{') {
    try { const o = JSON.parse(text); if (o && typeof o.rrNpcPage === 'string') return o.rrNpcPage; } catch {  }
    return null;
  }
  if (!text.includes('npcSheetContent')) return null;
  const parts = [];
  for (let i = text.indexOf('<script'); i >= 0; i = text.indexOf('<script', i + 7)) {
    const from = text.indexOf('>', i) + 1, to = text.indexOf('</script', from);
    if (from <= 0 || to < 0) break;
    const body = text.slice(from, to);
    if (body.includes('npcSheetContent')) parts.push(body);
    i = to;
  }
  return parts.length ? '<!doctype html><html><body>' + parts.map((t) => '<script>' + t + '</script>').join('') + '</body></html>' : null;
}
async function importNpcPage(raw) {
  const page = npcPageFrom(raw);
  if (!page) return npcMsg('Это не похоже на лист NPC. Нужно то, что копирует закладка «→ Roll Room» со страницы NPC, или сохранённая страница NPC (Ctrl+S).', 'err');
  if (page.length > NPC_PAGE_MAX) return npcMsg('Данных слишком много для одного листа NPC.', 'err');
  npcMsg('Загружаю лист NPC…');
  try {
    const { character } = await api('POST', `/api/rooms/${S.code}/import-page`, { page });
    S.characters.set(character.id, character);
    renderNpcList(); renderChars();
    npcMsg(`Загружен: ${character.name}.`, 'ok');
  } catch (e) { npcMsg(e.message, 'err'); }
}
function npcHelp() {
  const link = h('a', { class: 'bm', href: NPC_BOOKMARKLET, draggable: 'true', text: '→ Roll Room', title: 'Перетащите эту кнопку на панель закладок' });
  link.addEventListener('click', (e) => { e.preventDefault(); toast('Не нажимайте здесь: перетащите кнопку на панель закладок и нажимайте её уже на странице NPC.'); });
  const paste = h('textarea', { class: 'field npc-paste', rows: '2', placeholder: 'Вставьте сюда (Ctrl+V) то, что скопировала закладка', 'aria-label': 'Вставьте данные листа NPC', spellcheck: 'false' });
  paste.addEventListener('paste', (e) => { e.preventDefault(); importNpcPage(e.clipboardData ? e.clipboardData.getData('text') : ''); });
  paste.addEventListener('input', () => { const t = paste.value; paste.value = ''; if (t.trim()) importNpcPage(t); });
  const file = h('input', { type: 'file', class: 'npc-file', accept: '.html,.htm,.txt,.json', 'aria-label': 'Файл страницы NPC' });
  file.addEventListener('change', async () => {
    const f = file.files && file.files[0]; file.value = '';
    if (!f) return;
    if (f.size > 25_000_000) return npcMsg('Файл слишком большой для страницы NPC.', 'err');
    importNpcPage(await f.text());
  });
  const copy = h('button', { class: 'ghost', type: 'button', text: 'Скопировать код закладки', onclick: async () => { try { await navigator.clipboard.writeText(NPC_BOOKMARKLET); toast('Код закладки скопирован'); } catch { toast('Не удалось скопировать'); } } });
  els.npcHelp = h('details', { class: 'npchelp', open: '' },
    h('summary', { text: 'Загрузить NPC с Demiplane: закладка или HTML-файл' }),
    h('p', { class: 'hint', text: 'Листы NPC Demiplane отдаёт только вошедшему в аккаунт, а сервер Roll Room войти не может. Поэтому данные берём из вашего браузера, где вы уже вошли: пароль и cookie Demiplane в Roll Room не попадают.' }),
    h('ol', { class: 'npcsteps' },
      h('li', {}, 'Один раз: перетащите кнопку ', link, ' на панель закладок (или ', copy, ' и вставьте код в адрес новой закладки).'),
      h('li', { text: 'Откройте страницу NPC на Demiplane, нажмите F5 (чтобы страница загрузилась целиком), затем нажмите закладку.' }),
      h('li', { text: 'Вернитесь сюда и вставьте в поле ниже (Ctrl+V). Лист загрузится сам. Следующий NPC: те же шаги 2–3.' })),
    paste,
    h('p', { class: 'hint', text: 'Запасной способ: на странице NPC нажмите Ctrl+S (тип «Веб-страница, только HTML»), затем выберите файл:' }),
    file);
  return els.npcHelp;
}
function npcMsg(text, kind = '') { if (els.npcMsg) { els.npcMsg.textContent = text; els.npcMsg.className = 'msg npcmsg ' + kind; } }
function buildNpcPanel() {
  if (!els.npcPanel) return;
  if (!isGmView()) { els.npcPanel.replaceChildren(); els.npcPanel.hidden = true; return; }
  if (els.npcPanel.firstChild) return;
  els.npcPanel.hidden = false;
  els.npcMsg = h('p', { class: 'msg npcmsg' });
  els.npcList = h('div', { class: 'npc-list' });
  fill(els.npcPanel, h('h3', { text: 'NPC и враги' }),
    h('p', { class: 'hint', text: 'Листы NPC видите только вы.' }),
    h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'Создать вручную', onclick: () => openEditor(null, true) }),
      h('button', { class: 'ghost', type: 'button', text: 'Initiative всем NPC', title: 'Бросить Initiative за каждого NPC по очереди (видимость: как выбрано ниже)', onclick: async () => { for (const n of npcsNow()) await doRoll(n.id, 'vigilance', null, { initiative: true }); } })), els.npcMsg,
    npcVisBox(), npcHelp(), els.npcList);
  renderNpcList();
}
function renderNpcList() {
  if (!els.npcList) return;
  const act0 = document.activeElement;
  const keepId = act0 && act0.classList && act0.classList.contains('pq-n') && els.npcList.contains(act0) ? act0.dataset.pid : null;
  const list = npcsNow();
  els.npcList.replaceChildren(...(list.length ? list.map(npcCard) : [h('p', { class: 'empty', text: 'NPC пока нет. Загрузите лист закладкой или HTML-файлом либо создайте вручную.' })]));
  if (keepId) { const el = els.npcList.querySelector(`.pq-n[data-pid="${CSS.escape(keepId)}"]`); if (el) el.focus(); }
  for (const box of document.querySelectorAll('.npct')) fillNpcTargets(box);
}

const iniPhaseText = (c) => (c.phase === 'setup' ? 'бой ещё не начат' : c.phase === 'bonus' ? 'бонусный раунд: ходят только Fantastic' : 'раунд ' + c.round);
async function iniPost(body) {
  try { const out = await api('POST', `/api/rooms/${S.code}/combat`, body); S.combat = out.combat; S.combatPrev = out.combatPrev || null; renderIni(); }
  catch (e) { toast(e.message); }
}
function iniAddForm() {
  if (els.iniAdd) return els.iniAdd;
  const name = h('input', { class: 'field', type: 'text', maxlength: '60', placeholder: 'Имя врага', 'aria-label': 'Имя врага' });
  const total = h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Итог', 'aria-label': 'Итог Initiative' });
  const mod = h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Мод.', 'aria-label': 'Initiative Modifier (Vigilance), для ничьей' });
  const fant = h('input', { type: 'checkbox', 'aria-label': 'Fantastic на Initiative' });
  const go = async () => {
    const t = parseInt0(total.value), m = mod.value.trim() === '' ? 0 : parseInt0(mod.value);
    if (!name.value.trim() || t === null || m === null) return toast('Нужны имя и итог Initiative (целое число).');
    await iniPost({ action: 'add', name: name.value, total: t, mod: m, fantastic: fant.checked });
    name.value = ''; total.value = ''; mod.value = ''; fant.checked = false;
  };
  for (const el of [name, total, mod]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  els.iniAdd = h('details', { class: 'ini-add' }, h('summary', { text: '+ Враг без листа' }),
    h('div', { class: 'row' }, name, total, mod, h('label', { class: 'gt' }, fant, h('span', { text: 'Fantastic' })), h('button', { class: 'ghost', type: 'button', text: 'Добавить', onclick: go })));
  return els.iniAdd;
}
function iniAddChar() {
  const have = new Set(((S.combat && S.combat.items) || []).map((i) => i.charId).filter(Boolean));
  const list = [...partyNow(), ...npcsNow().map((n) => ({ ...n, npc: true }))].filter((p, k, all) => !have.has(p.id) && all.findIndex((q) => q.id === p.id) === k);
  if (!els.iniChar) {
    els.iniChar = { sel: h('select', { class: 'field', 'aria-label': 'Кого вернуть в бой' }), total: h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Итог', 'aria-label': 'Итог Initiative' }),
      mod: h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', placeholder: 'Мод.', 'aria-label': 'Initiative Modifier' }), fant: h('input', { type: 'checkbox', 'aria-label': 'Fantastic на Initiative' }) };
    const e = els.iniChar;
    const go = async () => {
      const t = parseInt0(e.total.value), m = e.mod.value.trim() === '' ? 0 : parseInt0(e.mod.value);
      if (!e.sel.value || t === null || m === null) return toast('Выберите персонажа и впишите итог Initiative (целое число).');
      await iniPost({ action: 'addchar', charId: e.sel.value, total: t, mod: m, fantastic: e.fant.checked });
      e.total.value = ''; e.mod.value = ''; e.fant.checked = false;
    };
    for (const el of [e.total, e.mod]) el.addEventListener('keydown', (ev) => { if (ev.key === 'Enter') { ev.preventDefault(); go(); } });
    e.box = h('details', { class: 'ini-addchar' }, h('summary', { text: '+ Вернуть персонажа в бой' }),
      h('div', { class: 'row' }, e.sel, e.total, e.mod, h('label', { class: 'gt' }, e.fant, h('span', { text: 'Fantastic' })), h('button', { class: 'ghost ini-addchar-go', type: 'button', text: 'Добавить', onclick: go })),
      h('small', { class: 'hint', text: 'Число стоит, пока этот персонаж не бросит Initiative сам.' }));
  }
  const e = els.iniChar, prev = e.sel.value;
  e.sel.replaceChildren(h('option', { value: '', text: list.length ? 'Кого вернуть…' : 'Все уже в бою' }), ...list.map((p) => h('option', { value: p.id, text: p.name + (p.npc ? ' (NPC)' : '') })));
  e.sel.value = list.some((p) => p.id === prev) ? prev : '';
  return e.box;
}
function askIni(it) {
  const dlg = h('dialog', { class: 'askdlg' });
  const total = h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Итог Initiative' });
  const mod = h('input', { class: 'field sm', type: 'text', inputmode: 'numeric', autocomplete: 'off', 'aria-label': 'Initiative Modifier' });
  const fant = h('input', { type: 'checkbox', 'aria-label': 'Fantastic на Initiative' });
  total.value = String(it.total); mod.value = String(it.mod || 0); fant.checked = !!it.fant;
  const save = () => { const t = parseInt0(total.value), m = mod.value.trim() === '' ? 0 : parseInt0(mod.value); if (t === null || m === null) return toast('Итог и модификатор: целые числа.'); dlg.close(); iniPost({ action: 'setini', id: it.id, total: t, mod: m, fantastic: fant.checked }); };
  for (const el of [total, mod]) el.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); save(); } });
  fill(dlg, h('h3', { text: `Initiative: ${it.name}` }),
    h('label', { class: 'ask-aimrow' }, h('span', { text: 'Итог' }), total),
    h('label', { class: 'ask-aimrow' }, h('span', { text: 'Модификатор (для ничьей)' }), mod),
    h('label', { class: 'gt' }, fant, h('span', { text: 'Fantastic (ходит и в бонусном раунде)' })),
    h('small', { class: 'hint', text: 'Число станет таким, пока этот участник не бросит Initiative заново.' }),
    h('div', { class: 'row' }, h('button', { class: 'ask-go ini-set-go', type: 'button', text: 'Сохранить', onclick: save }),
      it.manual ? h('button', { class: 'ghost ini-set-clear', type: 'button', text: 'Вернуть число по броску', onclick: () => { dlg.close(); iniPost({ action: 'setini', id: it.id, clear: true }); } }) : null,
      h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal(); total.focus(); total.select();
}
function renderIni() {
  const box = els.ini;
  if (!box) return;
  const c = S.combat;
  if (!c) {
    if (isGmView() && S.combatPrev) {
      box.hidden = false; box.replaceChildren();
      fill(box, h('div', { class: 'ini-head' }, h('b', { class: 'ini-t', text: 'Инициатива' }),
        h('span', { class: 'ini-ph', text: `бой окончен (участников ${S.combatPrev.n}, раунд ${S.combatPrev.round})` }),
        h('span', { class: 'ini-btns' }, h('button', { class: 'primary ini-restore', type: 'button', text: 'Вернуть бой', title: 'Порядок, раунд и чей ход были: всё как до «Бой окончен»', onclick: () => iniPost({ action: 'restore' }) }))), iniAddChar());
    } else { box.hidden = true; box.replaceChildren(); }
    return;
  }
  box.hidden = false;
  const gm = isGmView();
  const cur = c.items.find((i) => i.id === c.cur) || null;
  const mineCur = !!(cur && cur.hero && cur.mine);
  const bonus = c.phase === 'bonus';
  const head = h('div', { class: 'ini-head' },
    h('b', { class: 'ini-t', text: 'Инициатива' }),
    h('span', { class: 'ini-ph', 'aria-live': 'polite', text: iniPhaseText(c) + (cur ? ` · ходит ${cur.name}` : '') }),
    h('span', { class: 'ini-btns' },
      gm && c.phase === 'setup' ? h('button', { class: 'primary', type: 'button', text: 'Начать бой', title: 'Если у кого-то Fantastic на Initiative, сначала бонусный раунд', onclick: () => iniPost({ action: 'start' }) }) : null,
      c.phase !== 'setup' && (gm || mineCur) ? h('button', { class: 'primary', type: 'button', text: gm ? 'Следующий ход →' : 'Закончить ход →', onclick: () => iniPost({ action: 'next' }) }) : null,
      gm ? h('button', { class: 'ghost', type: 'button', text: 'Бой окончен', title: 'Убрать трекер у всех', onclick: () => { if (window.confirm('Закончить бой и убрать трекер инициативы у всех?')) iniPost({ action: 'end' }); } }) : null));
  const rows = c.items.map((it) => {
    const skip = bonus && !it.fant;
    const real = gm && it.real && it.real !== it.name ? it.real : '';
    const li = h('li', { class: 'ini-it' + (it.id === c.cur ? ' cur' : '') + (it.fant ? ' fant' : '') + (skip ? ' skip' : '') + (it.hero ? '' : ' foe') + (S.characters.has(it.charId) && it.hero ? ' me' : ''), 'data-iid': it.id },
      h('span', { class: 'ini-n', text: String(it.rank), title: 'Место в порядке хода' }),
      iniIcon(it),
      h('span', { class: 'ini-name' }, h('span', { text: it.name }), real ? h('small', { text: ` (${real})`, title: 'Настоящее имя: игроки его не видят' }) : null),
      h('b', { class: 'ini-tot' + (it.manual ? ' manual' : ''), text: it.pending ? '…' : String(it.total), title: it.pending ? 'Бросок ждёт Edge' : `Итог Initiative ${it.total}; модификатор ${it.mod >= 0 ? '+' : ''}${it.mod}${it.manual ? '; число поставил нарратор' : ''}` }),
      it.fant ? h('span', { class: 'ini-f', text: '★', title: 'Fantastic: ходит ещё и в бонусном раунде, до первого раунда', 'aria-label': 'Fantastic' }) : null,
      iniBars(it, gm),
      it.tied && !gm ? h('span', { class: 'ini-eq', text: '=', title: 'Итог, Fantastic и модификатор равны: порядок решил нарратор' }) : null);
    if (gm) {
      const b = (text, title, fn, cls = 'ghost') => h('button', { class: cls + ' ini-b', type: 'button', text, title, 'aria-label': title, onclick: fn });
      li.append(h('span', { class: 'ini-gm' },
        c.phase !== 'setup' && !skip ? b('▶', 'Передать ход ему', () => iniPost({ action: 'set', id: it.id })) : null,
        it.tied ? b('▲', 'Выше среди равных', () => iniPost({ action: 'up', id: it.id })) : null,
        it.tied ? b('▼', 'Ниже среди равных', () => iniPost({ action: 'down', id: it.id })) : null,
        b('№', 'Изменить Initiative вручную: итог, модификатор, Fantastic', () => askIni(it)),
        b('✎', 'Переименовать (так видят игроки)', () => { const nm = window.prompt('Как показать игрокам?', it.name); if (nm !== null && nm.trim()) iniPost({ action: 'rename', id: it.id, name: nm }); }),
        !it.hero && it.sheet ? b(it.showHp ? 'HP ✓' : 'HP', it.showHp ? 'Health открыт игрокам: скрыть' : 'Показать игрокам Health этого врага (по умолчанию скрыт)', () => iniPost({ action: 'bars', id: it.id, hp: !it.showHp }), it.showHp ? 'primary' : 'ghost') : null,
        !it.hero && it.sheet ? b(it.showFocus ? 'F ✓' : 'F', it.showFocus ? 'Focus открыт игрокам: скрыть' : 'Показать игрокам Focus этого врага (по умолчанию скрыт)', () => iniPost({ action: 'bars', id: it.id, focus: !it.showFocus }), it.showFocus ? 'primary' : 'ghost') : null,
        !it.hero && it.iconId ? b(it.hideIcon ? '🙈' : '👁', it.hideIcon ? 'Иконка скрыта от игроков: показать' : 'Скрыть иконку от игроков', () => iniPost({ action: 'rename', id: it.id, hideIcon: !it.hideIcon })) : null,
        b('✕', 'Убрать из боя', () => iniPost({ action: 'remove', id: it.id }))));
    }
    return li;
  });
  box.replaceChildren();
  fill(box, head, h('ol', { class: 'ini-list' }, rows), gm ? iniAddForm() : null, gm ? iniAddChar() : null);
}

function renderParty() {
  if (!els.party) return;
  const act0 = document.activeElement;
  const keepId = act0 && act0.classList && act0.classList.contains('pq-n') && els.party.contains(act0) ? act0.dataset.pid : null;
  const list = partyNow();
  els.party.replaceChildren(...(list.length
    ? list.map(partyCard)
    : [h('p', { class: 'empty', text: 'За столом пока нет персонажей. Игроки добавляют их на вкладке «Лист».' })]));
  if (keepId) { const el = els.party.querySelector(`.pq-n[data-pid="${CSS.escape(keepId)}"]`); if (el) el.focus(); }
  renderGmTargets();
  renderNpcList();
  renderChatTo();
  if (S.map) { renderTokens(); renderTokenBar(); renderMapBar(); }
}

const G = { label: '', mod: '0', edge: '0', trouble: '0', vis: 'open', targets: new Set(), npcVis: 'hidden' };
function renderGmTargets() {
  if (!els.gmTargets) return;
  const list = partyNow();
  for (const id of [...G.targets]) if (!list.some((p) => p.id === id)) G.targets.delete(id);
  els.gmTargets.hidden = G.vis !== 'hero';
  els.gmTargets.replaceChildren(h('legend', { text: 'Против кого' }), ...list.map((p) => {
    const box = h('input', { type: 'checkbox', 'aria-label': `Против ${p.name}` });
    box.checked = G.targets.has(p.id);
    box.addEventListener('change', () => { if (box.checked) G.targets.add(p.id); else G.targets.delete(p.id); });
    return h('label', { class: 'gt' }, box, h('span', { text: p.name }));
  }));
}
function buildGmPanel() {
  if (!els.gmPanel) return;
  if (!isGmView()) { els.gmPanel.replaceChildren(); els.gmPanel.hidden = true; return; }
  if (els.gmPanel.firstChild) return;
  els.gmPanel.hidden = false;
  const num = (key, label, min, max) => {
    const i = h('input', { class: 'field gnum', type: 'text', maxlength: '4', autocomplete: 'off', placeholder: min < 0 ? '+2' : '0', 'aria-label': label });
    i.value = G[key];
    i.addEventListener('input', () => { G[key] = i.value; });
    return h('label', { class: 'gf' }, h('span', { text: label }), i);
  };
  const label = h('input', { class: 'field', maxlength: '80', placeholder: 'Например: удар Октавиуса', 'aria-label': 'Подпись броска' });
  label.value = G.label;
  label.addEventListener('input', () => { G.label = label.value; });
  const vis = h('select', { class: 'field', 'aria-label': 'Кто увидит бросок' },
    h('option', { value: 'open', text: 'Открыто: видят все' }),
    h('option', { value: 'hero', text: 'Против героев: игроки видят только заглушку и могут ответить Karma' }),
    h('option', { value: 'hidden', text: 'Тайно: видит только нарратор' }));
  vis.value = G.vis;
  vis.addEventListener('change', () => { G.vis = vis.value; renderGmTargets(); hint.textContent = visHint(G.vis); });
  const visHint = (v) => (v === 'hidden' ? 'Игроки не узнают, что бросок был. Karma на него потратить нельзя.'
    : v === 'hero' ? 'Игроки увидят «Нарратор бросил против …», но не кубики. Пока окно открыто, выбранные герои могут потратить Karma на Trouble вслепую. Закройте окно, когда игроки решили.'
      : 'Бросок виден всем, как бросок игрока.');
  const hint = h('p', { class: 'hint', text: visHint(G.vis) });
  els.gmTargets = h('fieldset', { class: 'gtargets', hidden: true });
  const go = h('button', { class: 'primary', type: 'button', text: 'Бросить d616' });
  go.addEventListener('click', async () => {
    const n = (k, lo, hi) => { const v = parseInt0(G[k]); return v === null ? 0 : Math.max(lo, Math.min(hi, v)); };
    if (G.mod.trim() && parseInt0(G.mod) === null) return toast('Модификатор: целое число, например +2 или -1');
    go.disabled = true;
    try {
      const { entry } = await api('POST', `/api/rooms/${S.code}/roll`, { custom: true, characterId: '', player: S.gmName || 'Нарратор', label: G.label, mod: n('mod', -30, 30),
        edge: n('edge', 0, 3), trouble: n('trouble', 0, 3), vis: G.vis, ...(G.vis === 'hero' ? { targets: [...G.targets] } : {}) });
      addRoll(entry, true);
    } catch (e) { toast(e.message); }
    go.disabled = false;
  });
  fill(els.gmPanel, h('h3', { text: 'Панель нарратора' }),
    h('div', { class: 'gm-row' }, h('label', { class: 'gf wide' }, h('span', { text: 'Подпись (её видят игроки в заглушке)' }), label),
      num('mod', 'Модификатор', -30, 30), num('edge', 'Edge', 0, 3), num('trouble', 'Trouble', 0, 3)),
    h('label', { class: 'gf wide' }, h('span', { text: 'Видимость' }), vis), hint, els.gmTargets,
    h('div', { class: 'row' }, go, h('span', { class: 'hint', text: 'Edge и Trouble после броска: кнопка «Перебросить» на карточке.' })));
  renderGmTargets();
}

function renderChatTo() {
  if (!els.chatTo) return;
  const prev = els.chatTo.value;
  const opts = [h('option', { value: '', text: 'Всем' })];
  if (isGmView()) for (const p of partyNow()) if (p.claimed) opts.push(h('option', { value: p.id, text: 'Шёпот: ' + p.name }));
  if (!isGmView() && S.you.hasGm) opts.push(h('option', { value: 'gm', text: 'Шёпот нарратору' }));
  els.chatTo.replaceChildren(...opts);
  els.chatTo.value = [...els.chatTo.options].some((o) => o.value === prev) ? prev : '';
}
const myNick = () => { const i = document.getElementById('player'); return (i && i.value.trim()) || (S.you && S.you.name) || 'Игрок'; };
function chatSpeaker() {
  if (isGmView()) return { name: S.gmName || myNick(), gm: true, id: '' };
  const mine = S.mine.map((id) => S.characters.get(id)).filter(Boolean);
  const hero = mine.find((c) => c.id === S.selected) || mine[0] || null;
  return hero ? { name: hero.name, id: hero.id, gm: false } : { name: myNick(), id: '', gm: false };
}
function refreshChatAs() {
  if (!els.chatAs) return;
  const sp = chatSpeaker();
  els.chatAs.replaceChildren(...[h('span', { text: 'Пишете как: ' }), h('b', { text: sp.name }), sp.gm ? h('span', { class: 'gmtag', text: 'нарратор' }) : null].filter(Boolean));
}
function chatForm() {
  els.chatTo = h('select', { class: 'field chat-to', 'aria-label': 'Кому сообщение' });
  els.chatText = h('input', { class: 'field chat-text', maxlength: '500', placeholder: 'Сообщение в чат', 'aria-label': 'Сообщение в чат', autocomplete: 'off' });
  els.chatAs = h('p', { class: 'chat-as', 'aria-live': 'polite' });
  const send = h('button', { class: 'primary', type: 'submit', text: 'Отправить' });
  const f = h('form', { class: 'chatform' }, els.chatTo, els.chatText, send, els.chatAs);
  refreshChatAs();
  f.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = els.chatText.value.trim();
    if (!text) return;
    send.disabled = true;
    try {
      const { entry } = await api('POST', `/api/rooms/${S.code}/chat`, { text, to: els.chatTo.value, player: myNick(), characterId: chatSpeaker().id });
      els.chatText.value = '';
      addRoll(entry, true);
    } catch (err) { toast(err.message); }
    send.disabled = false;
    els.chatText.focus();
  });
  return f;
}
function chatCard(entry, mode) {
  const whisper = entry.vis === 'whisper', gm = entry.role === 'gm';
  const ch = S.characters.get(entry.characterId);
  const nickNote = !gm && entry.characterId && entry.nick && entry.nick !== entry.from ? h('span', { class: 'chat-nick', text: '(' + entry.nick + ')' }) : null;
  const wrap = h('div', { class: 'rollwrap chat' + (whisper ? ' whisper' : '') + (gm ? ' fromgm' : '') + (mode === 'new' ? ' fresh' : ''), ...(!gm && entry.characterId ? { 'data-cid': entry.characterId } : {}) },
    h('div', { class: 'rollcard chatcard' },
      h('div', { class: 'chat-h' }, rollIcon(entry, ch), h('b', { text: entry.from || 'Игрок' }), gm ? h('span', { class: 'gmtag', text: 'нарратор' }) : null, nickNote,
        entry.toName ? h('span', { class: 'chat-to-n', text: '→ ' + entry.toName }) : null,
        whisper ? h('span', { class: 'vbadge', text: 'шёпот' }) : null, h('time', { text: fmtTime(entry.t) })),
      h('p', { class: 'chat-t', text: entry.text })));
  if (!gm && entry.characterId) paintFrame(wrap);
  return wrap;
}

async function playersAct(body) {
  try { const out = await api('POST', `/api/rooms/${S.code}/players`, body); S.players = out.players || []; S.locked = out.locked === true; renderPlayers(); }
  catch (e) { toast(e.message); renderPlayers(); }
}
function renderPlayers() {
  const box = els.playersPanel;
  if (!box) return;
  if (!isGmView()) { box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  const list = S.players || [];
  const lock = h('input', { type: 'checkbox', class: 'pl-lock', 'aria-label': 'Закрыть вход новым игрокам', onchange: () => playersAct({ action: 'lock', locked: lock.checked }) });
  lock.checked = S.locked;
  const rows = list.map((p) => {
    const me = S.you && S.you.name && p.gm && p.name === S.you.name;
    const when = p.online ? 'сейчас здесь' : p.seen ? 'был ' + fmtTime(new Date(p.seen).toISOString()) : '';
    return h('li', { class: 'pl-row' + (p.kicked ? ' kicked' : '') + (p.online ? ' online' : ''), 'data-pid': p.id },
      h('span', { class: 'pl-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'pl-main' },
        h('b', { class: 'pl-name', text: p.name || 'без никнейма' }), p.gm ? h('span', { class: 'gmtag', text: 'нарратор' }) : null, me ? h('small', { text: ' (вы)' }) : null,
        h('small', { class: 'pl-sub', text: [p.heroes.length ? 'герои: ' + p.heroes.join(', ') : 'листа нет', when, p.kicked ? 'удалён' : ''].filter(Boolean).join(' · ') })),
      p.gm ? null : p.kicked
        ? h('button', { class: 'ghost pl-back', type: 'button', text: 'Вернуть', onclick: () => playersAct({ action: 'unkick', id: p.id }) })
        : h('button', { class: 'ghost pl-kick', type: 'button', text: 'Удалить', title: 'Ключ этого браузера перестанет работать в комнате',
          onclick: () => { if (confirm(`Удалить ${p.name || 'этого игрока'} из комнаты?`)) playersAct({ action: 'kick', id: p.id }); } }));
  });
  box.replaceChildren();
  fill(box, h('h3', { text: `Игроки (${list.filter((p) => !p.kicked).length})` }),
    h('p', { class: 'hint', text: 'Все, кто зашёл по ссылке. Удалённый браузер больше не видит комнату. Если кто-то зашёл с чужого браузера снова, закройте вход.' }),
    h('label', { class: 'gt' }, lock, h('span', { text: 'Закрыть вход новым игрокам (войдут только уже записанные и те, у кого есть лист)' })),
    list.length ? h('ul', { class: 'pl-list' }, rows) : h('p', { class: 'empty', text: 'Пока никого.' }));
}

const heroName = (id) => { const p = partyNow().find((x) => x.id === id); return p ? p.name : '?'; };
async function windowAction(entry, action) {
  try { const out = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/window`, { action }); if (out.entry) updateRoll(out.entry); }
  catch (e) { toast(e.message); }
}
const POOL_RU = { health: 'Health', focus: 'Focus' };
const TROUBLE_REACTIONS = ['spider-dodge', 'slow-motion-dodge', 'shield-deflection', 'shrinking-dodge'];
const MISS_REACTIONS = { riposte: { ab: 'melee' }, 'point-blank-parry': {}, wisecracker: {} };
S.rxDone = new Set();
function reactOffers(entry) {
  if (entry.window) return null;
  let aimed = [];
  if (Array.isArray(entry.aims)) aimed = entry.aims.filter((x) => x.hit === false).map((x) => ({ id: x.id, ab: x.ab }));
  else if (entry.aim && entry.aim.hit === false) {
    const list = Array.isArray(entry.targets) && entry.targets.length ? entry.targets : (entry.aim.id ? [{ id: entry.aim.id }] : []);
    aimed = list.map((t) => ({ id: t.id, ab: entry.aim.ab }));
  }
  if (!aimed.length) return null;
  const rows = [];
  for (const t of aimed) {
    if (!S.mine.includes(t.id)) continue;
    const c = S.characters.get(t.id);
    if (!c || c.npc) continue;
    for (const slug of Array.isArray(c.powers) ? c.powers : []) {
      const base = Object.keys(MISS_REACTIONS).find((k) => slug === k || slug.startsWith(k + '-'));
      if (!base || (MISS_REACTIONS[base].ab && MISS_REACTIONS[base].ab !== t.ab)) continue;
      const key = `${entry.id}:${c.id}:${slug}`;
      if (S.rxDone.has(key)) continue;
      const { info } = powerLookup(c, slug);
      const ability = info && S.abilities.includes(info.ability) ? info.ability : null;
      if (!ability) continue;
      const cost = Number.isInteger(info.focus) && info.focus > 0 ? info.focus : 0;
      const none = c.reaction === true;
      rows.push(h('div', { class: 'rx-row' },
        h('span', { class: 'rx-t', text: `${c.name}: ${powerLabel(c, slug)}${cost ? ` · ${cost} Focus` : ''}` }),
        h('button', { class: 'rc-act rx-go', type: 'button', disabled: none, title: none ? 'Реакция в этом раунде уже потрачена (точки в панели статов).' : 'Ответить этой реакцией',
          text: none ? 'Реакция потрачена' : 'Применить', onclick: () => { S.rxDone.add(key); redraw(entry.id, 'updated'); doRoll(c.id, ability, slug, { ...(cost > 0 ? { pay: true } : {}) }); } }),
        h('button', { class: 'ghost rx-skip', type: 'button', text: 'Пропустить', onclick: () => { S.rxDone.add(key); redraw(entry.id, 'updated'); } })));
    }
  }
  return rows.length ? h('div', { class: 'rc-react' }, h('div', { class: 'rx-h', text: 'Можно ответить реакцией на промах' }), rows) : null;
}
function aimBar(entry) {
  const a = entry.aim;
  if (!isGmView() || !a) return null;
  const hit = a.hit === true;
  const flip = async (v) => { try { const out = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/aim`, { hit: v }); if (out.entry) updateRoll(out.entry); } catch (e) { toast(e.message); } };
  return h('div', { class: 'aimbar ' + (hit ? 'hit' : 'miss') },
    h('span', { class: 'aim-t', text: `${heroName(a.id)}: ${cap(a.vs)} defense ${a.def}${a.dr ? `, DR ${POOL_RU[a.drKind]} ${drTxt(a.dr)}` : ''} → ${hit ? 'попал' : 'промах'}${typeof a.manual === 'boolean' ? ' (вручную)' : ''}${Number.isFinite(a.was) ? `; результат ${a.was} поднят до Defense ${a.def}` : ''}; ${a.dealt ? `урон ${a.dealt} по ${POOL_RU[a.pool]}` : hit ? 'урон поглощён' : 'урона нет'}` }),
    h('button', { class: 'ghost aim-flip', type: 'button', text: hit ? 'Это промах' : 'Это попадание', title: 'Силы бывают против другой защиты, чем в каталоге: решение нарратора главнее расчёта', onclick: () => flip(!hit) }),
    typeof a.manual === 'boolean' ? h('button', { class: 'ghost aim-calc', type: 'button', text: 'Вернуть расчёт', onclick: () => flip(null) }) : null);
}
function stubCard(entry, mode) {
  const targets = Array.isArray(entry.targets) ? entry.targets : [];
  const by = Array.isArray(entry.karmaBy) ? entry.karmaBy : [];
  const mine = targets.map((t) => S.characters.get(t.id)).filter((c) => c && S.mine.includes(c.id));
  const btns = [];
  if (entry.window) {
    for (const c of mine) {
      const done = by.includes(c.name);
      const has = Number.isInteger(c.karma) && c.karma >= 1;
      btns.push(h('button', { class: 'rc-act karma', type: 'button', disabled: done || !has,
        title: 'Karma −1: нарратору перебросят лучший кубик. Вы не увидите результат.',
        text: done ? `${c.name}: Karma уже потрачена` : `Karma → Trouble вслепую (${c.name}: ${Number.isInteger(c.karma) ? c.karma : 0})`,
        onclick: () => act(c, 'karma', { kind: 'trouble', entryId: entry.id }) }));
      for (const slug of Array.isArray(c.powers) ? c.powers : []) {
        const base = TROUBLE_REACTIONS.find((k) => slug === k || slug.startsWith(k + '-'));
        if (!base) continue;
        const spent = c.reaction === true, did = (entry.defKeys || []).includes(`${c.id}:${base}`);
        btns.push(h('button', { class: 'rc-act karma react-def', type: 'button', disabled: spent || did,
          title: spent ? 'Реакция в этом раунде уже потрачена (точки в панели статов).' : 'Реакция: нарратору перебросят лучший кубик. Вы не увидите результат. Только если бьют по Agility defense.',
          text: did ? `${c.name}: ${powerLabel(c, slug)} уже применена` : spent ? `${c.name}: реакция потрачена` : `Реакция → Trouble вслепую (${c.name}: ${powerLabel(c, slug)})`,
          onclick: () => act(c, 'defend', { power: slug, entryId: entry.id }) }));
      }
    }
  }
  return h('div', { class: 'rollwrap stub' + (mode === 'new' ? ' fresh' : mode === 'updated' ? ' updated' : '') },
    h('div', { class: 'meta top' }, h('b', { class: 'rc-who', text: entry.player || S.gmName || 'Нарратор' }), h('time', { text: fmtTime(entry.t) })),
    h('div', { class: 'rollcard stubcard' },
      h('div', { class: 'rc-kind', text: 'Бросок нарратора' }),
      h('div', { class: 'rc-name', text: entry.label || 'Скрытый бросок' }),
      h('p', { class: 'stub-t', text: `Против: ${targets.map((t) => t.name).join(', ') || '—'}. Кубики скрыты.` }),
      by.length ? h('p', { class: 'stub-k', text: `Karma-Trouble потратили: ${by.join(', ')}` }) : null,
      Array.isArray(entry.defBy) && entry.defBy.length ? h('p', { class: 'stub-k', text: `Реакция «до броска»: ${entry.defBy.join(', ')}` }) : null,
      h('p', { class: 'stub-w' + (entry.window ? ' open' : ''), text: entry.window ? 'Окно Karma открыто: нарратор ещё не объявил результат.' : 'Окно Karma закрыто.' }),
      entry.aim && !entry.window ? h('p', { class: 'stub-r ' + (entry.aim.hit ? 'hit' : 'miss'),
        text: entry.aim.hit ? (entry.aim.dealt > 0 ? `Попал по ${(targets[0] || {}).name || 'цели'}: урон ${entry.aim.dealt} по ${POOL_RU[entry.aim.pool] || entry.aim.pool} (с учётом DR).` : `Попал по ${(targets[0] || {}).name || 'цели'}, но урон полностью поглощён.`)
          : `Промах по ${(targets[0] || {}).name || 'цели'}.` }) : null,
      Array.isArray(entry.aims) && !entry.window ? h('div', { class: 'stub-aims' }, entry.aims.map((a) => h('p', { class: 'stub-r ' + (a.hit ? 'hit' : 'miss'),
        text: a.hit ? (a.dealt > 0 ? `${a.name}: попал, урон ${a.dealt} по ${POOL_RU[a.pool] || a.pool} (с учётом DR).` : `${a.name}: попал, но урон полностью поглощён.`) : `${a.name}: промах.` }))) : null,
      btns.length ? h('div', { class: 'rc-karma' }, btns) : null,
      reactOffers(entry)));
}
function gmBar(entry) {
  if (!isGmView() || !entry.vis) return null;
  const names = (Array.isArray(entry.targets) ? entry.targets : []).map(heroName);
  const by = Array.isArray(entry.karmaBy) ? entry.karmaBy.map(heroName) : [];
  return h('div', { class: 'gmbar' },
    h('span', { class: 'vbadge ' + entry.vis, text: entry.vis === 'hidden' ? 'тайно' : 'против героев' }),
    entry.vis === 'hero' ? h('span', { class: 'gm-t', text: `${names.join(', ')} · окно Karma ${entry.window ? 'открыто' : 'закрыто'}${by.length ? ' · Karma: ' + by.join(', ') : ''}` }) : h('span', { class: 'gm-t', text: 'видите только вы' }),
    entry.vis === 'hero' && entry.window ? h('button', { class: 'ghost', type: 'button', text: entry.aim || entry.aims ? 'Закрыть окно и объявить результат' : 'Закрыть окно Karma', onclick: () => windowAction(entry, 'close') }) : null,
    h('button', { class: 'ghost', type: 'button', text: 'Раскрыть игрокам', onclick: () => windowAction(entry, 'reveal') }));
}

const MV = { wheelZoom: false, dsel: null, dtmp: null, deh: null, drawOn: false, tool: 'pen', color: '#e0222d', sw: 5, dr: null, traces: new Map(), k: 1, tx: 0, ty: 0, auto: true, needFit: false, sel: null, drag: false, stale: false, v: '', calib: null, full: false };
Object.assign(MV, { fogOn: false, fogTool: 'open', fogRad: [1, 2, 3, 4, 5, 6, 8, 10].includes(Number(store.get('rr:fograd'))) ? Number(store.get('rr:fograd')) : 3, fg: null, ruler: false, rl: null, pings: new Map(), open: new Map(), cell: '' });
const mapPost = (path, body) => api('POST', `/api/rooms/${S.code}/map/${path}`, body || {});
function setMap(m) { S.map = m && typeof m === 'object' ? m : null; renderMap(); }
const parseNum = (t) => {
  const m = /^\s*([+\-−]?\d+(?:[.,]\d+)?)\s*$/.exec(String(t ?? ''));
  return m ? Number(m[1].replace(',', '.').replace('−', '-')) : null;
};
const gridOf = () => (MV.calib || (S.map && S.map.grid) || { size: 50, ox: 0, oy: 0, show: true });
const cellsAcross = (g) => Math.max(1, Math.floor((S.map.w - g.ox) / g.size));
const gh = (g) => g.sh || g.size;
const cellsDown = (g) => Math.max(1, Math.floor((S.map.h - g.oy) / gh(g)));

function fitK() {
  const vp = els.mapvp;
  return vp && S.map && vp.clientWidth && vp.clientHeight ? Math.min(vp.clientWidth / S.map.w, vp.clientHeight / S.map.h) : 1;
}
function applyView() {
  if (!els.mapstage) return;
  els.mapstage.style.setProperty('will-change', 'transform');
  clearTimeout(MV.sharpT);
  MV.sharpT = setTimeout(() => { if (els.mapstage) els.mapstage.style.setProperty('will-change', 'auto'); }, 160);
  els.mapstage.style.setProperty('transform', `translate(${MV.tx}px, ${MV.ty}px) scale(${MV.k})`);
  els.mapstage.style.setProperty('--ik', String(1 / MV.k));
  if (MV.traces.size) renderTraces();
  if (els.zoomlab) els.zoomlab.textContent = Math.round(MV.k * 100) + '%';
  if (MV.rl || MV.fg || MV.pings.size) renderOverlay();
  if (MV.calib) renderHandles();
  if (MV.dsel) renderEdit();
}
function fitMap() {
  const vp = els.mapvp;
  if (!vp || !S.map) return;
  if (!vp.clientWidth || !vp.clientHeight) { MV.needFit = true; return; }
  MV.needFit = false;
  MV.k = fitK();
  MV.tx = (vp.clientWidth - S.map.w * MV.k) / 2;
  MV.ty = (vp.clientHeight - S.map.h * MV.k) / 2;
  MV.auto = true;
  applyView();
}
function zoomAt(cx, cy, f) {
  const nk = Math.max(fitK() * 0.35, Math.min(8, MV.k * f));
  const r = nk / MV.k;
  MV.tx = cx - (cx - MV.tx) * r; MV.ty = cy - (cy - MV.ty) * r; MV.k = nk; MV.auto = false;
  applyView();
}

async function prepareMapImage(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('Выберите файл с картинкой (JPEG, PNG, WebP).');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('Не удалось прочитать картинку. Попробуйте JPEG или PNG.'); }
  let scale = Math.min(1, 2400 / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 6; attempt++) {
    const w = Math.max(64, Math.round(bmp.width * scale)), hh = Math.max(64, Math.round(bmp.height * scale));
    const cv = h('canvas', { width: String(w), height: String(hh) });
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, hh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, hh);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', attempt < 2 ? 0.86 : 0.72));
    if (blob && blob.size <= 3_800_000) { bmp.close && bmp.close(); return { blob, w, h: hh }; }
    scale *= 0.8;
  }
  throw new Error('Картинка слишком тяжёлая даже после сжатия. Возьмите файл поменьше.');
}
async function uploadMap(file) {
  try {
    toast('Готовлю картинку…');
    const { blob, w, h: hh } = await prepareMapImage(file);
    const res = await fetch(`/api/rooms/${S.code}/map/image?w=${w}&h=${hh}`, { method: 'POST', headers: { ...keyHeaders(), 'content-type': 'image/jpeg' }, body: blob });
    let data = {};
    try { data = await res.json(); } catch {  }
    if (!res.ok) throw new Error(failText(res, data));
    MV.calib = null;
    setMap(data.map);
    toast('Карта загружена. Настройте сетку кнопкой «Сетка».');
  } catch (e) { toast(e.message); }
}
function pickMapFile() {
  const inp = h('input', { type: 'file', accept: 'image/jpeg,image/png,image/webp,image/*', class: 'sr', 'aria-label': 'Файл карты' });
  inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) uploadMap(f); });
  document.body.append(inp);
  inp.click();
}

function renderMap() {
  if (!els.mapsec) return;
  const gm = isGmView();
  if (!S.map) {
    MV.v = ''; MV.sel = null; MV.calib = null; els.mapvp = null; els.mapstage = null;
    els.mapsec.classList.remove('full');
    els.mapsec.hidden = !gm;
    els.mapsec.replaceChildren(...(gm ? [h('div', { class: 'panel mapempty' }, h('h3', { text: 'Карта' }),
      h('p', { class: 'hint', text: 'Карты пока нет. Загрузите картинку (JPEG, PNG или WebP): браузер сам уменьшит её, потом вы настроите сетку и поставите фишки. Или откройте пустой стол: просто цвет и сетка, без картинки.' }),
      h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', text: 'Загрузить карту', onclick: pickMapFile }),
        h('button', { class: 'ghost', type: 'button', text: 'Пустой стол (просто цвет)…', onclick: openBlankDialog })))] : []));
    return;
  }
  els.mapsec.hidden = false;
  if (!els.mapvp || !els.mapsec.contains(els.mapvp)) buildMapShell();
  if (MV.v !== S.map.v) {
    MV.v = S.map.v;
    if (S.map.blank) els.mapimg.removeAttribute('src'); else els.mapimg.setAttribute('src', `/api/rooms/${S.code}/map/image?v=${S.map.v}`);
    els.mapimg.hidden = S.map.blank === true;
    for (const el of [els.mapstage, els.mapimg, els.mapgrid, els.drawlayer, els.foglayer, els.tracelayer, els.maphandles, els.drawedit, els.overlay]) { el.style.setProperty('width', S.map.w + 'px'); el.style.setProperty('height', S.map.h + 'px'); }
    els.mapgrid.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    els.drawlayer.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    els.maphandles.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    els.drawedit.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    els.foglayer.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    els.overlay.setAttribute('viewBox', `0 0 ${S.map.w} ${S.map.h}`);
    fitMap();
  }
  els.mapstage.style.setProperty('background-color', S.map.blank ? S.map.color : 'transparent');
  renderMapBar(); renderGrid(); renderFog(); renderDrawings(); renderTokens(); renderTokenBar(); renderOverlay();
}

function renderGrid() {
  if (!els.mapgrid || !S.map) return;
  const g = gridOf();
  els.mapgrid.replaceChildren();
  if (!g.show && !MV.calib) return;
  const dark = svg('path', { d: `M ${g.size} 0 L 0 0 L 0 ${gh(g)}`, fill: 'none', stroke: '#000', 'stroke-opacity': '.45', 'stroke-width': '3', 'vector-effect': 'non-scaling-stroke' });
  const light = svg('path', { d: `M ${g.size} 0 L 0 0 L 0 ${gh(g)}`, fill: 'none', stroke: '#fff', 'stroke-opacity': '.7', 'stroke-width': '1', 'vector-effect': 'non-scaling-stroke' });
  els.mapgrid.append(svg('defs', {}, svg('pattern', { id: 'rr-grid', width: g.size, height: gh(g), x: g.ox, y: g.oy, patternUnits: 'userSpaceOnUse' }, dark, light)),
    svg('rect', { x: '0', y: '0', width: S.map.w, height: S.map.h, fill: 'url(#rr-grid)' }));
}

const cellX = (col) => gridOf().ox + col * gridOf().size;
const cellY = (row) => gridOf().oy + row * gh(gridOf());
function ringOf(t, p) {
  if (!p || p.npc) return t.color;
  const th = themeOf({ id: p.id, avatarV: p.avatarV, avatarV0: p.avatarV0, theme: p.theme }).th;
  return th && /^#[0-9a-f]{6}$/i.test(th.main) ? th.main : t.color;
}

const cellsBetween = (a, b) => Math.max(Math.abs(a.col - b.col), Math.abs(a.row - b.row));
function setTrace(id, from, to) {
  const old = MV.traces.get(id);
  if (old && old.timer) clearTimeout(old.timer);
  MV.traces.set(id, { from, to, timer: setTimeout(() => { MV.traces.delete(id); renderTraces(); }, 6000) });
  renderTraces();
}
function clearTrace(id) {
  const old = MV.traces.get(id);
  if (old && old.timer) clearTimeout(old.timer);
  if (MV.traces.delete(id)) renderTraces();
}
function renderTraces() {
  if (!els.tracelayer) return;
  const g = gridOf(), ik = 1 / MV.k, kids = [];
  for (const [id, tr] of MV.traces) {
    const t = S.map && S.map.tokens.find((x) => x.id === id);
    if (!t) continue;
    const halfX = t.size * g.size / 2, halfY = t.size * gh(g) / 2;
    const x1 = cellX(tr.from.col) + halfX, y1 = cellY(tr.from.row) + halfY, x2 = cellX(tr.to.col) + halfX, y2 = cellY(tr.to.row) + halfY;
    const n = cellsBetween(tr.from, tr.to);
    const p = t.charId ? partyNow().find((x) => x.id === t.charId) : null;
    const col = ringOf(t, p);
    kids.push(svg('line', { x1, y1, x2, y2, stroke: '#000', 'stroke-opacity': '.65', 'stroke-width': 7 * ik, 'stroke-linecap': 'round' }),
      svg('line', { x1, y1, x2, y2, stroke: col, 'stroke-width': 4 * ik, 'stroke-linecap': 'round', 'stroke-dasharray': `${10 * ik} ${7 * ik}` }),
      svg('circle', { cx: x1, cy: y1, r: 6 * ik, fill: col, stroke: '#fff', 'stroke-width': 2 * ik }));
    if (n > 0) {
      const label = svg('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 10 * ik, 'text-anchor': 'middle', 'font-size': 17 * ik, 'font-weight': '800', 'font-family': 'sans-serif',
        fill: '#fff', stroke: '#000', 'stroke-width': 4 * ik, 'paint-order': 'stroke', 'stroke-linejoin': 'round' });
      label.textContent = `${n} ${n === 1 ? 'клетка' : n < 5 ? 'клетки' : 'клеток'}`;
      kids.push(label);
    }
  }
  els.tracelayer.replaceChildren(...kids);
}
const npcOf = (id) => { const c = isGmView() ? S.characters.get(id) : null; return c && c.npc ? npcView(c) : null; };
function renderTokens() {
  if (!els.toklayer || !S.map) return;
  if (MV.drag) { MV.stale = true; return; }
  const g = gridOf();
  const party = partyNow();
  els.toklayer.replaceChildren(...S.map.tokens.map((t) => {
    const p = t.charId ? (party.find((x) => x.id === t.charId) || npcOf(t.charId)) : null;
    const pw = t.size * g.size, ph = t.size * gh(g), px = Math.min(pw, ph) * (t.vis || 1);
    const ring = ringOf(t, p);
    const body = h('span', { class: 'tk-body' }, p ? avatarFor({ id: p.id, name: t.name, avatarV: p.avatarV, fr: p.fr, frKind: 'tk' }) : (t.iconId && t.avatarV) ? avatarFor({ id: t.iconId, name: t.name, avatarV: t.avatarV, fr: t.fr, frKind: 'tk' }) : h('span', { class: 'tk-init', text: (t.name || '?').charAt(0).toUpperCase() }));
    const kids = [body, h('span', { class: 'tk-name', text: t.name })];
    const pct = (cur, max) => (Number.isInteger(cur) && Number.isInteger(max) && max > 0 ? Math.max(0, Math.min(100, Math.round(cur / max * 100))) : null);
    const bars = [];
    if (p) {
      for (const [cls, cur, max] of [['fp', p.focus, p.focusMax], ['hp', p.health, p.healthMax]]) {
        const v = pct(cur, max);
        if (v === null) continue;
        const bar = h('span', { class: 'tk-bar ' + cls }, h('span', { class: 'tk-barf' }));
        bar.firstChild.style.setProperty('width', v + '%');
        bars.push(bar);
      }
    }
    if (bars.length) kids.push(h('span', { class: 'tk-bars', 'aria-hidden': 'true' }, bars));
    const el = h('div', { class: 'tok' + (t.hidden ? ' hid' : '') + (tokenInFog(t) ? ' infog' : '') + (t.movable ? ' movable' : '') + (MV.sel === t.id ? ' sel' : ''), tabindex: '0', role: 'button', 'data-id': t.id,
      'aria-label': `${t.name}${t.hidden ? ' (скрыта от игроков)' : ''}${tokenInFog(t) ? ' (в тумане, игроки её не видят)' : ''}, клетка ${t.col + 1}:${t.row + 1}${t.movable ? '. Стрелки двигают фишку на клетку' : ''}` }, kids);
    el.style.setProperty('left', cellX(t.col) + 'px'); el.style.setProperty('top', cellY(t.row) + 'px');
    el.style.setProperty('width', pw + 'px'); el.style.setProperty('height', ph + 'px');
    el.style.setProperty('--tc', ring);
    el.style.setProperty('--tw', px + 'px');
    el.style.setProperty('z-index', String((MV.sel === t.id ? 1000 : 0) + (t.movable ? 100 : 0) + (5 - t.size) * 10));
    if (p) el.setAttribute('title', `${t.name}: Health ${Number.isInteger(p.health) ? p.health : '—'}${Number.isInteger(p.healthMax) ? '/' + p.healthMax : ''}, Focus ${Number.isInteger(p.focus) ? p.focus : '—'}${Number.isInteger(p.focusMax) ? '/' + p.focusMax : ''}. Alt + двойной щелчок: открыть лист`);    wireToken(el, t);
    return el;
  }));
  syncTokMenu();
}
const myHero = () => { const c = S.selected ? S.characters.get(S.selected) : null; return c && !c.npc ? c : null; };
const foeToken = (t) => !!(t && t.foe && !isGmView() && myHero() && S.combat && Array.isArray(S.combat.items) && S.combat.items.some((it) => it.id === t.foe && !it.hero && it.sheet));
function foePickNow() {
  if (S.foePick && !(S.combat && Array.isArray(S.combat.items) && S.combat.items.some((it) => it.id === S.foePick && !it.hero && it.sheet))) S.foePick = '';
  return S.foePick || '';
}
function attackFoe(t) {
  if (!foeToken(t)) { toast('Выберите своего героя на вкладке «Лист», и враг должен стоять в трекере инициативы.'); return; }
  S.foePick = t.foe;
  store.set('rr:tab', 'combat');
  const stay = dockShown();
  if (!stay) setVTab('sheet');
  renderChars();
  toast(`Цель: ${t.name}. Бросайте Melee, Agility, Ego или Logic ${stay ? 'в листе рядом с картой' : 'во вкладке «Бой»'}.`);
}
function syncTokMenu() {
  if (!els.toklayer) return;
  for (const m of els.toklayer.querySelectorAll('.tok-menu')) m.remove();
  const t = S.map && MV.sel ? S.map.tokens.find((x) => x.id === MV.sel) : null;
  if (!foeToken(t)) return;
  const el = [...els.toklayer.children].find((x) => x.dataset.id === t.id);
  if (!el) return;
  const btn = h('button', { class: 'tok-atk', type: 'button', text: 'Атака', title: `Атаковать: ${t.name}`, onclick: (e) => { e.stopPropagation(); attackFoe(t); } });
  const menu = h('div', { class: 'tok-menu', role: 'menu' }, btn);
  for (const ev of ['pointerdown', 'pointerup', 'dblclick']) menu.addEventListener(ev, (e) => e.stopPropagation());
  el.append(menu);
}
function markSel() {
  for (const el of els.toklayer.children) {
    const on = el.dataset.id === MV.sel;
    el.classList.toggle('sel', on);
    const z = Number(el.style.getPropertyValue('z-index')) || 0;
    el.style.setProperty('z-index', String(on ? z % 1000 + 1000 : z % 1000));
  }
  syncTokMenu();
  renderTokenBar();
}
function pickChar(t) {
  if (!t.charId || !S.characters.has(t.charId) || S.selected === t.charId) return;
  S.selected = t.charId; store.set('rr:sel:' + S.code, S.selected);
  renderChars();
}
function openSheetOf(t) {
  if (t.charId && S.characters.has(t.charId)) openSheetDialog(t.charId);
  else toast(t.charId ? 'Лист этого героя вам не открыт' : 'У этой фишки нет листа');
}
function popOutSheet(cid) {
  const w = window.open(`/r/${S.code}?sheet=${encodeURIComponent(cid)}`, `rr-sheet-${S.code}-${cid}`, 'popup=yes,width=620,height=900');
  if (!w) { toast('Браузер не открыл окно: разрешите этому сайту всплывающие окна и нажмите ещё раз.'); return false; }
  try { w.focus(); } catch {  }
  return true;
}
const popBtn = (cid, onDone) => (POP ? null : h('button', { class: 'ghost pop-btn', type: 'button', text: '⧉ В отдельное окно', title: 'Открыть этот лист в отдельном окне браузера: его можно поставить на второй монитор. Окно живёт само, бросками и обновлениями.',
  onclick: () => { if (popOutSheet(cid) && onDone) onDone(); } }));
function popSheet(cid) {
  S.selected = cid;
  const title = h('b', { class: 'sd-name' });
  const bar = h('div', { class: 'sd-bar ps-bar' }, title, h('button', { class: 'ghost sd-x', type: 'button', text: 'Закрыть окно', onclick: () => window.close() }));
  const body = h('div', { class: 'sheetview sd-body' });
  const last = h('p', { class: 'sd-last', 'aria-live': 'polite', hidden: true });
  const wrap = h('main', { class: 'popsheet', 'aria-label': 'Лист персонажа' }, bar, body, last);
  const draw = () => {
    const c = S.characters.get(cid);
    if (!c) { title.textContent = 'Лист недоступен'; body.replaceChildren(h('p', { class: 'empty', text: 'Этого листа нет в комнате или он вам не открыт. Окно можно закрыть.' })); return; }
    title.textContent = c.name; document.title = c.name + ' · Roll Room';
    const keep = captureFocus(body);
    keepScroll(body, () => body.replaceChildren(charCard(c)));
    restoreFocus(keep, body);
  };
  S.sheetRedraw = draw;
  S.sheetLast = (entry) => {
    if (entry.characterId !== cid || !Number.isFinite(entry.total)) return;
    last.textContent = `Последний бросок: ${entry.ability || entry.label || 'бросок'} — ${entry.total}`;
    last.hidden = false;
  };
  document.body.append(wrap);
  draw();
}
function openSheetDialog(cid) {
  const old = document.querySelector('dialog.sheetdlg');
  if (old) { if (old.dataset.cid === cid) return; old.close(); }
  const dlg = h('dialog', { class: 'sheetdlg', 'data-cid': cid, 'aria-label': 'Лист персонажа' });
  const title = h('b', { class: 'sd-name' });
  const bar = h('div', { class: 'sd-bar' }, title, h('span', { class: 'sd-btns' }, popBtn(cid, () => dlg.close()), h('button', { class: 'ghost sd-x', type: 'button', text: 'Закрыть', 'aria-label': 'Закрыть лист', onclick: () => dlg.close() })));
  const body = h('div', { class: 'sheetview sd-body' });
  const last = h('p', { class: 'sd-last', 'aria-live': 'polite', hidden: true });
  const draw = () => {
    const c = S.characters.get(cid);
    if (!c) { dlg.close(); return; }
    title.textContent = c.name;
    const keep = captureFocus(body);
    keepScroll(body, () => body.replaceChildren(charCard(c)), dlg);
    restoreFocus(keep, body);
  };
  S.sheetRedraw = draw;
  S.sheetLast = (entry) => {
    if (entry.characterId !== cid || !Number.isFinite(entry.total)) return;
    last.textContent = `Последний бросок: ${entry.ability || entry.label || 'бросок'} — ${entry.total}`;
    last.hidden = false;
  };
  dlg.addEventListener('click', (e) => {
    if (e.target !== dlg) return;
    const r = dlg.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) dlg.close();
  });
  dlg.addEventListener('close', () => { if (S.sheetRedraw === draw) { S.sheetRedraw = null; S.sheetLast = null; } dlg.remove(); });
  dlg.append(bar, body, last);
  draw();
  document.body.append(dlg);
  dlg.showModal();
}

async function moveToken(t, col, row) {
  const g = gridOf();
  col = Math.max(0, Math.min(cellsAcross(g) - t.size, col)); row = Math.max(0, Math.min(cellsDown(g) - t.size, row));
  if (col === t.col && row === t.row) { renderTokens(); return; }
  try { const out = await mapPost(`token/${t.id}`, { col, row }); setMap(out.map); }
  catch (e) { toast(e.message); renderTokens(); }
}
function sendTrace(st, id, col, row) {
  const now = Date.now();
  clearTimeout(st.tt);
  const go = () => { st.last = Date.now(); st.sent = true; mapPost(`token/${id}/trace`, { col, row }).catch(() => {}); };
  if (!st.last || now - st.last >= 120) go(); else st.tt = setTimeout(go, 120 - (now - st.last));
}
function wireToken(el, t) {
  el.addEventListener('dragstart', (e) => e.preventDefault());
  el.addEventListener('selectstart', (e) => e.preventDefault());
  el.addEventListener('dblclick', (e) => { if (e.altKey) { e.preventDefault(); openSheetOf(t); } });
  el.addEventListener('pointerdown', (e) => {
    if (e.button !== undefined && e.button > 0) return;
    if (!t.movable) { MV.sel = t.id; markSel(); pickChar(t); return; }
    e.stopPropagation();
    MV.sel = t.id; markSel();
    MV.drag = true;
    el.setPointerCapture(e.pointerId);
    pickChar(t);
    const g = gridOf();
    const st = { x: e.clientX, y: e.clientY, left: cellX(t.col), top: cellY(t.row), moved: false };
    const snap = h('div', { class: 'snap' }); snap.style.setProperty('width', t.size * g.size + 'px'); snap.style.setProperty('height', t.size * gh(g) + 'px');
    const place = (ev) => {
      const dx = (ev.clientX - st.x) / MV.k, dy = (ev.clientY - st.y) / MV.k;
      if (!st.moved && Math.hypot(ev.clientX - st.x, ev.clientY - st.y) < 6) return;
      if (!st.moved) { st.moved = true; el.classList.add('dragging'); els.toklayer.append(snap); }
      el.style.setProperty('left', st.left + dx + 'px'); el.style.setProperty('top', st.top + dy + 'px');
      const c = Math.round((st.left + dx - g.ox) / g.size), r = Math.round((st.top + dy - g.oy) / gh(g));
      const cc = Math.max(0, Math.min(cellsAcross(g) - t.size, c)), rr = Math.max(0, Math.min(cellsDown(g) - t.size, r));
      snap.style.setProperty('left', g.ox + cc * g.size + 'px'); snap.style.setProperty('top', g.oy + rr * gh(g) + 'px');
      if (st.col !== cc || st.row !== rr || !st.traced) {
        st.col = cc; st.row = rr; st.traced = true;
        setTrace(t.id, { col: t.col, row: t.row }, { col: cc, row: rr });
        sendTrace(st, t.id, cc, rr);
      }
    };
    const end = (ev) => {
      el.removeEventListener('pointermove', place); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); el.removeEventListener('lostpointercapture', end);
      snap.remove(); el.classList.remove('dragging');
      MV.drag = false;
      clearTimeout(st.tt); clearTrace(t.id);
      if (st.sent) mapPost(`token/${t.id}/trace`, { end: true }).catch(() => {});
      if (!st.moved) { if (MV.stale) { MV.stale = false; renderTokens(); } return; }
      MV.stale = false;
      if (ev.type === 'pointercancel') { renderTokens(); return; }
      moveToken(t, st.col, st.row);
    };
    el.addEventListener('pointermove', place); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end); el.addEventListener('lostpointercapture', end);
  });
  el.addEventListener('keydown', (e) => {
    const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
    if (e.key === 'Escape') { MV.sel = null; markSel(); return; }
    if (!d) return;
    e.preventDefault();
    if (t.movable) moveToken(t, t.col + d[0], t.row + d[1]);
  });
}

function buildMapShell() {
  const dc = store.get('rr:drawcolor'), dw = Number(store.get('rr:drawsw'));
  if (/^#[0-9a-f]{6}$/i.test(dc)) MV.color = dc.toLowerCase();
  if (DRAW_WIDTHS.some(([, n]) => n === dw)) MV.sw = dw;
  MV.wheelZoom = store.get('rr:wheelzoom') === '1';
  els.mapbar = h('div', { class: 'mapbar' });
  els.gridbar = h('div', { class: 'gridbar', hidden: true });
  els.mapimg = h('img', { class: 'mapimg', alt: 'Карта', draggable: 'false', decoding: 'async' });
  els.mapgrid = svg('svg', { class: 'mapgrid', 'aria-hidden': 'true' });
  els.drawlayer = svg('svg', { class: 'mapdraw', 'aria-hidden': 'true' });
  els.toklayer = h('div', { class: 'toklayer' });
  els.tracelayer = svg('svg', { class: 'maptrace', 'aria-hidden': 'true' });
  els.maphandles = svg('svg', { class: 'maphandles' });
  els.drawedit = svg('svg', { class: 'maphandles' });
  els.foglayer = svg('svg', { class: 'mapfog', 'aria-hidden': 'true' });
  els.overlay = svg('svg', { class: 'maphandles' });
  els.mapstage = h('div', { class: 'mapstage' }, els.mapimg, els.mapgrid, els.drawlayer, els.foglayer, els.toklayer, els.tracelayer, els.maphandles, els.drawedit, els.overlay);
  els.mapvp = h('div', { class: 'mapvp', role: 'application', 'aria-label': 'Карта. Колесо или два пальца: масштаб, перетаскивание: сдвиг' }, els.mapstage);
  els.tokbar = h('div', { class: 'tokbar', hidden: true });
  els.mapsec.replaceChildren(els.mapbar, els.gridbar, els.mapvp, els.tokbar);
  MV.v = '';
  wireViewport(els.mapvp);
  if (typeof ResizeObserver === 'function') new ResizeObserver(() => { if (MV.auto || MV.needFit) fitMap(); }).observe(els.mapvp);
}
function wireViewport(vp) {
  const ptrs = new Map();
  let moved = 0, pinch = null, onTok = false;
  vp.addEventListener('contextmenu', (e) => e.preventDefault());
  vp.addEventListener('auxclick', (e) => e.preventDefault());
  vp.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button === 2) { e.preventDefault(); return; }
    if (e.pointerType === 'mouse' && e.button === 1) e.preventDefault();
    if (!(e.target.closest && e.target.closest('.tok'))) vp.focus({ preventScroll: true });
    if (MV.fg) { cancelFog(); return; }
    if (MV.fogOn && isGmView() && MV.fogTool && ptrs.size === 0 && (e.pointerType !== 'mouse' || e.button === 0) && fogBegin(e, vp)) return;
    if (MV.ruler && ptrs.size === 0 && (e.pointerType !== 'mouse' || e.button === 0) && rulerBegin(e, vp)) return;
    if (MV.dr) { cancelDraw(); return; }
    if (MV.drawOn && drawable() && ptrs.size === 0 && (e.pointerType !== 'mouse' || e.button === 0) && drawBegin(e, vp)) return;
    const tk = e.target.closest && e.target.closest('.tok');
    if (!tk) MV.drag = false;
    if (tk && tk.classList.contains('movable')) return;
    vp.setPointerCapture(e.pointerId);
    if (ptrs.size === 0) onTok = !!tk;
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
    moved = 0;
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; }
  });
  vp.addEventListener('pointermove', (e) => {
    if (e.pointerType === 'mouse' && S.map && !MV.fg) {
      const c = cellAt(e), t = `${c.col + 1}:${c.row + 1}`;
      if (t !== MV.cell) { MV.cell = t; if (els.cellab) els.cellab.textContent = 'Клетка ' + t; }
    }
    if (MV.fg) { fogMove(e); return; }
    if (MV.rl && MV.rl.live) { rulerMove(e); return; }
    if (MV.dr) { drawMove(e); return; }
    const p = ptrs.get(e.pointerId);
    if (!p) return;
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    moved += Math.abs(dx) + Math.abs(dy);
    const rect = vp.getBoundingClientRect();
    if (ptrs.size === 1) {
      if (MV.calib) {
        const g = MV.calib;
        setCalib({ ox: ((g.ox + dx / MV.k) % g.size + g.size) % g.size, oy: ((g.oy + dy / MV.k) % g.sh + g.sh) % g.sh }, { recount: false });
      } else { MV.tx += dx; MV.ty += dy; MV.auto = false; applyView(); }
    } else if (ptrs.size === 2 && pinch) {
      const o = [...ptrs.entries()].find(([id]) => id !== e.pointerId)[1];
      const before = Math.hypot(p.x - o.x, p.y - o.y) || 1, after = Math.hypot(e.clientX - o.x, e.clientY - o.y) || 1;
      zoomAt((e.clientX + o.x) / 2 - rect.left, (e.clientY + o.y) / 2 - rect.top, after / before);
      MV.tx += dx / 2; MV.ty += dy / 2; applyView();
    }
    ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
  });
  const up = (e) => {
    if (MV.fg && MV.fg.pid === e.pointerId) { fogEnd(e); return; }
    if (MV.rl && MV.rl.live && MV.rl.pid === e.pointerId) { MV.rl.live = false; return; }
    if (MV.dr && MV.dr.pid === e.pointerId) { drawEnd(e); return; }
    if (!ptrs.has(e.pointerId)) return;
    ptrs.delete(e.pointerId); pinch = null;
    if (ptrs.size === 0 && moved < 6 && MV.sel && !onTok) { MV.sel = null; markSel(); }
    if (ptrs.size === 0 && moved < 6 && MV.dsel && MV.tool === 'move') { MV.dsel = null; MV.dtmp = null; renderEdit(); renderMapBar(); }
  };
  vp.addEventListener('pointerup', up); vp.addEventListener('pointercancel', up);
  vp.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') { MV.cell = ''; if (els.cellab) els.cellab.textContent = ''; } });
  let lastPing = 0;
  vp.addEventListener('dblclick', (e) => {
    if (!S.map || MV.drawOn || MV.fogOn || MV.ruler || MV.calib || (e.target.closest && e.target.closest('.tok'))) return;
    if (Date.now() - lastPing < 700) return;
    lastPing = Date.now();
    const [x, y] = mapPt(e);
    mapPost('ping', { x, y }).catch(() => {});
  });
  vp.setAttribute('tabindex', '0');
  vp.addEventListener('keydown', (e) => {
    if (e.target !== vp || e.ctrlKey || e.metaKey || e.altKey) return;
    const rect = vp.getBoundingClientRect(), step = e.shiftKey ? 240 : 80;
    const pan = (dx, dy) => { MV.tx += dx; MV.ty += dy; MV.auto = false; applyView(); };
    if (e.key === '+' || e.key === '=') zoomAt(rect.width / 2, rect.height / 2, 1.3);
    else if (e.key === '-' || e.key === '_') zoomAt(rect.width / 2, rect.height / 2, 1 / 1.3);
    else if (e.key === '0') fitMap();
    else if (e.key === 'ArrowLeft') pan(step, 0);
    else if (e.key === 'ArrowRight') pan(-step, 0);
    else if (e.key === 'ArrowUp') pan(0, step);
    else if (e.key === 'ArrowDown') pan(0, -step);
    else if (e.key === 'Escape') { if (MV.fg) cancelFog(); else if (MV.rl) { MV.rl = null; renderOverlay(); } else if (MV.fogOn || MV.ruler || MV.drawOn) useTool(MV.fogOn ? 'fog' : MV.ruler ? 'ruler' : 'draw'); else return; }
    else return;
    e.preventDefault();
  });
  vp.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey || MV.wheelZoom || (els.mapsec && els.mapsec.classList.contains('full')))) return;
    e.preventDefault();
    const rect = vp.getBoundingClientRect();
    zoomAt(e.clientX - rect.left, e.clientY - rect.top, Math.exp(-Math.max(-400, Math.min(400, e.deltaY)) * 0.0015));
  }, { passive: false });
}

function cellAt(e) {
  const g = gridOf(), [x, y] = mapPt(e);
  return { col: Math.max(0, Math.min(cellsAcross(g) - 1, Math.floor((x - g.ox) / g.size))), row: Math.max(0, Math.min(cellsDown(g) - 1, Math.floor((y - g.oy) / gh(g)))) };
}
const cellIsOpen = (c, r) => (MV.open.get(r) || []).some(([a, b]) => c >= a && c <= b);
function renderFog() {
  if (!els.foglayer || !S.map) return;
  const f = S.map.fog, gm = isGmView();
  MV.open = new Map();
  if (f && Array.isArray(f.runs)) for (const [r, a, b] of f.runs) { if (!MV.open.has(r)) MV.open.set(r, []); MV.open.get(r).push([a, b]); }
  const show = f && (f.on || (gm && MV.fogOn));
  if (!show) { els.foglayer.replaceChildren(); return; }
  const g = gridOf(), cols = cellsAcross(g), rows = cellsDown(g), W = S.map.w, Hh = S.map.h, sh = gh(g);
  const rects = []; let prev = new Map(), last = -2;
  for (const r of [...MV.open.keys()].sort((a, b) => a - b)) {
    const cur = new Map();
    if (r !== last + 1) prev = new Map();
    for (const [a, b] of MV.open.get(r)) {
      const k = a + '-' + b, ex = prev.get(k);
      if (ex) { ex.r1 = r; cur.set(k, ex); } else { const q = { a, b, r0: r, r1: r }; rects.push(q); cur.set(k, q); }
    }
    prev = cur; last = r;
  }
  let d = `M0 0H${W}V${Hh}H0Z`;
  for (const q of rects) {
    const x0 = q.a <= 0 ? 0 : g.ox + q.a * g.size, x1 = q.b >= cols - 1 ? W : g.ox + (q.b + 1) * g.size;
    const y0 = q.r0 <= 0 ? 0 : g.oy + q.r0 * sh, y1 = q.r1 >= rows - 1 ? Hh : g.oy + (q.r1 + 1) * sh;
    d += `M${x0} ${y0}H${x1}V${y1}H${x0}Z`;
  }
  els.foglayer.replaceChildren(svg('path', { d, 'fill-rule': 'evenodd', fill: '#07090d', 'fill-opacity': gm ? (f.on ? '.62' : '.3') : '1', 'shape-rendering': 'crispEdges' }));
}
function tokenInFog(t) {
  const f = S.map && S.map.fog;
  if (!f || !f.on || !isGmView()) return false;
  const p = t.charId ? partyNow().find((x) => x.id === t.charId) : null;
  if (p && !p.npc) return false;
  for (let r = t.row; r < t.row + t.size; r++) for (let c = t.col; c < t.col + t.size; c++) if (cellIsOpen(c, r)) return false;
  return true;
}
async function fogPost(body) {
  try { const out = await mapPost('fog', body); setMap(out.map); }
  catch (e) { toast(e.message); }
}
function useTool(name) {
  const was = { draw: MV.drawOn, fog: MV.fogOn, ruler: MV.ruler };
  MV.drawOn = name === 'draw' ? !was.draw : false;
  MV.fogOn = name === 'fog' ? !was.fog : false;
  MV.ruler = name === 'ruler' ? !was.ruler : false;
  if (!MV.ruler) MV.rl = null;
  cancelFog();
  renderDrawings(); renderFog(); renderMapBar(); renderOverlay();
  if (els.mapvp) { els.mapvp.classList.toggle('fogging', MV.fogOn && isGmView()); els.mapvp.classList.toggle('ruling', MV.ruler); }
}
function cancelFog() { if (MV.fg) { MV.fg = null; renderOverlay(); } }
function fogBegin(e, vp) {
  if (!MV.fogOn || !isGmView() || !S.map) return false;
  const c = cellAt(e);
  MV.fg = { pid: e.pointerId, tool: MV.fogTool, c0: c.col, r0: c.row, c1: c.col, r1: c.row };
  vp.setPointerCapture(e.pointerId);
  renderOverlay();
  return true;
}
function fogMove(e) {
  if (!MV.fg || MV.fg.pid !== e.pointerId) return;
  const c = cellAt(e);
  if (c.col === MV.fg.c1 && c.row === MV.fg.r1) return;
  MV.fg.c1 = c.col; MV.fg.r1 = c.row;
  renderOverlay();
}
function fogEnd(e) {
  const f = MV.fg; MV.fg = null; renderOverlay();
  if (!f) return;
  if (e.type === 'pointercancel') return;
  if (f.tool === 'circle') fogPost({ op: 'open', circle: [f.c0, f.r0, MV.fogRad, 1] });
  else fogPost({ op: f.tool, rect: [f.c0, f.r0, f.c1, f.r1] });
}
function rulerBegin(e, vp) {
  if (!MV.ruler || !S.map) return false;
  const c = cellAt(e);
  MV.rl = { pid: e.pointerId, a: { col: c.col, row: c.row }, b: { col: c.col, row: c.row }, live: true };
  vp.setPointerCapture(e.pointerId);
  renderOverlay();
  return true;
}
function rulerMove(e) {
  if (!MV.rl || !MV.rl.live || MV.rl.pid !== e.pointerId) return;
  const c = cellAt(e);
  if (c.col === MV.rl.b.col && c.row === MV.rl.b.row) return;
  MV.rl.b = { col: c.col, row: c.row };
  renderOverlay();
}
function showPing(d) {
  if (!S.map || !d || !Number.isFinite(d.x) || !Number.isFinite(d.y)) return;
  const old = MV.pings.get(d.id);
  if (old) clearTimeout(old.timer);
  MV.pings.set(d.id, { ...d, timer: setTimeout(() => { MV.pings.delete(d.id); renderOverlay(); }, 2800) });
  renderOverlay();
}
function renderOverlay() {
  if (!els.overlay || !S.map) return;
  const g = gridOf(), ik = 1 / MV.k, sh = gh(g), kids = [];
  const f = MV.fg;
  if (f) {
    const x0 = g.ox + Math.min(f.c0, f.c1) * g.size, y0 = g.oy + Math.min(f.r0, f.r1) * sh;
    const w = (Math.abs(f.c1 - f.c0) + 1) * g.size, hh = (Math.abs(f.r1 - f.r0) + 1) * sh;
    const col = f.tool === 'cover' ? '#e0222d' : '#3cc46a';
    if (f.tool === 'circle') {
      const R = MV.fogRad, cx = g.ox + (f.c0 + .5) * g.size, cy = g.oy + (f.r0 + .5) * sh;
      kids.push(svg('ellipse', { cx, cy, rx: (R + .5) * g.size, ry: (R + .5) * sh, fill: col, 'fill-opacity': '.18', stroke: col, 'stroke-width': 2 * ik, 'stroke-dasharray': `${8 * ik} ${5 * ik}` }));
    } else kids.push(svg('rect', { x: x0, y: y0, width: w, height: hh, fill: col, 'fill-opacity': '.25', stroke: col, 'stroke-width': 2 * ik, 'stroke-dasharray': `${8 * ik} ${5 * ik}` }));
  }
  const rl = MV.rl;
  if (rl) {
    const x1 = g.ox + (rl.a.col + .5) * g.size, y1 = g.oy + (rl.a.row + .5) * sh, x2 = g.ox + (rl.b.col + .5) * g.size, y2 = g.oy + (rl.b.row + .5) * sh;
    const n = cellsBetween(rl.a, rl.b);
    kids.push(svg('line', { x1, y1, x2, y2, stroke: '#000', 'stroke-opacity': '.7', 'stroke-width': 7 * ik, 'stroke-linecap': 'round' }),
      svg('line', { x1, y1, x2, y2, stroke: '#ffd23f', 'stroke-width': 4 * ik, 'stroke-linecap': 'round' }),
      svg('circle', { cx: x1, cy: y1, r: 6 * ik, fill: '#ffd23f', stroke: '#000', 'stroke-width': 2 * ik }),
      svg('circle', { cx: x2, cy: y2, r: 6 * ik, fill: '#ffd23f', stroke: '#000', 'stroke-width': 2 * ik }));
    const label = svg('text', { x: (x1 + x2) / 2, y: (y1 + y2) / 2 - 12 * ik, 'text-anchor': 'middle', 'font-size': 18 * ik, 'font-weight': '800', 'font-family': 'sans-serif', fill: '#fff', stroke: '#000', 'stroke-width': 4 * ik, 'paint-order': 'stroke', 'stroke-linejoin': 'round' });
    label.textContent = `${n} ${n === 1 ? 'клетка' : n > 1 && n < 5 ? 'клетки' : 'клеток'}`;
    kids.push(label);
  }
  for (const p of MV.pings.values()) {
    const col = p.gm ? '#f2a900' : '#2b9bff';
    kids.push(svg('circle', { class: 'pingring', cx: p.x, cy: p.y, r: 40 * ik, fill: 'none', stroke: col, 'stroke-width': 5 * ik }),
      svg('circle', { cx: p.x, cy: p.y, r: 6 * ik, fill: col, stroke: '#000', 'stroke-width': 2 * ik }));
    const label = svg('text', { x: p.x, y: p.y - 48 * ik, 'text-anchor': 'middle', 'font-size': 16 * ik, 'font-weight': '800', 'font-family': 'sans-serif', fill: '#fff', stroke: '#000', 'stroke-width': 4 * ik, 'paint-order': 'stroke', 'stroke-linejoin': 'round' });
    label.textContent = p.by || '';
    kids.push(label);
  }
  els.overlay.replaceChildren(...kids);
}
function centreOn(t) {
  const vp = els.mapvp, g = gridOf();
  if (!vp || !vp.clientWidth) return;
  MV.tx = vp.clientWidth / 2 - (cellX(t.col) + t.size * g.size / 2) * MV.k;
  MV.ty = vp.clientHeight / 2 - (cellY(t.row) + t.size * gh(g) / 2) * MV.k;
  MV.auto = false; applyView();
}
function fogBar() {
  if (!MV.fogOn || !isGmView() || !S.map) return null;
  const f = S.map.fog || { on: false, runs: [] };
  const pick = (id, label, title) => h('button', { class: 'ghost dtool' + (MV.fogTool === id ? ' on' : ''), type: 'button', text: label, title, 'data-tool': id, 'aria-pressed': String(MV.fogTool === id), onclick: () => { MV.fogTool = id; renderMapBar(); } });
  const rad = h('select', { class: 'field dwidth', 'aria-label': 'Радиус круга, клеток' }, [1, 2, 3, 4, 5, 6, 8, 10].map((n) => h('option', { value: String(n), text: `Радиус ${n}`, selected: MV.fogRad === n })));
  rad.addEventListener('change', () => { MV.fogRad = Number(rad.value); store.set('rr:fograd', String(MV.fogRad)); });
  const hint = { open: 'Протяните рамку по карте: клетки внутри откроются для игроков.', cover: 'Протяните рамку: клетки внутри снова скроются под туман.', circle: 'Нажмите на клетку: вокруг неё откроется круг выбранного радиуса.' }[MV.fogTool];
  return h('div', { class: 'mb-draw mb-fog' },
    h('button', { class: 'ghost fogsw' + (f.on ? ' on' : ''), type: 'button', text: f.on ? 'Туман: включён' : 'Туман: выключен', 'aria-pressed': String(!!f.on), title: f.on ? 'Игроки видят только открытые клетки' : 'Игроки видят всю карту', onclick: () => fogPost({ on: !f.on }) }),
    pick('open', 'Открыть', 'Рамка: открыть клетки'), pick('cover', 'Закрыть', 'Рамка: скрыть клетки'), pick('circle', 'Круг', 'Клик: открыть круг'),
    MV.fogTool === 'circle' ? rad : null,
    h('button', { class: 'ghost', type: 'button', text: 'Открыть всё', onclick: () => fogPost({ op: 'openall' }) }),
    h('button', { class: 'ghost', type: 'button', text: 'Закрыть всё', onclick: () => fogPost({ op: 'coverall' }) }),
    h('button', { class: 'ghost fogundo', type: 'button', text: f.undo ? `Отменить (${f.undo})` : 'Отменить', disabled: !f.undo, onclick: () => fogPost({ op: 'undo' }) }),
    h('span', { class: 'hint', text: f.on ? hint : 'Туман выключен: игроки видят всю карту. Подготовьте открытые области заранее и включите туман кнопкой слева.' }));
}

const DRAW_COLORS = ['#e0222d', '#f2a900', '#3cc46a', '#2b7de9', '#8e5bd6', '#ffffff', '#111111'];
const DRAW_WIDTHS = [['Тонко', 2], ['Средне', 5], ['Толсто', 10], ['Жирно', 20]];
const drawable = () => !!S.map && (isGmView() || S.drawPlayers);
function shapeNode(d) {
  const line = { fill: 'none', 'stroke-linecap': 'round', 'stroke-linejoin': 'round' };
  const vis = { ...line, stroke: d.color, 'stroke-width': String(d.sw) };
  const hit = { ...line, stroke: 'transparent', 'stroke-width': String(Math.max(d.sw, 18)) };
  const make = (extra, a) => (d.kind === 'pen' ? svg('polyline', { ...a, points: d.pts.map((q) => q.join(',')).join(' ') })
    : d.kind === 'circle' ? svg('circle', { ...a, cx: String(d.x), cy: String(d.y), r: String(d.r) })
      : svg('rect', { ...a, x: String(d.x), y: String(d.y), width: String(d.w), height: String(d.h) }));
  return svg('g', { class: 'dr', 'data-id': d.id, 'data-own': d.own ? '1' : '0' }, make(null, vis), make(null, hit));
}
function renderDrawings() {
  if (!els.drawlayer || !els.mapvp) return;
  els.drawlayer.replaceChildren(...(S.map ? S.drawings.map(shapeNode) : []));
  const mv = MV.drawOn && drawable() && MV.tool === 'move' && isGmView();
  els.mapvp.classList.toggle('drawing', MV.drawOn && drawable() && MV.tool !== 'eraser' && !mv);
  els.mapvp.classList.toggle('erasing', MV.drawOn && drawable() && MV.tool === 'eraser');
  els.mapvp.classList.toggle('moving', mv);
  if (MV.dsel && !S.drawings.some((x) => x.id === MV.dsel)) MV.dsel = null;
  renderEdit();
}
const mapPt = (e) => { const rect = els.mapvp.getBoundingClientRect(); return [Math.round(Math.max(0, Math.min(S.map.w, (e.clientX - rect.left - MV.tx) / MV.k))), Math.round(Math.max(0, Math.min(S.map.h, (e.clientY - rect.top - MV.ty) / MV.k)))]; };
function drawBegin(e, vp) {
  if (MV.tool === 'move') {
    const g = isGmView() && e.target.closest ? e.target.closest('.dr') : null;
    const s = g ? S.drawings.find((x) => x.id === g.dataset.id) : null;
    if (!s) return false;
    MV.dsel = s.id; MV.dtmp = null;
    MV.dr = { kind: 'shapemove', pid: e.pointerId, id: s.id, sx: e.clientX, sy: e.clientY, base: JSON.parse(JSON.stringify(s)), moved: false };
    vp.setPointerCapture(e.pointerId);
    renderEdit(); renderMapBar();
    return true;
  }
  if (MV.tool === 'eraser') { MV.dr = { kind: 'erase', pid: e.pointerId, lx: e.clientX, ly: e.clientY }; vp.setPointerCapture(e.pointerId); eraseAt(e.clientX, e.clientY); return true; }
  const a = mapPt(e);
  const pv = svg(MV.tool === 'pen' ? 'polyline' : MV.tool === 'circle' ? 'circle' : 'rect', { fill: 'none', stroke: MV.color, 'stroke-width': String(MV.sw), 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'stroke-opacity': '.85' });
  els.drawlayer.append(pv);
  MV.dr = { kind: MV.tool, pid: e.pointerId, a, pts: [a], b: a, pv };
  vp.setPointerCapture(e.pointerId);
  drawPreview();
  return true;
}
function drawPreview() {
  const d = MV.dr; if (!d || !d.pv) return;
  if (d.kind === 'pen') d.pv.setAttribute('points', (d.pts.length === 1 ? [d.pts[0], d.pts[0]] : d.pts).map((q) => q.join(',')).join(' '));
  else if (d.kind === 'circle') { d.pv.setAttribute('cx', String(d.a[0])); d.pv.setAttribute('cy', String(d.a[1])); d.pv.setAttribute('r', String(Math.round(Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1])))); }
  else { d.pv.setAttribute('x', String(Math.min(d.a[0], d.b[0]))); d.pv.setAttribute('y', String(Math.min(d.a[1], d.b[1]))); d.pv.setAttribute('width', String(Math.abs(d.b[0] - d.a[0]))); d.pv.setAttribute('height', String(Math.abs(d.b[1] - d.a[1]))); }
}
function drawMove(e) {
  const d = MV.dr; if (!d || d.pid !== e.pointerId) return;
  if (d.kind === 'erase') return eraseAlong(e);
  if (d.kind === 'shapemove') {
    const dx = (e.clientX - d.sx) / MV.k, dy = (e.clientY - d.sy) / MV.k;
    if (!d.moved && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) < 4) return;
    d.moved = true;
    setTemp(shapeShifted(d.base, dx, dy));
    return;
  }
  const pt = mapPt(e);
  d.b = pt;
  if (d.kind === 'pen') {
    const last = d.pts[d.pts.length - 1];
    if (Math.hypot(pt[0] - last[0], pt[1] - last[1]) * MV.k >= 2) { d.pts.push(pt); if (d.pts.length > 480) d.pts = d.pts.filter((_, i, all) => i % 2 === 0 || i === all.length - 1); }
  }
  drawPreview();
}
function cancelDraw() { const was = MV.dr; if (was && was.pv) was.pv.remove(); MV.dr = null; if (was && was.kind === 'shapemove') { MV.dtmp = null; renderDrawings(); } }
async function drawEnd(e) {
  const d = MV.dr; MV.dr = null;
  if (!d) return;
  if (d.kind === 'shapemove') { if (d.moved && MV.dtmp) await drawEdit(d.id, MV.dtmp); else { MV.dtmp = null; renderEdit(); } return; }
  if (d.pv) d.pv.remove();
  if (d.kind === 'erase') return;
  let body = null;
  if (d.kind === 'pen') body = { kind: 'pen', pts: d.pts.length === 1 ? [d.pts[0], d.pts[0]] : d.pts };
  else if (d.kind === 'circle') { const r = Math.round(Math.hypot(d.b[0] - d.a[0], d.b[1] - d.a[1])); if (r >= 3) body = { kind: 'circle', x: d.a[0], y: d.a[1], r }; }
  else { const w = Math.abs(d.b[0] - d.a[0]), hh = Math.abs(d.b[1] - d.a[1]); if (w >= 3 && hh >= 3) body = { kind: 'rect', x: Math.min(d.a[0], d.b[0]), y: Math.min(d.a[1], d.b[1]), w, h: hh }; }
  if (!body) return;
  try {
    const out = await mapPost('draw', { ...body, color: MV.color, sw: MV.sw });
    if (!S.drawings.some((x) => x.id === out.shape.id)) { S.drawings.push(out.shape); renderDrawings(); }
  } catch (err) { toast(err.message); }
}
function eraseAlong(e) {
  const d = MV.dr, dx = e.clientX - d.lx, dy = e.clientY - d.ly, n = Math.max(1, Math.ceil(Math.hypot(dx, dy) / 6));
  for (let i = 1; i <= n; i++) eraseAt(d.lx + dx * i / n, d.ly + dy * i / n);
  d.lx = e.clientX; d.ly = e.clientY;
}
function eraseAt(x, y) {
  for (const el of document.elementsFromPoint(x, y)) {
    const g = el.closest && el.closest('.dr');
    if (!g || !els.drawlayer.contains(g)) continue;
    if (g.dataset.own !== '1') continue;
    const id = g.dataset.id;
    S.drawings = S.drawings.filter((x) => x.id !== id);
    g.remove();
    api('POST', `/api/rooms/${S.code}/map/draw/${id}/delete`).catch((err) => toast(err.message));
    return;
  }
}
async function drawSet(body) {
  try { const out = await api('POST', `/api/rooms/${S.code}/map/drawset`, body); S.drawings = out.drawings; S.drawPlayers = out.drawPlayers; renderDrawings(); renderMapBar(); }
  catch (err) { toast(err.message); }
}
const clampN = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const cloneShape = (s) => JSON.parse(JSON.stringify(s));
function bboxOf(s) {
  if (s.kind === 'pen') { const xs = s.pts.map((q) => q[0]), ys = s.pts.map((q) => q[1]); return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) }; }
  if (s.kind === 'circle') return { x0: s.x - s.r, y0: s.y - s.r, x1: s.x + s.r, y1: s.y + s.r };
  return { x0: s.x, y0: s.y, x1: s.x + s.w, y1: s.y + s.h };
}
function shapeShifted(s, dx, dy) {
  const o = cloneShape(s), W = S.map.w, H = S.map.h;
  if (s.kind === 'pen') {
    const b = bboxOf(s), ddx = Math.round(clampN(dx, -b.x0, W - b.x1)), ddy = Math.round(clampN(dy, -b.y0, H - b.y1));
    o.pts = s.pts.map(([x, y]) => [x + ddx, y + ddy]);
  } else { o.x = Math.round(clampN(s.x + dx, 0, W)); o.y = Math.round(clampN(s.y + dy, 0, H)); }
  return o;
}
function shapeScaled(s, f) {
  const o = cloneShape(s), W = S.map.w, H = S.map.h;
  if (s.kind === 'circle') o.r = Math.round(clampN(s.r * f, 2, 8192));
  else if (s.kind === 'rect') {
    o.w = Math.round(clampN(s.w * f, 3, 8192)); o.h = Math.round(clampN(s.h * f, 3, 8192));
    o.x = Math.round(clampN(s.x + (s.w - o.w) / 2, 0, W)); o.y = Math.round(clampN(s.y + (s.h - o.h) / 2, 0, H));
  } else {
    const b = bboxOf(s), cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, k = Math.min(f, W / Math.max(1, b.x1 - b.x0), H / Math.max(1, b.y1 - b.y0));
    const pts = s.pts.map(([x, y]) => [cx + (x - cx) * k, cy + (y - cy) * k]);
    const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]);
    const sx = clampN(0, Math.max(0, 0 - Math.min(...xs)), 0) + (Math.min(...xs) < 0 ? -Math.min(...xs) : Math.max(...xs) > W ? W - Math.max(...xs) : 0);
    const sy = (Math.min(...ys) < 0 ? -Math.min(...ys) : Math.max(...ys) > H ? H - Math.max(...ys) : 0);
    o.pts = pts.map(([x, y]) => [Math.round(clampN(x + sx, 0, W)), Math.round(clampN(y + sy, 0, H))]);
  }
  return o;
}
function setTemp(s) {
  MV.dtmp = s;
  const g = els.drawlayer.querySelector(`.dr[data-id="${s.id}"]`);
  if (g) g.replaceWith(shapeNode({ ...s, own: true }));
  renderEdit();
}
async function drawEdit(id, s) {
  const body = s.kind === 'pen' ? { pts: s.pts } : s.kind === 'circle' ? { x: s.x, y: s.y, r: s.r } : { x: s.x, y: s.y, w: s.w, h: s.h };
  MV.dtmp = null;
  try { const out = await mapPost(`draw/${id}/edit`, body); S.drawings = S.drawings.map((x) => (x.id === id ? out.shape : x)); }
  catch (err) { toast(err.message); }
  renderDrawings(); renderMapBar();
}
const selShape = () => (MV.dtmp && MV.dtmp.id === MV.dsel ? MV.dtmp : S.drawings.find((x) => x.id === MV.dsel) || null);
function renderEdit() {
  const L = els.drawedit;
  if (!L) return;
  const s = MV.dsel && isGmView() && MV.drawOn && MV.tool === 'move' && S.map ? selShape() : null;
  if (!s) { if (L.childNodes.length) L.replaceChildren(); MV.deh = null; return; }
  const ik = 1 / MV.k, b = bboxOf(s);
  if (!MV.deh || MV.deh.id !== s.id) {
    const frame = svg('rect', { class: 'hnd-frame', fill: 'none' });
    const g = svg('g', { class: 'hnd r', 'data-grip': 'size' }), ring = svg('circle', { class: 'hnd-r' }), dot = svg('circle', { class: 'hnd-d' }), tip = svg('title', {}), hit = svg('circle', { class: 'hnd-h' });
    tip.textContent = s.kind === 'circle' ? 'Радиус' : s.kind === 'rect' ? 'Ширина и высота' : 'Масштаб штриха';
    g.append(ring, dot, tip, hit);
    MV.deh = { id: s.id, frame, g, ring, dot, hit };
    L.replaceChildren(frame, g);
    wireEditGrip(g);
  }
  const H = MV.deh, gx = s.kind === 'circle' ? s.x + s.r : b.x1, gy = s.kind === 'circle' ? s.y : b.y1;
  H.frame.setAttribute('x', b.x0); H.frame.setAttribute('y', b.y0); H.frame.setAttribute('width', Math.max(0, b.x1 - b.x0)); H.frame.setAttribute('height', Math.max(0, b.y1 - b.y0));
  H.frame.setAttribute('stroke-width', 1.5 * ik); H.frame.setAttribute('stroke-dasharray', `${6 * ik} ${5 * ik}`);
  for (const [el, rr] of [[H.ring, 10 * ik], [H.dot, 2.5 * ik], [H.hit, 20 * ik]]) { el.setAttribute('cx', gx); el.setAttribute('cy', gy); el.setAttribute('r', rr); }
  H.ring.setAttribute('stroke-width', 2.5 * ik);
}
function wireEditGrip(el) {
  let st = null;
  el.addEventListener('pointerdown', (e) => {
    const s = selShape(); if (!s) return;
    e.stopPropagation(); e.preventDefault();
    el.setPointerCapture(e.pointerId);
    st = { id: e.pointerId, base: cloneShape(s), moved: false };
  });
  el.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id) return;
    const p = mapPt(e), b = st.base, W = S.map.w, H = S.map.h;
    let o = cloneShape(b);
    if (b.kind === 'circle') o.r = Math.round(clampN(Math.hypot(p[0] - b.x, p[1] - b.y), 2, 8192));
    else if (b.kind === 'rect') { o.w = Math.round(clampN(p[0] - b.x, 3, 8192)); o.h = Math.round(clampN(p[1] - b.y, 3, 8192)); }
    else {
      const bb = bboxOf(b), x0 = bb.x0, y0 = bb.y0, d0 = Math.hypot(bb.x1 - x0, bb.y1 - y0);
      if (d0 < 1) return;
      const f = clampN(Math.hypot(p[0] - x0, p[1] - y0) / d0, 0.1, Math.min((W - x0) / Math.max(1, bb.x1 - x0), (H - y0) / Math.max(1, bb.y1 - y0)));
      o.pts = b.pts.map(([x, y]) => [Math.round(clampN(x0 + (x - x0) * f, 0, W)), Math.round(clampN(y0 + (y - y0) * f, 0, H))]);
    }
    st.moved = true;
    setTemp(o);
  });
  const end = (e) => { if (!st || e.pointerId !== st.id) return; const done = st; st = null; if (done.moved && MV.dtmp) drawEdit(done.base.id, MV.dtmp); };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
function editBar() {
  const s = MV.dsel ? S.drawings.find((x) => x.id === MV.dsel) : null;
  if (!s) return [h('span', { class: 'hint dsel-hint', text: 'Коснитесь рисунка: его можно двигать, угловую точку тянуть, размер менять кнопками.' })];
  const size = s.kind === 'circle' ? `радиус ${s.r}` : s.kind === 'rect' ? `${s.w} × ${s.h}` : 'штрих';
  const step = (f) => drawEdit(s.id, shapeScaled(s, f));
  return [h('button', { class: 'ghost dscale-', type: 'button', text: 'Меньше', title: 'Размер ÷ 1,25', onclick: () => step(1 / 1.25) }),
    h('button', { class: 'ghost dscale+', type: 'button', text: 'Больше', title: 'Размер × 1,25', onclick: () => step(1.25) }),
    h('span', { class: 'dsel-size', text: size })];
}
function drawBar() {
  if (!MV.drawOn) return null;
  const gm = isGmView();
  if (!drawable()) return h('div', { class: 'mb-draw' }, h('span', { class: 'hint', text: 'Нарратор отключил рисование на карте.' }));
  const pick = (id, label) => h('button', { class: 'ghost dtool' + (MV.tool === id ? ' on' : ''), type: 'button', text: label, 'data-tool': id, 'aria-pressed': String(MV.tool === id),
    onclick: () => { MV.tool = id; renderDrawings(); renderMapBar(); } });
  const sw = (c) => { const b = h('button', { class: 'dsw' + (MV.color === c ? ' on' : ''), type: 'button', 'aria-label': 'Цвет ' + c, 'aria-pressed': String(MV.color === c), 'data-color': c, onclick: () => { MV.color = c; store.set('rr:drawcolor', c); if (MV.tool === 'eraser') MV.tool = 'pen'; renderDrawings(); renderMapBar(); } }); b.style.setProperty('background', c); return b; };
  const custom = h('input', { type: 'color', class: 'colorf dcolor', value: MV.color, 'aria-label': 'Свой цвет' });
  custom.addEventListener('change', () => { MV.color = custom.value; store.set('rr:drawcolor', MV.color); if (MV.tool === 'eraser') MV.tool = 'pen'; renderMapBar(); });
  const width = h('select', { class: 'field dwidth', 'aria-label': 'Толщина линии' }, DRAW_WIDTHS.map(([t, n]) => h('option', { value: String(n), text: t, selected: MV.sw === n })));
  width.addEventListener('change', () => { MV.sw = Number(width.value); store.set('rr:drawsw', String(MV.sw)); });
  return h('div', { class: 'mb-draw' },
    pick('pen', 'Карандаш'), pick('circle', 'Круг'), pick('rect', 'Прямоугольник'), pick('eraser', 'Ластик'), gm ? pick('move', 'Двигать') : null,
    ...(gm && MV.tool === 'move' ? editBar() : []),
    h('span', { class: 'dsws', role: 'group', 'aria-label': 'Цвет' }, DRAW_COLORS.map(sw), custom), width,
    gm ? h('button', { class: 'ghost', type: 'button', text: 'Стереть всё', onclick: () => { if (confirm('Стереть все рисунки с карты?')) drawSet({ clear: true }); } }) : null,
    gm ? h('label', { class: 'gt dplayers' }, h('input', { type: 'checkbox', class: 'dpl', checked: S.drawPlayers, onchange: (e) => drawSet({ players: e.target.checked }) }), h('span', { text: 'Игроки тоже рисуют' })) : null);
}
function renderMapBar() {
  if (!els.mapbar) return;
  const gm = isGmView();
  const mine = [...S.characters.values()].filter((c) => !S.map.tokens.some((t) => t.charId === c.id));
  const btn = (text, onclick, cls = 'ghost', extra = {}) => h('button', { class: cls, type: 'button', text, onclick, ...extra });
  const zoomIn = () => { const r = els.mapvp.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.3); };
  const zoomOut = () => { const r = els.mapvp.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.3); };
  const kids = [h('div', { class: 'mb-view' },
    btn('−', zoomOut, 'ghost', { 'aria-label': 'Уменьшить' }), btn('+', zoomIn, 'ghost', { 'aria-label': 'Увеличить' }), btn('Вписать', fitMap),
    els.zoomlab = h('button', { class: 'ghost zoomlab', type: 'button', text: Math.round(MV.k * 100) + '%', title: 'Масштаб. Нажмите: 100%', 'aria-label': 'Масштаб карты, нажмите для 100%', onclick: () => { const r = els.mapvp.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / MV.k); } }),
    btn(MV.wheelZoom ? 'Колесо: масштаб' : 'Колесо: страница', () => { MV.wheelZoom = !MV.wheelZoom; store.set('rr:wheelzoom', MV.wheelZoom ? '1' : '0'); renderMapBar(); }, 'ghost wheelsw', { 'aria-pressed': String(MV.wheelZoom), title: 'Колесо мыши над картой: листает страницу (по умолчанию) или меняет масштаб. Ctrl + колесо всегда меняет масштаб; в развёрнутой карте колесо тоже меняет масштаб.' }),
    btn(els.mapsec.classList.contains('full') ? 'Свернуть' : 'Развернуть', toggleMapFull, 'ghost', { 'aria-pressed': String(els.mapsec.classList.contains('full')) }),
    els.cellab = h('span', { class: 'cellab', 'aria-hidden': 'true', text: MV.cell ? 'Клетка ' + MV.cell : '' }))];
  const tools = [];
  if (gm) {
    const unplaced = partyNow().filter((p) => !S.map.tokens.some((t) => t.charId === p.id));
    const hiddenToks = S.map.tokens.filter((t) => t.hidden);
    tools.push(btn('Сетка', toggleGridBar), btn('Фишка…', openTokenDialog),
      btn('Туман', () => useTool('fog'), 'ghost' + (MV.fogOn ? ' on' : ''), { 'aria-pressed': String(MV.fogOn), title: 'Туман войны: открывайте игрокам клетки карты' }),
      hiddenToks.length ? btn(`Показать скрытые (${hiddenToks.length})`, revealHidden) : null,
      unplaced.length ? btn(`Поставить героев (${unplaced.length})`, placeHeroes) : null,
      btn('Сменить карту', pickMapFile), btn(S.map.blank ? 'Фон и размер…' : 'Пустой стол…', openBlankDialog), btn('Убрать карту', async () => { if (!confirm('Убрать карту и все фишки с неё?')) return; try { await mapPost('clear'); setMap(null); } catch (e) { toast(e.message); } }));
  } else {
    for (const c of mine) tools.push(btn(`Поставить: ${c.name}`, () => placeToken(c.id), 'primary'));
  }
  tools.push(btn('Рисовать', () => useTool('draw'), 'ghost' + (MV.drawOn ? ' on' : ''), { 'aria-pressed': String(MV.drawOn) }),
    btn('Линейка', () => useTool('ruler'), 'ghost' + (MV.ruler ? ' on' : ''), { 'aria-pressed': String(MV.ruler), title: 'Протяните от клетки до клетки: покажет расстояние (диагональ = 1 клетка, как у фишек)' }));
  if (tools.length) kids.push(h('div', { class: 'mb-tools' }, tools));
  if (MV.drawOn) kids.push(drawBar());
  if (MV.fogOn) kids.push(fogBar());
  els.mapbar.replaceChildren(...kids);
}
function toggleMapFull() {
  els.mapsec.classList.toggle('full');
  document.body.classList.toggle('mapfull', els.mapsec.classList.contains('full'));
  renderMapBar();
  MV.auto = true; setTimeout(fitMap, 30);
}
async function removeSelToken() {
  const t = S.map && MV.sel ? S.map.tokens.find((x) => x.id === MV.sel) : null;
  if (!t || !(isGmView() || t.movable)) return false;
  try { const out = await mapPost(`token/${t.id}/delete`, {}); MV.sel = null; setMap(out.map); toast(`Фишка «${t.name}» убрана с карты.`); } catch (e) { toast(e.message); }
  return true;
}
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Delete' || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
  const a = document.activeElement;
  if (a && (/^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName) || a.isContentEditable)) return;
  if (!els.mapsec || els.mapsec.hidden || !els.toklayer || !MV.sel || document.querySelector('dialog[open]')) return;
  e.preventDefault();
  removeSelToken();
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && els.mapsec && els.mapsec.classList.contains('full') && !document.querySelector('dialog[open]')) toggleMapFull(); });

function centreCell() {
  const g = gridOf(), vp = els.mapvp;
  const x = (vp.clientWidth / 2 - MV.tx) / MV.k, y = (vp.clientHeight / 2 - MV.ty) / MV.k;
  return { col: Math.floor((x - g.ox) / g.size), row: Math.floor((y - g.oy) / gh(g)) };
}
async function placeToken(charId) {
  const c = centreCell();
  try { const out = await mapPost('token', { charId, col: c.col, row: c.row }); setMap(out.map); MV.sel = out.id; markSel(); }
  catch (e) { toast(e.message); }
}
async function placeHeroes() {
  const c = centreCell();
  const todo = partyNow().filter((p) => !S.map.tokens.some((t) => t.charId === p.id));
  let i = 0;
  for (const p of todo) {
    try { const out = await mapPost('token', { charId: p.id, col: c.col + (i % 4), row: c.row + Math.floor(i / 4) }); S.map = out.map; i++; }
    catch (e) { toast(e.message); break; }
  }
  renderMap();
}

function openBlankDialog() {
  const cur = S.map && S.map.blank ? S.map : null;
  const dlg = h('dialog', { class: 'tokdlg', 'aria-label': 'Пустой стол' });
  const num = (label, v) => { const i = h('input', { class: 'field', type: 'text', inputmode: 'numeric', maxlength: '3', autocomplete: 'off', 'aria-label': label }); i.value = String(v); return i; };
  const cols = num('Клеток в ширину', cur ? Math.round(cur.w / cur.grid.size) : 30), rows = num('Клеток в высоту', cur ? Math.round(cur.h / gh(cur.grid)) : 20), cell = num('Размер клетки, px', cur ? cur.grid.size : 70);
  const color = h('input', { type: 'color', class: 'colorf', value: cur ? cur.color : '#2b2f38', 'aria-label': 'Цвет стола' });
  const swatch = (c, name) => h('button', { class: 'ghost sw', type: 'button', text: name, 'aria-label': 'Цвет: ' + name, onclick: () => { color.value = c; } });
  const go = async () => {
    const c = parseInt0(cols.value), r = parseInt0(rows.value), z = parseInt0(cell.value);
    if (c === null || r === null || z === null || c < 4 || c > 100 || r < 4 || r > 100 || z < 20 || z > 200) return toast('Клеток от 4 до 100, размер клетки от 20 до 200');
    try { const out = await mapPost('blank', { cols: c, rows: r, cell: z, color: color.value }); MV.calib = null; setMap(out.map); dlg.close(); }
    catch (e) { toast(e.message); }
  };
  fill(dlg, h('h3', { text: 'Пустой стол' }),
    h('p', { class: 'hint', text: 'Без картинки: ровный цвет и сетка. Фишки на месте сохраняются, если менять размер или цвет.' }),
    h('div', { class: 'gm-row three' }, h('label', { class: 'gf' }, h('span', { text: 'Цвет' }), color), h('label', { class: 'gf' }, h('span', { text: 'Клеток в ширину' }), cols), h('label', { class: 'gf' }, h('span', { text: 'Клеток в высоту' }), rows)),
    h('div', { class: 'row' }, swatch('#2b2f38', 'графит'), swatch('#e8e4d8', 'бумага'), swatch('#2f4a35', 'трава'), swatch('#4a3b2a', 'земля'), swatch('#1b2a44', 'ночь')),
    h('label', { class: 'gf' }, h('span', { text: 'Размер клетки, px (на экране можно приближать)' }), cell),
    h('div', { class: 'row' }, h('button', { class: 'primary', type: 'button', text: cur ? 'Применить' : 'Открыть стол', onclick: go }), h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg); dlg.showModal();
}
async function revealHidden() {
  const ids = S.map.tokens.filter((t) => t.hidden).map((t) => t.id);
  try { for (const id of ids) { const out = await mapPost('token/' + id, { hidden: false }); S.map = out.map; } }
  catch (e) { toast(e.message); }
  renderMap();
}
function openTokenDialog() {
  const dlg = h('dialog', { class: 'tokdlg', 'aria-label': 'Новая фишка' });
  let mode = 'blank';
  const npcs = [...S.characters.values()].filter((c) => c.npc);
  const name = h('input', { class: 'field', maxlength: '40', placeholder: 'Например: Миньон 1', 'aria-label': 'Имя фишки' });
  const color = h('input', { type: 'color', value: '#c0392b', 'aria-label': 'Цвет фишки', class: 'colorf' });
  const size = h('select', { class: 'field', 'aria-label': 'Размер фишки' }, [1, 2, 3, 4].map((n) => h('option', { value: String(n), text: n === 1 ? '1 клетка' : `${n}×${n} клетки` })));
  const hid = h('input', { type: 'checkbox', 'aria-label': 'Скрыть от игроков', checked: true });
  const count = h('input', { class: 'field', type: 'text', value: '1', maxlength: '2', inputmode: 'numeric', 'aria-label': 'Сколько штук' });
  const onMap = (c) => !!(S.map && S.map.tokens.some((t) => t.charId === c.id));
  const npcSel = h('select', { class: 'field', 'aria-label': 'Какого NPC поставить' }, npcs.map((c) => h('option', { value: c.id, text: `${c.name}${Number.isInteger(c.rank) ? ' · rank ' + c.rank : ''}${onMap(c) ? ' · уже на карте' : ''}` })));
  const isBig = (c) => !!c && Array.isArray(c.traits) && c.traits.some((t) => typeof t === 'string' && /^big(-|$)/.test(t));
  const npcHint = h('p', { class: 'hint' });
  const nameCap = h('span', { text: 'Имя' });
  const modeBtn = (id, label) => h('button', { class: 'ghost dtool', type: 'button', text: label, 'data-mode': id, onclick: () => { mode = id; sync(); } });
  const bBlank = modeBtn('blank', 'Пустая фишка'), bNpc = modeBtn('npc', 'NPC из списка');
  const npcBox = h('div', { class: 'tok-npc' }, h('label', { class: 'gf' }, h('span', { text: 'NPC' }), npcSel), npcHint);
  const goBtn = h('button', { class: 'primary', type: 'button', text: 'Поставить', onclick: () => go() });
  function sync() {
    for (const [b, id] of [[bBlank, 'blank'], [bNpc, 'npc']]) { b.classList.toggle('on', mode === id); b.setAttribute('aria-pressed', String(mode === id)); }
    npcBox.hidden = mode !== 'npc';
    nameCap.textContent = mode === 'npc' ? 'Имя на карте (пусто: как в листе)' : 'Имя';
    name.placeholder = mode === 'npc' ? 'Игроки увидят только это имя' : 'Например: Миньон 1';
    goBtn.textContent = mode === 'npc' ? 'Поставить NPC' : 'Поставить';
    goBtn.disabled = mode === 'npc' && !npcs.length;
    const c = S.characters.get(npcSel.value);
    npcHint.textContent = !npcs.length ? 'В списке NPC пока никого: добавьте врага на вкладке «Нарратор».'
      : `Каждая фишка получает свой лист (свои Health и Focus): первая берёт лист из списка, если у него ещё нет фишки, остальные это копии листа.${isBig(c) ? ' У него trait Big: размер 2×2 поставлен сам, его можно сменить.' : ''}`;
  }
  npcSel.addEventListener('change', () => { size.value = isBig(S.characters.get(npcSel.value)) ? '2' : '1'; sync(); });
  const go = async () => {
    const n = parseInt0(count.value);
    if (mode === 'blank' && !name.value.trim()) return toast('Впишите имя фишки');
    if (n === null || n < 1 || n > 12) return toast('Штук: от 1 до 12');
    const c = centreCell(), sz = Number(size.value);
    const tpl = mode === 'npc' ? S.characters.get(npcSel.value) : null;
    if (mode === 'npc' && !tpl) return toast('Выберите NPC из списка');
    const base = name.value.trim() || (tpl ? tpl.name : '');
    let lastId = null, placed = 0;
    goBtn.disabled = true;
    try {
      for (let i = 0; i < n; i++) {
        const body = { name: n > 1 ? `${base} ${i + 1}` : base, color: color.value, size: sz, hidden: hid.checked, col: c.col + (i % 4) * sz, row: c.row + Math.floor(i / 4) * sz };
        if (tpl) {
          body.charId = tpl.id;
          if (i > 0 || onMap(tpl)) {
            const cl = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(tpl.id)}/clone`, {});
            S.characters.set(cl.character.id, cl.character);
            body.charId = cl.character.id;
          }
        }
        const out = await mapPost('token', body);
        S.map = out.map; lastId = out.id; placed++;
      }
      if (lastId) MV.sel = lastId;
      renderMap(); renderChars(); dlg.close();
      if (tpl) toast(placed > 1 ? `${placed} фишек «${base}» на карте${hid.checked ? ', скрыты от игроков' : ''}.` : `Фишка «${base}» на карте${hid.checked ? ', скрыта от игроков' : ''}.`);
    } catch (e) { toast(e.message + (placed ? ` (поставлено: ${placed})` : '')); renderMap(); renderChars(); goBtn.disabled = false; }
  };
  fill(dlg, h('h3', { text: 'Новая фишка' }),
    h('div', { class: 'mb-draw tok-mode' }, bBlank, bNpc),
    npcBox,
    h('label', { class: 'gf' }, nameCap, name),
    h('div', { class: 'gm-row three' }, h('label', { class: 'gf' }, h('span', { text: 'Цвет' }), color), h('label', { class: 'gf' }, h('span', { text: 'Размер' }), size), h('label', { class: 'gf' }, h('span', { text: 'Штук' }), count)),
    h('label', { class: 'gt' }, hid, h('span', { text: 'Скрыть от игроков: сначала расставите, потом покажете' })),
    h('div', { class: 'row' }, goBtn, h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => dlg.close() })));
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  dlg.addEventListener('close', () => dlg.remove());
  sync();
  document.body.append(dlg); dlg.showModal(); (mode === 'npc' ? npcSel : name).focus();
}

function renderTokenBar() {
  if (!els.tokbar || !S.map) return;
  const t = S.map.tokens.find((x) => x.id === MV.sel);
  els.tokbar.hidden = !t;
  if (!t) { els.tokbar.replaceChildren(); return; }
  const gm = isGmView();
  const p = t.charId ? (partyNow().find((x) => x.id === t.charId) || npcOf(t.charId)) : null;
  const act = async (body, path = '') => { try { const out = await mapPost(`token/${t.id}${path}`, body); if (path) MV.sel = null; setMap(out.map); } catch (e) { toast(e.message); } };
  const kids = [h('b', { class: 'tb-name', text: t.name + (t.hidden ? ' (скрыта)' : '') })];
  if (p) kids.push(h('span', { class: 'tb-vit', text: `Health ${Number.isInteger(p.health) ? p.health : '—'}${Number.isInteger(p.healthMax) ? '/' + p.healthMax : ''} · Focus ${Number.isInteger(p.focus) ? p.focus : '—'}${Number.isInteger(p.focusMax) ? '/' + p.focusMax : ''}` }));
  kids.push(h('span', { class: 'tb-rights', text: t.movable ? (gm ? 'Вы нарратор: двигаете любые фишки' : 'Это ваш герой: можно двигать') : 'Двигать может только владелец героя и нарратор' }));
  const acts = [];
  if (foeToken(t)) acts.push(h('button', { class: 'ghost tb-atk', type: 'button', text: 'Атаковать', title: 'Открыть «Бой» с этой целью', onclick: () => attackFoe(t) }));
  acts.push(h('button', { class: 'ghost', type: 'button', text: 'К фишке', title: 'Сдвинуть карту так, чтобы фишка была посередине', onclick: () => centreOn(t) }));
  if (gm && S.map.fog && S.map.fog.on) acts.push(h('button', { class: 'ghost', type: 'button', text: `Открыть вокруг (${MV.fogRad})`, title: 'Открыть игрокам круг вокруг этой фишки', onclick: () => fogPost({ op: 'open', circle: [t.col, t.row, MV.fogRad, t.size] }) }));
  if (gm) {
    if (!t.charId || (p && p.npc)) {
      const nm = h('input', { class: 'field tb-in', maxlength: '40', value: t.name, 'aria-label': 'Имя фишки' });
      nm.addEventListener('keydown', (e) => { if (e.key === 'Enter') act({ name: nm.value }); });
      acts.push(nm, h('button', { class: 'ghost', type: 'button', text: 'Переименовать', onclick: () => act({ name: nm.value }) }));
    }
    const col = h('input', { type: 'color', value: t.color, class: 'colorf', 'aria-label': 'Цвет фишки' });
    col.addEventListener('change', () => act({ color: col.value }));
    acts.push(col,
      h('button', { class: 'ghost', type: 'button', text: '−', 'aria-label': 'Меньше', disabled: t.size <= 1, onclick: () => act({ size: t.size - 1 }) }),
      h('span', { class: 'tb-size', text: `${t.size}×${t.size}` }),
      h('button', { class: 'ghost', type: 'button', text: '+', 'aria-label': 'Больше', disabled: t.size >= 4, onclick: () => act({ size: t.size + 1 }) }),
      h('button', { class: 'ghost', type: 'button', text: t.hidden ? 'Показать игрокам' : 'Скрыть от игроков', onclick: () => act({ hidden: !t.hidden }) }));
  }
  if (gm || t.movable) acts.push(h('button', { class: 'ghost danger', type: 'button', text: 'Убрать с карты', title: 'То же: клавиша Delete', onclick: () => act({}, '/delete') }));
  els.tokbar.replaceChildren(...kids, h('div', { class: 'tb-acts' }, acts));
}

function toggleGridBar() {
  if (MV.calib) { cancelGrid(); return; }
  const g = S.map.grid;
  MV.calib = { ...g, sh: gh(g), show: true, sq: !g.sh };
  spanCells();
  const vp = els.mapvp;
  MV.calibRefit = MV.auto;
  if (MV.auto && vp && vp.clientWidth) {
    MV.k = fitK() * 0.92; MV.tx = (vp.clientWidth - S.map.w * MV.k) / 2; MV.ty = (vp.clientHeight - S.map.h * MV.k) / 2; MV.auto = true; applyView();
  }
  renderGridBar(); renderGrid(); renderFog(); renderHandles(); renderTokens();
}
function leaveGrid() { MV.calib = null; MV.hnd = null; els.maphandles.replaceChildren(); els.gridbar.hidden = true; els.gridbar.replaceChildren(); if (MV.calibRefit) fitMap(); MV.calibRefit = false; }
function cancelGrid() { leaveGrid(); renderGrid(); renderFog(); renderTokens(); }
function spanCells() { const c = MV.calib; c.nx = Math.max(1, Math.floor((S.map.w - c.ox) / c.size)); c.ny = Math.max(1, Math.floor((S.map.h - c.oy) / c.sh)); }
let gridFields = null;
const r2 = (n) => Math.round(n * 100) / 100;
function syncGridFields() {
  if (!gridFields || !MV.calib) return;
  const c = MV.calib, put = (el, v) => { if (document.activeElement !== el) el.value = String(v); };
  put(gridFields.size, r2(c.size)); put(gridFields.sh, r2(c.sh)); put(gridFields.ox, r2(c.ox)); put(gridFields.oy, r2(c.oy));
  put(gridFields.cells, Math.round(S.map.w / c.size * 10) / 10); put(gridFields.cellsH, Math.round(S.map.h / c.sh * 10) / 10);
  if (gridFields.sq) gridFields.sq.checked = c.sq;
}
const clampCell = (n) => Math.max(8, Math.min(800, n));
function setCalib(patch, { recount = true } = {}) {
  const c = MV.calib;
  if (!c) return;
  Object.assign(c, patch);
  c.size = clampCell(c.size); c.sh = clampCell(c.sh);
  if (c.sq) { if ('sh' in patch && !('size' in patch)) c.size = c.sh; else c.sh = c.size; }
  c.ox = Math.max(0, Math.min(c.size, c.ox)); c.oy = Math.max(0, Math.min(c.sh, c.oy));
  if (recount) spanCells();
  renderGrid(); renderFog(); renderHandles(); syncGridFields();
}
function renderHandles() {
  const L = els.maphandles, c = MV.calib;
  if (!L) return;
  if (!c) { L.replaceChildren(); MV.hnd = null; return; }
  const ik = 1 / MV.k, X = c.ox + c.nx * c.size, Y = c.oy + c.ny * c.sh;
  if (!MV.hnd) {
    const mk = (kind, label) => { const g = svg('g', { class: 'hnd ' + kind, 'data-grip': kind }), ring = svg('circle', { class: 'hnd-r' }), dot = svg('circle', { class: 'hnd-d' }), tip = svg('title', {}), hit = svg('circle', { class: 'hnd-h' }); tip.textContent = label; g.append(ring, dot, tip, hit); return g; };
    const frame = svg('rect', { class: 'hnd-frame', fill: 'none' });
    MV.hnd = { frame, o: mk('o', 'Двигать всю сетку'), c: mk('c', 'Растянуть клетки по ширине и высоте'), r: mk('r', 'Растянуть по ширине'), b: mk('b', 'Растянуть по высоте') };
    L.replaceChildren(MV.hnd.frame, MV.hnd.o, MV.hnd.r, MV.hnd.b, MV.hnd.c);
    for (const k of ['o', 'c', 'r', 'b']) wireGrip(MV.hnd[k], k);
  }
  const H = MV.hnd;
  H.frame.setAttribute('x', c.ox); H.frame.setAttribute('y', c.oy); H.frame.setAttribute('width', c.nx * c.size); H.frame.setAttribute('height', c.ny * c.sh);
  H.frame.setAttribute('stroke-width', 1.5 * ik); H.frame.setAttribute('stroke-dasharray', `${6 * ik} ${5 * ik}`);
  const at = { o: [c.ox, c.oy, 11], c: [X, Y, 12], r: [X, c.oy + c.ny * c.sh / 2, 9], b: [c.ox + c.nx * c.size / 2, Y, 9] };
  for (const k of ['o', 'c', 'r', 'b']) {
    const [x, y, rad] = at[k], [ring, dot] = H[k].children;
    for (const [el, rr] of [[ring, rad * ik], [dot, 2.5 * ik]]) { el.setAttribute('cx', x); el.setAttribute('cy', y); el.setAttribute('r', rr); }
    ring.setAttribute('stroke-width', 2.5 * ik);
    const hit = H[k].querySelector('.hnd-h'); hit.setAttribute('cx', x); hit.setAttribute('cy', y); hit.setAttribute('r', 20 * ik);
  }
}
function wireGrip(el, kind) {
  let st = null;
  const toMap = (e) => { const rect = els.mapvp.getBoundingClientRect(); return { x: Math.max(0, Math.min(S.map.w * 1.15, (e.clientX - rect.left - MV.tx) / MV.k)), y: Math.max(0, Math.min(S.map.h * 1.15, (e.clientY - rect.top - MV.ty) / MV.k)) }; };
  el.addEventListener('pointerdown', (e) => {
    if (!MV.calib) return;
    e.stopPropagation(); e.preventDefault();
    el.setPointerCapture(e.pointerId);
    const c = MV.calib, m = toMap(e);
    st = { id: e.pointerId, m, ox: c.ox, oy: c.oy };
  });
  el.addEventListener('pointermove', (e) => {
    if (!st || e.pointerId !== st.id || !MV.calib) return;
    const c = MV.calib, m = toMap(e);
    if (kind === 'o') {
      const wrap = (v, n) => ((v % n) + n) % n;
      setCalib({ ox: wrap(st.ox + (m.x - st.m.x), c.size), oy: wrap(st.oy + (m.y - st.m.y), c.sh) }, { recount: false });
      return;
    }
    const w = (m.x - c.ox) / c.nx, hh = (m.y - c.oy) / c.ny;
    if (kind === 'r') setCalib({ size: w }, { recount: false });
    else if (kind === 'b') setCalib({ sh: hh }, { recount: false });
    else if (c.sq) setCalib({ size: (w + hh) / 2 }, { recount: false });
    else setCalib({ size: w, sh: hh }, { recount: false });
  });
  const end = (e) => { if (st && e.pointerId === st.id) { st = null; if (MV.calib) { spanCells(); renderHandles(); } } };
  el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
}
function renderGridBar() {
  const c = MV.calib;
  const field = (label, hint) => h('input', { class: 'field gnum', type: 'text', inputmode: 'decimal', autocomplete: 'off', 'aria-label': label, title: hint });
  gridFields = {
    cells: field('Клеток по ширине', 'Сколько клеток помещается в картинку по ширине (дробное число: край может быть неполной клеткой)'), cellsH: field('Клеток по высоте', 'Сколько клеток помещается по высоте'),
    size: field('Ширина клетки, px', 'Ширина клетки в точках картинки; стрелки ↑↓ меняют на выбранный шаг'), sh: field('Высота клетки, px', 'Высота клетки в точках картинки; стрелки ↑↓ меняют на выбранный шаг'),
    ox: field('Сдвиг X', 'Сдвиг сетки вправо'), oy: field('Сдвиг Y', 'Сдвиг сетки вниз'),
  };
  const stepSel = h('select', { class: 'field gstep', 'aria-label': 'Шаг точной подгонки' }, h('option', { value: '0.1', text: '0,1 px' }), h('option', { value: '1', text: '1 px' }), h('option', { value: '10', text: '10 px' }));
  stepSel.value = '1';
  const step = () => Number(stepSel.value);
  const num = (k) => parseNum(gridFields[k].value);
  const typed = {
    size: () => { const v = num('size'); if (v !== null && v >= 8 && v <= 800) setCalib({ size: v }); },
    sh: () => { const v = num('sh'); if (v !== null && v >= 8 && v <= 800) setCalib({ sh: v }); },
    ox: () => { const v = num('ox'); if (v !== null) setCalib({ ox: v }); },
    oy: () => { const v = num('oy'); if (v !== null) setCalib({ oy: v }); },
    cells: () => { const n = num('cells'); if (n !== null && n >= 1 && S.map.w / n >= 8) setCalib({ size: S.map.w / n }); },
    cellsH: () => { const n = num('cellsH'); if (n !== null && n >= 1 && S.map.h / n >= 8) setCalib({ sh: S.map.h / n }); },
  };
  for (const k of Object.keys(typed)) {
    gridFields[k].addEventListener('input', typed[k]);
    gridFields[k].addEventListener('keydown', (e) => {
      if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
      e.preventDefault();
      const v = num(k); if (v === null) return;
      gridFields[k].value = String(r2(v + (e.key === 'ArrowUp' ? 1 : -1) * step() * (e.shiftKey ? 10 : 1)));
      typed[k]();
    });
  }
  const sq = h('input', { type: 'checkbox', 'aria-label': 'Квадратные клетки' }); sq.checked = c.sq;
  gridFields.sq = sq;
  sq.addEventListener('change', () => { c.sq = sq.checked; if (c.sq) setCalib({ sh: c.size }); else syncGridFields(); });
  const show = h('input', { type: 'checkbox', 'aria-label': 'Показывать сетку игрокам' }); show.checked = S.map.grid.show !== false;
  const lbl = (t, el) => h('label', { class: 'gf' }, h('span', { text: t }), el);
  const nudge = (text, title, fn) => h('button', { class: 'ghost gn', type: 'button', text, title, 'aria-label': title, onclick: fn });
  els.gridbar.hidden = false;
  els.gridbar.replaceChildren(
    h('p', { class: 'hint', text: 'Совместите сетку с рисунком на карте. Кружок в левом верхнем углу двигает всю сетку; кружок в правом нижнем углу растягивает клетки (тяните его к тому же пересечению линий на рисунке, а для точности приблизьте колесом мыши); боковые кружки растягивают только ширину или только высоту. Перетаскивание самой карты тоже сдвигает сетку.' }),
    h('div', { class: 'gm-row six' }, lbl('Ширина клетки, px', gridFields.size), lbl('Высота клетки, px', gridFields.sh), lbl('Сдвиг X', gridFields.ox), lbl('Сдвиг Y', gridFields.oy), lbl('Клеток по ширине', gridFields.cells), lbl('Клеток по высоте', gridFields.cellsH)),
    h('div', { class: 'gnudge' },
      h('label', { class: 'gf gfstep' }, h('span', { text: 'Шаг' }), stepSel),
      h('span', { class: 'gnb', role: 'group', 'aria-label': 'Сдвиг сетки' }, nudge('◀', 'Сдвинуть сетку влево', () => setCalib({ ox: c.ox - step() }, { recount: true })), nudge('▲', 'Сдвинуть сетку вверх', () => setCalib({ oy: c.oy - step() })),
        nudge('▼', 'Сдвинуть сетку вниз', () => setCalib({ oy: c.oy + step() })), nudge('▶', 'Сдвинуть сетку вправо', () => setCalib({ ox: c.ox + step() }))),
      h('span', { class: 'gnb', role: 'group', 'aria-label': 'Ширина клетки' }, nudge('Ш −', 'Уже на шаг', () => setCalib({ size: c.size - step() })), nudge('Ш +', 'Шире на шаг', () => setCalib({ size: c.size + step() }))),
      h('span', { class: 'gnb', role: 'group', 'aria-label': 'Высота клетки' }, nudge('В −', 'Ниже на шаг', () => setCalib({ sh: c.sh - step() })), nudge('В +', 'Выше на шаг', () => setCalib({ sh: c.sh + step() })))),
    h('div', { class: 'row' }, h('label', { class: 'gt' }, sq, h('span', { text: 'Квадратные клетки' })), h('label', { class: 'gt' }, show, h('span', { text: 'Показывать сетку игрокам' })),
      h('button', { class: 'primary', type: 'button', text: 'Применить', onclick: async () => {
        try { const out = await mapPost('grid', { size: c.size, sh: c.sh, ox: c.ox, oy: c.oy, show: show.checked }); leaveGrid(); setMap(out.map); }
        catch (e) { toast(e.message); } } }),
      h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: cancelGrid })));
  syncGridFields();
}

function applyState(st) {
  S.abilities = st.abilities;
  S.notImplemented = st.notImplemented;
  S.conditionDefs = st.conditionDefs && typeof st.conditionDefs === 'object' ? st.conditionDefs : {};
  S.tagChecks = st.tagChecks && typeof st.tagChecks === 'object' ? st.tagChecks : {};
  S.you = st.you || S.you;
  S.gmName = typeof st.gmName === 'string' ? st.gmName : S.gmName;
  S.locked = st.locked === true;
  S.players = Array.isArray(st.players) ? st.players : [];
  S.drawings = Array.isArray(st.drawings) ? st.drawings : [];
  S.drawPlayers = st.drawPlayers !== false;
  setAudio(st.audio);
  refreshAccessButton();
  setCharacters(st);
  buildGmPanel();
  buildNpcPanel();
  renderPlayers();
  refreshChatAs();
  S.map = st.map || null;
  S.combat = st.combat || null;
  S.combatPrev = st.combatPrev || null;
  renderMap();
  renderIni();
  applyVTab();
  S.logIds = new Set();
  S.entries = new Map();
  S.cards = new Map();
  S.sel = null;
  els.log.replaceChildren();
  if (els.edgeNotes) { els.edgeNotes.replaceChildren(); edgeHostShow(); }
  S.edgeNotes = new Map();
  for (const entry of st.log) addRoll(entry, false);
  renderRules();
  renderEmptyLog();
}

function setCharacters(payload) {
  const list = Array.isArray(payload) ? payload : (payload && Array.isArray(payload.characters) ? payload.characters : []);
  if (payload && Array.isArray(payload.roster)) S.roster = payload.roster;
  if (payload && Array.isArray(payload.party)) S.party = payload.party;
  if (payload && Array.isArray(payload.mine)) S.mine = payload.mine;
  S.characters = new Map(list.map((c) => [c.id, c]));
  if (S.combat) renderIni();
  refreshRollIcons();
  if (!S.selected) S.selected = store.get('rr:sel:' + S.code) || null;
  if (!S.characters.has(S.selected)) S.selected = list.length ? list[0].id : null;
  renderChars();
}

function renderRules() {
  els.rules.hidden = !S.notImplemented.length;
  els.rules.replaceChildren(
    h('summary', { text: 'Что не реализовано' }),
    h('ul', {}, S.notImplemented.map((t) => h('li', { text: t }))));
}

function renderEmptyLog() {
  const empty = $('.empty', els.log);
  if (S.logIds.size === 0 && !empty) els.log.append(h('p', { class: 'empty', text: 'Бросков пока нет. Выберите персонажа и нажмите на способность.' }));
}

function frameBox(frameW, frameH, natW, natH, fr) {
  const k = Math.max(frameW / natW, frameH / natH) * fr.z, iw = natW * k, ih = natH * k;
  return { w: iw, h: ih, left: Math.min(0, Math.max(frameW - iw, frameW / 2 - fr.x * iw)), top: Math.min(0, Math.max(frameH - ih, frameH / 2 - fr.y * ih)) };
}
function placeFramed(box, img, fr) {
  const W = img.naturalWidth, H = img.naturalHeight, w = box.clientWidth, hh = box.clientHeight;
  if (!W || !H || !w || !hh) return;
  const b = frameBox(w, hh, W, H, fr);
  img.style.setProperty('max-width', 'none'); img.style.setProperty('object-fit', 'fill');
  img.style.setProperty('width', b.w + 'px'); img.style.setProperty('height', b.h + 'px');
  img.style.setProperty('left', b.left + 'px'); img.style.setProperty('top', b.top + 'px');
}
function frameImg(wrap, img, fr) {
  wrap.classList.add('fr');
  const place = () => placeFramed(wrap, img, fr);
  img.addEventListener('load', place);
  if (img.complete) place();
  if (typeof ResizeObserver === 'function') new ResizeObserver(place).observe(wrap);
}
const picSeen = new Map(), picSwap = new Map();
function swapMark(c, size, wrap) {
  if (size === 'tiny' || !c.avatarV) return;
  const key = `${c.id}|${size}`, prev = picSeen.get(key), now = Date.now();
  picSeen.set(key, c.avatarV);
  if (prev && prev !== c.avatarV) picSwap.set(c.id, { v: c.avatarV, t: now });
  const sw = picSwap.get(c.id);
  if (prev && sw && sw.v === c.avatarV && now - sw.t < 1500 && !window.matchMedia('(prefers-reduced-motion: reduce)').matches) { wrap.classList.add('swap'); setTimeout(() => wrap.classList.remove('swap'), 900); }
}
const DEFAULT_CUT = { z: 1, x: 0.5, y: 0.22 };
const AV_READY = new Set();
function avatarFor(c, size = '') {
  const letter = h('span', { class: 'avatar initial', text: (c.name || '?').charAt(0).toUpperCase() });
  const wrap = h('span', { class: 'av-wrap' + (size ? ' ' + size : ''), 'aria-hidden': 'true' }, letter);
  let fr = c.fr ? (size === 'big' ? c.fr.pt : c.frKind === 'tk' ? c.fr.tk : (c.fr.ic || c.fr.tk)) : null;
  if (!fr && size !== 'big') fr = { ...DEFAULT_CUT };
  swapMark(c, size, wrap);
  if (c.avatarV) {
    const base = `/api/rooms/${S.code}/avatar/${encodeURIComponent(c.id)}?v=${c.avatarV}${size === 'big' || fr ? '' : '&s=small'}`;
    const ready = AV_READY.has(base);
    const img = h('img', { class: 'avatar over', src: base, alt: '', draggable: 'false', decoding: ready ? 'sync' : 'async' });
    if (ready) letter.style.setProperty('visibility', 'hidden');
    img.addEventListener('load', () => { AV_READY.add(base); letter.style.setProperty('visibility', 'hidden'); });
    const waits = [8000, 25000, 60000];
    let tries = 0;
    img.addEventListener('error', () => {
      AV_READY.delete(base); letter.style.removeProperty('visibility');
      if (tries >= waits.length) return img.remove();
      const n = ++tries;
      setTimeout(() => { if (img.isConnected) img.src = `${base}&r=${n}`; }, waits[n - 1]);
    });
    wrap.append(img);
    if (fr) frameImg(wrap, img, fr);
  }
  return wrap;
}

function captureFocus(root = els.list) {
  const a = document.activeElement;
  if (!a || a.tagName !== 'INPUT' || !root || !root.contains(a)) return null;
  const label = a.getAttribute('aria-label');
  if (!label) return null;
  return { label, type: a.type, value: a.value, start: a.selectionStart, end: a.selectionEnd };
}

function restoreFocus(k, root = els.list) {
  if (!k) return;
  const el = [...root.querySelectorAll('input')].find((i) => i.getAttribute('aria-label') === k.label);
  if (!el) return;
  if (k.type !== 'checkbox') el.value = k.value;
  el.focus();
  try { if (k.start != null) el.setSelectionRange(k.start, k.end); } catch {  }
}

const rosterButtons = (list) => list.map((c) => h('button', { class: 'rchip' + (c.npc ? ' npc' : ''), type: 'button', 'aria-pressed': String(c.id === S.selected), onclick: () => select(c.id) },
  avatarFor(c, 'tiny'), h('span', { text: (c.npc ? 'NPC · ' : '') + c.name })));
let scrollGuard = 0;
function keepScroll(root, build, sc) {
  const sx = window.scrollX, sy = sc ? sc.scrollTop : window.scrollY;
  const put = () => { if (sc) sc.scrollTop = sy; else window.scrollTo(sx, sy); };
  root.style.minHeight = root.offsetHeight + 'px';
  build();
  put();
  const tok = ++scrollGuard;
  const imgs = [...root.querySelectorAll('img')].filter((i) => !i.complete);
  const loaded = Promise.all(imgs.map((i) => new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); })));
  const release = () => { if (tok !== scrollGuard) return; root.style.minHeight = ''; put(); };
  requestAnimationFrame(put);
  Promise.race([loaded, new Promise((r) => setTimeout(r, 800))]).then(() => requestAnimationFrame(release));
}
function renderChars() {
  refreshChatAs();
  if (!els.list) return;
  renderParty();
  const keep = captureFocus();
  const list = [...S.characters.values()].sort((a, b) => (a.npc ? 1 : 0) - (b.npc ? 1 : 0));
  els.roster.hidden = list.length < 2;
  els.roster.replaceChildren(...(list.length < 2 ? [] : rosterButtons(list)));
  if (list.length === 0) {
    els.addbox.open = true;
    renderDock();
    els.list.replaceChildren(h('p', { class: 'empty', text: S.you.open ? 'Пока никого. Вставьте ссылку на персонажа Demiplane или добавьте вручную.' : 'У вас здесь пока нет персонажей. Вставьте ссылку на своего персонажа Demiplane или введите код передачи (меню «Доступ»).' }));
    return;
  }
  const sel = S.characters.get(S.selected) || list[0];
  keepScroll(els.list, () => els.list.replaceChildren(charCard(sel)));
  restoreFocus(keep);
  renderDock();
  refreshStrips();
  if (S.condRedraw) S.condRedraw();
  if (S.useRedraw) S.useRedraw();
  if (S.sheetRedraw) S.sheetRedraw();
}
function refreshStrips() {
  for (const [id, entry] of S.entries) {
    if (!S.cards.has(id) || entry.note || entry.custom || !Array.isArray(entry.dice) || !entry.dice.some((d) => d.fantastic) || entry.edgeLeft > 0) continue;
    if (!S.characters.has(entry.characterId) && !entry.stunt) continue;
    redraw(id);
  }
}

function select(id) {
  S.selected = id;
  store.set('rr:sel:' + S.code, S.selected || '');
  renderChars();
}

function maxOf(c, stat) {
  if (Number.isInteger(c[stat + 'Max'])) return { value: c[stat + 'Max'], typed: true, auto: Number.isInteger(c[stat + 'MaxAuto']) ? c[stat + 'MaxAuto'] : null };
  const auto = Number.isInteger(c[stat + 'MaxAuto']) ? c[stat + 'MaxAuto'] : null;
  return { value: auto, typed: false, auto };
}
function vitalsLine(c) {
  const parts = [['health', 'Health'], ['focus', 'Focus'], ['karma', 'Karma']]
    .filter(([k]) => Number.isInteger(c[k]) && !(k === 'karma' && c[k] === 0 && maxOf(c, k).value === 0))
    .map(([k, l]) => `${l} ${c[k]}${maxOf(c, k).value !== null ? '/' + maxOf(c, k).value : ''}`);
  return parts.length ? h('span', { class: 'char-vitals', text: parts.join(' · ') }) : null;
}

const THEME_DEFAULT = { main: '#12404f', acc: '#e0222d' };
const hexRgb = (x) => [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16));
const rgbHex = (c) => '#' + c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('');
const mixRgb = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
function relLum(c) {
  const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * f(c[0]) + 0.7152 * f(c[1]) + 0.0722 * f(c[2]);
}
const contrastOf = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };
const WHITE = [255, 255, 255], INK = [0, 0, 0];
const bestInk = (c) => (contrastOf(c, WHITE) >= contrastOf(c, INK) ? WHITE : INK);
function rgbToHsl([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  let hh = 0, ss = 0;
  if (d) {
    ss = d / (1 - Math.abs(2 * l - 1));
    hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    hh = (hh * 60 + 360) % 360;
  }
  return [hh, ss, l];
}
function hslToRgb(hh, ss, l) {
  const k = (n) => (n + hh / 30) % 12, a = ss * Math.min(l, 1 - l);
  const f = (n) => l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [f(0) * 255, f(8) * 255, f(4) * 255];
}
const LIGHT_FROM = 0.35;
const SHEET_DARK = [38, 42, 51], SHEET_LIGHT = [245, 243, 238];
function toContrast(c, bg, toward) {
  let out = c;
  for (let i = 0; i < 24 && contrastOf(out, bg) < 4.6; i++) out = mixRgb(out, toward, 0.12);
  return out;
}
const PAN_MAX_LUM = 0.08;
function panelRgb(main, acc, pan) {
  const m = hexRgb(main), a = hexRgb(acc);
  let p = pan && /^#[0-9a-f]{6}$/i.test(pan) ? hexRgb(pan) : (relLum(m) < LIGHT_FROM ? m : null);
  if (!p) { const [hh, ss] = rgbToHsl(a); p = hslToRgb(hh, Math.max(0.3, Math.min(0.6, ss)), 0.2); }
  const [hh, ss, l0] = rgbToHsl(p);
  let l = l0;
  while (relLum(p) > PAN_MAX_LUM && l > 0.05) { l -= 0.02; p = hslToRgb(hh, ss, l); }
  return p;
}
function themeVars(main, acc, pan) {
  const m = hexRgb(main), a = hexRgb(acc);
  const p = panelRgb(main, acc, pan);
  const light = relLum(m) >= LIGHT_FROM;
  const ink = bestInk(m);
  let soft = ink;
  for (const t of [0.3, 0.2, 0.1]) { const cand = mixRgb(ink, m, t); if (contrastOf(cand, m) >= 4.6) { soft = cand; break; } }
  const vars = {
    '--th': main, '--th-d': rgbHex(mixRgb(m, [0, 0, 0], 0.25)), '--th-line': rgbHex(mixRgb(m, WHITE, 0.2)),
    '--th-ink': rgbHex(ink), '--th-soft': rgbHex(soft),
    '--acc': acc, '--acc-d': rgbHex(mixRgb(a, [0, 0, 0], 0.28)), '--acc-ink': rgbHex(bestInk(a)),
    '--acc-text': rgbHex(light ? toContrast(a, SHEET_LIGHT, [0, 0, 0]) : toContrast(a, SHEET_DARK, WHITE)),
    '--pan': rgbHex(p), '--pan-row': rgbHex(mixRgb(p, WHITE, 0.1)), '--pan-line': rgbHex(mixRgb(p, WHITE, 0.24)),
    '--pan-ink': '#ffffff', '--pan-soft': rgbHex(mixRgb(WHITE, p, 0.22)),
    '--pan-acc': rgbHex(toContrast(a, mixRgb(p, WHITE, 0.1), WHITE)),
    '--acc-white': rgbHex(toContrast(a, WHITE, [0, 0, 0])),
  };
  return { vars, light };
}
function applyTheme(el, th) {
  const t = th && /^#[0-9a-f]{6}$/i.test(th.main) && /^#[0-9a-f]{6}$/i.test(th.acc) ? th : THEME_DEFAULT;
  const { vars, light } = themeVars(t.main, t.acc, t.pan);
  for (const [k, v] of Object.entries(vars)) el.style.setProperty(k, v);
  el.classList.toggle('light', light);
}
function colorsFromPicture(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const N = 40, cv = document.createElement('canvas');
        cv.width = N; cv.height = N;
        const cx = cv.getContext('2d', { willReadFrequently: true });
        cx.drawImage(img, 0, 0, N, N);
        const px = cx.getImageData(0, 0, N, N).data;
        const bins = Array.from({ length: 24 }, () => ({ w: 0, x: 0, y: 0, s: 0 }));
        for (let i = 0; i < px.length; i += 4) {
          if (px[i + 3] < 200) continue;
          const [hh, ss, l] = rgbToHsl([px[i], px[i + 1], px[i + 2]]);
          const w = ss * (1 - Math.abs(2 * l - 1));
          if (w < 0.1) continue;
          const b = bins[Math.floor(hh / 15) % 24], r = (hh * Math.PI) / 180;
          b.w += w; b.x += Math.cos(r) * w; b.y += Math.sin(r) * w; b.s += ss * w;
        }
        const order = bins.map((b, i) => ({ ...b, i })).filter((b) => b.w > 0).sort((p, q) => q.w - p.w);
        if (!order.length) return resolve(null);
        const hueOf = (b) => ((Math.atan2(b.y, b.x) * 180) / Math.PI + 360) % 360;
        const first = order[0];
        const dist = (p, q) => { const d = Math.abs(p.i - q.i); return Math.min(d, 24 - d); };
        const second = order.find((b) => dist(b, first) >= 3 && b.w >= first.w * 0.12) || first;
        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const main = rgbHex(hslToRgb(hueOf(first), clamp(first.s / first.w, 0.3, 0.65), 0.2));
        const acc = rgbHex(hslToRgb(hueOf(second), clamp(second.s / second.w, 0.55, 0.85), 0.42));
        resolve({ main, acc });
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null);
    img.src = src;
  });
}
const autoThemes = new Map();
function themeOf(c) {
  if (c.theme) return { th: c.theme, custom: true };
  const v0 = c.avatarV0 || c.avatarV;
  if (!v0) return { th: THEME_DEFAULT, custom: false };
  const key = `${c.id}:${v0}`;
  const got = autoThemes.get(key);
  if (got && got !== 'wait') return { th: got, custom: false };
  if (got === undefined) {
    autoThemes.set(key, 'wait');
    colorsFromPicture(`/api/rooms/${S.code}/avatar/${encodeURIComponent(c.id)}?v=${v0}&pic=base`).then((res) => {
      autoThemes.set(key, res || THEME_DEFAULT);
      if (S.map) renderTokens();
      for (const el of document.querySelectorAll(`.rollwrap[data-cid="${CSS.escape(c.id)}"]`)) paintFrame(el);
      const now = S.characters.get(c.id);
      for (const card of document.querySelectorAll(`.char[data-cid="${CSS.escape(c.id)}"]`)) {
        if (now && !now.theme && `${now.id}:${now.avatarV0 || now.avatarV}` === key) { applyTheme(card, autoThemes.get(key)); card.dataset.themed = 'auto'; refreshThemeInputs(card, autoThemes.get(key)); }
      }
    });
  }
  return { th: THEME_DEFAULT, custom: false };
}
function refreshThemeInputs(card, th) {
  const m = card.querySelector('input[data-theme="main"]'), a = card.querySelector('input[data-theme="acc"]'), p = card.querySelector('input[data-theme="pan"]');
  if (m && a && document.activeElement !== m && document.activeElement !== a) { m.value = th.main; a.value = th.acc; }
  if (p && document.activeElement !== p && !p.dataset.set) p.value = rgbHex(panelRgb(th.main, th.acc, th.pan));
}
const mayLook = (c) => !!c && (isGmView() || (!c.npc && S.mine.includes(c.id)));
async function postFile(url, blob, type) {
  const res = await fetch(url, { method: 'POST', headers: { ...keyHeaders(), 'content-type': type }, body: blob });
  let data = {};
  try { data = await res.json(); } catch {  }
  if (!res.ok) throw new Error(failText(res, data));
  return data;
}
function pickFile(accept, label, onfile) {
  const inp = h('input', { type: 'file', accept, class: 'sr', 'aria-label': label });
  inp.addEventListener('change', () => { const f = inp.files && inp.files[0]; inp.remove(); if (f) onfile(f); });
  document.body.append(inp);
  inp.click();
}
async function prepareSuitPic(file) {
  if (!file || !/^image\//.test(file.type || '')) throw new Error('Выберите файл с картинкой (JPEG, PNG, WebP).');
  let bmp;
  try { bmp = await createImageBitmap(file); } catch { throw new Error('Не удалось прочитать картинку. Попробуйте JPEG или PNG.'); }
  let scale = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
  for (let attempt = 0; attempt < 5; attempt++) {
    const w = Math.max(32, Math.round(bmp.width * scale)), hh = Math.max(32, Math.round(bmp.height * scale));
    const cv = h('canvas', { width: String(w), height: String(hh) });
    const ctx = cv.getContext('2d');
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, hh);
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(bmp, 0, 0, w, hh);
    const blob = await new Promise((res) => cv.toBlob(res, 'image/jpeg', attempt < 2 ? 0.88 : 0.75));
    if (blob && blob.size <= 1_400_000) { bmp.close && bmp.close(); return blob; }
    scale *= 0.8;
  }
  throw new Error('Картинка слишком тяжёлая даже после сжатия. Возьмите файл поменьше.');
}
async function uploadSuitPic(c, file) {
  try {
    toast('Готовлю картинку…');
    const blob = await prepareSuitPic(file);
    const out = await postFile(`/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/suitpic`, blob, 'image/jpeg');
    S.characters.set(out.character.id, out.character);
    renderChars();
    toast('Картинка без костюма загружена: выберите, какую её часть показывать.');
    openLookDialog(out.character, 'off');
  } catch (e) { toast(e.message); }
}
async function soundLength(file) {
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return 0;
  let ctx;
  try {
    ctx = new AC();
    const buf = await file.arrayBuffer();
    const dec = await new Promise((resolve, reject) => { const p = ctx.decodeAudioData(buf, resolve, reject); if (p && p.catch) p.catch(reject); });
    return dec.duration;
  } catch { return -1; }
  finally { try { ctx && ctx.close(); } catch {  } }
}
async function uploadSound(c, kind, file) {
  try {
    if (!file || file.size > 1_000_000) throw new Error('Звук слишком большой: до 1 МБ (это короткий сигнал, не трек).');
    const len = await soundLength(file);
    if (len < 0) throw new Error('Этот файл не воспроизводится браузером. Попробуйте MP3, OGG или WAV.');
    if (len > SND_MAX_SEC) throw new Error(`Звук длиннее ${SND_MAX_SEC} секунд: обрежьте его.`);
    const out = await postFile(`/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/sound/${kind}`, file, file.type || 'application/octet-stream');
    S.characters.set(out.character.id, out.character);
    renderChars();
    toast('Звук загружен: его услышат все за столом.');
  } catch (e) { toast(e.message); }
}
async function dropLook(c, path) {
  try {
    const out = await postFile(`/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/${path}/delete`, new Blob([]), 'application/octet-stream');
    S.characters.set(out.character.id, out.character);
    renderChars();
  } catch (e) { toast(e.message); }
}
function suitButton(c) {
  if (!mayLook(c)) return null;
  const suit = c.suit || { has: false, off: false };
  if (!suit.has) return h('button', { class: 'pt-suit', type: 'button', text: '＋ Вид без костюма', title: 'Загрузить картинку героя без костюма: потом костюм можно снимать и надевать',
    onclick: () => pickFile('image/jpeg,image/png,image/webp,image/*', 'Картинка без костюма', (f) => uploadSuitPic(c, f)) });
  return h('button', { class: 'pt-suit' + (suit.off ? ' off' : ''), type: 'button', 'aria-pressed': String(!suit.off),
    text: suit.off ? 'Костюм снят · надеть' : 'Костюм надет · снять',
    title: suit.off ? 'Надеть костюм: портрет вернётся к картинке из Demiplane' : 'Снять костюм: портрет сменится картинкой без костюма',
    onclick: () => act(c, 'suit', { off: !suit.off }) });
}
const FRAME_KINDS = [['tk', 'Фишка', 'Фишка на карте'], ['ic', 'Значки', 'Значки в журнале, чипы и карточки партии (если кадр не задан, берётся кадр фишки)'], ['pt', 'Портрет', 'Большой портрет на листе']];
let lookDlg = null;
function openLookDialog(c0, startVariant) {
  if (lookDlg) { lookDlg.refresh(startVariant); return; }
  const id = c0.id, cur = () => S.characters.get(id) || c0;
  let variant = startVariant || (cur().suit && cur().suit.off ? 'off' : 'on'), kind = 'tk';
  const frames = { on: {}, off: {} };
  const load = () => { const f = cur().frame || {}; for (const v of ['on', 'off']) for (const [k] of FRAME_KINDS) {
    const own = f[v] && f[v][k], tk = f[v] && f[v].tk;
    frames[v][k] = { ...(own || (k === 'ic' && tk) || (k === 'pt' ? { z: 1, x: 0.5, y: 0.5 } : { z: 1, x: 0.5, y: 0.22 })) };
  } };
  load();
  const dlg = h('dialog', { class: 'tokdlg framedlg', 'aria-label': 'Картинки героя' });
  const body = h('div', { class: 'fr-body' });
  dlg.append(h('h3', { text: 'Картинки героя' }), body);
  const srcOf = (v) => { const c = cur(); return v === 'off' ? (c.suit && c.suit.has ? `/api/rooms/${S.code}/avatar/${encodeURIComponent(id)}?v=${c.suit.v || c.avatarV || 'x'}&pic=suit` : '')
    : (c.avatarV0 ? `/api/rooms/${S.code}/avatar/${encodeURIComponent(id)}?v=${c.avatarV0}&pic=base` : ''); };
  let img = null, stage = null, zoom = null, zval = null, status = null;
  const place = () => {
    if (!img || !stage || !img.naturalWidth) return;
    const f = frames[variant][kind], w = stage.clientWidth, hh = stage.clientHeight;
    const b = frameBox(w, hh, img.naturalWidth, img.naturalHeight, f);
    f.x = Math.min(1 - w / 2 / b.w, Math.max(w / 2 / b.w, f.x));
    f.y = Math.min(1 - hh / 2 / b.h, Math.max(hh / 2 / b.h, f.y));
    const b2 = frameBox(w, hh, img.naturalWidth, img.naturalHeight, f);
    img.style.setProperty('width', b2.w + 'px'); img.style.setProperty('height', b2.h + 'px');
    img.style.setProperty('left', b2.left + 'px'); img.style.setProperty('top', b2.top + 'px');
    zoom.value = String(f.z); zval.textContent = '×' + f.z.toFixed(2);
  };
  const say = (t) => { if (status) status.textContent = t; };
  const SAVE_FAIL = 'Не сохранилось. Если вы только что обновили файлы сайта, перезапустите сервер: старый не знает этой команды.';
  const render = () => {
    const c = cur(), hasBase = !!c.avatarV0, hasSuit = !!(c.suit && c.suit.has);
    body.replaceChildren();
    const vtabs = [['on', 'В костюме', hasBase], ['off', 'Без костюма', true]].map(([v, label, can]) => h('button', { type: 'button', class: 'ghost fr-vtab', 'data-variant': v, role: 'tab',
      'aria-selected': String(variant === v), disabled: !can, text: label, onclick: () => { variant = v; render(); } }));
    body.append(h('div', { class: 'fr-tabs', role: 'tablist', 'aria-label': 'Какая картинка' }, vtabs));
    if (variant === 'off') {
      body.append(h('div', { class: 'look-row fr-up', 'data-part': 'upload' },
        h('span', { class: 'look-l', text: 'Картинка без костюма' }),
        h('span', { class: 'look-s', text: hasSuit ? 'загружена' : 'ещё нет' }),
        h('button', { class: 'ghost', type: 'button', text: hasSuit ? 'Заменить' : 'Загрузить', onclick: () => pickFile('image/jpeg,image/png,image/webp,image/*', 'Картинка без костюма', (f) => uploadSuitPic(cur(), f)) }),
        hasSuit ? h('button', { class: 'ghost danger', type: 'button', text: 'Убрать', onclick: async () => { await dropLook(cur(), 'suitpic'); load(); render(); } }) : null));
    }
    const src = srcOf(variant);
    if (!src) {
      img = stage = zoom = zval = status = null;
      body.append(h('p', { class: 'hint', text: variant === 'off' ? 'Загрузите картинку героя без костюма: потом здесь настраивается кадр для фишки, значков и портрета, а на портрете появится кнопка «снять костюм».' : 'У героя нет картинки из Demiplane.' }));
    } else {
      img = h('img', { class: 'fr-img', src, alt: '', draggable: 'false' });
      stage = h('div', { class: 'fr-stage ' + kind }, img);
      zoom = h('input', { type: 'range', min: '1', max: '6', step: '0.01', value: '1', 'aria-label': 'Масштаб' });
      zval = h('span', { class: 'fr-zv' });
      status = h('p', { class: 'hint fr-hint', role: 'status', text: FRAME_KINDS.find(([k]) => k === kind)[2] + '. Перетащите картинку; колесо мыши и ползунок меняют масштаб. Двигать можно только когда картинка больше рамки: при ×1 она вплотную закрывает её хотя бы с одной стороны. Видно то, что внутри рамки.' });
      img.addEventListener('load', place);
      let drag = null;
      const moveTo = (e) => {
        if (!drag || e.pointerId !== drag.id || !img.naturalWidth) return;
        const f = frames[variant][kind], b = frameBox(stage.clientWidth, stage.clientHeight, img.naturalWidth, img.naturalHeight, f);
        f.x = drag.x - (e.clientX - drag.px) / b.w; f.y = drag.y - (e.clientY - drag.py) / b.h; place();
      };
      const end = (e) => { if (drag && e && e.pointerId !== undefined && e.pointerId !== drag.id) return; drag = null; stage.classList.remove('drag'); window.removeEventListener('pointermove', moveTo); window.removeEventListener('pointerup', end); window.removeEventListener('pointercancel', end); };
      stage.addEventListener('pointerdown', (e) => {
        if (e.button > 0) return;
        e.preventDefault(); stage.focus({ preventScroll: true });
        try { stage.setPointerCapture(e.pointerId); } catch {  }
        const f = frames[variant][kind];
        if (img.naturalWidth) { const b0 = frameBox(stage.clientWidth, stage.clientHeight, img.naturalWidth, img.naturalHeight, f); if (b0.w <= stage.clientWidth + 1 && b0.h <= stage.clientHeight + 1) { f.z = 1.5; place(); say('Картинка вплотную закрывала рамку, двигать было нечего: масштаб увеличен до ×1.50. Теперь её можно перетаскивать.'); } }
        end();
        drag = { id: e.pointerId, px: e.clientX, py: e.clientY, x: f.x, y: f.y }; stage.classList.add('drag');
        window.addEventListener('pointermove', moveTo); window.addEventListener('pointerup', end); window.addEventListener('pointercancel', end);
      });
      stage.addEventListener('lostpointercapture', () => {  });
      const nudge = (dx, dy, big) => {
        const f = frames[variant][kind]; if (!img.naturalWidth) return;
        const b = frameBox(stage.clientWidth, stage.clientHeight, img.naturalWidth, img.naturalHeight, f), st = big ? 0.3 : 0.1;
        f.x += dx * st * stage.clientWidth / b.w; f.y += dy * st * stage.clientHeight / b.h; place();
      };
      stage.tabIndex = 0; stage.setAttribute('role', 'group'); stage.setAttribute('aria-label', 'Рамка: стрелки двигают картинку, плюс и минус меняют масштаб');
      stage.addEventListener('keydown', (e) => {
        const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
        if (d) { e.preventDefault(); nudge(d[0], d[1], e.shiftKey); return; }
        if (e.key === '+' || e.key === '=' || e.key === '-') { e.preventDefault(); const f = frames[variant][kind]; f.z = Math.min(6, Math.max(1, Math.round(f.z * (e.key === '-' ? 1 / 1.08 : 1.08) * 100) / 100)); place(); }
      });
      stage.addEventListener('wheel', (e) => { e.preventDefault(); const f = frames[variant][kind]; f.z = Math.min(6, Math.max(1, Math.round(f.z * (e.deltaY < 0 ? 1.08 : 1 / 1.08) * 100) / 100)); place(); }, { passive: false });
      zoom.addEventListener('input', () => { frames[variant][kind].z = Math.min(6, Math.max(1, Number(zoom.value) || 1)); place(); });
      const ktabs = FRAME_KINDS.map(([k, label]) => h('button', { type: 'button', class: 'ghost fr-tab', 'data-kind': k, role: 'tab', 'aria-selected': String(kind === k), text: label, onclick: () => {
        kind = k;
        const sv = cur().frame && cur().frame[variant], ic = frames[variant].ic;
        if (k === 'ic' && !(sv && sv.ic) && ic.z === 1 && ic.x === 0.5 && ic.y === 0.22) frames[variant].ic = { ...frames[variant].tk };
        render();
      } }));
      const saved = (c.frame && c.frame[variant]) || {};
      body.append(h('div', { class: 'fr-tabs', role: 'tablist', 'aria-label': 'Что настраиваем' }, ktabs),
        h('div', { class: 'fr-wrap' }, stage),
        h('div', { class: 'fr-nudge', role: 'group', 'aria-label': 'Сдвинуть картинку' }, [['◀', -1, 0, 'Влево'], ['▲', 0, -1, 'Вверх'], ['▼', 0, 1, 'Вниз'], ['▶', 1, 0, 'Вправо']].map(([t, dx, dy, lab]) =>
          h('button', { type: 'button', class: 'ghost fr-nd', text: t, title: lab + ' (на десятую часть рамки)', 'aria-label': lab, onclick: (e) => nudge(dx, dy, e.shiftKey) }))),
        h('label', { class: 'fr-zoom' }, h('span', { text: 'Масштаб' }), zoom, zval), status,
        h('p', { class: 'hint fr-saved', text: ['tk', 'ic', 'pt'].filter((k) => saved[k]).length ? 'Свой кадр уже есть: ' + FRAME_KINDS.filter(([k]) => saved[k]).map(([, l]) => l.toLowerCase()).join(', ') + '.' : 'Свой кадр не задан: показывается кадр по умолчанию (круг сверху, у портрета вся картинка).' }),
        h('div', { class: 'dlg-actions' },
          h('button', { type: 'button', class: 'ghost fr-reset', text: 'Вся картинка', title: 'Вернуть кадр: картинка целиком, по центру', onclick: async () => {
            frames[variant][kind] = { z: 1, x: 0.5, y: 0.5 }; place();
            const out = await act(cur(), 'frame', { variant, kind, reset: true });
            say(out ? 'Кадр сброшен.' : SAVE_FAIL);
          } }),
          h('button', { type: 'button', class: 'fr-save', text: 'Сохранить', onclick: async () => {
            const f = frames[variant][kind];
            const out = await act(cur(), 'frame', { variant, kind, z: f.z, x: f.x, y: f.y });
            say(out ? 'Сохранено: кадр видят все за столом.' : SAVE_FAIL);
          } })));
      if (img.complete && img.naturalWidth) place();
    }
    body.append(h('div', { class: 'dlg-actions' }, h('button', { type: 'button', class: 'ghost', text: 'Закрыть', onclick: () => dlg.close() })));
    dlg.dataset.variant = variant;
  };
  dlg.refresh = (v) => { if (v) variant = v; load(); render(); };
  dlg.addEventListener('close', () => { lookDlg = null; dlg.remove(); });
  lookDlg = dlg;
  render();
  document.body.append(dlg);
  dlg.showModal();
}
function lookBox(c) {
  if (!mayLook(c)) return null;
  const suit = c.suit || { has: false, off: false }, snd = c.snd || {};
  const key = `rr:look:${S.code}:${c.id}`;
  const soundRow = (kind, label) => {
    const has = typeof snd[kind] === 'string';
    return h('div', { class: 'look-row', 'data-kind': kind },
      h('span', { class: 'look-l', text: label }),
      h('span', { class: 'look-s', text: has ? 'свой звук загружен' : 'стандартный' }),
      h('button', { class: 'ghost', type: 'button', text: has ? 'Заменить' : 'Загрузить', 'aria-label': `${label}: загрузить свой звук`,
        onclick: () => pickFile('audio/*', `Звук для ${label}`, (f) => uploadSound(c, kind, f)) }),
      has ? h('button', { class: 'ghost', type: 'button', text: 'Проверить', onclick: () => { const u = ownSoundUrl(kind, c.id); if (u) { const a = new Audio(u); a.volume = effVol(ownSoundGain(kind, c.id), true); a.play().catch(() => {}); setTimeout(() => a.pause(), SND_MAX_SEC * 1000); } else toast('Свои звуки выключены на этом устройстве (меню «Звуки»).'); } }) : null,
      has ? h('button', { class: 'ghost danger', type: 'button', text: 'Убрать', onclick: () => dropLook(c, `sound/${kind}`) }) : null,
      has ? volRow(kind, label) : null);
  };
  const volRow = (kind, label) => {
    const g = ownSoundGain(kind, c.id);
    const r = h('input', { type: 'range', class: 'look-vol-r', min: '0', max: '2', step: '0.05', value: String(g), 'aria-label': `${label}: громкость своего звука` });
    const pct = h('span', { class: 'look-vol-p', text: Math.round(g * 100) + '%' });
    r.addEventListener('input', () => { pct.textContent = Math.round(Number(r.value) * 100) + '%'; });
    r.addEventListener('change', async () => {
      const out = await act(c, 'sndvol', { kind, vol: Number(r.value) });
      if (!out) return;
      const u = ownSoundUrl(kind, c.id);
      if (u) { const a = new Audio(u); a.volume = effVol(ownSoundGain(kind, c.id), true); a.play().catch(() => {}); setTimeout(() => a.pause(), SND_MAX_SEC * 1000); }
    });
    return h('label', { class: 'look-vol', title: 'Если свой звук громче или тише стандартного — подгоните здесь. Слышат все за столом, умножается на громкость их устройства (она в меню «Звуки»).' }, h('span', { class: 'look-l', text: 'Громкость' }), r, pct);
  };
  const frameRow = (cc) => {
    const f = cc.frame || {}, own = ['on', 'off'].some((v) => f[v] && Object.keys(f[v]).length);
    return h('div', { class: 'look-row', 'data-part': 'frame' },
      h('span', { class: 'look-l', text: 'Кадр картинок' }),
      h('span', { class: 'look-s', text: own ? 'свой кадр задан' : 'картинки целиком' }),
      h('button', { class: 'ghost', type: 'button', text: 'Настроить', 'aria-label': 'Кадр картинок: настроить фишку, значки и портрет', onclick: () => openLookDialog(cc) }));
  };
  const box = h('details', { class: 'lookbox', open: store.get(key) === '1' },
    h('summary', { text: 'Костюм и звуки' }),
    h('div', { class: 'look-pop' },
    h('div', { class: 'look-row', 'data-part': 'suit' },
      h('span', { class: 'look-l', text: 'Без костюма' }),
      h('span', { class: 'look-s', text: suit.has ? (suit.off ? 'костюм снят' : 'картинка загружена') : 'картинки нет' }),
      h('button', { class: 'ghost', type: 'button', text: suit.has ? 'Заменить' : 'Загрузить', 'aria-label': 'Картинка без костюма: загрузить',
        onclick: () => pickFile('image/jpeg,image/png,image/webp,image/*', 'Картинка без костюма', (f) => uploadSuitPic(c, f)) }),
      suit.has ? h('button', { class: 'ghost danger', type: 'button', text: 'Убрать', onclick: () => dropLook(c, 'suitpic') }) : null),
    frameRow(c),
    soundRow('fantastic', 'Fantastic'),
    soundRow('ultimate', 'Ultimate Fantastic'),
    h('p', { class: 'hint', text: `Свой звук (до 1 МБ, не длиннее ${SND_MAX_SEC} секунд) играет у всех за столом вместо стандартного, когда этот герой выбрасывает Fantastic. У кого выключены «Свои звуки» в меню «Звуки», услышат стандартный. Ultimate без своего звука играет стандартный Ultimate.` })));
  box.addEventListener('toggle', () => store.set(key, box.open ? '1' : '0'));
  return box;
}

function themeBox(c, th, custom) {
  const main = h('input', { type: 'color', 'data-theme': 'main', 'aria-label': 'Цвет панелей' });
  const acc = h('input', { type: 'color', 'data-theme': 'acc', 'aria-label': 'Цвет акцента' });
  const pan = h('input', { type: 'color', 'data-theme': 'pan', 'aria-label': 'Цвет панели статов' });
  main.value = th.main; acc.value = th.acc;
  pan.value = rgbHex(panelRgb(th.main, th.acc, th.pan));
  let panSet = !!th.pan;
  if (panSet) pan.dataset.set = '1';
  const card = () => main.closest('.char');
  const now = () => ({ main: main.value, acc: acc.value, ...(panSet ? { pan: pan.value } : {}) });
  const live = () => { const el = card(); if (el) applyTheme(el, now()); if (!panSet) pan.value = rgbHex(panelRgb(main.value, acc.value, null)); };
  main.addEventListener('input', live); acc.addEventListener('input', live);
  pan.addEventListener('input', () => { panSet = true; pan.dataset.set = '1'; live(); });
  const save = () => act(c, 'theme', now());
  main.addEventListener('change', save); acc.addEventListener('change', save); pan.addEventListener('change', save);
  const key = `rr:th:${S.code}:${c.id}`;
  const box = h('details', { class: 'themebox', open: store.get(key) === '1' },
    h('summary', { text: 'Оформление' }),
    h('div', { class: 'themerow' },
      h('label', {}, 'Лист', main), h('label', {}, 'Акцент', acc), h('label', {}, 'Панель статов', pan),
      h('button', { class: 'ghost', type: 'button', disabled: !custom, text: 'Цвета из аватарки', title: custom ? 'Забыть выбранные цвета: снова брать их с картинки' : 'Сейчас цвета берутся с картинки',
        onclick: () => act(c, 'theme', { reset: true }) })),
    h('p', { class: 'hint', text: 'Цвета видят все за столом. Панель статов (Initiative, Damage Reduction, способности) всегда тёмная: светлый цвет затемняется. Цвет текста подбирается сам.' }));
  box.addEventListener('toggle', () => store.set(key, box.open ? '1' : '0'));
  return box;
}

function charCard(c) {
  const head = h('div', { class: 'char-head' },
    avatarFor(c),
    h('span', { class: 'char-info' },
      h('span', { class: 'char-name', text: c.name }),
      h('span', { class: 'char-sub', text: 'Rank ' + c.rank + (c.realName ? ' · ' + c.realName : '') }),
      c.realName ? h('span', { class: 'char-real', text: c.realName }) : null,
      vitalsLine(c),
      condChips(c),
      memoChips(c)),
    h('span', { class: 'badge' + (c.npc ? ' npcbadge' : ''), text: c.npc ? 'NPC' : (c.source === 'demiplane' ? 'Demiplane' : 'вручную') }));
  const card = h('div', { class: 'char selected' + (!DOCK_BUILD && curTab() === 'sheet' ? ' sheetlook' : ''), 'data-cid': c.id }, head);
  if (c.npc && isGmView()) card.append(h('div', { class: 'npcstrip' }, h('b', { text: 'NPC: этот лист видите только вы' }), npcVisBox(),
    h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'На карту', onclick: () => placeNpc(c) }), h('button', { class: 'ghost', type: 'button', text: 'Дубликат', onclick: () => cloneNpc(c) }))));
  const { th, custom } = themeOf(c);
  applyTheme(card, th);
  card.append(charBody(c, th, custom));
  return card;
}

let DOCK_BUILD = false;
const curTab = () => (DOCK_BUILD || store.get('rr:tab', 'sheet') === 'combat' ? 'combat' : 'sheet');

const dockOpen = () => store.get('rr:dock', '1') !== '0';
const dockShown = () => vtab() === 'table' && dockOpen() && !!els.dock && !els.dock.hidden;
function buildDock() {
  els.dockSum = h('summary', { class: 'dock-sum' });
  els.dockBody = h('div', { class: 'dock-body' });
  const d = h('details', { class: 'dock', hidden: true, 'aria-label': 'Лист на столе' }, els.dockSum, els.dockBody);
  d.open = dockOpen();
  d.addEventListener('toggle', () => { store.set('rr:dock', d.open ? '1' : '0'); if (d.open) renderDock(); });
  return d;
}
function renderDock() {
  if (!els.dock) return;
  const list = [...S.characters.values()].sort((a, b) => (a.npc ? 1 : 0) - (b.npc ? 1 : 0));
  const sel = S.characters.get(S.selected) || list[0];
  els.dock.hidden = !sel;
  if (!sel || vtab() !== 'table') { els.dockBody.replaceChildren(); return; }
  els.dockSum.replaceChildren(h('span', { class: 'dock-t', text: 'Лист' }), h('b', { text: ' ' + sel.name + ' ' }), vitalsLine(sel));
  if (!els.dock.open) { els.dockBody.replaceChildren(); return; }
  const keep = captureFocus(els.dock);
  let card;
  DOCK_BUILD = true;
  try { card = charCard(sel); } finally { DOCK_BUILD = false; }
  els.dockBody.replaceChildren(...(list.length < 2 ? [] : [h('div', { class: 'roster dock-roster' }, rosterButtons(list))]), card);
  restoreFocus(keep, els.dock);
}

function getEt(id) {
  const raw = store.get(`rr:et:${S.code}:${id}`, '0,0').split(',').map((x) => Math.max(0, Math.min(9, Math.trunc(Number(x)) || 0)));
  return { e: raw[0] || 0, t: raw[1] || 0 };
}
function setEt(id, et) { store.set(`rr:et:${S.code}:${id}`, `${et.e},${et.t}`); }

const ATTACKERS = ['melee', 'agility', 'ego', 'logic'];
const clampStr = (v, lo, hi) => {
  if (v === undefined || v === null || String(v).trim() === '') return '';
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) ? String(Math.max(lo, Math.min(hi, n))) : '';
};
function effMult(c, a) {
  const typed = own(c.damageMult, a) && Number.isInteger(c.damageMult[a]);
  const auto = own(c.damageMultAuto, a) && Number.isInteger(c.damageMultAuto[a]) ? c.damageMultAuto[a] : null;
  return { value: typed ? c.damageMult[a] : auto, typed, auto };
}
function getAtk() {
  const dr = store.get(`rr:atk:${S.code}`, '0,').split(',')[1];
  return { dr: clampStr(dr, -50, 50) };
}
function setAtk(a) { store.set(`rr:atk:${S.code}`, `0,${a.dr}`); }

function netSummary(et) {
  if (!et.e && !et.t) return '';
  const net = et.e - et.t;
  if (net === 0) return 'Edge и Trouble гасят друг друга: бросок без них';
  return `Итог: ${net > 0 ? 'Edge' : 'Trouble'} ×${Math.min(Math.abs(net), 3)}`;
}

function charBody(c, th = THEME_DEFAULT, custom = false) {
  const modVal = h('span', { class: 'val', text: sign(S.extraMod) });
  const bump = (d) => { S.extraMod = Math.max(-30, Math.min(30, S.extraMod + d)); modVal.textContent = sign(S.extraMod); };

  const et = getEt(c.id);
  const mk = (kind, label) => {
    const val = h('span', { class: 'val' });
    const box = h('span', { class: 'et ' + kind });
    const draw = () => { val.textContent = String(kind === 'edge' ? et.e : et.t); box.classList.toggle('on', (kind === 'edge' ? et.e : et.t) > 0); };
    const bump2 = (d) => {
      const key = kind === 'edge' ? 'e' : 't';
      et[key] = Math.max(0, Math.min(9, et[key] + d));
      setEt(c.id, et);
      draw();
      netEl.textContent = netSummary(et);
    };
    box.append(label + ':',
      h('button', { type: 'button', 'aria-label': `Уменьшить ${label}`, text: '−', onclick: () => bump2(-1) }), val,
      h('button', { type: 'button', 'aria-label': `Увеличить ${label}`, text: '+', onclick: () => bump2(1) }));
    draw();
    return box;
  };
  const netEl = h('span', { class: 'etnet', text: netSummary(et) });
  const etRow = h('div', { class: 'etrow' }, mk('edge', 'Edge'), mk('trouble', 'Trouble'), netEl);

  const numField = (label, props, value, onInput) => {
    const input = h('input', { class: 'field sm', type: 'number', inputmode: 'numeric', 'aria-label': label, ...props });
    input.value = value;
    if (onInput) input.addEventListener('input', () => onInput(input));
    return input;
  };
  const multIn = {};
  const saveMult = async (a) => {
    multIn[a].blur();
    const raw = multIn[a].value.trim();
    const body = { [a]: raw === '' || Number(raw) === effMult(c, a).auto ? null : Number(raw) };
    try {
      const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/damage`, body);
      S.characters.set(character.id, character);
      renderChars();
    } catch (e) { toast(e.message); }
  };
  const scoreOf = (a) => (c.stats && c.stats.abilities ? c.stats.abilities[a].score : (c.abilities[a] ?? 0));
  const multRow = h('div', { class: 'atk-row atk-mults' }, ATTACKERS.map((a) => {
    const m = effMult(c, a);
    multIn[a] = numField(`Множитель урона ${cap(a)}`, { min: '0', max: '20', placeholder: '?' }, m.value === null ? '' : String(m.value));
    multIn[a].addEventListener('change', () => saveMult(a));
    return h('div', { class: 'dmg-row' },
      h('span', { class: 'dmg-name', text: cap(a) }),
      h('span', { class: 'dmg-x' }, h('small', { text: 'dMarvel' }), '×'),
      multIn[a],
      h('small', { class: 'mtag' + (m.typed ? ' typed' : ''), text: m.typed ? 'свой' : 'авто',
        title: m.typed ? `Введён вручную. Рассчитанное значение: ${m.auto}. Очистите поле, чтобы вернуть его.` : 'Rank + бонусы известных сил' }),
      h('span', { class: 'dmg-plus', text: '+' }),
      h('b', { class: 'dmg-ab', text: String(scoreOf(a)), title: 'Ability score: прибавляется к урону' }));
  }));
  const foeNow = foePickNow(), foeRow = foeNow && S.combat ? S.combat.items.find((it) => it.id === foeNow) : null;
  const atkBox = h('section', { class: 'atk', 'aria-label': 'Damage' },
    h('h3', { class: 'pan-h', text: 'Damage' }),
    foeRow ? h('p', { class: 'atk-foe' }, h('span', { text: 'Цель: ' }), h('b', { text: foeRow.name }),
      h('button', { class: 'ghost atk-foe-x', type: 'button', text: '✕', 'aria-label': 'Снять цель', title: 'Снять цель (диалог атаки спросит заново)', onclick: () => { S.foePick = ''; renderChars(); } })) : null,
    multRow,
    h('details', { class: 'atk-help' }, h('summary', { text: 'Как считается урон' }),
      h('p', { class: 'hint', text: 'Урон = Marvel die × (множитель − Damage Reduction врага) + способность; Fantastic удваивает. Damage Reduction врага и «атака или проверка» программа спрашивает при каждом броске Melee, Agility, Ego или Logic. Множитель «авто» = Rank + бонусы известных сил; если на вкладке Damage в Demiplane другое число, впишите его (станет «свой»), очистите поле, чтобы вернуть авто. Попал ли удар, решайте сами, сравнив Result с Defense врага.' })));

  const st = c.stats && c.stats.abilities ? c.stats.abilities : null;
  const grid = h('div', { class: 'abil' },
    h('h3', { class: 'pan-h' }, 'Abilities'),
    h('div', { class: 'abil-head', 'aria-hidden': 'true' }, h('span', {}), h('span', { text: 'Ability' }), h('span', { text: 'Defense' }), h('span', { text: 'Non-combat' })),
    S.abilities.map((a) => {
      const attacker = ATTACKERS.includes(a);
      const score = st ? st[a].score : (c.abilities[a] ?? 0);
      const nc = st ? st[a].nc : score;
      return h('button', { type: 'button', 'aria-label': `Бросок ${cap(a)}`,
        title: attacker ? `Бросок ${cap(a)}: спросим, атака это или проверка. Атака: + Ability score ${sign(score)}; проверка: + Non-combat ${sign(nc)}`
          : `Проверка: к броску прибавляется Non-combat ${sign(nc)}` + (nc !== score ? ` (Ability ${sign(score)} + бонусы сил)` : ''),
        onclick: () => { doRoll(c.id, a); modVal.textContent = sign(S.extraMod); } },
      h('span', { class: 'an', text: cap(a) }),
      h('span', { class: 'ascore', text: sign(score) }),
      h('span', { class: 'adef', text: st ? String(st[a].def) : '—', title: 'Defense score' }),
      h('span', { class: 'av use', text: sign(nc) }));
    }));

  const customBtn = h('button', { class: 'ghost custom', type: 'button', 'aria-label': 'Custom-бросок',
    title: 'Только три кубика: без способности, бонусов и урона', onclick: () => doCustom(c.id) }, 'Custom · только кубики');

  const trackerRow = (stat, label) => {
    const cur = Number.isInteger(c[stat]) ? c[stat] : null;
    const mx = maxOf(c, stat);
    const send = async (body) => {
      try {
        const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/track`, { stat, ...body });
        S.characters.set(character.id, character);
      } catch (e) { toast(e.message); }
      renderChars();
    };
    const curIn = numField(`${label} персонажа`, { min: '0', max: '999', placeholder: '?' }, cur === null ? '' : String(cur));
    const maxIn = numField(`${label} максимум`, { min: '1', max: '999', placeholder: 'макс' }, mx.value === null ? '' : String(mx.value));
    curIn.classList.add('t-cur');
    curIn.addEventListener('change', () => { curIn.blur(); send({ set: curIn.value.trim() === '' ? null : Number(curIn.value) }); });
    maxIn.addEventListener('change', () => {
      maxIn.blur();
      const raw = maxIn.value.trim();
      send({ max: raw === '' || Number(raw) === mx.auto ? null : Number(raw) });
    });
    const amt = h('input', { class: 'field t-amt', type: 'number', inputmode: 'numeric', min: '1', max: '999', placeholder: '#', 'aria-label': `${label}: на сколько изменить (пусто = 1)` });
    const amountOf = () => {
      const raw = amt.value.trim();
      const n = raw === '' ? 1 : Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 999) { toast('Впишите целое число от 1 до 999.'); return null; }
      return n;
    };
    const change = async (dir) => {
      const n = amountOf();
      if (n === null) return;
      amt.blur();
      if (stat === 'karma') await send({ delta: dir * n });
      else await act(c, 'hit', { stat, [dir < 0 ? 'damage' : 'heal']: n });
    };
    const full = async () => {
      if (cur === null || mx.value === null) { toast(`${label}: сначала впишите текущее значение и максимум.`); return; }
      if (cur >= mx.value) { toast(`${label} уже полностью.`); return; }
      if (stat === 'karma') await send({ set: mx.value });
      else await act(c, 'hit', { stat, heal: mx.value - cur });
    };
    amt.addEventListener('keydown', (e) => { if (e.key === 'Enter' && stat !== 'karma') change(-1); });
    const btn = (cls, text, aria, title, onclick) => h('button', { class: 't-btn ' + cls, type: 'button', 'aria-label': aria, title, text, onclick });
    const pct = cur !== null && mx.value !== null ? Math.max(0, Math.min(100, (cur * 100) / mx.value)) : 0;
    const dr = stat !== 'karma' && c.stats && c.stats.dr ? c.stats.dr[stat] : undefined;
    const karma = stat === 'karma';
    return h('div', { class: `tracker t-${stat}${mx.value !== null && !karma && pct <= 25 ? ' low' : ''}${karma ? ' karma-tile' : ''}`, 'data-stat': stat, role: 'group',
      ...(karma ? { title: 'Нажмите на блок: что можно взять за Karma', onclick: (e) => { if (!e.target.closest('input, button, select, a')) openKarmaDialog(c.id); } } : {}),
      'aria-label': cur === null ? `${label}: не задан` : `${label}: ${cur}${mx.value !== null ? ' из ' + mx.value : ''}` },
    h('div', { class: 'tr-top' },
      karma
        ? h('button', { class: 'tr-label karma-open', type: 'button', 'aria-label': 'Karma: что можно взять', title: 'Что можно взять за Karma', onclick: () => openKarmaDialog(c.id) },
          label, h('span', { class: 'tr-i', 'aria-hidden': 'true', text: 'ⓘ' }))
        : h('span', { class: 'tr-label', text: label }),
      dr === undefined ? null : h('span', { class: 't-dr' + (dr ? ' neg' : ''), title: dr ? `Damage Reduction ${drTxt(dr)}: уменьшает множитель урона на ${dr} (как на листе Demiplane). Урон, который вписываете вручную, вписывайте уже после него` : 'Damage Reduction нет', 'aria-label': `Damage Reduction: ${dr ? drTxt(dr) : 'нет'}` }, h('small', { text: 'Damage Reduction' }), h('b', { text: dr ? drTxt(dr) : '—' }))),
    h('div', { class: 'tr-vals' }, curIn, h('span', { class: 't-sl', text: '/' }), maxIn,
      h('small', { class: 'mtag' + (mx.typed ? ' typed' : ''), text: mx.typed ? 'свой' : 'авто',
        title: mx.typed ? `Максимум вписан вручную. Расчётный: ${mx.auto ?? '?'}. Впишите его или очистите поле, чтобы вернуть расчёт.`
          : 'Расчёт по правилам: Health = 30 × Resilience, Focus = 30 × Vigilance (минимум 10), Karma = ранг у героя (тег Heroic), у остальных 0: они зарабатывают Karma за день, к утру она пропадает.' })),
    h('div', { class: 't-ctl' + (karma ? ' karma' : '') },
      karma ? null : btn('t-full', 'Restore full', `${label}: восстановить полностью`, 'Вернуть до максимума', full),
      karma ? null : amt,
      btn('t-dmg', '−', `${label}: −`, karma ? 'Отнять 1' : 'Урон: вычесть из ' + label + ' (Damage Reduction впишите уже учтённым)', () => change(-1)),
      btn('t-heal', '+', `${label}: +`, karma ? 'Прибавить 1' : 'Лечение: прибавить к ' + label + ' (не выше максимума)', () => change(1))),
    cur === null ? h('span', { class: 'hint-inline', text: 'нет ранга: впишите текущее значение' }) : null);
  };
  const focusRow = h('div', { class: 'trackers' }, trackerRow('health', 'Health'), trackerRow('focus', 'Focus'), trackerRow('karma', 'Karma'));

  const traitInfo = (s) => {
    const exact = lookup(S.catalog.traits, s);
    if (exact) return exact;
    const base = String(nameOf(c.traitNames, s)).split(':')[0].toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
    return base ? lookup(S.catalog.traits, base) : null;
  };
  const traitRow = (s) => {
    const info = traitInfo(s);
    const full = String(nameOf(c.traitNames, s));
    const cut = full.indexOf(':');
    const name = cut > 0 ? full.slice(0, cut).trim() : full;
    const sub = cut > 0 ? full.slice(cut + 1).trim() : '';
    const kind = slugOfName(name);
    const widgets = [];
    if (info && S.abilities.includes(info.ability) && !own(S.tagChecks, kind)) {
      const stt = c.stats && c.stats.abilities ? c.stats.abilities[info.ability] : null;
      const val = stt ? stt.nc : (c.abilities && Number.isFinite(c.abilities[info.ability]) ? c.abilities[info.ability] : 0);
      widgets.push(h('button', { class: 'tr-roll', type: 'button', 'aria-label': `Бросок: ${name}, ${cap(info.ability)} ${sign(val)}`,
        title: `Проверка ${cap(info.ability)} (TN назначает Narrator)`, onclick: () => doRoll(c.id, info.ability, null, { attack: false }) },
      h('b', { text: sign(val) }), h('span', { text: info.ability.toUpperCase() })));
    }
    if (own(S.tagChecks, kind)) {
      const tc = S.tagChecks[kind];
      const stt = c.stats && c.stats.abilities ? c.stats.abilities[tc.check.ab] : null;
      const val = stt ? stt.nc : (c.abilities && Number.isFinite(c.abilities[tc.check.ab]) ? c.abilities[tc.check.ab] : 0);
      widgets.push(h('button', { class: 'tr-roll tag-check', type: 'button', 'aria-label': `${tc.ru}: проверка ${cap(tc.check.ab)} ${sign(val)} против TN ${tc.check.tn}`,
        title: tc.note, onclick: () => doRoll(c.id, tc.check.ab, null, { attack: false, tagCheck: kind }) },
      h('b', { text: sign(val) }), h('span', { text: `${tc.check.ab.toUpperCase()} · TN ${tc.check.tn}` })));
    }
    if (kind === 'anathema') {
      const dieIn = h('input', { class: 'field sm an-die', type: 'number', min: '1', max: '6', inputmode: 'numeric', 'aria-label': 'Anathema: что выпало на Marvel die' });
      dieIn.value = '1';
      const dieNow = () => { const n = Math.trunc(Number(dieIn.value)); return Number.isFinite(n) ? Math.max(1, Math.min(6, n)) : 1; };
      const dmgBtn = h('button', { class: 'tr-roll an-dmg', type: 'button', 'aria-label': 'Anathema: снять Health', title: 'Marvel die × 3 снимается с Health; Damage Reduction не действует' });
      const dmgNum = h('b', { text: '3' });
      dmgBtn.append(dmgNum, h('span', { text: 'HEALTH' }));
      const draw = () => { dmgNum.textContent = String(dieNow() * 3); };
      draw();
      dieIn.addEventListener('input', draw);
      dieIn.addEventListener('change', () => { dieIn.value = String(dieNow()); draw(); });
      const bump = (d) => { dieIn.value = String(Math.max(1, Math.min(6, dieNow() + d))); draw(); };
      dmgBtn.addEventListener('click', () => act(c, 'anathema', { die: dieNow() }));
      widgets.push(
        h('span', { class: 'et an-box', title: 'Что выпало на Marvel die (M = 6); урон = die × 3' }, h('small', { text: 'Marvel die' }),
          h('button', { type: 'button', 'aria-label': 'Меньше', text: '−', onclick: () => bump(-1) }), dieIn, h('button', { type: 'button', 'aria-label': 'Больше', text: '+', onclick: () => bump(1) })),
        dmgBtn,
        h('span', { class: 'an-x', text: 'dMarvel × 3' }),
        h('button', { class: 'tr-roll an-roll', type: 'button', 'aria-label': 'Anathema: бросить Marvel die за персонажа',
          title: 'Исследование: персонаж сам вошёл в огонь, атакующего нет. Сервер бросает Marvel die, умножает на 3 и снимает Health.',
          onclick: () => act(c, 'anathema', {}) }, h('b', { text: '🎲' }), h('span', { text: 'бросить' })));
    }
    if (kind === 'weird') {
      const key = `rr:bk:${S.code}:${c.id}`;
      const n0 = Math.max(0, Math.min(99, Number(store.get(key)) || 0));
      const val = h('span', { class: 'val', text: String(n0) });
      const bump3 = (d) => { const n = Math.max(0, Math.min(99, (Number(store.get(key)) || 0) + d)); store.set(key, String(n)); val.textContent = String(n); };
      widgets.push(h('span', { class: 'et tr-counter', title: 'Счётчик на этом устройстве: другие игроки его не видят' }, 'Bad Karma:',
        h('button', { type: 'button', 'aria-label': 'Уменьшить Bad Karma', text: '−', onclick: () => bump3(-1) }), val,
        h('button', { type: 'button', 'aria-label': 'Увеличить Bad Karma', text: '+', onclick: () => bump3(1) })));
    }
    const fxs = info ? fxSummary(info.fx, c, 'черты') : [];
    return h('div', { class: 'trow' },
      h('div', { class: 'tr-main' }, h('div', { class: 'tr-name', text: name }), sub ? h('div', { class: 'tr-sub', text: sub }) : null,
        widgets.length ? h('div', { class: 'tr-widgets' }, widgets) : null),
      h('div', { class: 'tr-body' },
        info && info.description ? h('p', { class: 'tr-desc', text: info.description }) : h('p', { class: 'tr-desc muted', text: 'Описания этой черты нет в каталоге: смотрите её текст на Demiplane.' }),
        own(S.tagChecks, kind) ? h('p', { class: 'pw-fx tag-check-note', text: S.tagChecks[kind].note }) : null,
        fxBlock(fxs)));
  };
  const isTag = (s) => { const i = traitInfo(s); return !!i && typeof i.description === 'string' && /^Тег/.test(i.description); };
  const allTraits = Array.isArray(c.traits) ? c.traits : [];
  const passives = passivesBlock(c, { traits: allTraits.filter((s) => !isTag(s)), tags: allTraits.filter(isTag), traitRow });

  const actions = h('div', { class: 'actions' },
    c.source === 'demiplane' ? h('button', { class: 'ghost', type: 'button', text: 'Обновить из Demiplane', onclick: () => refresh(c) }) : null,
    h('button', { class: 'ghost', type: 'button', text: 'Править', onclick: () => openEditor(c) }),
    S.you.open || c.npc ? null : h('button', { class: 'ghost', type: 'button', text: 'Выдать игроку', title: 'Код на час: игрок вводит его в меню «Доступ» и получает этого персонажа',
      onclick: async () => { try { const out = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/handover`, {}); S.handover.set(c.id, out.code); renderChars(); } catch (e) { toast(e.message); } } }),
    h('button', { class: 'ghost danger', type: 'button', text: 'Удалить', onclick: () => remove(c) }),
    S.handover.has(c.id) ? h('p', { class: 'hint handover', text: `Код для игрока: ${S.handover.get(c.id)} (действует час; после ввода персонаж перейдёт к другому игроку, и вы больше не увидите этот лист)` }) : null);

  const hints = [];
  if (c.source === 'demiplane') hints.push('Ability score взят из листа. Defense, non-combat, Damage Reduction и Initiative считаются по силам, чертам и состояниям, которые есть в каталоге (у силы без отметки «авто» бонусы только в тексте).');
  if (c.missingAbilities && c.missingAbilities.length) hints.push('В листе не нашлись: ' + c.missingAbilities.map(cap).join(', ') + '. Там поставлен 0, поправьте через «Править».');
  if (c.abilityBought) hints.push('Лист NPC переопределил способности вручную: ' + Object.entries(c.abilityBought).map(([a, b]) => `${cap(a)} ${c.abilities[a]} (куплено ${b})`).join(', ') + '. Бросается значение листа; если оно неверно, поправьте через «Править».');
  if (c.defenseOverride) hints.push('Defense задан в листе NPC вручную: ' + Object.entries(c.defenseOverride).map(([a, d]) => `${cap(a)} ${d}`).join(', ') + '.');
  if (c.edited) hints.push('Есть ручные правки: «Обновить из Demiplane» их перезапишет.');

  const facts = [['Origin', c.origin], ['Profession', c.profession]]
    .filter(([, v]) => v && v.length)
    .map(([k, v]) => h('div', {}, h('b', { text: k + ': ' }), v.map(pretty).join(', ')));
  const portrait = c.avatarV || facts.length
    ? h('div', { class: 'portrait' }, h('div', { class: 'pt-pic' }, avatarFor(c, 'big'), suitButton(c)), h('div', { class: 'portrait-info' }, facts))
    : null;

  const combatView = curTab() === 'combat';
  const panel = h('section', { class: 'statpanel' + (combatView ? ' combat' : ''), 'aria-label': 'Karma, Health, Focus, Initiative, реакции, способности' + (combatView ? ', урон' : '') },
    combatView ? null : h('div', { class: 'dash-left' }, rankHex(c), portrait, condTile(c), condHints(c)),
    h('div', { class: 'dash-right' },
      h('div', { class: 'dash-head' }, statStrip(c), focusRow, reactionsBox(c)),
      speedRow(c),
      h('div', { class: 'dash-body' }, grid, h('div', { class: 'atk-col' }, atkBox, combatView ? condHints(c) : null))));
  const modrow = h('div', { class: 'modrow' }, 'Разовый бонус:',
    h('button', { type: 'button', 'aria-label': 'Уменьшить бонус', text: '−', onclick: () => bump(-1) }), modVal,
    h('button', { type: 'button', 'aria-label': 'Увеличить бонус', text: '+', onclick: () => bump(1) }));

  const tab = curTab();
  const tabBtn = ([id, label]) => h('button', { class: 'stab' + (tab === id ? ' on' : ''), type: 'button', role: 'tab', 'data-tab': id,
    'aria-selected': String(tab === id), text: label, onclick: () => { const was = curTab(); store.set('rr:tab', id); renderChars(); if (was !== id) enterAnim($('.char-body .sheet-cols')); } });
  const resetBtn = tab === 'combat'
    ? h('button', { class: 't-btn end-battle', type: 'button', text: 'Бой окончен', title: 'Сбросить «раз за бой», готовые к броску силы, все эффекты от союзников и отметки «реакция потрачена»', onclick: async () => { const r = await act(c, 'battle-end'); if (r) { store.set('rr:tab', 'sheet'); renderChars(); } } })
    : h('button', { class: 't-btn sleep', type: 'button', text: 'Долгий отдых', title: 'Health и Focus полные, Karma — до базы (у героя это ранг, у остальных 0), все состояния и эффекты сняты, силы и реакции восстановлены', onclick: () => act(c, 'sleep') });
  const tabs = h('div', { class: 'tabrow' },
    DOCK_BUILD ? null : h('div', { class: 'sheettabs', role: 'tablist', 'aria-label': 'Вид листа' }, [['sheet', 'Лист'], ['combat', 'Бой']].map(tabBtn)),
    h('div', { class: 'tabright' }, tab === 'combat' ? null : lookBox(c), popBtn(c.id), resetBtn));

  if (tab === 'combat') {
    return h('div', { class: 'char-body combat' },
      tabs,
      memoBox(c),
      effectsRow(c),
      panel,
      h('div', { class: 'sheet-cols' },
        h('div', { class: 'sheet-l' },
          condTile(c),
          modrow,
          etRow,
          customBtn,
          passives),
        h('div', { class: 'sheet-r' },
          actionsBlock(c, true))));
  }
  return h('div', { class: 'char-body' },
    tabs,
    memoBox(c),
    effectsRow(c),
    panel,
    h('div', { class: 'sheet-cols' },
      h('div', { class: 'sheet-l' },
        passives,
        customBtn,
        modrow,
        etRow,
        themeBox(c, th, custom)),
      h('div', { class: 'sheet-r' },
        actionsBlock(c),
        actions,
        hints.map((t) => h('p', { class: 'hint', text: t })))));
}

function syncFaces(ch) {
  if (!ch || !ch.id) return;
  const p = S.party.find((x) => x.id === ch.id);
  if (p) { p.fr = ch.fr || null; p.avatarV = ch.avatarV; p.avatarV0 = ch.avatarV0; }
  if (S.map) renderTokens();
  if (S.combat) renderIni();
  refreshRollIcons();
}
async function act(c, name, body) {
  try {
    const out = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/${name}`, body || {});
    for (const ch of out.characters && out.characters.length ? out.characters : [out.character]) S.characters.set(ch.id, ch);
    if (out.messages && out.messages.length) toast(out.messages.join(' '));
    if (out.entry) updateRoll(out.entry);
    if (name === 'frame' || name === 'suit') syncFaces(out.character);
    renderChars();
    return out;
  } catch (e) {
    if (e.data && Array.isArray(e.data.needDrop) && body && typeof body.power === 'string' && !body.drop) {
      renderChars();
      const pick = await askDrop(e.data.needDrop, powerLabel(c, e.data.forPower || body.power));
      return pick ? act(c, name, { ...body, drop: pick }) : null;
    }
    toast(e.message); renderChars(); return null;
  }
}
function askRoll(c, ability, power, { needAtk, sits, aimable = false, foes = [], friendly = [], preFoe = '', split = 1, aoe = false, area = null, areaPower = null }) {
  return new Promise((resolve) => {
    const st = c.stats && c.stats.abilities ? c.stats.abilities[ability] : null;
    const score = st ? st.score : (c.abilities && Number.isFinite(c.abilities[ability]) ? c.abilities[ability] : 0);
    const nc = st ? st.nc : score;
    const m = effMult(c, ability);
    const info = power ? powerLookup(c, power).info : null;
    const flagged = !!(info && info.attack);
    const fight = !!S.combat || curTab() === 'combat';
    const dlg = h('dialog', { class: 'askdlg', 'aria-label': needAtk ? 'Атака или проверка' : 'Что учесть в броске' });
    let chosen = null;
    const done = (v) => { chosen = v; dlg.close(); };
    const title = `${cap(ability)}${power ? ' · ' + powerLabel(c, power) : ''}`;
    const boxes = sits.map((x) => {
      const cb = h('input', { type: 'checkbox', 'aria-label': `${x.src}: ${x.l}` });
      return { x, cb, row: h('label', { class: 'sit' + (x.n < 0 ? ' neg' : '') }, cb,
        h('span', { class: 'sit-t', text: `${x.src}: ${x.l}` }),
        h('span', { class: 'sit-n', text: `${x.n > 0 ? 'edge' : 'trouble'}${Math.abs(x.n) > 1 ? ' ×' + Math.abs(x.n) : ''}` })) };
    });
    const sitIds = () => boxes.filter((b) => b.cb.checked).map((b) => b.x.id);
    const sitBlock = boxes.length
      ? h('fieldset', { class: 'ask-sit' }, h('legend', { text: 'Что подходит к этому броску?' }), boxes.map((b) => b.row), h('small', { class: 'hint', text: 'Отмеченное даст edge или trouble только этому броску.' }))
      : null;
    const heroes = aimable ? partyNow().filter((p) => !p.npc) : [];
    const aimSel = heroes.length ? h('select', { class: 'field ask-aim', 'aria-label': 'Цель атаки' },
      h('option', { value: '', text: 'Без цели: видимость и DR вручную' }), ...heroes.map((p) => h('option', { value: p.id, text: p.name }))) : null;
    const aimBlock = aimSel ? h('label', { class: 'ask-aimrow' }, h('span', { text: 'Цель атаки' }), aimSel,
      h('small', { class: 'hint', text: 'С целью бросок идёт «против героев» сам: попадание по Defense цели, урон за вычетом её DR; игроки узнают итог, когда вы закроете окно Karma.' })) : null;
    const foeSel = foes.length ? h('select', { class: 'field ask-foe', 'aria-label': 'Противник, которого вы атакуете' },
      h('option', { value: '', text: 'Выберите, кого атакуете', disabled: true }), ...foes.map((f) => h('option', { value: f.id, text: f.name })),
      h('option', { value: '__none', text: 'Цели нет в списке: DR впишу сам' })) : null;
    const foeBlock = foeSel ? h('label', { class: 'ask-aimrow' }, h('span', { text: 'Кого атакуете' }), foeSel,
      h('small', { class: 'hint', text: 'Damage Reduction противника берётся с его листа сам (по Health или по Focus: смотря что бьёт ваша атака). Сам DR вам не показывают: вы увидите урон уже после него.' })) : null;
    if (foeSel) foeSel.value = preFoe && foes.some((f) => f.id === preFoe) ? preFoe : foes.length === 1 ? foes[0].id : '';
    const foeId = () => (foeSel && foeSel.value !== '__none' ? foeSel.value : '');
    const ffCb = friendly.length ? h('input', { type: 'checkbox', 'aria-label': 'Friendly fire: бью героя партии' }) : null;
    const ffSel = friendly.length ? h('select', { class: 'field ask-ff', 'aria-label': 'Герой, по которому вы бьёте' }, ...friendly.map((p) => h('option', { value: p.id, text: p.name }))) : null;
    const ffOn = () => !!(ffCb && ffCb.checked);
    const ffBlock = ffCb ? h('div', { class: 'ask-aimrow ask-ff-row' },
      h('label', { class: 'sit' }, ffCb, h('span', { class: 'sit-t', text: 'Friendly fire: бью героя партии' })), ffSel,
      h('small', { class: 'hint', text: 'Например, персонаж порабощён врагом. Защита и Damage Reduction героя берутся с его листа, бросок открытый. Урон на лист героя записывает нарратор.' })) : null;
    if (ffSel) ffSel.hidden = true;
    const needFoe = () => !!(foeSel && !ffOn() && foeSel.value === '' && !(aoe && foeSel.dataset.aoe === '1'));
    let onFf = () => {};

    const tSel = foeSel || aimSel;
    const tList = foeSel ? foes : heroes.map((p) => ({ id: p.id, name: p.name }));
    const moreSel = tSel && !aoe ? Array.from({ length: Math.max(0, split - 1) }, (_, i) => h('select', { class: 'field ask-foe ask-foe2', 'aria-label': `Ещё одна цель (${i + 2}-я)` },
      h('option', { value: '', text: 'Нет: вся атака на одну цель' }), ...tList.map((f) => h('option', { value: f.id, text: f.name })))) : [];
    const moreBlock = moreSel.length ? h('label', { class: 'ask-aimrow ask-more' }, h('span', { text: 'Вторая цель' }), moreSel,
      h('small', { class: 'hint', text: 'Сила делит атаку: бросок один, его Result сверяется с Defense каждой цели; у каждой цели свой DR (с её листа) и свой урон. Focus тратится один раз.' })) : null;
    const aoeOn = !!(aoe && tSel);
    if (aoeOn && foeSel) foeSel.dataset.aoe = '1';
    const rowOfArea = (res, id) => (res && res.origin ? (res.rows || []).find((x) => x.id === id) : null);
    const aoeBoxes = aoeOn ? tList.map((f) => { const cb = h('input', { type: 'checkbox', 'aria-label': f.name }); const ar = rowOfArea(area, f.id); cb.checked = ar ? ar.inside === true : true; return { f, cb, note: h('small', { class: 'hint ask-aoe-d' }) }; }) : [];
    let areaNow = area;
    const areaNote = (b) => {
      const ar = rowOfArea(areaNow, b.f.id);
      b.note.textContent = !areaNow || !areaNow.origin ? '' : !ar || ar.dist === null ? ' · нет на карте' : ar.inside ? ` · в зоне (${ar.dist} из ${areaNow.r})` : ` · вне зоны (${ar.dist} > ${areaNow.r})`;
    };
    const areaHead = () => (!areaNow ? 'Зона на карте не считается: отметьте, кого заденет.' : !areaNow.map ? 'На столе нет карты: отметьте, кого заденет.' : !areaNow.origin ? 'На карте нет фишки героя: отметьте, кого заденет.' : `Зона: ${areaNow.r} spaces от ${areaNow.point ? 'выбранной точки' : 'героя'}, галочки расставлены по карте. Стены и линию видимости игра не считает: поправьте руками.`);
    const areaHeadEl = aoeOn ? h('small', { class: 'hint ask-aoe-h' }) : null;
    const areaRedraw = () => { if (areaHeadEl) areaHeadEl.textContent = areaHead(); for (const b of aoeBoxes) areaNote(b); };
    const areaCenter = aoeOn && areaPower && areaPower.area && areaPower.area.point && S.map ? h('select', { class: 'ask-aoe-c', 'aria-label': 'Центр взрыва' },
      h('option', { value: '', text: 'Вокруг героя' }), ...S.map.tokens.filter((t) => !t.hidden).map((t) => h('option', { value: t.id, text: `Вокруг фишки: ${t.name}` }))) : null;
    if (areaCenter) areaCenter.addEventListener('change', async () => {
      try { areaNow = await api('POST', `/api/rooms/${S.code}/area`, { characterId: c.id, power, ...(areaCenter.value ? { center: areaCenter.value } : {}) }); } catch (e) { toast(e.message); return; }
      for (const b of aoeBoxes) { const ar = rowOfArea(areaNow, b.f.id); b.cb.checked = ar ? ar.inside === true : true; }
      areaRedraw(); aoeSync();
    });
    const aoeSync = () => {
      const on = aoeBoxes.filter((b) => b.cb.checked);
      tSel.value = on.length ? on[0].f.id : '';
      tSel.dispatchEvent(new Event('change'));
      if (aoeCount) aoeCount.textContent = on.length ? `Заденет: ${on.length} из ${aoeBoxes.length}` : 'Никто не отмечен: бросок без цели, DR впишете сами';
    };
    const aoeCount = aoeOn ? h('small', { class: 'hint ask-aoe-n' }) : null;
    const aoeAll = (v) => { for (const b of aoeBoxes) b.cb.checked = v; aoeSync(); };
    const aoeBlock = aoeOn ? h('fieldset', { class: 'ask-aoe' },
      h('legend', { text: foeSel ? 'Кого заденет атака по области' : 'Кого из героев заденет атака по области' }),
      areaHeadEl, areaCenter,
      h('div', { class: 'ask-aoe-btns' },
        h('button', { class: 'ghost sm', type: 'button', text: 'Все', onclick: () => aoeAll(true) }),
        h('button', { class: 'ghost sm', type: 'button', text: 'Никого', onclick: () => aoeAll(false) })),
      aoeBoxes.map((b) => h('label', { class: 'sit ask-aoe-row' }, b.cb, h('span', { class: 'sit-t', text: b.f.name }), b.note)),
      aoeCount,
      h('small', { class: 'hint', text: foeSel ? 'Бросок один: его Result сверяется с Defense каждого отмеченного врага; у каждого свой Damage Reduction (с его листа) и свой результат.'
        : 'Бросок один: его Result сверяется с Defense каждого отмеченного героя; у каждого свой Damage Reduction (с его листа), своё попадание или промах. Игроки узнают итог, когда вы закроете окно Karma.' })) : null;
    const foeList = () => (aoeOn ? aoeBoxes.filter((b) => b.cb.checked).map((b) => b.f.id).slice(0, 30) : [tSel ? (tSel.value === '__none' ? '' : tSel.value) : '', ...moreSel.map((s) => s.value)].filter(Boolean));
    const foesOut = () => ((moreSel.length || aoeOn) && foeList().length > 1 ? (foeSel ? { foes: foeList() } : { aims: foeList() }) : {});
    const aimId = () => (aimSel ? aimSel.value : '');
    if (!needAtk) {
      onFf = () => { const on = ffOn(); ffSel.hidden = !on; for (const el of [foeBlock, moreBlock, aoeBlock]) if (el) el.hidden = on; };
      if (ffCb) ffCb.addEventListener('change', onFf);
      const go = () => {
        if (needFoe()) { toast('Выберите, кого атакуете: или «Цели нет в списке», или Friendly fire.'); foeSel.focus(); return; }
        const ff = ffOn();
        done({ attack: aimBlock || foeBlock || ff ? true : false, sit: sitIds(), ...(ff ? { target: ffSel.value, friendly: true } : {}), ...(!ff && aimBlock && aimId() ? { target: aimId() } : {}), ...(!ff && foeBlock && foeId() ? { foe: foeId() } : {}), ...(ff ? {} : foesOut()) });
      };
      fill(dlg, h('h3', { text: `${title}: ${aimBlock || foeBlock ? 'против кого?' : 'что учесть?'}` }), aoeOn && aimSel ? null : aimBlock, aoeBlock || foeBlock, ffBlock, moreBlock, sitBlock,
        h('div', { class: 'row' },
          h('button', { class: 'ask-go', type: 'button', text: 'Бросить', onclick: go }),
          h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => done(null) })));
    } else {
      const dr = h('input', { class: 'field sm', type: 'number', min: '-50', max: '50', inputmode: 'numeric', placeholder: '0', 'aria-label': 'Damage Reduction врага' });
      dr.value = getAtk().dr;
      const drNum = () => { const n = Math.trunc(Number(dr.value)); return Number.isFinite(n) ? Math.max(-50, Math.min(50, n)) : 0; };
      const formula = h('p', { class: 'ask-f' });
      const draw = () => {
        if (ffOn() || foeId()) { formula.textContent = 'Damage Reduction цели возьмётся с её листа. Урон после него появится в карточке броска.'; return; }
        formula.textContent = m.value === null ? 'Множитель урона не задан: впишите его в панели Damage (вкладка «Бой»).'
          : `Урон: Marvel die × (${m.value} − ${Math.abs(drNum())}) + ${score} = Marvel die × ${Math.max(0, m.value - Math.abs(drNum()))} + ${score}; Fantastic удваивает.`;
      };
      dr.addEventListener('input', draw);
      draw();
      if ((aimSel && aimSel.value) || foeId()) { dr.disabled = true; draw(); }
      const attack = () => {
        if (needFoe()) { toast('Выберите, кого атакуете: или «Цели нет в списке», или Friendly fire.'); foeSel.focus(); return; }
        const ff = ffOn();
        setAtk({ dr: clampStr(dr.value, -50, 50) });
        const t = ff ? ffSel.value : aimId(), f = ff ? '' : foeId();
        done({ attack: true, dr: String(drNum()), sit: sitIds(), ...(t ? { target: t } : {}), ...(ff ? { friendly: true } : {}), ...(f ? { foe: f } : {}), ...(ff ? {} : foesOut()) });
      };
      onFf = () => { const on = ffOn(); ffSel.hidden = !on; for (const el of [foeBlock, moreBlock, aoeBlock]) if (el) el.hidden = on; dr.disabled = on || !!(aimSel && aimSel.value) || !!foeId(); draw(); };
      if (ffCb) ffCb.addEventListener('change', onFf);
      if (aimSel) aimSel.addEventListener('change', () => { dr.disabled = !!aimSel.value; draw(); });
      if (foeSel) foeSel.addEventListener('change', () => { dr.disabled = !!foeId() || ffOn(); draw(); });
      dr.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); attack(); } });
      const opt = (cls, label, sub, onclick) => h('button', { class: 'ask-opt ' + cls, type: 'button', onclick }, h('b', { text: label }), h('span', { text: sub }));
      const first = opt('ask-atk', flagged ? 'Атака с уроном' : 'Атака', `к броску ${sign(score)} (Ability score), потом считается урон`, attack);
      const second = flagged
        ? opt('ask-chk', 'Только попадание', `${sign(score)}, без расчёта урона (сила сама говорит, что делает)`, () => done({ attack: false, sit: sitIds() }))
        : fight
          ? opt('ask-chk', 'Бросок без урона', `к броску ${sign(score)} (Ability score), без урона. В бою non-combat не работает`, () => done({ attack: false, sit: sitIds() }))
          : opt('ask-chk', 'Проверка', `к броску ${sign(nc)} (Non-combat), без урона`, () => done({ attack: false, sit: sitIds() }));
      fill(dlg, 
        h('h3', { text: `${title}: атака?` }),
        aoeOn && aimSel ? null : aimBlock,
        aoeBlock || foeBlock,
        ffBlock,
        moreBlock,
        sitBlock,
        h('div', { class: 'ask-opts' }, first, second),
        h('label', { class: 'ask-dr' }, 'Damage Reduction врага', dr, h('small', { text: 'для атаки; запомнится' })),
        formula,
        h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => done(null) })));
    }
    for (const b of aoeBoxes) b.cb.addEventListener('change', aoeSync);
    if (aoeOn) { areaRedraw(); aoeSync(); }
    dlg.addEventListener('close', () => { dlg.remove(); resolve(chosen); });
    document.body.append(dlg);
    dlg.showModal();
    (dlg.querySelector('.ask-atk') || dlg.querySelector('.ask-go')).focus();
  });
}
function askDrop(list, forName) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dropdlg' });
    let chosen = null;
    const done = (v) => { chosen = v; dlg.close(); };
    dlg.append(h('h3', { text: 'Нет места для концентрации' }),
      h('p', { text: `Чтобы использовать «${forName}», прекратите одну из текущих концентраций:` }),
      h('div', { class: 'dropl' }, list.map((o) => h('button', { class: 'ghost', type: 'button', text: `Прекратить: ${o.name}`, onclick: () => done(o.slug) }))),
      h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => done(null) })));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(chosen); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

const againstWho = (c) => (c && c.gender === 'f' ? 'неё' : c && c.gender === 'm' ? 'него' : 'персонажа');
const EDGE_TXT = 'Edge';
const TROUBLE_TXT = 'Trouble';
function fxSummary(fx, c, owner) {
  if (!fx) return [];
  const out = [], src = new Set();
  const own_ = owner === 'черты' ? 'этой черты' : 'этой силы';
  const EDGE_SRC = 'Core Rulebook → Core Mechanics → Edges and Troubles', DR_SRC = 'Core Rulebook → Combat → Dealing Damage → Damage Reduction';
  const ab = (m, f) => Object.entries(m).map(([a, n]) => f(cap(a), n)).join(', ');
  if (fx.nc) out.push(`Проверки вне боя: ${ab(fx.nc, (a, n) => `${a} ${sign(n)}`)}.`);
  if (fx.def) out.push(`Защита (Defense): ${ab(fx.def, (a, n) => `${a} ${sign(n)}`)}.`);
  if (fx.alt) out.push(fx.alt.map(([to, from]) => `Защиту ${cap(to)} можно считать по ${cap(from)}.`).join(' '));
  if (fx.dr) src.add(DR_SRC);
  if (fx.dr) out.push('Снижение урона (Damage Reduction): ' + Object.entries(fx.dr).map(([k, n]) => `${k === 'health' ? 'Health' : 'Focus'} ${n}`).join(', ') + '.');
  if (fx.fp) out.push(`Максимум Focus больше на ${fx.fp}.`);
  if (fx.hp) out.push(`Максимум Health больше на ${fx.hp}.`);
  if (fx.ini) { out.push(`К Initiative: ${fx.ini > 0 ? EDGE_TXT : TROUBLE_TXT}. Так сказано в описании ${own_}.`); src.add(EDGE_SRC); }
  if (fx.pe) out.push(fx.pe.map((p) => `${p.n > 0 ? 'Edge' : 'Trouble'} на ${p.on === 'attack' ? 'все атаки' : p.on === 'check' ? 'все проверки' : 'все броски'}${p.ab ? ' ' + cap(p.ab) : ''}: ${p.n > 0 ? 'можно перебросить один кубик, останется лучший из двух результатов' : 'лучший кубик перебросится сам, останется худший из двух результатов'}. Так сказано в описании ${own_}.`).join(' ')); src.add(EDGE_SRC);
  if (fx.sit) out.push(`В окне броска можно отметить: «${fx.sit.map((s) => s.l).join('», «')}».`);
  if (fx.dmgX) out.push('Бонус к урону умножается на ' + Object.values(fx.dmgX)[0] + '.');
  if (fx.aoe) out.push('Атака по области: один бросок против каждого врага. В окне броска отметьте, кого заденет.');
  if (fx.roll) {
    const r = fx.roll;
    if (r.edge) { out.push(`Бросок этой силы идёт с ${EDGE_TXT}: так сказано в её описании.`); src.add(EDGE_SRC); }
    if (r.trouble) { out.push(`Бросок этой силы идёт с ${TROUBLE_TXT}: так сказано в её описании.`); src.add(EDGE_SRC); }
    if (r.s === 0.5) out.push(fx.solo ? 'Если целей две: при обычном успехе урон делится пополам, при Fantastic бьёт полным уроном. Если цель одна, урон обычный: успех ×1, Fantastic ×2.' : 'При обычном успехе урон делится пополам, при Fantastic бьёт полным уроном.'); else if (r.s || r.f) out.push(`Урон умножается: при успехе ×${r.s ?? 1}, при Fantastic ×${r.f ?? 2}.`);
    if (r.igDR) { out.push('Игнорирует снижение урона (Damage Reduction) цели: так сказано в описании силы.'); src.add(DR_SRC); }
  }
  if (fx.arm) out.push(`Кнопка силы готовит эффект на следующий ваш бросок${fx.arm.l ? ` («${fx.arm.l}»)` : ''}${fx.arm.once ? '; один раз за бой' : ''}.`);
  if (fx.scale && fx.scale.per) out.push(`Чем больше Focus вы вложите, тем сильнее урон: +1 к бонусу за каждые ${fx.scale.per} Focus (вкладывать можно от ${fx.scale.min}).`);
  if (fx.scale && fx.scale.free) out.push(`Сколько Focus потратить, решаете вы (от ${fx.scale.min}${fx.scale.unit ? `, шагом ${fx.scale.unit}` : ''}). Что получится, сказано в описании силы.`);
  if (fx.scale && fx.scale.heal) out.push('Лечит ' + Object.entries(fx.scale.heal).map(([k, n]) => `${n} ${k === 'health' ? 'Health' : 'Focus'}`).join(' и ') + ' за каждый вложенный Focus.');
  if (fx.use && fx.use.edge) { out.push(`Даёт Edge ${fx.use.to === 'allies' ? 'выбранным союзникам' : 'вам'} на один бросок: можно перебросить кубик.`); src.add(EDGE_SRC); }
  if (fx.use && fx.use.cure) out.push('Снимает состояния: ' + fx.use.cure.join(', ') + '.');
  if (fx.use && fx.use.heal) out.push('Возвращает Focus.');
  if (fx.eot) out.push('В конце вашего хода восстанавливает Health.');
  if (fx.inc) { out.push('Против ' + againstWho(c) + ' бросают так: ' + fx.inc.map((i) => `${i.k === 'edge' ? 'с Edge' : 'с Trouble'} (${i.l})`).join('; ') + `. Так сказано в описании ${own_}.`); src.add(EDGE_SRC); }
  if (fx.needs) out.push('Если персонаж ослеплён (Blinded), сила прерывается.');
  const lines = out.filter(Boolean);
  if (lines.length) lines.src = [...src, owner === 'черты' ? 'текст черты: Core Rulebook → Traits (или раздел New Traits той книги, где она вышла)' : 'текст силы: Core Rulebook → Power Descriptions (или раздел New Rules той книги, где она вышла)'];
  return lines;
}
const fxBlock = (lines, conc) => (lines.length ? h('div', { class: 'pw-fx' }, h('div', { class: 'pw-fx-h', text: 'Что стол делает за вас' + (conc ? ' (пока длится концентрация)' : '') + ':' }), h('ul', { class: 'pw-fxl' }, lines.map((t) => h('li', { text: t }))), lines.src && lines.src.length ? h('div', { class: 'pw-src', text: 'Где смотреть в книге: ' + lines.src.join('; ') + '.' }) : null) : null);

const condDefs = () => S.conditionDefs || {};
function condChips(c) {
  const list = Array.isArray(c.conditions) ? c.conditions : [];
  if (!list.length) return null;
  return h('span', { class: 'cond-chips' }, list.map((x) => {
    const d = own(condDefs(), x.id) ? condDefs()[x.id] : null;
    return h('span', { class: 'cond-chip', title: d ? d.note : '', text: (d ? d.ru : x.id) + (x.n > 1 ? ' ×' + x.n : '') });
  }));
}

function rankHex(c) {
  return h('div', { class: 'rankhex', role: 'group', 'aria-label': `Rank ${c.rank}` },
    h('div', { class: 'rankhex-in' }, h('small', { text: 'Rank' }), h('b', { text: String(Number.isFinite(c.rank) ? c.rank : '?') })));
}

function statStrip(c) {
  const st = c.stats;
  if (!st) return null;
  const e = st.ini.edge;
  const surprised = Array.isArray(c.conditions) && c.conditions.some((x) => x.id === 'surprised');
  const ini = h('button', { class: 'ini', type: 'button', 'aria-label': `Бросок инициативы: ${sign(st.ini.mod)}${e ? ' с edge' : ''}`,
    title: 'Initiative: d616 + Vigilance' + (e ? ', edge' + (e > 1 ? ' ×' + e : '') : '') + (surprised ? ' (Surprised: trouble)' : '') + '. Результат Fantastic — ход в бонусном раунде.',
    onclick: () => doRoll(c.id, 'vigilance', null, { initiative: true }) },
  h('span', { class: 'ini-l', text: 'Initiative' }), h('b', { text: sign(st.ini.mod) + (e ? (e > 1 ? 'E×' + e : 'E') : '') }));
  const done = curTab() === 'combat' && c.iniEntry ? S.entries.get(c.iniEntry) : null;
  if (done && Number.isInteger(done.total)) {
    const pending = done.edgeLeft > 0, fant = Array.isArray(done.dice) && done.dice.some((d) => d.fantastic);
    return h('div', { class: 'strip' }, h('div', { class: 'ini-done', role: 'group', 'aria-label': `Инициатива: ${done.total}${pending ? ' (ждёт выбора Edge)' : ''}`,
      title: 'Initiative этого боя: ' + done.total + (fant ? '. Fantastic: ход в бонусном раунде.' : '') + (pending ? '. Бросок ещё ждёт перебросов Edge.' : '') + ' Сбросится по «Бой окончен».' },
    h('span', { class: 'ini-l', text: 'Initiative' }), h('b', { text: String(done.total) + (fant ? '!' : '') })));
  }
  return h('div', { class: 'strip' }, ini);
}

function speedRow(c) {
  const list = c.stats && Array.isArray(c.stats.speeds) ? c.stats.speeds : null;
  if (!list || !list.length) return null;
  const HELP = { run: 'Run: 5 клеток + 1 за каждые 5 очков Agility, +1 для Big, −1 для Small', climb: 'Climb: половина Run (вверх)', jump: 'Jump: половина Run, только по горизонтали; сила Jump даёт больше и вверх', swim: 'Swim: половина Run',
    fly: 'Fly: режим от силы', glide: 'Glide: режим от силы; в конце хода теряется высота, равная половине Glide', swing: 'Swingline: режим от силы (паутина)' };
  return h('div', { class: 'speeds', role: 'group', 'aria-label': 'Movement: скорости в клетках' },
    h('span', { class: 'sp-l', text: 'Movement' }),
    list.map((m) => h('span', { class: 'sp' + (m.src ? ' boosted' : ''), title: `${HELP[m.id] || m.label}${m.src ? '. Даёт: ' + m.src : ''}` }, m.label + ' ', h('b', { text: String(m.v) }))));
}

function reactionsBox(c) {
  const r = c.reactions && Number.isInteger(c.reactions.max) ? c.reactions : { max: 1, used: c.reaction === true ? 1 : 0, auto: 1, manual: false };
  const left = r.max - r.used;
  const dots = [];
  for (let i = 0; i < r.max; i++) {
    const spent = i >= left;
    dots.push(h('button', { class: 'rx-dot' + (spent ? ' spent' : ''), type: 'button', 'aria-pressed': String(spent),
      'aria-label': spent ? `Реакция ${i + 1}: потрачена. Вернуть` : `Реакция ${i + 1}: есть. Потратить`,
      title: spent ? 'Потрачена: нажмите, чтобы вернуть' : 'Есть: нажмите, чтобы отметить потраченной',
      onclick: () => act(c, 'reaction', { delta: spent ? -1 : 1 }) }));
  }
  const maxIn = h('input', { class: 'field sm', type: 'number', min: '1', max: '9', 'aria-label': 'Сколько у персонажа реакций за раунд' });
  maxIn.value = String(r.max);
  maxIn.addEventListener('change', () => { maxIn.blur(); const v = Number(maxIn.value); act(c, 'reaction', { max: Number.isInteger(v) && v >= 1 && v <= 9 ? (v === r.auto ? null : v) : null }); });
  const extra = r.auto > 1 ? ` Автоматически: ${r.auto} (Combat Reflexes даёт одну дополнительную реакцию без ограничений; Always Ready и Fast Hands тоже по одной, но её можно потратить только на силу своего набора).` : '';
  return h('div', { class: 'rx', role: 'group', 'aria-label': `Реакции: ${left} из ${r.max}` },
    h('span', { class: 'rx-l', text: 'Реакции' }),
    h('span', { class: 'rx-dots' }, dots),
    h('label', { class: 'rx-edit', title: 'Сколько реакций за раунд у персонажа (справа число можно поменять). Приложение не считает раунды: отметки снимает «Бой окончен» или нажатие на точку.' + extra },
      h('b', { class: 'rx-n', text: String(left) }), 'из', maxIn,
      r.manual ? h('small', { class: 'mtag typed', text: 'своё' }) : null));
}

const sitsFor = (c, ability) => (c && c.stats && Array.isArray(c.stats.sit) ? c.stats.sit : []).filter((x) => x.ab === 'any' || x.ab === ability);

function effectsRow(c) {
  const eff = Array.isArray(c.effects) ? c.effects : [];
  const armed = Array.isArray(c.armed) ? c.armed : [];
  const conds = Array.isArray(c.conditions) ? c.conditions : [];
  const inc = c.stats && Array.isArray(c.stats.inc) ? c.stats.inc : [];
  const defNotes = c.stats && Array.isArray(c.stats.defNotes) ? c.stats.defNotes : [];
  if (!eff.length && !armed.length && !conds.length && !inc.length && !defNotes.length) return null;
  const x = (label, onclick) => h('button', { type: 'button', class: 'fx-x', 'aria-label': label, title: 'Снять', text: '✕', onclick });
  return h('div', { class: 'fxrow' },
    eff.map((e) => h('span', { class: 'fx-chip', title: e.until === 'conc' ? `Заканчивается сама, когда ${e.from} перестаёт концентрироваться; можно снять раньше` : 'Длительность не отсчитывается: снимите сами, когда эффект закончится' },
      `${e.src}${e.from ? ' (' + e.from + ')' : ''}${e.edge ? ': edge на все проверки' : ''}`,
      x(`Снять эффект ${e.src}`, () => act(c, 'effect-remove', { effectId: e.id })))),
    armed.map((a) => h('span', { class: 'fx-chip armed' }, `${powerLabel(c, a.slug)}: готово к следующему броску`,
      x(`Снять «готово к броску»: ${powerLabel(c, a.slug)}`, () => act(c, 'effect-remove', { armedSlug: a.slug })))),
    conds.map((k) => {
      const d = own(condDefs(), k.id) ? condDefs()[k.id] : null;
      const name = (d ? d.ru : k.id) + (k.n > 1 ? ' ×' + k.n : '');
      return h('span', { class: 'fx-chip cond', title: d ? d.note : '' }, name,
        k.auto ? h('span', { class: 'fx-auto', title: 'Ставится само при 0 Health/Focus и снимается, когда значение выше 0', text: 'авто' })
          : x(`Снять состояние ${name}`, () => act(c, 'condition', { condition: k.id, on: false })));
    }),
    defNotes.map((t) => h('span', { class: 'fx-chip', text: t })),
    inc.length ? h('div', { class: 'inc' }, h('b', { text: 'Против ' + againstWho(c) + ': ' }),
      inc.map((i) => `${i.k === 'edge' ? 'edge' : i.k === 'trouble' ? 'trouble' : 'учтите'}: ${i.l}${i.vs === 'close' ? ' (close)' : i.vs === 'ranged' ? ' (ranged)' : ''} — ${i.src}`).join(' · ')) : null);
}


function memoBox(c) {
  const memo = c.stats && Array.isArray(c.stats.memo) ? c.stats.memo : [];
  if (!memo.length) return null;
  return h('div', { class: 'memo', role: 'status' },
    h('b', { class: 'memo-t', text: 'Не забудьте:' }),
    memo.map((m) => h('div', { class: 'memo-i ' + m.kind },
      h('span', { text: m.text }),
      m.kind === 'check' ? h('button', { class: 'ghost', type: 'button', text: 'Бросить проверку', onclick: () => doConditionCheck(c, m.cond) }) : null)));
}
function memoChips(c) {
  const memo = c.stats && Array.isArray(c.stats.memo) ? c.stats.memo : [];
  const dmg = memo.find((m) => m.kind === 'damage' && m.n > 0);
  const heal = memo.find((m) => m.kind === 'heal');
  const out = [];
  if (dmg) out.push(h('span', { class: 'memo-chip dmg', title: dmg.text, text: `⚠ −${dmg.n} Health в конце хода` }));
  if (heal) out.push(h('span', { class: 'memo-chip heal', title: heal.text, text: `+${heal.n} Health в конце хода` }));
  return out.length ? h('span', { class: 'cond-chips' }, out) : null;
}

const COND_GROUPS = [
  ['Урон каждый ход', ['ablaze', 'bleeding', 'corroding', 'poisoned']],
  ['Не может действовать как обычно', ['stunned', 'paralyzed', 'shattered', 'unconscious', 'pinned', 'grabbed', 'prone']],
  ['Чувства и начало боя', ['blinded', 'deafened', 'surprised']],
  ['Дух и тело', ['demoralized', 'frightened', 'exhausted', 'infected']],
  ['Действия', ['dodging', 'grabbing']],
];
function condPicker(c, again, done) {
  const defs = condDefs();
  const have = new Map((Array.isArray(c.conditions) ? c.conditions : []).map((x) => [x.id, x]));
  const known = new Set(COND_GROUPS.flatMap(([, ids]) => ids));
  const groups = COND_GROUPS.map(([title, ids]) => [title, ids.filter((id) => own(defs, id))]);
  const rest = Object.keys(defs).filter((id) => !known.has(id));
  if (rest.length) groups.push(['Другие', rest]);
  const card = (id) => {
    const on = have.has(id);
    const n = on ? have.get(id).n : 0;
    return h('button', { class: 'cond' + (on ? ' on' : ''), type: 'button', 'aria-pressed': String(on), title: defs[id].note,
      onclick: async () => { await act(c, 'condition', { condition: id, on: !on }); again(); } },
    h('span', { class: 'cond-n', text: defs[id].ru + (n > 1 ? ' ×' + n : '') }),
    h('span', { class: 'cond-s', text: defs[id].note }));
  };
  const active = [...have.keys()];
  const exh = have.get('exhausted');
  const notes = [];
  const days = exh ? h('label', { class: 'exh' }, 'Exhausted, суток:', (() => {
    const i = h('input', { class: 'field sm', type: 'number', min: '1', max: '99', 'aria-label': 'Сколько суток Exhausted' });
    i.value = String(exh.n || 1);
    i.addEventListener('change', async () => { await act(c, 'condition', { condition: 'exhausted', on: true, n: Number(i.value) }); again(); });
    return i;
  })()) : null;
  return h('section', { class: 'condbox', 'aria-label': 'Состояния' },
    h('p', { class: 'hint', text: 'Нажмите состояние, чтобы поставить его или снять.' }),
    groups.filter(([, ids]) => ids.length).map(([title, ids]) => h('div', { class: 'cond-group' },
      h('div', { class: 'cond-gt', text: title }), h('div', { class: 'conds' }, ids.map(card)))),
    days, notes,
    h('p', { class: 'hint', text: 'Урон от состояний сервер не списывает: он показан памяткой вверху карточки, вычтите его в плитке Health. Состояния Unconscious и Demoralized ставятся сами при 0 Health или Focus.' }));
}
function openCondDialog(cid) {
  const dlg = h('dialog', { class: 'conddlg', 'aria-label': 'Выбор состояний' });
  const draw = () => {
    const c = S.characters.get(cid);
    if (!c) { dlg.close(); return; }
    dlg.replaceChildren();
    fill(dlg, h('h3', { text: `Состояния: ${c.name}` }), condPicker(c, draw, () => dlg.close()),
      h('div', { class: 'row' }, h('button', { class: 'ask-go', type: 'button', text: 'Готово', onclick: () => dlg.close() })));
  };
  S.condRedraw = draw;
  dlg.addEventListener('close', () => { if (S.condRedraw === draw) S.condRedraw = null; dlg.remove(); });
  draw();
  document.body.append(dlg);
  dlg.showModal();
}
function condHints(c) {
  const defs = condDefs();
  const active = (Array.isArray(c.conditions) ? c.conditions : []).filter((k) => own(defs, k.id));
  if (!active.length) return null;
  return h('div', { class: 'cond-hints', 'aria-label': 'Что значат состояния' },
    h('div', { class: 'ch-h', text: 'Что значат состояния' }),
    active.map((k) => h('div', { class: 'ch-i', 'data-cond': k.id },
      h('b', { text: defs[k.id].ru + (k.n > 1 ? ' ×' + k.n : '') }), h('span', { text: defs[k.id].note }))));
}
function condTile(c) {
  const defs = condDefs();
  const active = Array.isArray(c.conditions) ? c.conditions : [];
  const names = active.map((k) => (own(defs, k.id) ? defs[k.id].ru : k.id) + (k.n > 1 ? ' ×' + k.n : ''));
  const acts = active.filter((k) => own(defs, k.id) && hasCondCheck(defs[k.id]) && (!defs[k.id].needsHold || k.hold)).map((k) => condCheckBtn(c, k.id, null));
  return h('div', { class: 'condtile' + (active.length ? ' some' : '') },
    h('button', { class: 'ct-main', type: 'button', 'aria-label': `Состояния: ${names.length ? names.join(', ') : 'нет активных'}. Нажмите, чтобы выбрать`,
      title: 'Нажмите, чтобы поставить или снять состояние', onclick: () => openCondDialog(c.id) },
    h('span', { class: 'ct-h', text: 'Состояния' }),
    names.length ? h('span', { class: 'ct-chips' }, names.map((n) => h('span', { class: 'ct-chip', text: n }))) : h('span', { class: 'ct-none', text: 'Нет активных' }),
    h('span', { class: 'ct-go', text: 'выбрать ›' })),
    acts.length ? h('div', { class: 'ct-acts' }, acts) : null);
}
function askHolder(c) {
  return new Promise((resolve) => {
    const seen = new Set();
    const opts = [];
    for (const it of (S.combat && Array.isArray(S.combat.items) ? S.combat.items : [])) {
      if (!it.sheet || it.charId === c.id || seen.has(it.charId || it.id)) continue;
      seen.add(it.charId || it.id); opts.push({ id: it.id, name: it.name });
    }
    for (const p of partyNow()) if (!p.npc && p.id !== c.id && !seen.has(p.id)) { seen.add(p.id); opts.push({ id: p.id, name: p.name }); }
    const sel = h('select', { class: 'field', 'aria-label': 'Кто держит' },
      ...opts.map((o) => h('option', { value: o.id, text: o.name })), h('option', { value: '', text: 'Другой: TN назвал нарратор' }));
    const tn = h('input', { class: 'field sm', type: 'number', min: '1', max: '40', 'aria-label': 'TN, который назвал нарратор', placeholder: 'TN' });
    const tnRow = h('label', { class: 'ask-aimrow' }, h('span', { text: 'TN' }), tn);
    const sync = () => { tnRow.hidden = sel.value !== ''; };
    sel.addEventListener('change', sync);
    if (!opts.length) sel.value = '';
    sync();
    const dlg = h('dialog', { class: 'askdlg', 'aria-label': 'Кто держит персонажа' });
    let out = null;
    const go = () => {
      if (sel.value) out = { holder: sel.value };
      else if (Number.isInteger(Number(tn.value)) && Number(tn.value) >= 1) out = { tn: Number(tn.value) };
      else { toast('Выберите, кто держит, или впишите TN.'); return; }
      dlg.close();
    };
    fill(dlg, h('h3', { text: `${c.name}: освободиться` }),
      h('p', { class: 'hint', text: 'Проверка Melee против Melee defense того, кто держит. Выберите его: защиту стол возьмёт с его листа.' }),
      h('label', { class: 'ask-aimrow' }, h('span', { text: 'Кто держит' }), sel), tnRow,
      h('div', { class: 'row' }, h('button', { class: 'ask-go', type: 'button', text: 'Бросить', onclick: go }), h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => dlg.close() })));
    dlg.addEventListener('close', () => { dlg.remove(); resolve(out); });
    document.body.append(dlg); dlg.showModal();
  });
}
function condCheckLabel(d, k) {
  if (d.escape && k && k.hold) return `${d.btn || 'Попытаться освободиться'} · ${cap(d.escape.ab)} vs TN ${k.hold.tn} (${k.hold.src}${k.hold.byName ? ', ' + k.hold.byName : ''})`;
  if (d.escape) return `${d.btn || 'Попытаться освободиться'} · ${cap(d.escape.ab)} vs защита держащего`;
  return `${d.btn || 'Проверка'} · ${cap(d.check.ab)} vs TN ${d.check.tn}`;
}
const hasCondCheck = (d) => !!(d && (d.check || d.escape));
function condCheckBtn(c, id, after) {
  const d = condDefs()[id];
  if (!hasCondCheck(d)) return null;
  const k = ((S.characters.get(c.id) || c).conditions || []).find((x) => x.id === id);
  return h('button', { class: 'ghost cond-go', type: 'button', text: condCheckLabel(d, k), 'data-cond-check': id, onclick: () => { if (after) after(); doConditionCheck(c, id); } });
}
async function doConditionCheck(c, id) {
  const d = condDefs()[id];
  if (!hasCondCheck(d)) return;
  const npcx = npcRoll(c.id);
  if (npcx === null) return;
  let extra = {};
  const held = ((S.characters.get(c.id) || c).conditions || []).find((x) => x.id === id);
  if (d.escape && !(held && held.hold)) { extra = await askHolder(c); if (!extra) return; }
  try {
    const out = await api('POST', `/api/rooms/${S.code}/roll`, { characterId: c.id, ability: d.escape ? d.escape.ab : d.check.ab, player: $('#player').value, check: id, ...extra, ...npcx });
    const entry = out.entry;
    for (const ch of out.characters || []) S.characters.set(ch.id, ch);
    if (out.characters && out.characters.length) renderChars();
    if (out.messages && out.messages.length) toast(out.messages.join(' '));
    addRoll(entry, true);
    const ok = entry.check && entry.check.success;
    if (id === 'frightened' && entry.check && !entry.check.fantastic && !ok) await act(c, 'condition', { condition: 'paralyzed', on: true });
    else if (entry.check && entry.check.fantastic && (id === 'frightened' || id === 'infected' || id === 'poisoned')) await act(c, 'condition', { condition: id, on: false });
    else if (ok && d.endsOnSuccess) await act(c, 'condition', { condition: id, on: false });
  } catch (e) { toast(e.message); }
}

function holdBar(entry) {
  if (!entry.attack || !entry.power || entry.stub) return null;
  const ch = S.characters.get(entry.characterId);
  const info = ch ? powerLookup(ch, entry.power.slug).info : null;
  const hd = info && info.fx && info.fx.hold;
  if (!hd || !hd.step || !(isGmView() || S.mine.includes(ch.id))) return null;
  const cap = Math.floor((hd.max - hd.tn) / hd.step);
  const b = entry.holdBoost || { a: 0, r: 0, n: 0 };
  const num = (label, v) => { const i = h('input', { class: 'field sm', type: 'number', min: String(v), max: String(cap), inputmode: 'numeric', 'aria-label': label }); i.value = String(v); return i; };
  const ia = num('Потрачено действий на укрепление', b.a), ir = num('Потрачено реакций на укрепление', b.r);
  const go = async () => {
    try {
      const out = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/hold`, { actions: Number(ia.value) || 0, reactions: Number(ir.value) || 0 });
      for (const c of out.characters || []) S.characters.set(c.id, c);
      if (out.entry) updateRoll(out.entry);
      renderChars();
    } catch (e) { toast(e.message); }
  };
  return h('div', { class: 'rc-hold' },
    h('div', { class: 'rc-hold-t', text: `Хватка: вырваться Melee TN ${hd.tn + hd.step * b.n}${b.n ? ` (${hd.tn} и ${b.n} × ${hd.step} за усиление)` : ` (максимум ${hd.max}: +${hd.step} за каждое усиление)`}` }),
    h('label', { class: 'rc-hold-f' }, h('span', { text: 'Потрачено действий' }), ia),
    h('label', { class: 'rc-hold-f' }, h('span', { text: 'Потрачено реакций' }), ir),
    h('button', { class: 'ghost', type: 'button', text: 'Заявить усиление', onclick: go }),
    h('small', { class: 'hint', text: 'Каждое действие или реакция, потраченные на паутину, дают +2 к числу, чтобы вырваться, до 22. Реакции вычтутся у персонажа. Заявку можно только увеличить.' }));
}
function karmaButtons(entry) {
  if (entry.note || entry.chat || entry.stub || entry.vis || entry.karmaLocked || isGmView()) return null;
  if (entry.custom && !entry.characterId && !entry.byGm) return null;
  const mine = S.characters.get(entry.characterId);
  const sel = S.selected ? S.characters.get(S.selected) : null;
  const by = Array.isArray(entry.karmaBy) ? entry.karmaBy : [];
  const out = [];
  if (mine && S.mine.includes(mine.id) && !entry.custom && Number.isInteger(mine.karma) && mine.karma >= 1 && !by.includes(mine.id) && !entry.check) {
    out.push(h('button', { class: 'rc-act karma', type: 'button', title: 'Karma −1: перебросить один кубик своей проверки (edge)',
      text: `Karma → Edge (${mine.name}: ${mine.karma})`, onclick: () => act(mine, 'karma', { kind: 'edge', entryId: entry.id }) }));
  }
  if (sel && S.mine.includes(sel.id) && sel.id !== entry.characterId && Number.isInteger(sel.karma) && sel.karma >= 1 && !by.includes(sel.id) && !entry.check) {
    out.push(h('button', { class: 'rc-act karma', type: 'button', title: 'Karma −1: у чужой проверки перебросят лучший кубик (trouble)',
      text: `Karma → Trouble (${sel.name}: ${sel.karma})`, onclick: () => act(sel, 'karma', { kind: 'trouble', entryId: entry.id }) }));
  }
  return out.length ? h('div', { class: 'rc-karma' }, out) : null;
}
function openKarmaDialog(cid) {
  const c = S.characters.get(cid);
  if (!c) return;
  const have = Number.isInteger(c.karma) ? c.karma : 0;
  const base = maxOf(c, 'karma').value;
  const dlg = h('dialog', { class: 'karmadlg', 'aria-label': 'Что можно взять за Karma' });
  const recover = (stat) => { dlg.close(); act(c, 'karma', { kind: 'recover', stat }); };
  const item = (title, text, btn) => h('li', { class: 'kd-item' }, h('div', {}, h('b', { text: title }), h('p', { text })), btn || null);
  const go = (cls, label, stat) => h('button', { class: 'kd-btn ' + cls, type: 'button', text: label, disabled: have < 1, onclick: () => recover(stat) });
  fill(dlg, 
    h('h3', {}, 'Karma', h('span', { class: 'kd-n', text: `сейчас ${have}${base !== null ? ` (база ${base})` : ''}` })),
    h('p', { class: 'hint', text: 'Что можно взять за 1 Karma:' }),
    h('ul', { class: 'kd-list' },
      item('Edge на свою проверку', 'Перебросить один кубик своего броска. Кнопка «Karma → Edge» под карточкой вашего броска в истории.'),
      item('Trouble на чужую проверку', 'У чужого броска перебросят лучший кубик. Кнопка «Karma → Trouble» под карточкой чужого броска в истории.'),
      item('Восстановить Health', 'Проверка Resilience против TN 10. Успех: Marvel die × ранг Health, Fantastic удваивает.', go('health', 'Health', 'health')),
      item('Восстановить Focus', 'Проверка Vigilance против TN 10. Успех: Marvel die × ранг Focus, Fantastic удваивает.', go('focus', 'Focus', 'focus'))),
    h('p', { class: 'kd-rule' }, h('b', { text: 'За ход можно потратить только одну Karma.' }), ' Приложение ходы не считает: следите за этим сами.'),
    have < 1 ? h('p', { class: 'hint', text: 'Сейчас Karma нет: кнопки выключены.' }) : null,
    h('div', { class: 'row' }, h('button', { class: 'ghost', type: 'button', text: 'Закрыть', onclick: () => dlg.close() })));
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
}

async function spendFocus(btn, c, name, cost) {
  btn.disabled = true;
  try {
    const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/focus`, { spend: cost });
    S.characters.set(character.id, character);
    toast(`${name}: −${cost} Focus. Осталось ${character.focus}.`);
  } catch (e) { toast(e.message); }
  renderChars();
}

async function setConcentration(btn, c, slug, name, on) {
  btn.disabled = true;
  try {
    const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/concentration`, { power: slug, on });
    S.characters.set(character.id, character);
    toast(on ? `${name}: концентрация началась.` : `${name}: концентрация прекращена.`);
  } catch (e) { toast(e.message); }
  renderChars();
}
async function stopConcentration(btn, c) {
  btn.disabled = true;
  try {
    const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/concentration`, { clear: true });
    S.characters.set(character.id, character);
    toast('Концентрация прервана на всех силах.');
  } catch (e) { toast(e.message); }
  renderChars();
}

const REACTION_SPENT = 'Реакция уже потрачена, применить всё равно';
const USES_RU = { reaction: 'реакцию', movement: 'движение', standard: 'standard-действие' };
const reactionOnly = (info) => !!info && Array.isArray(info.action) && info.action.length === 1 && info.action[0] === 'Reaction';
const hasCost = (info) => !!info && ((Number.isInteger(info.focus) && info.focus > 0) || !!(info.fx && info.fx.scale));
function baseKey(c, slug) {
  const info = powerLookup(c, slug).info;
  return info ? Object.keys(S.catalog.powers).find((k) => S.catalog.powers[k] === info) || null : null;
}
const stuntOf = (c, slug) => { const i = powerLookup(c, slug).info; return i && i.stunt && typeof i.stunt === 'object' ? i.stunt : null; };
function stuntsUnder(c, slug) {
  const k = baseKey(c, slug);
  if (!k) return [];
  return (Array.isArray(c.powers) ? c.powers : []).filter((s) => { const st = s !== slug ? stuntOf(c, s) : null; return st && Array.isArray(st.for) && st.for.includes(k); });
}
function placedStunts(c) {
  const slugs = Array.isArray(c.powers) ? c.powers : [];
  return new Set(slugs.filter((s) => { const st = stuntOf(c, s); return st && st.for.some((k) => slugs.some((o) => o !== s && baseKey(c, o) === k)); }));
}
const KIND_RU = {
  fantastic: 'Стант к Fantastic success: даёт особый эффект вместо обычного эффекта силы.',
  alternate: 'Стант-замена: меняет, как используется сила (текст; приложение ничего не меняет само).',
  passive: 'Стант-постоянка: действует всегда (текст; приложение ничего не меняет само).',
};
function stuntFacts(st) {
  if (!st) return [];
  const out = [h('p', { class: 'pw-st-kind', text: KIND_RU[st.kind] || '' })];
  if (Array.isArray(st.uses) && st.uses.length) out.push(h('p', { class: 'pw-st-uses', text: 'Тратит: ' + st.uses.map((u) => USES_RU[u] || u).join(', ') }));
  if (st.focus) out.push(h('p', { class: 'pw-st-focus', text: `Focus: ${st.focus.n}${st.focus.text ? ' ' + st.focus.text : ''}. Приложение этот Focus не списывает.` }));
  if (st.note) out.push(h('p', { class: 'pw-st-note', text: st.note }));
  return out;
}
function stuntItem(c, slug, depth, seen) {
  const { info } = powerLookup(c, slug);
  const st = stuntOf(c, slug);
  const key = `rr:st:${S.code}:${c.id}:${slug}`;
  const nested = depth < 3 && !seen.has(slug) ? stuntsUnder(c, slug) : [];
  const sub = nested.length ? h('div', { class: 'pw-stunts nested' }, nested.map((n) => stuntItem(c, n, depth + 1, new Set([...seen, slug])))) : null;
  const chips = [];
  if (info && S.abilities.includes(info.ability) && st.kind !== 'fantastic') {
    const st2 = c.stats && c.stats.abilities ? c.stats.abilities[info.ability] : null;
    const score = st2 ? st2.score : 0;
    chips.push(h('button', { class: 'pw-roll', type: 'button', 'aria-label': `Бросок станта ${powerLabel(c, slug)}: ${cap(info.ability)} ${sign(score)}`,
      title: `Бросить ${cap(info.ability)} (стант не тратит Focus)`,
      onclick: () => doRoll(c.id, info.ability, slug, reactionOnlyStunt(st) && c.reaction ? { forceReaction: true } : {}) },
    h('b', { text: sign(score) }), h('span', { text: info.ability.toUpperCase() }),
    reactionOnlyStunt(st) && c.reaction ? h('span', { class: 'pw-force', text: REACTION_SPENT }) : null));
  }
  const box = h('details', { class: 'st', open: store.get(key) === '1' },
    h('summary', { class: 'st-sum' }, h('span', { class: 'st-name' }, powerParts(c, slug).main, powerParts(c, slug).orig ? h('span', { class: 'pw-orig', text: powerParts(c, slug).orig }) : null),
      st.uses && st.uses.includes('reaction') ? h('span', { class: 'st-chip', text: 'тратит реакцию' }) : null,
      st.kind !== 'fantastic' ? h('span', { class: 'st-chip alt', text: st.kind === 'alternate' ? 'замена' : 'постоянно' }) : null),
    h('div', { class: 'st-body' },
      info && typeof info.description === 'string' ? h('p', { class: 'pw-desc', text: info.description }) : null,
      stuntFacts(st), chips.length ? h('div', { class: 'pw-chips' }, chips) : null, sub));
  box.addEventListener('toggle', () => store.set(key, box.open ? '1' : '0'));
  return box;
}
const reactionOnlyStunt = (st) => !!(st && Array.isArray(st.uses) && st.uses.includes('reaction'));

function stuntStrip(entry) {
  const applied = entry.stunt && typeof entry.stunt.name === 'string' ? entry.stunt : null;
  const c = S.characters.get(entry.characterId);
  if (!entry.dice.some((d) => d.fantastic) || entry.custom || entry.check || entry.initiative) return null;
  if (applied) {
    const line = h('div', { class: 'rc-fx stunt', text: `Стант: ${applied.name} (вместо обычного эффекта Fantastic)` });
    const st = c ? stuntOf(c, applied.slug) : null;
    if (!c || !st || !st.follow || S.followed.has(entry.id + ':' + applied.slug)) return h('div', { class: 'rc-stunts' }, line);
    const f = st.follow;
    const label = f.own ? `Бросить атаку: ${applied.name} (${cap(f.ab)})` : `Доп. атака (${cap(f.ab)}): ${applied.name}`;
    return h('div', { class: 'rc-stunts' }, line,
      h('button', { class: 'rc-act st-follow', type: 'button', text: label, title: 'Без Focus. Приложение не знает, сколько Focus стоит доп. атака в тексте станта.',
        onclick: async () => { S.followed.add(entry.id + ':' + applied.slug); redraw(entry.id); await doRoll(c.id, f.ab, f.own ? applied.slug : null, { attack: true, followOf: applied.slug }); } }));
  }
  if (!c || entry.edgeLeft > 0) return null;
  const base = entry.power ? baseKey(c, entry.power.slug) : null;
  const offers = (Array.isArray(c.powers) ? c.powers : []).filter((s) => {
    const st = stuntOf(c, s);
    if (!st || st.kind !== 'fantastic') return false;
    return st.plain ? !entry.power && entry.ability === 'melee' && !!entry.attack : !!base && st.for.includes(base);
  });
  if (!offers.length) return null;
  const pinfo = entry.power ? powerLookup(c, entry.power.slug).info : null;
  const m = pinfo && typeof pinfo.description === 'string' ? /Fantastic:\s*([^]*)$/.exec(pinfo.description) : null;
  const usual = m ? m[1].trim().slice(0, 220) : 'см. текст силы';
  return h('div', { class: 'rc-stunts' },
    h('div', { class: 'rc-fx note', text: 'Один эффект на Fantastic success: обычный или один Stunt. Приложение не знает TN: убедитесь, что это Fantastic success.' }),
    h('div', { class: 'rc-fx note', text: 'Обычный эффект силы: ' + (entry.power ? usual : 'у обычной атаки только двойной урон.') }),
    offers.map((s) => {
      const st = stuntOf(c, s);
      const force = c.reaction && reactionOnlyStunt(st);
      const info = powerLookup(c, s).info;
      return h('div', { class: 'st-offer' },
        h('button', { class: 'rc-act st-apply' + (force ? ' warn' : ''), type: 'button',
          text: force ? `${powerLabel(c, s)}: ${REACTION_SPENT}` : `Применить: ${powerLabel(c, s)}`,
          title: info && info.description ? info.description : '',
          onclick: (e) => applyStunt(entry, s, force, e.currentTarget) }),
        reactionOnlyStunt(st) ? h('span', { class: 'st-chip', text: 'тратит реакцию' }) : null,
        h('span', { class: 'st-text', text: info && typeof info.description === 'string' ? info.description.replace(/^Стант\.\s*/, '') : '' }));
    }));
}
async function applyStunt(entry, slug, force, btn) {
  if (btn) btn.disabled = true;
  try {
    const out = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/stunt`, { slug, ...(force ? { forceReaction: true } : {}) });
    for (const ch of out.characters || []) S.characters.set(ch.id, ch);
    if (out.messages && out.messages.length) toast(out.messages.join(' '));
    updateRoll(out.entry);
    renderChars();
  } catch (e) { toast(e.message); if (btn) btn.disabled = false; }
}

function hasReliance(c, kind) {
  const trait = kind === 'tech' ? /^tech-reliance(-|$)/ : /^magic-item-reliance(-|$)/;
  return (Array.isArray(c.traits) && c.traits.some((t) => trait.test(t))) || (!!c.reliance && Object.values(c.reliance).includes(kind));
}
const techIcon = () => h('img', { class: 'tech-ico', src: '/tech-chip.png', alt: 'Tech', width: '18', height: '18' });
function relianceSwitches(c) {
  const out = [];
  for (const kind of ['tech', 'magic']) {
    if (!hasReliance(c, kind)) continue;
    const off = Array.isArray(c.off) && c.off.includes(kind);
    const label = kind === 'tech' ? 'Tech' : 'Magic Item';
    const n = c.reliance ? Object.values(c.reliance).filter((k) => k === kind).length : 0;
    const btn = h('button', { class: 'rel-switch' + (off ? ' off' : ''), type: 'button', 'aria-pressed': off ? 'true' : 'false',
      title: off ? `Включить обратно: силы с пометкой ${label} снова работают` : `Отключить: силы с пометкой ${label} перестанут работать (сломан костюм, отобрали устройство, или герой выбрал потерять технику вместо потери сознания)`,
      onclick: async () => {
        btn.disabled = true;
        try { const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/reliance`, { kind, off: !off }); S.characters.set(character.id, character); }
        catch (e) { toast(e.message); }
        renderChars();
      } }, kind === 'tech' ? techIcon() : null, `${label} ${off ? 'Disabled' : 'Active'}${n ? ` · ${n}` : ''}`);
    out.push(btn);
  }
  return out.length ? h('div', { class: 'rel-row' }, out) : null;
}

const drTxt = (n) => (Number(n) > 0 ? '−' + Number(n) : Number(n) < 0 ? '+' + Math.abs(Number(n)) : '0');

const RESIZE = {
  grow: { pw: 'Grow', max: 'growMax', list: [
    { id: 'big',        ru: 'Big',        need: 1, def: -1, mult: 1, x: '2' },
    { id: 'huge',       ru: 'Huge',       need: 1, def: -2, mult: 2, x: '5' },
    { id: 'gigantic',   ru: 'Gigantic',   need: 2, def: -3, mult: 4, x: '20' },
    { id: 'titanic',    ru: 'Titanic',    need: 3, def: -4, mult: 6, x: '80' },
    { id: 'gargantuan', ru: 'Gargantuan', need: 4, def: -5, mult: 8, x: '320' }] },
  shrink: { pw: 'Shrink', max: 'shrinkMax', list: [
    { id: 'little',      ru: 'Little',      need: 1, def: 2, mult: 0, x: '¼' },
    { id: 'tiny',        ru: 'Tiny',        need: 2, def: 3, mult: 0, x: '0' },
    { id: 'miniature',   ru: 'Miniature',   need: 3, def: 4, mult: 0, x: '0' },
    { id: 'microscopic', ru: 'Microscopic', need: 4, def: 5, mult: 0, x: '0' }] },
};
function growPicker(c, name, fam = 'grow') {
  const R = RESIZE[fam];
  const lvl = Number.isInteger(c[R.max]) ? c[R.max] : 0;
  const sizes = R.list.filter((z) => z.need <= lvl);
  if (!sizes.length) return null;
  const sel = h('select', { class: 'field sm pw-size', 'aria-label': `Размер для ${name}` },
    h('option', { value: '', text: 'None' }), sizes.map((z) => h('option', { value: z.id, text: z.ru })));
  sel.value = c.size && sizes.some((z) => z.id === c.size) ? c.size : '';
  sel.addEventListener('change', async () => {
    sel.disabled = true;
    try {
      const { character } = await api('POST', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}/size`, { size: sel.value });
      S.characters.set(character.id, character);
    } catch (e) { toast(e.message); }
    renderChars();
  });
  const cur = R.list.find((z) => z.id === c.size);
  return h('div', { class: 'pw-sizebox' },
    h('label', { class: 'pw-scale' }, 'Размер:', sel),
    cur ? h('span', { class: 'pw-each', text: `Melee и Agility defense ${cur.def > 0 ? '+' : ''}${cur.def}${cur.mult ? `, множитель Melee +${cur.mult} (не складывается с другими)` : ''}; скорости, досягаемость и дальность броска ×${cur.x}; фишка на карте подстроена сама` }) : null);
}

function powerCard(c, slug) {
  const { info, element } = powerLookup(c, slug);
  const name = powerLabel(c, slug);
  const ability = info && S.abilities.includes(info.ability) ? info.ability : null;
  const fx = info && info.fx ? info.fx : null;
  const scale = fx && fx.scale ? fx.scale : null;
  const baseCost = info && Number.isInteger(info.focus) && info.focus > 0 ? info.focus : 0;
  const key = c.id + ':' + slug;
  const maxSpend = 5 * (Number.isInteger(c.rank) && c.rank >= 1 ? c.rank : 1);
  let spend = scale ? Math.max(scale.min, Math.min(maxSpend, Number(S.spend.get(key) ?? scale.min) || scale.min)) : null;
  if (scale && scale.unit) spend = scale.min + Math.floor((spend - scale.min) / scale.unit) * scale.unit;
  const exh = (Array.isArray(c.conditions) ? c.conditions : []).find((x) => x.id === 'exhausted');
  const baseNow = scale ? spend : baseCost;
  const cost = baseNow > 0 ? baseNow + (exh ? 5 * (exh.n || 1) : 0) : 0;
  const chips = [];
  const acts0 = fx && (fx.use || fx.arm || (fx.scale && fx.scale.heal));
  const merged = !!ability && !!info && !acts0 && (baseCost > 0 || !!scale);
  const rollMarks = merged ? reactionOnly(info) : (reactionOnly(info) && !hasCost(info)) || reactionOnlyStunt(info && info.stunt);
  const rollForce = !!c.reaction && !!ability && rollMarks;
  const useForce = !!c.reaction && reactionOnly(info);

  if (ability) {
    const st = c.stats && c.stats.abilities ? c.stats.abilities[ability] : null;
    const score = st ? st.score : (c.abilities && Number.isFinite(c.abilities[ability]) ? c.abilities[ability] : 0);
    const isAttack = !!(info && info.attack);
    const shown = isAttack || !st ? score : st.nc;
    chips.push(h('button', { class: 'pw-roll' + (merged ? ' merged' : '') + (rollForce ? ' warn' : ''), type: 'button',
      'aria-label': merged ? `Бросок силы ${name}: ${cap(ability)} ${sign(shown)}, тратит ${cost} Focus` : `Бросок силы ${name}: ${cap(ability)} ${sign(shown)}`,
      title: merged ? `Потратить ${cost} Focus и бросить ${cap(ability)}` + (info.concentration === true ? '; концентрация начнётся сама' : '') : `Бросить ${cap(ability)}`,
      onclick: () => doRoll(c.id, ability, slug, { ...(merged ? { pay: true } : {}), ...(scale && (scale.per || scale.free) ? { spend } : {}), ...(rollForce ? { forceReaction: true } : {}) }) },
    h('b', { text: sign(shown) }), h('span', { text: ability.toUpperCase() }),
    merged ? h('span', { class: 'pw-pay', text: `· ${cost} Focus` }) : null,
    rollForce ? h('span', { class: 'pw-force', text: REACTION_SPENT }) : null));
  }
  if (scale) {
    const inp = h('input', { class: 'field sm pw-spend', type: 'number', min: String(scale.min), max: String(maxSpend), step: String(scale.unit || 1), 'aria-label': `Сколько Focus потратить на ${name}` });
    inp.value = String(spend);
    inp.addEventListener('change', () => { S.spend.set(key, Number(inp.value)); renderChars(); });
    chips.push(h('label', { class: 'pw-scale' }, 'Focus:', inp));
    if (scale.free && scale.unit && scale.each) chips.push(h('span', { class: 'pw-each', text: `${Math.floor(spend / scale.unit)} × (${scale.each})` }));
    else if (scale.free && !scale.unit) chips.push(h('span', { class: 'pw-each', text: 'Сколько Focus вложить, решаете вы; эффект по тексту силы.' }));
  }
  const acts = fx && (fx.use || fx.arm || (fx.scale && fx.scale.heal));
  const freeReact = !ability && !cost && !acts && reactionOnly(info);
  if ((cost || acts || freeReact) && !merged) {
    const armed = Array.isArray(c.armed) && c.armed.some((a) => a.slug === slug);
    const spentBattle = !!(fx && fx.arm && fx.arm.once === 'battle' && c.used && c.used[slug]);
    const btn = h('button', { class: 'pw-focus' + (armed ? ' armed' : '') + (useForce ? ' warn' : ''), type: 'button', disabled: spentBattle,
      'aria-label': cost ? `Потратить ${cost} Focus на ${name}` : freeReact ? `Использовать реакцию: ${name}` : `Применить ${name}`,
      title: freeReact ? 'Потратить реакцию на эту силу (эффект по тексту силы разыгрываете за столом)' : spentBattle ? 'Уже использовано в этом бою («Бой окончен» сбрасывает)' : armed ? 'Уже готово к следующему броску' : cost ? 'Потратить Focus и применить эффект' + (info && info.concentration === true ? '; сила требует концентрации: она начнётся сама (если мест нет, спросим, какую прекратить)' : '') : 'Применить эффект',
      onclick: async () => {
        btn.disabled = true;
        await act(c, 'use', { power: slug, ...(scale ? { spend } : {}), ...(useForce ? { forceReaction: true } : {}), targets: [...(S.targets.get(key) || [])] });
      } },
    cost ? [h('b', { text: String(cost) }), ' Focus'] : 'Применить', useForce ? h('span', { class: 'pw-force', text: REACTION_SPENT }) : null);
    chips.push(btn);
  }
  if (fx && ((fx.use && fx.use.to === 'allies') || (fx.scale && fx.scale.other))) {
    const others = S.roster.filter((o) => o.id !== c.id);
    const chosen = S.targets.get(key) || new Set();
    chips.push(h('div', { class: 'pw-targets' },
      h('span', { class: 'atk-cap', text: fx.scale && fx.scale.other ? 'На кого (пусто = на себя):' : 'На кого:' }),
      others.length ? others.map((o) => {
        const cb = h('input', { type: 'checkbox', 'aria-label': `${name}: ${o.name}` });
        cb.checked = chosen.has(o.id);
        cb.addEventListener('change', () => { const set = new Set(S.targets.get(key) || []); if (cb.checked) set.add(o.id); else set.delete(o.id); S.targets.set(key, set); });
        return h('label', { class: 'sit' }, cb, h('span', { class: 'sit-t', text: o.name }));
      }) : h('span', { class: 'hint-inline', text: 'в комнате больше нет персонажей' })));
  }
  const concOn = Array.isArray(c.concentrating) && c.concentrating.includes(slug);
  if (info && info.concentration === true && (concOn || !cost)) {
    const on = concOn;
    const btn = h('button', { class: 'pw-conc' + (on ? ' on' : ''), type: 'button', 'aria-pressed': on ? 'true' : 'false',
      'aria-label': `Концентрация на силе ${name}`,
      title: on ? 'Прекратить концентрацию на этой силе (действие не нужно)' : 'Начать концентрацию на этой силе',
      text: on ? 'Концентрация · идёт' : 'Концентрация',
      onclick: () => setConcentration(btn, c, slug, name, !on) });
    chips.push(btn);
  }

  if (/^(grow|shrink)-[1-9]$/.test(slug)) { const gp = growPicker(c, name, slug.startsWith('grow') ? 'grow' : 'shrink'); if (gp) chips.push(gp); }
  const tags = info && Array.isArray(info.action) ? info.action.filter((t) => typeof t === 'string').join(', ') : '';
  const auto = fxSummary(fx, c);
  const conc = info && info.concentration === true;
  const relKind = c.reliance && Object.hasOwn(c.reliance, slug) ? c.reliance[slug] : null;
  const relOff = !!relKind && Array.isArray(c.off) && c.off.includes(relKind);
  const card = h('div', { class: 'pw' + (info ? '' : ' bare') + (relOff ? ' off' : '') },
    h('div', { class: 'pw-main' },
      relKind ? h('span', { class: 'pw-rel' + (relKind === 'tech' ? ' tech' : '') + (relOff ? ' off' : ''), title: `Сила зависит от ${relKind === 'magic' ? 'магического предмета' : 'технологии'}` + (relOff ? ': сейчас отключена' : '') },
        relKind === 'tech' ? techIcon() : '◈ ', `${relKind === 'magic' ? 'Magic Item' : 'Tech'}${relOff ? ' · отключена' : ''}`) : null,
      nameBlock('pw-name', c, slug),
      tags ? h('div', { class: 'pw-tags', text: tags }) : null,
      info && typeof info.description === 'string' && info.description ? h('p', { class: 'pw-desc', text: info.description }) : null,
      element && /эффект стихии/.test((info && info.description) || '') ? h('p', { class: 'pw-elem', text: `Стихия ${ELEMENTS[element][0]}: при Fantastic success ${ELEMENTS[element][1]}.` }) : null,
      fxBlock(auto, conc),
      info && info.stunt ? stuntFacts(info.stunt) : null,
      reactionOnly(info) ? h('p', { class: 'pw-st-uses', text: 'Тратит: реакцию' + (c.reaction ? ' (отмечена как потраченная)' : '') }) : null,
      chips.length ? h('div', { class: 'pw-chips' }, chips) : null,
      stuntRow(c, slug)),
    h('div', { class: 'pw-cost', 'aria-hidden': 'true', text: cost ? String(cost) : '--' }));
  if (relOff) card.querySelectorAll('button, input, select').forEach((el) => { el.disabled = true; });
  return card;
}

function stuntRow(c, slug) {
  const list = stuntsUnder(c, slug);
  if (!list.length) return null;
  return h('div', { class: 'pw-stunts' }, h('div', { class: 'pw-stunts-t', text: `Stunts (${list.length})` }), list.map((s) => stuntItem(c, s, 1, new Set([slug]))));
}

const powerActs = (c, slug) => { const i = powerLookup(c, slug).info; return i && Array.isArray(i.action) ? i.action : []; };
const isUsable = (c, slug) => { const a = powerActs(c, slug); return a.includes('Standard') || a.includes('Reaction'); };
const byName = (c) => (a, b) => powerLabel(c, a).localeCompare(powerLabel(c, b));

const BASE_ACTIONS = [
  { id: 'attack', ru: 'Attack', kind: 'Standard', ab: [{ a: 'melee', atk: true }, { a: 'agility', atk: true }],
    d: 'Близкая атака: Melee против Melee defense цели в пределах досягаемости (обычно 1 клетка). Дальняя: Agility против Agility defense, цель в линии видимости и в двойной дальности оружия. Успех наносит урон по множителю, Fantastic удваивает его.' },
  { id: 'disarm', ru: 'Disarm', kind: 'Standard', ab: [{ a: 'melee', trouble: true }, { a: 'agility', trouble: true }],
    d: 'Атака Melee или Agility с trouble по предмету в руках другого (trouble нет, если вы уже держите его в захвате). Успех: предмет падает. Fantastic: он ломается, а при Melee его можно забрать себе. Урон не наносится.' },
  { id: 'dodge', ru: 'Dodge', kind: 'Standard', tog: 'dodging',
    d: 'Персонаж активно уворачивается: любые атаки по персонажу с trouble до начала его следующего хода (самое позднее до конца следующего раунда).' },
  { id: 'escape-r', ru: 'Escape', kind: 'Reaction', ab: [{ a: 'melee' }], react: true,
    d: 'Попытка освободиться, как обычным действием: Melee против Melee defense того, кто держит.' },
  { id: 'escape-s', ru: 'Escape', kind: 'Standard', ab: [{ a: 'melee' }],
    d: 'Если персонажа схватили или прижали, он пытается вырваться: Melee против Melee defense захватившего. Так же можно освободить другого. Для вещей TN назначает Narrator: паутина TN 16 (по Spider-Verse New Rules; в Core было 20, а каждое усиление паутины реакцией или действием добавляет +2, максимум 22), цепи TN 20, верёвки TN 16.' },
  { id: 'fastball', ru: 'Fastball Special', kind: 'Reaction', ab: [{ a: 'melee', atk: true }], react: true,
    d: 'Триггер: союзник бросил или выстрелил персонажем во врага и его проверка Agility удалась. Персонаж делает близкую атаку по этому врагу: при успехе урон ×2, при Fantastic ×3.' },
  { id: 'gliding', ru: 'Gliding', kind: 'Movement',
    d: 'Планирование на скорости Glide Speed. В конце хода, в котором персонаж планировал, он теряет высоту, равную половине Glide Speed.' },
  { id: 'grab', ru: 'Grab', kind: 'Standard', ab: [{ a: 'melee' }], tog: 'grabbing',
    d: 'Взять в захват нежелающую цель: Melee против Melee defense. Успех: цель схвачена. Fantastic: ещё и прижата (pinned: trouble на Melee и Agility, двигаться нельзя). Ни один из двоих не двигается, пока не унесёт другого.' },
  { id: 'help', ru: 'Help', kind: 'Standard',
    d: 'Персонаж делает что-то (игрок описывает), чтобы помочь цели: та получает edge на своё следующее действие, если оно будет до следующего хода помогавшего (самое позднее до конца следующего раунда). Цель может быть и сам персонаж.' },
  { id: 'help-team', ru: 'Help Teammate', kind: 'Reaction', react: true,
    d: 'Триггер: товарищ по команде провалил проверку действия. Эффект: он получает edge на эту проверку.' },
  { id: 'interpose', ru: 'Interpose', kind: 'Reaction', react: true,
    d: 'Триггер: цель атаки рядом с персонажем, а его самого атака не задевает. Он бесплатно встаёт между целью и атакующим и становится новой целью; TN атаки равен меньшему из двух defense.' },
  { id: 'move', ru: 'Move', kind: 'Standard',
    d: 'Передвижение на расстояние до скорости (Speed). Скорости персонажа написаны в строке над способностями.' },
  { id: 'ram', ru: 'Ram', kind: 'Reaction', ab: [{ a: 'melee', atk: true }], react: true,
    d: 'Триггер: персонаж пробежал полную скорость по прямой к цели и стандартным действием добавил движение вплотную. Эффект: близкая атака реакцией. При успехе враг получает ×2 урона, персонаж обычный урон от удара. Fantastic: ×3 и враг сбит с ног (prone).' },
  { id: 'release', ru: 'Release', kind: 'Reaction', rel: true,
    d: 'Триггер: то, что персонаж держит в захвате, двигается или атакует. Эффект: персонаж может отпустить его.' },
  { id: 'skulk', ru: 'Skulk', kind: 'Reaction', react: true,
    d: 'Триггер: персонаж цель дальней атаки, а кто-то рядом с ним не цель. Он бесплатно прячется за ним, тот становится новой целью; TN атаки равен меньшему из двух defense.' },
  { id: 'swingline', ru: 'Swinglining', kind: 'Movement',
    d: 'Раскачивание на тросах от якоря к якорю на скорости Swingline Speed. Она же дальность троса: если якоря рядом нет, персонаж падает в конце хода.' },
  { id: 'teleporting', ru: 'Teleporting', kind: 'Movement',
    d: 'Телепортация между любыми двумя свободными точками, как описано в силе. Если персонаж закончил её в воздухе, он падает в конце хода.' },
];
const BA_KIND = { Standard: 'Стандарт', Reaction: 'Реакция', Movement: 'Движение' };

function baseActionRow(c, a) {
  const chips = [];
  const fight = !!S.combat;
  for (const x of a.ab || []) {
    const st = c.stats && c.stats.abilities ? c.stats.abilities[x.a] : null;
    const score = st ? st.score : (c.abilities && Number.isFinite(c.abilities[x.a]) ? c.abilities[x.a] : 0);
    const shown = x.atk || fight || !st ? score : st.nc;
    chips.push(h('button', { class: 'ba-roll', type: 'button', 'data-ab': x.a,
      'aria-label': `${a.ru}: бросок ${cap(x.a)} ${sign(shown)}${x.trouble ? ' с trouble' : ''}`,
      title: x.atk ? `${a.ru}: атака ${cap(x.a)}, урон считается сам` : `${a.ru}: проверка ${cap(x.a)}` + (x.trouble ? ' с одним лишним trouble' : ''),
      onclick: () => doRoll(c.id, x.a, null, { attack: x.atk === true, ...(x.trouble ? { addTrouble: 1 } : {}) }) },
    h('b', { text: sign(shown) }), h('span', { text: x.a.toUpperCase() }), x.trouble ? h('span', { class: 'pw-force', text: 'trouble' }) : null));
  }
  const have = Array.isArray(c.conditions) ? c.conditions : [];
  if (a.tog) {
    const on = have.some((x) => x.id === a.tog);
    const sw = h('button', { class: 'ba-tog' + (on ? ' on' : ''), type: 'button', role: 'switch', 'aria-checked': String(on),
      'aria-label': `${a.ru}: ${on ? 'включено' : 'выключено'}`, title: on ? 'Снять отметку' : 'Отметить: действие выполнено',
      onclick: async () => { sw.disabled = true; await act(c, 'condition', { condition: a.tog, on: !on }); } }, h('span', { class: 'ba-knob' }));
    chips.push(sw);
  }
  if (a.rel) {
    const holding = have.some((x) => x.id === 'grabbing');
    chips.push(h('button', { class: 'ba-react ba-release', type: 'button', disabled: !holding, title: holding ? 'Отпустить цель (снимает Grabbing)' : 'Сейчас никого не держите (нет отметки Grabbing)',
      text: 'Отпустить', onclick: (e) => { e.currentTarget.disabled = true; act(c, 'condition', { condition: 'grabbing', on: false }); } }));
  }
  if (a.react) {
    const r = c.reactions && Number.isInteger(c.reactions.max) ? c.reactions : { max: 1, used: c.reaction === true ? 1 : 0 };
    const left = r.max - r.used;
    chips.push(h('button', { class: 'ba-react' + (left > 0 ? '' : ' warn'), type: 'button',
      title: left > 0 ? `Отметить одну реакцию потраченной (осталось ${left} из ${r.max})` : 'Реакций не осталось: отметить ещё одну всё равно',
      text: left > 0 ? 'Потратить реакцию' : 'Реакций нет, всё равно', onclick: (e) => { e.currentTarget.disabled = true; act(c, 'reaction', { delta: 1 }); } }));
  }
  return h('div', { class: 'ba', 'data-ba': a.id, 'data-kind': a.kind },
    h('div', { class: 'ba-main' }, h('div', { class: 'ba-name', text: a.ru }), h('div', { class: 'ba-kind', text: BA_KIND[a.kind] }),
      chips.length ? h('div', { class: 'ba-chips' }, chips) : null),
    h('p', { class: 'ba-desc', text: a.d }));
}

function actionsBlock(c, combat = false) {
  const all = Array.isArray(c.powers) ? c.powers : [];
  const placed = placedStunts(c);
  const fk = `rr:af:${S.code}:${c.id}`;
  const fv = ['all', 'Standard', 'Reaction', 'Movement'].includes(store.get(fk)) ? store.get(fk) : 'all';
  const pick = (key, v) => { store.set(key, v); renderChars(); };
  const tabBtn = (key, cur, id, label) => h('button', { class: 'ftab' + (cur === id ? ' on' : ''), type: 'button', role: 'tab', 'data-f': id, 'aria-selected': String(cur === id), text: label, onclick: () => pick(key, id) });

  const concSlugs = all.filter((s) => { const i = powerLookup(c, s).info; return i && i.concentration === true; });
  const concNow = Array.isArray(c.concentrating) ? c.concentrating.length : 0;
  const concRow = concSlugs.length
    ? h('div', { class: 'conc-row' },
      h('span', { class: 'conc-count', text: `Концентрация: ${concNow} из ${Number.isInteger(c.concentrationMax) ? c.concentrationMax : 1}` }),
      concNow ? h('button', { class: 'ghost conc-stop', type: 'button', text: 'Прервать всё', title: 'Например, потеря сознания, оглушение или отбрасывание', onclick: (e) => stopConcentration(e.currentTarget, c) }) : null)
    : null;

  const usableN = all.filter((s) => isUsable(c, s) && !placed.has(s)).length;
  const useBox = all.length ? h('button', { class: 'ba-use', type: 'button', 'aria-label': `Использовать силы, стандартное действие: сил с действием ${usableN}`,
    title: 'Откроет окно с силами персонажа: применить силу или бросить за неё', onclick: () => openUseDialog(c.id) },
  h('span', { class: 'ba-use-t' }, h('span', { class: 'ba-name', text: 'Использовать силы' }), h('span', { class: 'ba-kind', text: 'Стандартное действие' })),
  h('span', { class: 'ba-use-n', text: String(usableN) }), h('span', { class: 'ct-go', text: 'открыть ›' })) : null;

  const rows = BASE_ACTIONS.filter((a) => fv === 'all' || a.kind === fv);
  return h('section', { class: 'acts', 'aria-label': 'Действия' },
    h('div', { class: 'acts-head' }, h('h3', { class: 'acts-t', text: 'Действия' }),
      h('div', { class: 'ftabs', role: 'tablist', 'aria-label': 'Вид действий' },
        tabBtn(fk, fv, 'all', 'Все'), tabBtn(fk, fv, 'Standard', 'Стандарт'), tabBtn(fk, fv, 'Reaction', 'Реакция'), tabBtn(fk, fv, 'Movement', 'Движение'))),
    concRow, useBox,
    h('div', { class: 'ba-list' }, rows.map((a) => baseActionRow(c, a))));
}

function openUseDialog(cid) {
  const dlg = h('dialog', { class: 'conddlg usedlg', 'aria-label': 'Использовать силы' });
  const uk = `rr:uf:${S.code}:${cid}`;
  const draw = () => {
    const c = S.characters.get(cid);
    if (!c) { dlg.close(); return; }
    const top = dlg.scrollTop;
    const placed = placedStunts(c);
    const usable = (Array.isArray(c.powers) ? c.powers : []).filter((s) => isUsable(c, s) && !placed.has(s)).sort(byName(c));
    const uv = ['all', 'Standard', 'Reaction'].includes(store.get(uk)) ? store.get(uk) : 'all';
    const shown = usable.filter((s) => uv === 'all' || powerActs(c, s).includes(uv));
    const count = (k) => usable.filter((s) => powerActs(c, s).includes(k)).length;
    const tab = (id, label) => h('button', { class: 'ftab' + (uv === id ? ' on' : ''), type: 'button', role: 'tab', 'data-f': id, 'aria-selected': String(uv === id), text: label, onclick: () => { store.set(uk, id); draw(); } });
    const host = document.querySelector('.char');
    if (host) { const cs = getComputedStyle(host); for (const v of ['--acc', '--acc-d', '--acc-ink', '--acc-text', '--acc-white']) { const x = cs.getPropertyValue(v).trim(); if (x) dlg.style.setProperty(v, x); } }
    dlg.replaceChildren();
    fill(dlg, h('h3', { text: `Использовать силы: ${c.name}` }),
      h('p', { class: 'hint', text: 'Использование силы стандартное действие, если в её описании не сказано иначе (реакция, движение).' }),
      relianceSwitches(c),
      h('div', { class: 'ftabs use-tabs', role: 'tablist', 'aria-label': 'Какие силы показать' },
        tab('all', `Все (${usable.length})`), tab('Standard', `Стандарт (${count('Standard')})`), tab('Reaction', `Реакции (${count('Reaction')})`)),
      shown.length ? h('div', { class: 'pwlist' }, shown.map((s) => powerCard(c, s)))
        : h('p', { class: 'hint', text: usable.length ? 'Под этот фильтр сил нет.' : 'У этого персонажа нет сил с действием: постоянные силы лежат в блоке пассивок («Лист»).' }),
      h('div', { class: 'row' }, h('button', { class: 'ask-go', type: 'button', text: 'Готово', onclick: () => dlg.close() })));
    dlg.scrollTop = top;
  };
  S.useRedraw = draw;
  dlg.addEventListener('click', (e) => { if (e.target.closest && e.target.closest('.pw-roll, .pw-focus')) setTimeout(() => dlg.close(), 0); });
  dlg.addEventListener('close', () => { if (S.useRedraw === draw) S.useRedraw = null; dlg.remove(); });
  draw();
  document.body.append(dlg);
  dlg.showModal();
}

function passivesBlock(c, { traits, tags, traitRow }) {
  const all = Array.isArray(c.powers) ? c.powers : [];
  const placed = placedStunts(c);
  const pass = all.filter((s) => !isUsable(c, s) && !placed.has(s)).sort(byName(c));
  const tk = `rr:ptab:${S.code}:${c.id}`;
  const tabs = [['all', 'Все', pass.length + traits.length + tags.length], ['powers', 'Силы', pass.length], ['traits', 'Черты', traits.length], ['tags', 'Тэги', tags.length]];
  const cur = tabs.some(([id]) => id === store.get(tk)) ? store.get(tk) : 'all';
  const powersList = () => (pass.length ? h('div', { class: 'pwlist' }, pass.map((s) => powerCard(c, s))) : h('p', { class: 'hint', text: 'Постоянных сил нет: все силы персонажа с действием в блоке «Действия».' }));
  const traitsList = () => (traits.length ? h('div', { class: 'tlist' }, traits.map(traitRow)) : h('p', { class: 'hint', text: 'Черт нет.' }));
  const tagsList = () => (tags.length ? h('div', { class: 'tlist' }, tags.map(traitRow)) : h('p', { class: 'hint', text: 'Тэгов нет.' }));
  const sub = (t, n) => h('h4', { class: 'pass-sub', text: `${t} (${n})` });
  const body = cur === 'powers' ? powersList()
    : cur === 'traits' ? traitsList()
      : cur === 'tags' ? tagsList()
        : h('div', { class: 'pass-all' },
          pass.length ? [sub('Силы', pass.length), powersList()] : null,
          traits.length ? [sub('Черты', traits.length), traitsList()] : null,
          tags.length ? [sub('Тэги', tags.length), tagsList()] : null,
          pass.length + traits.length + tags.length ? null : h('p', { class: 'hint', text: 'Пассивок нет: все силы персонажа с действием в блоке «Действия».' }));
  return h('section', { class: 'pass', 'aria-label': 'Пассивки: силы, черты, тэги' },
    h('div', { class: 'acts-head' }, h('h3', { class: 'acts-t', text: 'Пассивки' }),
      h('div', { class: 'ftabs', role: 'tablist', 'aria-label': 'Что показать' },
        tabs.map(([id, label, n]) => h('button', { class: 'ftab' + (cur === id ? ' on' : ''), type: 'button', role: 'tab', 'data-p': id, 'aria-selected': String(cur === id), text: `${label} (${n})`,
          onclick: () => { store.set(tk, id); renderChars(); } })))),
    relianceSwitches(c),
    body);
}

function setMsg(text, kind = '') { els.msg.textContent = text; els.msg.className = 'msg ' + kind; }

async function doImport(url) {
  url = url.trim();
  if (!url) { setMsg('Вставьте ссылку на персонажа.', 'err'); return; }
  els.importBtn.disabled = true;
  setMsg('Загружаю лист из Demiplane…');
  try {
    const { character } = await api('POST', `/api/rooms/${S.code}/import`, { url });
    S.characters.set(character.id, character);
    S.selected = character.id;
    store.set('rr:sel:' + S.code, character.id);
    renderChars();
    els.input.value = '';
    setMsg(character.missingAbilities.length ? `Импортирован: ${character.name}. Проверьте способности.` : `Импортирован: ${character.name}`,
      character.missingAbilities.length ? 'warn' : 'ok');
  } catch (e) { setMsg(e.message, 'err'); }
  finally { els.importBtn.disabled = false; }
}

function refresh(c) {
  if (c.edited && !window.confirm('Ручные правки этого персонажа будут перезаписаны. Продолжить?')) return;
  doImport(c.demiplaneUuid);
}

async function remove(c) {
  if (!window.confirm(`Удалить «${c.name}» из комнаты?`)) return;
  try { await api('DELETE', `/api/rooms/${S.code}/characters/${encodeURIComponent(c.id)}`); }
  catch (e) { toast(e.message); }
}

function openEditor(c, npc = false) {
  npc = npc || !!(c && c.npc);
  const f = {
    name: h('input', { class: 'field', maxlength: '60', required: true, 'aria-label': 'Имя' }),
    realName: h('input', { class: 'field', maxlength: '60', 'aria-label': 'Настоящее имя' }),
    rank: h('input', { class: 'field', type: 'number', min: '0', max: '20', inputmode: 'numeric', 'aria-label': 'Rank' }),
  };
  f.name.value = c ? c.name : '';
  f.realName.value = c ? c.realName || '' : '';
  f.rank.value = c ? c.rank : 1;
  const ab = {};
  for (const a of S.abilities) {
    ab[a] = h('input', { class: 'field', type: 'number', min: '-10', max: '30', inputmode: 'numeric', 'aria-label': cap(a) });
    ab[a].value = c ? c.abilities[a] ?? 0 : 0;
  }
  const err = h('p', { class: 'msg err' });
  const dlg = h('dialog', {});
  const save = h('button', { class: 'primary', type: 'submit', text: 'Сохранить' });
  const form = h('form', { method: 'dialog' },
    h('h3', { text: c ? (npc ? 'Править NPC' : 'Править персонажа') : (npc ? 'Новый NPC' : 'Новый персонаж') }),
    h('label', { class: 'grid2' }, h('span', { text: 'Имя' }), f.name),
    h('div', { class: 'grid2' },
      h('label', {}, 'Настоящее имя', f.realName),
      h('label', {}, 'Rank', f.rank)),
    h('div', { class: 'grid2' }, S.abilities.map((a) => h('label', {}, cap(a), ab[a]))),
    err,
    h('div', { class: 'row' }, save, h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => dlg.close() })));
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    save.disabled = true;
    try {
      const abilities = {};
      for (const a of S.abilities) abilities[a] = Number(ab[a].value || 0);
      const { character } = await api('POST', `/api/rooms/${S.code}/characters`, {
        id: c ? c.id : undefined, name: f.name.value, realName: f.realName.value, rank: Number(f.rank.value || 0), abilities, ...(npc && !c ? { npc: true } : {}),
      });
      S.characters.set(character.id, character);
      if (!npc || c) { S.selected = character.id; store.set('rr:sel:' + S.code, character.id); }
      renderChars();
      dlg.close();
    } catch (ex) { err.textContent = ex.message; save.disabled = false; }
  });
  dlg.append(form);
  dlg.addEventListener('close', () => dlg.remove());
  document.body.append(dlg);
  dlg.showModal();
  f.name.focus();
}

const rollLocks = new Set();
const lastPress = new Map();
function tooSoon(lk) {
  const ev = typeof window !== 'undefined' ? window.event : null;
  const ts = ev && Number.isFinite(ev.timeStamp) ? ev.timeStamp : performance.now();
  const prev = lastPress.get(lk);
  if (prev !== undefined && ts - prev < 1000 && ts - prev > -1000) return true;
  lastPress.set(lk, ts);
  return false;
}
const newNonce = () => { const a = new Uint8Array(12); crypto.getRandomValues(a); return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join(''); };
async function doRoll(characterId, ability, power, extra = {}) {
  const lk = ['r', characterId, ability, power || '', extra.initiative ? 'i' : '', extra.followOf || '', extra.attack === undefined ? '' : String(extra.attack)].join('|');
  if (rollLocks.has(lk) || tooSoon(lk)) return;
  rollLocks.add(lk);
  const ctl = { ok: false };
  try { return await doRollOnce(characterId, ability, power, { ...extra, _ctl: ctl }); } finally { setTimeout(() => rollLocks.delete(lk), ctl.ok ? 400 : 0); }
}
const neverDamages = (c, slug) => { const i = c && slug ? powerLookup(c, slug).info : null; const r = i && i.fx && i.fx.roll; return !!(i && i.attack && r && r.s === 0); };
async function doRollOnce(characterId, ability, power, extra = {}) {
  if (power && extra.attack === undefined && extra.initiative !== true && ATTACKERS.includes(ability) && neverDamages(S.characters.get(characterId), power)) extra = { ...extra, attack: true };
  const initiative = extra.initiative === true;
  let attacking = false, dr = getAtk().dr, sit = [];
  if (!initiative && ATTACKERS.includes(ability) && extra.attack === true) attacking = true;
  const c0 = S.characters.get(characterId);
  const needAtk = !initiative && ATTACKERS.includes(ability) && extra.attack === undefined;
  const sits = !initiative ? sitsFor(c0, ability) : [];
  const aimable = !!(c0 && c0.npc && isGmView() && !initiative && ATTACKERS.includes(ability) && (needAtk || attacking) && partyNow().some((p) => !p.npc));
  const foes = c0 && !c0.npc && !initiative && ATTACKERS.includes(ability) && (needAtk || attacking) && S.combat && Array.isArray(S.combat.items)
    ? S.combat.items.filter((it) => !it.hero && it.sheet) : [];
  const friendly = c0 && !c0.npc && !initiative && ATTACKERS.includes(ability) && (needAtk || attacking) ? partyNow().filter((p) => !p.npc && p.id !== c0.id).map((p) => ({ id: p.id, name: p.name })) : [];
  let target = '', foe = '', foesAll = [], aimsAll = [], ffTarget = '';
  if (needAtk || sits.length || aimable || foes.length) {
    const pfx = power && c0 ? (powerLookup(c0, power).info || {}).fx || {} : {};
    const splitN = pfx.split || 1;
    let areaRes = null;
    if (pfx.aoe && pfx.area && c0 && (foes.length || aimable)) { try { areaRes = await api('POST', `/api/rooms/${S.code}/area`, { characterId: c0.id, power }); } catch { areaRes = null; } }
    const pick = c0 ? await askRoll(c0, ability, power, { needAtk, sits, aimable, foes, friendly, preFoe: foePickNow(), split: splitN, aoe: !!pfx.aoe, area: areaRes, areaPower: pfx }) : { attack: false, sit: [] };
    if (!pick) return;
    sit = pick.sit || [];
    if (needAtk) { attacking = pick.attack; if (pick.attack) dr = pick.dr; }
    if (aimable && pick.attack && Array.isArray(pick.aims) && pick.aims.length > 1) aimsAll = pick.aims;
    else if (aimable && pick.attack && pick.target) target = pick.target;
    if (pick.attack && pick.friendly && pick.target) ffTarget = pick.target;
    if (foes.length && pick.attack && pick.foe && !ffTarget) foe = pick.foe;
    if (foes.length && pick.attack && Array.isArray(pick.foes) && pick.foes.length > 1) { foe = pick.foes[0]; foesAll = pick.foes; }
  }
  const npcx = target || aimsAll.length ? {} : npcRoll(characterId);
  if (npcx === null) return;
  const modifier = S.extraMod;
  S.extraMod = 0;
  const et = getEt(characterId);
  const spent = { e: et.e, t: et.t };
  if (spent.e || spent.t) { setEt(characterId, { e: 0, t: 0 }); renderChars(); }
  try {
    const out = await api('POST', `/api/rooms/${S.code}/roll`, {
      nonce: newNonce(), characterId, ability, modifier, edge: spent.e, trouble: spent.t + (extra.addTrouble === 1 ? 1 : 0), player: $('#player').value, ...npcx,
      ...(power ? { power } : {}),
      ...(extra.tagCheck ? { check: 'tag:' + extra.tagCheck } : {}),
      ...(extra.pay ? { pay: true } : {}),
      ...(extra.forceReaction ? { forceReaction: true } : {}),
      ...(extra.followOf ? { followOf: extra.followOf } : {}),
      ...(extra.drop ? { drop: extra.drop } : {}),
      ...(initiative ? { initiative: true } : {}),
      ...(sit.length && !initiative ? { sit } : {}),
      ...(extra.spend ? { spend: extra.spend } : {}),
      ...(attacking ? { attack: true, dr: dr === '' ? 0 : Number(dr) } : {}),
      ...(target ? { target } : {}),
      ...(ffTarget ? { target: ffTarget, friendly: true } : {}),
      ...(foe ? { foe } : {}),
      ...(foesAll.length > 1 ? { foes: foesAll } : {}),
      ...(aimsAll.length > 1 ? { aims: aimsAll } : {}),
    });
    const entry = out.entry;
    for (const ch of out.characters || []) S.characters.set(ch.id, ch);
    if (extra.pay && out.messages && out.messages.length) toast(out.messages.join(' '));
    if (extra._ctl) extra._ctl.ok = true;
    addRoll(entry, true);
    if (initiative) { if (!(S.characters.get(characterId) || {}).npc) store.set('rr:tab', 'combat'); renderChars(); }
    else if (out.characters && out.characters.length) renderChars();
  } catch (e) {
    S.extraMod = modifier;
    if (spent.e || spent.t) setEt(characterId, spent);
    renderChars();
    if (e.data && Array.isArray(e.data.needDrop) && !extra.drop && power) {
      const c = S.characters.get(characterId);
      const pick = await askDrop(e.data.needDrop, c ? powerLabel(c, e.data.forPower || power) : String(power));
      if (pick) return doRollOnce(characterId, ability, power, { ...extra, drop: pick });
      return;
    }
    toast(e.message);
  }
}

async function doCustom(characterId) {
  const lk = 'c|' + (characterId || '');
  if (rollLocks.has(lk) || tooSoon(lk)) return;
  rollLocks.add(lk);
  const ctl = { ok: false };
  try { return await doCustomOnce(characterId, ctl); } finally { setTimeout(() => rollLocks.delete(lk), ctl.ok ? 400 : 0); }
}
async function doCustomOnce(characterId, ctl) {
  const npcx = characterId ? npcRoll(characterId) : {};
  if (npcx === null) return;
  const et = characterId ? getEt(characterId) : { e: 0, t: 0 };
  const spent = { e: et.e, t: et.t };
  if (characterId && (spent.e || spent.t)) { setEt(characterId, { e: 0, t: 0 }); renderChars(); }
  try {
    const { entry } = await api('POST', `/api/rooms/${S.code}/roll`, {
      nonce: newNonce(), custom: true, ...(characterId ? { characterId } : {}), edge: spent.e, trouble: spent.t, player: $('#player').value, ...npcx,
    });
    if (ctl) ctl.ok = true;
    addRoll(entry, true);
  } catch (e) {
    if (characterId && (spent.e || spent.t)) { setEt(characterId, spent); renderChars(); }
    toast(e.message);
  }
}

const faceOf = (d) => (d.fantastic ? 'M' : String(d.value));
const dieFace = (d) => (d.fantastic ? h('img', { class: 'die-logo', src: '/marvel-logo.png', alt: 'M', width: '32', height: '14', draggable: 'false' }) : String(d.value));
const roundedRect = (g, x, y, w, h, r) => { r = Math.min(r, w / 2, h / 2); g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); };
const marvelTex = new Image(), marvelLogo = new Image();
marvelTex.src = '/marvel-die-tex.png'; marvelLogo.src = '/marvel-logo.png';
const loaded = (img) => img.complete && img.naturalWidth > 0;

const sameFace = (a, b) => a.value === b.value && !!a.fantastic === !!b.fantastic;

function dieChange(mine, die) {
  if (!mine.length) return null;
  const first = mine[0], last = mine[mine.length - 1];
  const story = mine.map((c) => {
    const kind = c.kind === 'edge' ? 'Edge' : 'Trouble';
    if (!c.rolled) return `${kind}: было ${faceOf(c.from)}, стало ${faceOf(c.to)}`;
    const verdict = c.kept === 'new' ? `взяли ${faceOf(c.to)}` : `оставили ${faceOf(c.from)}`;
    return `${kind}: было ${faceOf(c.from)}, перебросок ${faceOf(c.rolled)}, ${verdict} (${c.kind === 'edge' ? 'лучшее' : 'худшее'})`;
  }).join('. ');
  if (!sameFace(first.from, die)) return { cls: 'changed', badge: faceOf(first.from), story };
  return { cls: 'refused', badge: faceOf(last.rolled || last.from), story };
}

function footNote(entry) {
  const { edge = 0, trouble = 0, net = { kind: null, count: 0 } } = entry;
  const changes = entry.changes || [];
  if (!edge && !trouble) return '';
  if (!net.kind) return `Edge ${edge} · Trouble ${trouble}: гасят друг друга`;
  const mix = edge && trouble ? ` (Edge ${edge}, Trouble ${trouble})` : '';
  if (entry.edgeLeft > 0 && entry.canEdit === false) return `Edge ×${net.count}${mix}: кубики выбирает тот, кто бросал`;
  if (entry.edgeLeft > 0) return `Edge ×${net.count}${mix}: нажмите на кубик, чтобы перебросить (осталось ${entry.edgeLeft})`;
  if (net.kind === 'trouble' && entry.troubleIgnored) return `Trouble ×${net.count}${mix}: на 6 M 6 не действует`;
  if (!changes.length) return `Edge ×${net.count}${mix}: оставили как есть`;
  const rerolledDice = [...new Set(changes.map((c) => c.index))];
  const differing = rerolledDice.filter((i) => !sameFace(changes.find((c) => c.index === i).from, entry.dice[i])).length;
  const rule = net.kind === 'trouble' ? 'остаётся худшее' : 'остаётся лучшее';
  return `${net.kind === 'trouble' ? 'Trouble' : 'Edge'} ×${net.count}${mix}: перебросили ${changes.length}, изменилось ${differing} (${rule})`;
}

const EDGE_BUSY = new Set();
const EDGE_FLYING = new Set();
async function sendEdge(entry, payload) {
  if (EDGE_BUSY.has(entry.id) || EDGE_FLYING.has(entry.id)) return;
  EDGE_BUSY.add(entry.id);
  if (!payload || payload.skip !== true) EDGE_FLY.add(entry.id);
  try {
    const { entry: updated } = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/edge`, payload);
    S.sel = null;
    updateRoll(updated);
  } catch (e) {
    EDGE_FLY.delete(entry.id);
    toast(e.message);
    redraw(entry.id);
  } finally {
    EDGE_BUSY.delete(entry.id);
  }
}

function toggleDie(entry, i) {
  return sendEdge(entry, { indices: [i] });
}

function damageBlock(entry) {
  const o = entry.outcome;
  if (!entry.attack || !o) return null;
  if (o.pending) return h('div', { class: 'rc-dmg pending' }, h('span', { class: 'rc-dmg-verdict', text: 'Урон посчитается после Edge' }));
  const faceTxt = o.fantastic ? 'M(6)' : String(o.face);
  const multTxt = o.reduction ? `(${o.mult} − ${o.reduction})` : String(o.mult);
  const term = Number.isFinite(o.abilityTerm) ? o.abilityTerm : o.abilityValue;
  const factor = Number.isFinite(o.factor) ? o.factor : (o.fantastic ? 2 : 1);
  const formula = factor === 0
    ? 'По тексту книги эта сила урона не наносит: её результат это состояние на цели (кнопки ниже). Бросок Result всё равно сверяется с Defense.'
    : o.blocked
    ? `${faceTxt} × ${multTxt}: множитель после DR меньше 1, урона нет (способность тоже не прибавляется) = 0`
    : `${faceTxt} × ${multTxt} ${term < 0 ? '−' : '+'} ${Math.abs(term)} = ${o.base}`
      + (o.fantastic ? ` · Fantastic: ×${factor} = ${o.damage}` : factor !== 1 ? ` · успех этой силы: ×${factor} = ${o.damage} (вниз)` : '');
  const verdict = factor === 0 ? 'Урона нет: эта сила действует состоянием' : o.fantastic ? (factor === 2 ? 'Fantastic: урон удвоен' : `Fantastic: урон ×${factor}`) : factor !== 1 ? `Успех: урон ×${factor}` : '';
  if (Array.isArray(entry.strikes) && entry.strikes.length > 1) return strikesBlock(entry, o);
  if (Array.isArray(entry.aims) && entry.aims.length > 1) return aimsBlock(entry, o);
  return h('div', { class: 'rc-dmg' + (o.fantastic ? ' fant' : '') },
    h('div', { class: 'rc-dmg-top' },
      h('span', { class: 'rc-dmg-verdict', text: verdict }),
      h('span', { class: 'rc-dmg-res' },
        h('span', { class: 'rc-dmg-label', text: 'Damage' }),
        h('span', { class: 'rc-dmg-val', text: String(o.damage) }))),
    h('div', { class: 'rc-dmg-formula', text: formula }),
    drForm(entry, o),
    afterBar(entry, 0, entry.aim ? (entry.aim.dealt || 0) : o.damage, !!(entry.aimDr || entry.aim)));
}

async function sendApply(entry, body) {
  try {
    const { entry: updated } = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/apply`, body);
    updateRoll(updated);
  } catch (e) { toast(e.message); redraw(entry.id); }
}
function afterBar(entry, i, dmg, canDmg) {
  const gm = isGmView();
  const mineAtk = !!(entry.characterId && Array.isArray(S.mine) && S.mine.includes(entry.characterId));
  const fant = (entry.dice || []).some((d) => d.fantastic);
  const done = new Set(Array.isArray(entry.applied) ? entry.applied : []);
  const btns = [];
  const mk = (cls, text, title, key, body) => btns.push(h('button', { class: 'rc-act rc-apply ' + cls, type: 'button', text: done.has(key) ? '✓ ' + text : text, title, disabled: done.has(key), onclick: () => sendApply(entry, body) }));
  if (gm && canDmg && dmg > 0) mk('rc-ap-dmg', `Нанести ${dmg} урона`, 'Вычесть урон из Health или Focus цели и записать в чат', `${i}:dmg`, { what: 'dmg', i });
  (Array.isArray(entry.on) ? entry.on : []).forEach((e, k) => {
    if (e.w === 'fant' && !fant) return;
    if (e.w === 'succ' && fant) return;
    if (e.to === 'target' && !gm) return;
    if (e.to === 'self' && !(gm || mineAtk)) return;
    const cname = e.cond ? ((condDefs()[e.cond] || {}).ru || e.cond) : '';
    const text = e.cond
      ? `${e.to === 'self' ? 'На себя' : 'На цель'}: ${cname}${e.l ? ' (' + e.l + ')' : ''}`
      : `Вернуть себе ${Math.floor(dmg * (e.drain === 'half' ? 0.5 : 1))} ${e.stat === 'focus' ? 'Focus' : 'Health'} (${e.drain === 'half' ? 'половина' : 'весь'} урон)`;
    if (!e.cond && !(dmg > 0)) return;
    mk('rc-ap-on', text, e.w === 'fant' ? 'Даёт Fantastic' : 'Даёт успех', `${i}:on${k}`, { what: 'on', i, k });
  });
  return btns.length ? h('div', { class: 'rc-after' }, btns) : null;
}
function strikesBlock(entry, o) {
  const gm = isGmView();
  const factor = Number.isFinite(o.factor) ? o.factor : (o.fantastic ? 2 : 1);
  const verdict = factor === 0 ? 'Урона нет: эта сила действует состоянием' : o.fantastic ? (factor === 2 ? 'Fantastic: урон удвоен' : `Fantastic: урон ×${factor}`) : factor !== 1 ? `Успех: урон ×${factor}` : '';
  const faceTxt = o.fantastic ? 'M(6)' : String(o.face);
  const term = Number.isFinite(o.abilityTerm) ? o.abilityTerm : o.abilityValue;
  const rows = entry.strikes.map((st, i) => {
    const multTxt = gm && st.reduction ? `(${o.mult} − ${st.reduction})` : null;
    const formula = gm
      ? (st.blocked ? `${faceTxt} × ${multTxt || o.mult}: после DR множитель меньше 1, урона нет`
        : `${faceTxt} × ${multTxt || o.mult} ${term < 0 ? '−' : '+'} ${Math.abs(term)} = ${st.base}${factor !== 1 ? ` · ×${factor} = ${st.damage}` : ''}`)
      : '';
    const dr = gm && !entry.attack.igDR ? (() => {
      const inp = h('input', { class: 'field sm rc-dr-in', type: 'text', inputmode: 'numeric', maxlength: '2', autocomplete: 'off', 'aria-label': `Damage Reduction: ${st.name}` });
      inp.value = String(st.reduction || 0);
      const go = () => sendStrikeDr(entry, i, inp.value);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      return h('span', { class: 'rc-st-dr' }, h('span', { text: 'DR' }), inp, h('button', { class: 'rc-act rc-dr-go', type: 'button', text: '↻', title: 'Пересчитать урон этой цели', onclick: go }));
    })() : null;
    return h('div', { class: 'rc-st' + (st.hit === false ? ' miss' : '') },
      h('div', { class: 'rc-st-top' },
        h('b', { class: 'rc-st-name', text: `→ ${st.name}` }),
        gm && Number.isFinite(st.def) ? h('span', { class: 'rc-st-def', text: `Defense ${st.def}: ${st.hit ? 'попадает' : 'мимо'}` }) : null,
        h('span', { class: 'rc-st-dmg' }, h('span', { class: 'rc-dmg-label', text: 'Damage' }), h('span', { class: 'rc-dmg-val', text: String(st.damage) }))),
      formula ? h('div', { class: 'rc-dmg-formula', text: formula }) : null, dr, afterBar(entry, i, st.damage, true));
  });
  return h('div', { class: 'rc-dmg rc-strikes' + (o.fantastic ? ' fant' : '') },
    verdict ? h('div', { class: 'rc-dmg-verdict', text: verdict }) : null,
    h('div', { class: 'rc-dmg-formula', text: `Один бросок на ${entry.strikes.length} цели: Result ${entry.total} сверяется с Defense каждой, урон у каждой свой` }),
    rows,
    entry.aimDr && !gm ? h('small', { class: 'rc-dr-note', text: 'Damage Reduction целей учтён по их листам; урон указан уже после него. Попал ли удар по каждой цели, решает нарратор.' }) : null);
}
function aimsBlock(entry, o) {
  const gm = isGmView();
  const factor = Number.isFinite(o.factor) ? o.factor : (o.fantastic ? 2 : 1);
  const verdict = factor === 0 ? 'Урона нет: эта сила действует состоянием' : o.fantastic ? (factor === 2 ? 'Fantastic: урон удвоен' : `Fantastic: урон ×${factor}`) : factor !== 1 ? `Успех: урон ×${factor}` : '';
  const faceTxt = o.fantastic ? 'M(6)' : String(o.face);
  const term = Number.isFinite(o.abilityTerm) ? o.abilityTerm : o.abilityValue;
  const flip = async (a, v) => { try { const out = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/aim`, { id: a.id, hit: v }); if (out.entry) updateRoll(out.entry); } catch (e) { toast(e.message); } };
  const rows = entry.aims.map((a, i) => {
    const hit = a.hit === true;
    const multTxt = gm && a.reduction ? `(${o.mult} − ${a.reduction})` : null;
    const formula = gm
      ? (a.blocked ? `${faceTxt} × ${multTxt || o.mult}: после DR множитель меньше 1, урона нет`
        : `${faceTxt} × ${multTxt || o.mult} ${term < 0 ? '−' : '+'} ${Math.abs(term)} = ${a.base}${factor !== 1 ? ` · ×${factor} = ${a.damage}` : ''}`)
      : '';
    const dr = gm && !entry.attack.igDR ? (() => {
      const inp = h('input', { class: 'field sm rc-dr-in', type: 'text', inputmode: 'numeric', maxlength: '2', autocomplete: 'off', 'aria-label': `Damage Reduction: ${a.name}` });
      inp.value = String(a.reduction || 0);
      const go = () => sendStrikeDr(entry, i, inp.value);
      inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
      return h('span', { class: 'rc-st-dr' }, h('span', { text: 'DR' }), inp, h('button', { class: 'rc-act rc-dr-go', type: 'button', text: '↻', title: 'Пересчитать урон этому герою', onclick: go }));
    })() : null;
    return h('div', { class: 'rc-st' + (hit ? '' : ' miss') },
      h('div', { class: 'rc-st-top' },
        h('b', { class: 'rc-st-name', text: `→ ${a.name}` }),
        h('span', { class: 'rc-st-def', text: `${gm ? `${cap(a.vs)} defense ${a.def}: ` : ''}${hit ? 'попал' : 'промах'}${gm && typeof a.manual === 'boolean' ? ' (вручную)' : ''}` }),
        h('span', { class: 'rc-st-dmg' }, h('span', { class: 'rc-dmg-label', text: 'Damage' }), h('span', { class: 'rc-dmg-val', text: String(a.dealt || 0) }))),
      formula ? h('div', { class: 'rc-dmg-formula', text: formula }) : null,
      gm ? h('div', { class: 'aimbar ' + (hit ? 'hit' : 'miss') },
        h('button', { class: 'ghost aim-flip', type: 'button', text: hit ? 'Это промах' : 'Это попадание', title: 'Решение нарратора главнее расчёта', onclick: () => flip(a, !hit) }),
        typeof a.manual === 'boolean' ? h('button', { class: 'ghost aim-calc', type: 'button', text: 'Вернуть расчёт', onclick: () => flip(a, null) }) : null) : null,
      dr, afterBar(entry, i, a.dealt || 0, true));
  });
  return h('div', { class: 'rc-dmg rc-strikes' + (o.fantastic ? ' fant' : '') },
    verdict ? h('div', { class: 'rc-dmg-verdict', text: verdict }) : null,
    h('div', { class: 'rc-dmg-formula', text: `Один бросок на ${entry.aims.length} героев: Result ${gm || !entry.vis ? entry.total : '?'} сверяется с Defense каждого, у каждого своё попадание и свой урон` }),
    rows);
}
async function sendStrikeDr(entry, i, text) {
  const n = parseInt0(text);
  if (n === null || n < 0 || n > 50) return toast('Damage Reduction: целое число от 0 до 50');
  try {
    const { entry: updated } = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/dr`, { dr: n, i });
    updateRoll(updated);
  } catch (e) { toast(e.message); redraw(entry.id); }
}

async function sendDr(entry, text) {
  const n = parseInt0(text);
  if (n === null || n < 0 || n > 50) return toast('Damage Reduction: целое число от 0 до 50');
  try {
    const { entry: updated } = await api('POST', `/api/rooms/${S.code}/roll/${entry.id}/dr`, { dr: n });
    updateRoll(updated);
  } catch (e) { toast(e.message); redraw(entry.id); }
}
function drForm(entry, o) {
  if (entry.initiative || entry.attack.igDR || !(isGmView() || S.characters.get(entry.characterId))) return null;
  if ((entry.aimDr || entry.aim) && !isGmView()) return h('div', { class: 'rc-dr' }, h('small', { class: 'rc-dr-note', text: `Damage Reduction цели учтён по её листу (${(entry.aimDr || entry.aim).pool === 'focus' ? 'Focus' : 'Health'}); урон указан уже после него` }));
  const inp = h('input', { class: 'field sm rc-dr-in', type: 'text', inputmode: 'numeric', maxlength: '2', autocomplete: 'off', 'aria-label': 'Damage Reduction цели' });
  inp.value = String(o.reduction || 0);
  const go = () => sendDr(entry, inp.value);
  inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
  return h('div', { class: 'rc-dr' },
    h('label', {}, h('span', { text: 'DR цели' }), inp),
    h('button', { class: 'rc-act rc-dr-go', type: 'button', text: 'Пересчитать урон', title: 'Кубики остаются, урон считается заново с этим Damage Reduction', onclick: go }),
    entry.drLate ? h('small', { class: 'rc-dr-note', text: 'DR указан после броска' }) : null);
}

function noteCard(entry, mode) {
  const ch = S.characters.get(entry.characterId);
  return h('div', { class: 'rollwrap note' + (mode === 'new' ? ' fresh' : '') },
    h('div', { class: 'meta top' }, rollIcon(entry, ch), entry.characterName ? h('b', { class: 'rc-who', text: entry.characterName }) : null, h('time', { text: fmtTime(entry.t) })),
    h('div', { class: 'rollcard notecard' }, h('p', { class: 'note-t', text: entry.note })));
}

function rollCard(entry, mode) {
  if (entry.note) return noteCard(entry, mode);
  if (entry.chat) return chatCard(entry, mode);
  if (entry.stub) return stubCard(entry, mode);
  const changes = entry.changes || [];
  const pending = entry.edgeLeft > 0;
  const mayPick = pending && entry.canEdit !== false;
  const picked = pending && S.sel && S.sel.id === entry.id ? S.sel.picked : new Set();

  const dice = entry.dice.map((d, i) => {
    const change = dieChange(changes.filter((c) => c.index === i), d);
    const cls = 'die' + (d.marvel ? ' marvel' : '') + (d.fantastic ? ' fantastic' : '') + (mayPick ? ' pick' : '')
      + (picked.has(i) ? ' sel' : '') + (change ? ' ' + change.cls : '');
    const title = [d.fantastic ? 'Fantastic: M считается за 6' : '', change ? change.story : ''].filter(Boolean).join('. ');
    const attrs = { class: cls, ...(title ? { title } : {}), ...(change ? { 'data-was': change.badge } : {}) };
    if (mayPick) {
      return h('button', { ...attrs, type: 'button', 'aria-pressed': String(picked.has(i)),
        'aria-label': `Перебросить кубик ${faceOf(d)}`, onclick: () => toggleDie(entry, i) }, dieFace(d));
    }
    return h('span', attrs, dieFace(d));
  });

  const note = footNote(entry) || (pending && !mayPick ? 'Edge: кубики выбирает тот, кто бросал' : '');
  const foot = note || pending
    ? h('div', { class: 'rc-foot' },
      h('span', { class: 'rc-note', text: note }),
      mayPick ? h('button', { class: 'rc-act', type: 'button', text: changes.length ? 'Готово' : 'Оставить как есть', onclick: () => sendEdge(entry, { skip: true }) }) : null)
    : null;

  const fxLines = [];
  for (const n of Array.isArray(entry.fx) ? entry.fx : []) fxLines.push(h('div', { class: 'rc-fx ' + n.k, text: n.k === 'note' ? n.text : `${n.k === 'edge' ? 'Edge' : 'Trouble'} ×${n.n}. Почему: ${n.text}` }));
  if (entry.forcedM) fxLines.push(h('div', { class: 'rc-fx note', text: 'Marvel die выставлен в M автоматически' }));
  if (entry.karmaTrouble) fxLines.push(h('div', { class: 'rc-fx trouble', text: `Karma-Trouble от ${entry.karmaTrouble}${entry.karmaTroubleIgnored ? ': на 6 M 6 не действует' : ''}` }));
  for (const w of Array.isArray(entry.warn) ? entry.warn : []) fxLines.push(h('div', { class: 'rc-fx warn', text: w }));
  if (entry.check) {
    const k = entry.check;
    fxLines.push(h('div', { class: 'rc-fx ' + (k.success ? 'edge' : 'trouble'), text: `${k.label}: ${k.success ? (k.yes || 'успех') : (k.no || 'провал')}${k.fantastic ? ' (Fantastic)' : ''}${Number.isInteger(k.recovered) && k.success ? `, восстановлено ${k.recovered} ${k.stat === 'health' ? 'Health' : 'Focus'}` : ''}` }));
  }
  const body = h('div', { class: 'rc-body' },
    dice,
    entry.custom ? null : h('span', { class: 'rc-mod', text: sign(entry.abilityMod) }),
    entry.extraMod ? h('span', { class: 'rc-mod extra', title: 'Разовый бонус', text: sign(entry.extraMod) }) : null,
    h('div', { class: 'rc-result' },
      h('span', { class: 'rc-result-label', text: 'Result' }),
      h('span', { class: 'rc-result-val', text: String(entry.total) })));

  const fantastic = entry.dice.some((d) => d.fantastic);
  const ch = S.characters.get(entry.characterId);
  const power = entry.power && typeof entry.power.name === 'string' ? entry.power : null;
  const kind = entry.custom ? 'Custom' : entry.initiative ? 'Initiative' : entry.check ? 'Check' : entry.attack ? 'Attack' : power ? 'Power' : 'Ability';
  const ultimate = rollLevel(entry) === 2;
  const kindText = kind + (power && entry.ability ? ' · ' + cap(entry.ability) : '') + (ultimate ? ' · Ultimate Fantastic!' : fantastic ? ' · Fantastic!' : '');
  const title = entry.custom ? (entry.label || 'Custom roll') : entry.initiative ? 'Initiative' : power ? power.name : entry.ability;
  if (isGmView() && entry.attack && !entry.custom && !entry.initiative && !entry.aim && !(Array.isArray(entry.aims) && entry.aims.length) && !(Array.isArray(entry.strikes) && entry.strikes.length > 1) && ATTACKERS.includes(entry.ability)) {
    const pinfo = power && ch ? powerLookup(ch, power.slug).info : null;
    const vs = entry.aimDr && entry.aimDr.vs ? entry.aimDr.vs : pinfo && ['melee', 'agility', 'resilience', 'vigilance', 'ego', 'logic'].includes(pinfo.vs) ? pinfo.vs : entry.ability;
    const def = entry.aimDr && Number.isFinite(entry.aimDr.def) ? entry.aimDr.def : null;
    const lands = def !== null && Number.isFinite(entry.total) ? (entry.total >= def || rollLevel(entry) === 2 ? 'попадает' : 'мимо') : '';
    fxLines.push(h('div', { class: 'rc-fx note rc-vs', text: `Нарратору: ${cap(entry.ability)}-атака сверяется с ${cap(vs)} defense цели${vs !== entry.ability ? ' (так написано у силы)' : ''}${def !== null ? `${entry.at ? ' (' + entry.at + ')' : ''}: Defense ${def}, Result ${entry.total}${lands ? ' → ' + lands : ''}` : ''}.` }));
  }
  if (entry.friendly && entry.aim) fxLines.push(h('div', { class: 'rc-fx note rc-ff', text: `Friendly fire по ${entry.at || 'герою'}: Result ${entry.total} против ${cap(entry.aim.vs)} defense ${entry.aim.def}: ${entry.aim.hit ? (entry.aim.dealt > 0 ? `попал, урон ${entry.aim.dealt} (после Damage Reduction цели)` : 'попал, но урон поглощён Damage Reduction') : 'мимо'}. Урон на лист героя записывает нарратор.` }));
  if (entry.paid && entry.paid.focus > 0) fxLines.push(h('div', { class: 'rc-fx note', text: `Потрачено Focus: ${entry.paid.focus}${entry.paid.extra ? ` (из них ${entry.paid.extra} за Exhausted)` : ''}` }));
  if (entry.follow) fxLines.push(h('div', { class: 'rc-fx stunt', text: `Атака станта ${entry.follow.name}: Focus не тратился` }));
  const who = entry.characterName || entry.player || '';
  const wrap = h('div', { class: 'rollwrap' + (mode === 'new' ? ' fresh' : mode === 'updated' ? ' updated' : ''), ...(entry.characterId ? { 'data-cid': entry.characterId } : {}) },
    h('div', { class: 'meta top' },
      rollIcon(entry, ch),
      h('b', { class: 'rc-who', text: who }),
      entry.byGm ? h('span', { class: 'gmtag', text: 'нарратор' }) : null,
      h('time', { text: fmtTime(entry.t) })),
    h('div', { class: 'rollcard' + (ultimate ? ' ultimate' : '') + (mayPick ? ' edge-wait' : '') },
      ultimate ? h('div', { class: 'rc-ultimate', role: 'note', text: '★ ULTIMATE FANTASTIC · 6 M 6 ★' }) : null,
      gmBar(entry),
      aimBar(entry),
      entry.revealed ? h('div', { class: 'vbadge revealed', text: 'нарратор раскрыл этот бросок' }) : null,
      h('div', { class: 'rc-kind' + (fantastic ? ' fant' : ''), text: kindText }),
      power && ch && !entry.custom && !entry.initiative && own(ch.powerAlias, power.slug) ? nameBlock('rc-name', ch, power.slug) : h('div', { class: 'rc-name', text: title }),
      entry.at ? h('div', { class: 'rc-at', text: `→ ${entry.at}` }) : null,
      body, fxLines.length ? h('div', { class: 'rc-fxs' }, fxLines) : null, damageBlock(entry), holdBar(entry), foot, stuntStrip(entry), karmaButtons(entry), reactOffers(entry)));
  paintFrame(wrap);
  return wrap;
}
function paintFrame(wrap) {
  const id = wrap.dataset.cid;
  const c = id ? (S.characters.get(id) || S.party.find((p) => p.id === id)) : null;
  const entry = id && S.entries ? [...S.entries.values()].find((e) => e.characterId === id && e.avatarV) : null;
  if (!c) { wrap.classList.remove('framed'); wrap.style.removeProperty('--frame'); return; }
  const th = themeOf({ id: c.id, avatarV: c.avatarV || (entry && entry.avatarV) || '', avatarV0: c.avatarV0, theme: c.theme }).th;
  const main = (c.theme || c.avatarV || (entry && entry.avatarV)) && th && /^#[0-9a-f]{6}$/i.test(th.main) ? th.main : null;
  if (!main) return;
  wrap.classList.add('framed');
  wrap.style.setProperty('--frame', main);
}

function rollIcon(entry, ch) {
  if (!entry.characterId) return null;
  const known = ch || S.party.find((p) => p.id === entry.characterId) || S.characters.get(entry.characterId) || null;
  const face = { id: entry.characterId, name: entry.characterName || (known && known.name) || '?', avatarV: known ? (known.avatarV || '') : (entry.avatarV || ''), fr: known && known.fr };
  const w = avatarFor(face, 'tiny');
  w.dataset.face = face.id; w.dataset.sig = faceSig(face);
  return w;
}
const faceSig = (f) => `${f.avatarV || ''}|${f.fr ? JSON.stringify(f.fr) : ''}`;
function refreshRollIcons() {
  for (const w of document.querySelectorAll('.av-wrap[data-face]')) {
    const k = S.party.find((p) => p.id === w.dataset.face) || S.characters.get(w.dataset.face);
    if (!k) continue;
    const face = { id: k.id, name: k.name || '?', avatarV: k.avatarV || '', fr: k.fr };
    if (faceSig(face) === w.dataset.sig) continue;
    const nw = avatarFor(face, 'tiny'); nw.dataset.face = face.id; nw.dataset.sig = faceSig(face);
    w.replaceWith(nw);
  }
}
function iniBars(it, gm) {
  if (it.hero || (!it.hp && !it.fp)) return null;
  const one = (kind, v, label, open) => {
    if (!v) return null;
    const pct = v.m > 0 ? Math.max(0, Math.min(100, Math.round((v.c / v.m) * 100))) : 0;
    const fillEl = h('span', { class: 'ini-barfill' });
    fillEl.style.setProperty('width', pct + '%');
    return h('span', { class: `ini-bar ${kind}${gm && !open ? ' secret' : ''}`, title: `${label} ${v.c} / ${v.m}${gm ? (open ? ': игроки это видят' : ': игроки этого не видят') : ''}` },
      h('span', { class: 'ini-barlab', text: kind === 'hp' ? 'HP' : 'F' }), h('span', { class: 'ini-bartrack' }, fillEl), h('span', { class: 'ini-barnum', text: `${v.c}/${v.m}` }));
  };
  return h('span', { class: 'ini-bars' }, one('hp', it.hp, 'Health', it.showHp), one('fp', it.fp, 'Focus', it.showFocus));
}
function iniIcon(it) {
  const k = it.iconId ? (S.party.find((p) => p.id === it.iconId) || S.characters.get(it.iconId)) : null;
  return avatarFor({ id: it.iconId || it.id, name: it.name, avatarV: it.iconId ? (k ? k.avatarV || '' : it.avatarV) : '', fr: k ? k.fr : it.fr }, 'tiny');
}

function redraw(id, mode = null) {
  const old = S.cards.get(id);
  const entry = S.entries.get(id);
  if (!old || !entry) return;
  const next = rollCard(entry, mode);
  old.replaceWith(next);
  S.cards.set(id, next);
}

function addRoll(entry, fresh) {
  if (S.logIds.has(entry.id)) return;
  S.logIds.add(entry.id);
  const empty = $('.empty', els.log);
  if (empty) empty.remove();
  const card = rollCard(entry, fresh ? 'new' : null);
  S.entries.set(entry.id, entry);
  S.cards.set(entry.id, card);
  const flight = fresh && (MY_ROLLS.has(entry.id) || (typeof entry.cn === 'string' && MY_MARKS.has(entry.cn))) && Array.isArray(entry.dice) && entry.dice.length === 3 && !entry.stub && !entry.note && !entry.chat ? flyEntry(entry) : null;
  const show = () => {
    if (fresh) { rollSound(null, entry); notifyEntry(entry); }
    const now = S.cards.get(entry.id) || card;
    if (!now.isConnected) els.log.prepend(now);
    if (fresh && S.sheetLast) S.sheetLast(S.entries.get(entry.id) || entry);
    edgeNoteSync(S.entries.get(entry.id) || entry);
    trimLog();
  };
  if (flight) flight.then(show); else show();
}
function trimLog() {
  while (els.log.children.length > 200) {
    const last = els.log.lastElementChild;
    for (const [id, node] of S.cards) if (node === last) { S.cards.delete(id); S.entries.delete(id); }
    last.remove();
  }
}

const diceAnimOn = () => store.get('rr:diceanim') !== '0' && !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const DX = {
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  qmul: (a, b) => [a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3], a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2], a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1], a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]],
  qnorm: (q) => { const l = Math.hypot(q[0], q[1], q[2], q[3]) || 1; return [q[0] / l, q[1] / l, q[2] / l, q[3] / l]; },
  qrot: (q, v) => { const [w, x, y, z] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
    return [v[0] + w * tx + (y * tz - z * ty), v[1] + w * ty + (z * tx - x * tz), v[2] + w * tz + (x * ty - y * tx)]; },
  qaxis: (a, ang) => { const l = Math.hypot(a[0], a[1], a[2]) || 1, s = Math.sin(ang / 2); return [Math.cos(ang / 2), a[0] / l * s, a[1] / l * s, a[2] / l * s]; },
  qrand: (r) => { const u1 = r(), u2 = r(), u3 = r(); return [Math.sqrt(1 - u1) * Math.sin(6.2832 * u2), Math.sqrt(1 - u1) * Math.cos(6.2832 * u2), Math.sqrt(u1) * Math.sin(6.2832 * u3), Math.sqrt(u1) * Math.cos(6.2832 * u3)]; },
};
const CUBE_N = [[0, 0, 1], [0, 0, -1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]];
const CUBE_U = [[1, 0, 0], [1, 0, 0], [0, 1, 0], [0, 1, 0], [0, 0, 1], [0, 0, 1]];
const CUBE_STD = [1, 6, 2, 5, 3, 4];
function relabelFor(up, want) {
  const g = CUBE_STD.indexOf(want), nf = CUBE_N[up], ng = CUBE_N[g];
  let rot;
  const d = DX.dot(nf, ng);
  if (d > 0.99) rot = [1, 0, 0, 0];
  else if (d < -0.99) rot = DX.qaxis(up < 2 ? [1, 0, 0] : [0, 0, 1], Math.PI);
  else rot = DX.qaxis(DX.cross(nf, ng), Math.PI / 2);
  return CUBE_N.map((n) => { const m = DX.qrot(rot, n); return CUBE_STD[CUBE_N.findIndex((k) => Math.abs(k[0] - m[0]) + Math.abs(k[1] - m[1]) + Math.abs(k[2] - m[2]) < 0.1)]; });
}
function simulateDice(W, H, size, wants, rnd = Math.random) {
  const h = size / 2, G = 2600, DT = 1 / 120, invI = 6 / (size * size);
  const corners = []; for (const sx of [-1, 1]) for (const sy of [-1, 1]) for (const sz of [-1, 1]) corners.push([sx * h, sy * h, sz * h]);
  const side = Math.floor(rnd() * 4), along = 0.15 + rnd() * 0.7, m = size * 1.3;
  const origin = side === 0 ? [m, H * along] : side === 1 ? [W - m, H * along] : side === 2 ? [W * along, m] : [W * along, H - m];
  const aim = [W * (0.3 + rnd() * 0.4), H * (0.3 + rnd() * 0.4)];
  const base = Math.atan2(aim[1] - origin[1], aim[0] - origin[0]);
  const bodies = wants.map((_, i) => {
    const a = base + (rnd() - 0.5) * 0.5, sp = 900 + rnd() * 700;
    const ax = DX.qrand(rnd).slice(1);
    return { p: [origin[0] + (rnd() - 0.5) * size * 1.6, origin[1] + (rnd() - 0.5) * size * 1.6, 200 + rnd() * 160 + i * 25],
      v: [Math.cos(a) * sp, Math.sin(a) * sp, 80 + rnd() * 320], q: DX.qrand(rnd), w: ax.map((x) => x * (18 + rnd() * 16)), still: 0 };
  });
  const planes = [{ n: [0, 0, 1], c: 0, mu: 0.55, e: 0.42 }, { n: [1, 0, 0], c: 0, mu: 0.2, e: 0.55 }, { n: [-1, 0, 0], c: -W, mu: 0.2, e: 0.55 },
    { n: [0, 1, 0], c: 0, mu: 0.2, e: 0.55 }, { n: [0, -1, 0], c: -H, mu: 0.2, e: 0.55 }];
  const frames = [], snap = () => frames.push(bodies.map((b) => ({ p: b.p.slice(), q: b.q.slice() })));
  snap();
  let t = 0, restFor = 0;
  while (t < 3.4) {
    for (const b of bodies) {
      b.v[2] -= G * DT;
      const damp = b.p[2] < h * 1.6 ? 1.6 : 0.15;
      for (let k = 0; k < 3; k++) { b.v[k] *= 1 - 0.2 * DT; b.w[k] *= 1 - damp * DT; }
      for (let k = 0; k < 3; k++) b.p[k] += b.v[k] * DT;
      const dq = DX.qmul([0, b.w[0], b.w[1], b.w[2]], b.q);
      b.q = DX.qnorm([b.q[0] + 0.5 * DT * dq[0], b.q[1] + 0.5 * DT * dq[1], b.q[2] + 0.5 * DT * dq[2], b.q[3] + 0.5 * DT * dq[3]]);
    }
    for (let it = 0; it < 4; it++) {
      for (const b of bodies) for (const pl of planes) for (const c of corners) {
        const r = DX.qrot(b.q, c), dist = DX.dot(pl.n, [b.p[0] + r[0], b.p[1] + r[1], b.p[2] + r[2]]) - pl.c;
        if (dist >= 0) continue;
        const vp = DX.cross(b.w, r).map((x, k) => x + b.v[k]), vn = DX.dot(vp, pl.n);
        b.p[0] -= pl.n[0] * dist; b.p[1] -= pl.n[1] * dist; b.p[2] -= pl.n[2] * dist;
        if (vn >= 0) continue;
        const rn = DX.cross(r, pl.n), den = 1 + invI * DX.dot(rn, rn), e = vn < -90 ? pl.e : 0, j = -(1 + e) * vn / den;
        b.v = b.v.map((x, k) => x + j * pl.n[k]);
        let wd = DX.cross(r, pl.n.map((x) => x * j)); b.w = b.w.map((x, k) => x + invI * wd[k]);
        const vt = vp.map((x, k) => x - vn * pl.n[k]), vl = Math.hypot(vt[0], vt[1], vt[2]);
        if (vl > 1e-6) {
          const tn = vt.map((x) => x / vl), rt = DX.cross(r, tn), jt = Math.min(vl / (1 + invI * DX.dot(rt, rt)), pl.mu * j);
          b.v = b.v.map((x, k) => x - jt * tn[k]); wd = DX.cross(r, tn.map((x) => x * jt)); b.w = b.w.map((x, k) => x - invI * wd[k]);
        }
      }
      for (let i = 0; i < bodies.length; i++) for (let j = i + 1; j < bodies.length; j++) {
        const a = bodies[i], b = bodies[j], d = [b.p[0] - a.p[0], b.p[1] - a.p[1], b.p[2] - a.p[2]], L = Math.hypot(d[0], d[1], d[2]) || 1, min = size * 1.12;
        if (L >= min) continue;
        const n = d.map((x) => x / L), push = (min - L) / 2;
        for (let k = 0; k < 3; k++) { a.p[k] -= n[k] * push; b.p[k] += n[k] * push; }
        const rv = (b.v[0] - a.v[0]) * n[0] + (b.v[1] - a.v[1]) * n[1] + (b.v[2] - a.v[2]) * n[2];
        if (rv < 0) for (let k = 0; k < 3; k++) { a.v[k] += n[k] * rv * 0.75; b.v[k] -= n[k] * rv * 0.75; }
      }
    }
    for (const b of bodies) {
      if (b.p[2] > h * 1.5 || Math.hypot(b.v[0], b.v[1], b.v[2]) > 200 || Math.hypot(b.w[0], b.w[1], b.w[2]) > 8) continue;
      let up = 0; CUBE_N.forEach((n, i) => { if (DX.qrot(b.q, n)[2] > DX.qrot(b.q, CUBE_N[up])[2]) up = i; });
      const nw = DX.qrot(b.q, CUBE_N[up]), tilt = Math.acos(Math.max(-1, Math.min(1, nw[2])));
      if (tilt > 0.55) continue;
      const ax = DX.cross(nw, [0, 0, 1]), al = Math.hypot(ax[0], ax[1], ax[2]);
      if (al > 1e-9 && tilt > 1e-4) b.q = DX.qnorm(DX.qmul(DX.qaxis(ax, Math.min(tilt * 0.14, 0.015)), b.q));
      for (let k = 0; k < 3; k++) { b.v[k] *= 0.8; b.w[k] *= 0.7; }
      if (tilt < 0.03 && Math.hypot(b.v[0], b.v[1]) < 25) { b.v = [b.v[0] * 0.5, b.v[1] * 0.5, 0]; b.w = [0, 0, b.w[2] * 0.5]; }
    }
    t += DT; snap();
    const calm = bodies.every((b) => Math.hypot(b.v[0], b.v[1], b.v[2]) < 45 && Math.hypot(b.w[0], b.w[1], b.w[2]) < 2 && b.p[2] < h * 1.06 && DX.qrot(b.q, CUBE_N.reduce((a, n) => (DX.qrot(b.q, n)[2] > DX.qrot(b.q, a)[2] ? n : a), CUBE_N[0]))[2] > 0.9995);
    restFor = calm ? restFor + 1 : 0;
    if (restFor > 18) break;
  }
  const last = frames[frames.length - 1], target = last.map((f) => {
    let best = 0; CUBE_N.forEach((n, i) => { if (DX.qrot(f.q, n)[2] > DX.qrot(f.q, CUBE_N[best])[2]) best = i; });
    const nw = DX.qrot(f.q, CUBE_N[best]), ang = Math.acos(Math.max(-1, Math.min(1, nw[2]))), ax = DX.cross(nw, [0, 0, 1]);
    const q = ang > 1e-6 ? DX.qnorm(DX.qmul(DX.qaxis(Math.hypot(ax[0], ax[1], ax[2]) > 1e-9 ? ax : [1, 0, 0], ang), f.q)) : f.q;
    return { up: best, q, p: [f.p[0], f.p[1], h] };
  });
  for (let k = 1; k <= 24; k++) { const s = k / 24, e = s * s * (3 - 2 * s);
    frames.push(last.map((f, i) => ({ p: f.p.map((x, c) => x + (target[i].p[c] - x) * e), q: DX.qnorm(f.q.map((x, c) => x + (target[i].q[c] * (DX.dot(f.q, target[i].q) < 0 ? -1 : 1) - x) * e)) }))); }
  return { frames, dt: DT, size, dice: target.map((tg, i) => ({ up: tg.up, labels: relabelFor(tg.up, wants[i]) })), duration: (frames.length - 1) * DT };
}
if (typeof window !== 'undefined') window.__rrDice = { simulate: simulateDice };
function tumbleDice(list, opts = {}) {
  if (!diceAnimOn() || document.hidden || !Array.isArray(list) || !list.length) return null;
  let endedOk;
  const ended = new Promise((r) => { endedOk = r; });
  const flight = new Promise((resolve) => {
    const W = window.innerWidth, H = window.innerHeight, dpr = Math.min(2, window.devicePixelRatio || 1);
    const cv = h('canvas', { class: 'diceflight', 'aria-hidden': 'true' });
    cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
    const g = cv.getContext('2d');
    if (!g) { resolve(); return; }
    const size = Math.max(44, Math.min(72, Math.min(W, H) / 7)), half = size / 2;
    const dice = list.map((d) => ({ d, want: d.marvel && d.fantastic ? 1 : d.value }));
    const sim = simulateDice(W, H, size, dice.map((x) => x.want));
    const CX = W / 2, CY = H / 2, CAM = Math.max(W, H) * 1.1 + 500, LIGHT = (() => { const v = [-0.4, -0.5, 0.8], l = Math.hypot(...v); return v.map((x) => x / l); })();
    const proj = (p) => { const k = CAM / (CAM - p[2]); return [CX + (p[0] - CX) * k, CY + (p[1] - CY) * k]; };
    const t0 = performance.now(), HOLD = 1000, FADE = 300;
    let landed = false, done = false;
    const land = () => { if (!landed) { landed = true; resolve(); } };
    const finish = (byPerson) => { if (done) return; done = true; document.removeEventListener('keydown', onKey, true); document.removeEventListener('pointerdown', onDown, true); cv.remove(); land(); endedOk(byPerson === true); };
    const onKey = (e) => { if (e.key === 'Escape') finish(true); };
    const onDown = () => finish(true);
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onDown, true);
    document.body.appendChild(cv);
    setTimeout(finish, (sim.duration + 1) * 1000 + HOLD + FADE + 1500);
    const drawDie = (i, fr, atRest) => {
      const f = fr[i], dd = dice[i], marvel = !!dd.d.marvel, lab = sim.dice[i].labels;
      const z = f.p[2] - half, sx = f.p[0] + 6 + z * 0.22, sy = f.p[1] + 10 + z * 0.3, sr = size * (0.78 + z / 700), sa = Math.max(0.05, 0.38 - z / 900);
      const [shx, shy] = proj([sx, sy, 0]);
      g.save(); g.translate(shx, shy); g.scale(1, 0.82); const gr = g.createRadialGradient(0, 0, sr * 0.2, 0, 0, sr); gr.addColorStop(0, `rgba(0,0,0,${sa})`); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.beginPath(); g.arc(0, 0, sr, 0, 6.2832); g.fill(); g.restore();
      const faces = [];
      for (let k = 0; k < 6; k++) {
        const n = DX.qrot(f.q, CUBE_N[k]), c = [f.p[0] + n[0] * half, f.p[1] + n[1] * half, f.p[2] + n[2] * half];
        const toCam = [CX - c[0], CY - c[1], CAM - c[2]];
        if (DX.dot(n, toCam) <= 0) continue;
        faces.push({ k, n, c, depth: c[2] });
      }
      faces.sort((a, b) => a.depth - b.depth);
      for (const fc of faces) {
        const u = DX.qrot(f.q, CUBE_U[fc.k]), v = DX.cross(fc.n, u), at = (a, b) => proj([fc.c[0] + (u[0] * a + v[0] * b) * half, fc.c[1] + (u[1] * a + v[1] * b) * half, fc.c[2] + (u[2] * a + v[2] * b) * half]);
        const poly = [at(-1, -1), at(1, -1), at(1, 1), at(-1, 1)], lit = Math.max(0, DX.dot(fc.n, LIGHT)), shade = 0.58 + 0.42 * lit;
        const base = marvel ? [214, 47, 47] : [247, 246, 240];
        g.beginPath(); poly.forEach((p, j) => (j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath();
        const col = `rgb(${Math.round(base[0] * shade)},${Math.round(base[1] * shade)},${Math.round(base[2] * shade)})`;
        g.fillStyle = col; g.fill(); g.lineJoin = 'round'; g.lineWidth = size * 0.1; g.strokeStyle = col; g.stroke();
        g.lineWidth = 1.2; g.strokeStyle = marvel ? 'rgba(90,10,10,.55)' : 'rgba(80,80,90,.45)'; g.stroke();
        const C = at(0, 0), PU = at(1, 0), PV = at(0, 1), a = [(PU[0] - C[0]), (PU[1] - C[1])], b = [(PV[0] - C[0]), (PV[1] - C[1])];
        g.save(); g.setTransform(dpr * a[0] / half, dpr * a[1] / half, dpr * b[0] / half, dpr * b[1] / half, dpr * C[0], dpr * C[1]);
        if (marvel && loaded(marvelTex)) {
          g.save(); roundedRect(g, -half, -half, size, size, size * 0.05); g.clip();
          g.drawImage(marvelTex, -half, -half, size, size); g.fillStyle = `rgba(30,0,0,${Math.min(0.6, 1 - shade).toFixed(3)})`; g.fillRect(-half, -half, size, size);
          g.restore();
        }
        g.fillStyle = marvel ? '#fff' : '#23262d'; g.globalAlpha = Math.max(0.4, shade);
        g.font = `800 ${size * 0.62}px "Troubleside", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const num = lab[fc.k];
        if (marvel && num === 1 && loaded(marvelLogo)) { const lw = size * 0.86, lh = lw * marvelLogo.naturalHeight / marvelLogo.naturalWidth; g.drawImage(marvelLogo, -lw / 2, -lh / 2, lw, lh); }
        else {
          if (marvel && loaded(marvelTex)) { g.lineJoin = 'round'; g.lineWidth = size * 0.07; g.strokeStyle = 'rgba(70,0,0,.8)'; g.strokeText(marvel && num === 1 ? 'M' : String(num), 0, size * 0.04); }
          g.fillText(marvel && num === 1 ? 'M' : String(num), 0, size * 0.04);
        }
        g.restore(); g.globalAlpha = 1;
        if (atRest && fc.k === sim.dice[i].up && dd.d.fantastic) { g.beginPath(); poly.forEach((p, j) => (j ? g.lineTo(p[0], p[1]) : g.moveTo(p[0], p[1]))); g.closePath(); g.lineWidth = 4; g.strokeStyle = '#f2c230'; g.stroke(); }
      }
    };
    const step = (now) => {
      if (done) return;
      const el = Math.max(0, (now - t0) / 1000), idx = Math.min(sim.frames.length - 1, Math.floor(el / sim.dt)), atRest = idx >= sim.frames.length - 1;
      g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
      if (atRest) land();
      const after = atRest ? (el - sim.duration) * 1000 : 0;
      g.globalAlpha = after > HOLD ? Math.max(0, 1 - (after - HOLD) / FADE) : 1;
      const fr = sim.frames[idx], order = dice.map((_, i) => i).sort((a, b) => fr[a].p[2] - fr[b].p[2]);
      for (const i of order) drawDie(i, fr, atRest);
      if (opts.caption) {
        g.font = `800 ${Math.round(Math.max(15, Math.min(24, W / 28)))}px "Troubleside", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
        const tw = g.measureText(opts.caption).width + 36, th = 38, tx = W / 2 - tw / 2, ty = Math.max(16, H * 0.08);
        g.fillStyle = 'rgba(14,16,22,.88)'; g.beginPath(); g.roundRect ? g.roundRect(tx, ty, tw, th, 19) : g.rect(tx, ty, tw, th); g.fill();
        g.lineWidth = 2; g.strokeStyle = opts.color || '#3ba0ff'; g.stroke();
        g.fillStyle = '#fff'; g.fillText(opts.caption, W / 2, ty + th / 2 + 1);
      }
      g.globalAlpha = 1;
      if (after > HOLD + FADE) { finish(); return; }
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  });
  flight.ended = ended;
  return flight;
}

const flyDie = (snap, dieOfCard) => ({ value: snap.value, fantastic: snap.fantastic === true, marvel: !!(dieOfCard && dieOfCard.marvel) });
function diceBeforeTrouble(entry) {
  const out = entry.dice.map((d) => ({ ...d })), seen = new Set();
  for (const c of entry.changes || []) {
    if (c.kind !== 'trouble' || seen.has(c.index) || !out[c.index]) continue;
    seen.add(c.index); out[c.index] = { ...out[c.index], ...c.from };
  }
  return out;
}
function flyEntry(entry) {
  const trouble = (entry.changes || []).filter((c) => c.kind === 'trouble' && c.rolled);
  if (!trouble.length) return tumbleDice(entry.dice);
  const first = tumbleDice(diceBeforeTrouble(entry));
  if (!first) return null;
  return first.ended.then((skipped) => (skipped ? undefined : tumbleDice(trouble.map((c) => flyDie(c.rolled, entry.dice[c.index])), { caption: trouble.length > 1 ? 'Trouble: лучший кубик перебрасывается снова' : 'Trouble: лучший кубик перебрасывается', color: '#ff6b5e' })));
}
function flyChanges(entry, added) {
  const list = added.filter((c) => c.rolled).slice(0, 3);
  if (!list.length) return null;
  const edge = list[0].kind === 'edge';
  return tumbleDice(list.map((c) => flyDie(c.rolled, entry.dice[c.index])), { caption: edge ? 'Edge: кубик брошен заново' : 'Trouble: лучший кубик брошен заново', color: edge ? '#3ba0ff' : '#ff6b5e' });
}

const EDGE_FLY = new Set();
function updateRoll(entry) {
  const known = S.entries.get(entry.id);
  if (!known) { addRoll(entry, true); return; }
  if ((entry.rev || 0) <= (known.rev || 0)) return;
  S.entries.set(entry.id, entry);
  const added = (entry.changes || []).slice((known.changes || []).length);
  const own = EDGE_FLY.has(entry.id);
  EDGE_FLY.delete(entry.id);
  const tumble = own && added.length ? flyChanges(entry, added) : null;
  const flight = tumble ? Promise.race([tumble, new Promise((r) => setTimeout(r, 4000))]) : null;
  const apply = () => {
    rollSound(known, entry);
    if (S.sel && S.sel.id === entry.id) S.sel = null;
    redraw(entry.id, 'updated');
    edgeNoteSync(S.entries.get(entry.id) || entry);
    for (const c of S.characters.values()) if (c.iniEntry === entry.id) { renderChars(); break; }
  };
  if (flight) { EDGE_FLYING.add(entry.id); flight.then(() => { EDGE_FLYING.delete(entry.id); apply(); }); } else apply();
}

function setStatus(kind) {
  els.dot.className = 'dot' + (kind === 'ok' ? ' ok' : kind === 'off' ? ' off' : '');
  els.statusText.textContent = kind === 'ok' ? 'онлайн' : kind === 'off' ? 'нет связи' : 'переподключение…';
}

function connect() {
  const gk = gmKeyActive(S.code);
  const es = new EventSource(`/api/rooms/${S.code}/events?pk=${encodeURIComponent(playerKey())}${gk ? '&gk=' + encodeURIComponent(gk) : ''}`);
  es.addEventListener('open', () => setStatus('ok'));
  es.addEventListener('state', (e) => applyState(JSON.parse(e.data)));
  es.addEventListener('characters', (e) => setCharacters(JSON.parse(e.data)));
  es.addEventListener('roll', (e) => addRoll(JSON.parse(e.data), true));
  es.addEventListener('rollupdate', (e) => updateRoll(JSON.parse(e.data)));
  es.addEventListener('map', (e) => setMap(JSON.parse(e.data)));
  es.addEventListener('combat', (e) => { S.combat = JSON.parse(e.data); renderIni(); if (S.foePick && !foePickNow()) renderChars(); syncTokMenu(); });
  es.addEventListener('combatprev', (e) => { S.combatPrev = JSON.parse(e.data); renderIni(); });
  es.addEventListener('players', (e) => { const d = JSON.parse(e.data); S.players = d.players || []; S.locked = d.locked === true; renderPlayers(); });
  es.addEventListener('kicked', () => { es.close(); blockedPage('Вы удалены из комнаты', 'Нарратор удалил вас из этой комнаты. Если это ошибка, попросите его вернуть вас.'); });
  es.addEventListener('draw', (e) => { const d = JSON.parse(e.data); if (!S.drawings.some((x) => x.id === d.id)) { S.drawings.push(d); renderDrawings(); } });
  es.addEventListener('drawedit', (e) => { const d = JSON.parse(e.data); S.drawings = S.drawings.map((x) => (x.id === d.id ? d : x)); renderDrawings(); });
  es.addEventListener('drawdel', (e) => { const d = JSON.parse(e.data); S.drawings = S.drawings.filter((x) => x.id !== d.id); renderDrawings(); });
  es.addEventListener('drawclear', () => { S.drawings = []; renderDrawings(); });
  es.addEventListener('drawsync', (e) => { const d = JSON.parse(e.data); S.drawings = Array.isArray(d.drawings) ? d.drawings : []; renderDrawings(); });
  es.addEventListener('ping', (e) => { try { showPing(JSON.parse(e.data)); } catch {  } });
  es.addEventListener('drawset', (e) => { S.drawPlayers = JSON.parse(e.data).players !== false; renderDrawings(); if (S.map) renderMapBar(); });
  es.addEventListener('audio', (e) => setAudio(JSON.parse(e.data)));
  es.addEventListener('trace', (e) => { const d = JSON.parse(e.data); if (d.end) clearTrace(d.id); else setTrace(d.id, d.from, d.to); });
  es.addEventListener('error', () => setStatus(es.readyState === EventSource.CLOSED ? 'off' : 'wait'));
}

const AU = { el: null, at: 0, blocked: false, vol: 0.7, muted: false, timer: null, seeking: false, key: '' };
try { const v = Number(localStorage.getItem('rr:audiovol')); if (Number.isFinite(v) && v >= 0 && v <= 1 && localStorage.getItem('rr:audiovol') !== null) AU.vol = v; AU.muted = localStorage.getItem('rr:audiomute') === '1'; } catch {  }
const fmtSec = (x) => { x = Math.max(0, Math.floor(x || 0)); return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
const auTrack = () => S.audio.tracks.find((t) => t.id === S.audio.cur) || null;
function auWanted() { return S.audio.playing ? S.audio.pos + (Date.now() - AU.at) / 1000 : S.audio.pos; }
function setAudio(a) {
  if (!a || typeof a !== 'object') return;
  S.audio = { tracks: Array.isArray(a.tracks) ? a.tracks : [], cur: typeof a.cur === 'string' ? a.cur : null, playing: a.playing === true, pos: Number(a.pos) || 0, loop: a.loop === true };
  AU.at = Date.now() - (Number(a.elapsed) || 0) * 1000;
  audioSync();
  renderAudio();
}
function audioEl() {
  if (AU.el) return AU.el;
  const a = new Audio();
  a.preload = 'auto';
  a.addEventListener('ended', () => {
    if (S.audio.loop) { a.currentTime = 0; a.play().catch(() => {}); return; }
    if (isGmView()) api('POST', `/api/rooms/${S.code}/audio/control`, { action: 'ended' }).catch(() => {});
  });
  a.addEventListener('timeupdate', paintAudioTime);
  a.addEventListener('loadedmetadata', () => { audioSync(); renderAudio(); });
  AU.el = a;
  return a;
}
function audioSync() {
  if (POP) { if (AU.el) AU.el.pause(); return; }
  const t = auTrack();
  const a = audioEl();
  a.volume = AU.vol; a.muted = AU.muted;
  clearInterval(AU.timer); AU.timer = null;
  if (!t) { if (a.getAttribute('src')) { a.pause(); a.removeAttribute('src'); a.load(); } AU.key = ''; return; }
  const src = `/api/rooms/${S.code}/audio/${t.id}`;
  if (AU.key !== t.id) { AU.key = t.id; a.setAttribute('src', src); a.load(); }
  const want = auWanted();
  const dur = Number.isFinite(a.duration) ? a.duration : 0;
  const goal = dur && want > dur ? (S.audio.loop ? want % dur : dur) : want;
  if (Math.abs(a.currentTime - goal) > 1.5 && (a.readyState > 0 || !S.audio.playing)) { try { a.currentTime = Math.max(0, goal); } catch {  } }
  if (S.audio.playing) {
    const p = a.play();
    if (p && p.then) p.then(() => { if (AU.blocked) { AU.blocked = false; renderAudio(); } }, () => { AU.blocked = true; renderAudio(); });
    AU.timer = setInterval(() => {
      if (AU.seeking || a.paused) return;
      const w = auWanted(), d = Number.isFinite(a.duration) ? a.duration : 0;
      if (d && w > d && !S.audio.loop) return;
      if (Math.abs(a.currentTime - (d && S.audio.loop ? w % d : w)) > 1.5) { try { a.currentTime = d && S.audio.loop ? w % d : w; } catch {  } }
    }, 3000);
  } else a.pause();
}
function paintAudioTime() {
  const a = AU.el;
  if (!a || !els.audio) return;
  const bar = els.audio.querySelector('.au-seek'), tm = els.audio.querySelector('.au-time');
  const dur = Number.isFinite(a.duration) ? a.duration : 0;
  if (bar && !AU.seeking) { bar.max = String(dur || 0); bar.value = String(Math.min(a.currentTime, dur || 0)); }
  if (tm) tm.textContent = `${fmtSec(a.currentTime)} / ${fmtSec(dur)}`;
}
async function audioCtl(body) {
  try { const out = await api('POST', `/api/rooms/${S.code}/audio/control`, body); setAudio({ ...out.audio }); } catch (e) { toast(e.message); }
}
async function audioUpload(files) {
  for (const f of files) {
    try {
      const res = await fetch(`/api/rooms/${S.code}/audio/upload?name=${encodeURIComponent(f.name)}`, { method: 'POST', headers: { ...keyHeaders(), 'content-type': 'application/octet-stream' }, body: f });
      let d = {}; try { d = await res.json(); } catch {  }
      if (!res.ok) throw new Error(failText(res, d));
      setAudio(d.audio);
    } catch (e) { toast(`${f.name}: ${e.message}`); }
  }
}
async function audioDelete(t) {
  if (!confirm(`Удалить трек «${t.name}»?`)) return;
  try { const out = await api('POST', `/api/rooms/${S.code}/audio/${t.id}/delete`, {}); setAudio({ ...out.audio }); } catch (e) { toast(e.message); }
}
function renderAudio() {
  if (!els.audio) return;
  const gm = isGmView(), au = S.audio, t = auTrack();
  els.audio.hidden = !(gm || au.tracks.length);
  if (els.audio.hidden) return;
  const dur = AU.el && Number.isFinite(AU.el.duration) ? AU.el.duration : 0;
  const vol = h('input', { class: 'au-vol', type: 'range', min: '0', max: '1', step: '0.05', value: String(AU.vol), 'aria-label': 'Громкость (только у вас)', title: 'Громкость только у вас' });
  vol.addEventListener('input', () => { AU.vol = Number(vol.value); if (AU.el) AU.el.volume = AU.vol; try { localStorage.setItem('rr:audiovol', String(AU.vol)); } catch {  } });
  const mute = h('button', { class: 'ghost au-mute' + (AU.muted ? ' on' : ''), type: 'button', text: AU.muted ? 'Звук выкл' : 'Звук вкл', 'aria-pressed': String(AU.muted), title: 'Выключить звук только у вас',
    onclick: () => { AU.muted = !AU.muted; try { localStorage.setItem('rr:audiomute', AU.muted ? '1' : '0'); } catch {  } if (AU.el) AU.el.muted = AU.muted; renderAudio(); } });
  const kids = [h('div', { class: 'au-head' },
    h('b', { class: 'au-title', text: 'Музыка' }),
    h('span', { class: 'au-now', text: t ? `${au.playing ? '▶' : '⏸'} ${t.name}` : 'ничего не играет' }),
    h('span', { class: 'au-time', text: `${fmtSec(AU.el ? AU.el.currentTime : 0)} / ${fmtSec(dur)}` }),
    mute, vol)];
  if (AU.blocked && au.playing && !AU.muted) kids.push(h('button', { class: 'primary au-unlock', type: 'button', text: 'Включить звук', onclick: () => { AU.blocked = false; audioSync(); renderAudio(); } }));
  if (gm) {
    const seek = h('input', { class: 'au-seek', type: 'range', min: '0', max: String(dur || 0), step: '1', value: String(AU.el ? Math.min(AU.el.currentTime, dur || 0) : 0), disabled: !t, 'aria-label': 'Позиция трека' });
    seek.addEventListener('input', () => { AU.seeking = true; const tm = els.audio.querySelector('.au-time'); if (tm) tm.textContent = `${fmtSec(Number(seek.value))} / ${fmtSec(dur)}`; });
    seek.addEventListener('change', () => { AU.seeking = false; audioCtl({ action: 'seek', pos: Number(seek.value) }); });
    const file = h('input', { type: 'file', class: 'au-file', accept: 'audio/*,.mp3,.ogg,.wav,.m4a,.flac,.webm', multiple: true, hidden: true });
    file.addEventListener('change', () => { const fs = [...file.files]; file.value = ''; audioUpload(fs); });
    kids.push(h('div', { class: 'au-ctl' },
      h('button', { class: 'primary au-play', type: 'button', text: au.playing ? 'Пауза' : 'Играть', disabled: !t, onclick: () => audioCtl({ action: au.playing ? 'pause' : 'play' }) }),
      h('button', { class: 'ghost au-stop', type: 'button', text: 'Стоп', disabled: !t, onclick: () => audioCtl({ action: 'stop' }) }),
      h('label', { class: 'gt' }, h('input', { type: 'checkbox', class: 'au-loop', checked: au.loop, onchange: (e) => audioCtl({ action: 'loop', loop: e.target.checked }) }), h('span', { text: 'По кругу' })),
      seek,
      h('button', { class: 'ghost au-add', type: 'button', text: 'Добавить музыку…', onclick: () => file.click() }), file));
  }
  if (au.tracks.length) {
    kids.push(h('ul', { class: 'au-list' }, ...au.tracks.map((x) => h('li', { class: 'au-item' + (x.id === au.cur ? ' cur' : ''), 'data-id': x.id },
      h('span', { class: 'au-name', text: x.name }),
      h('span', { class: 'au-size', text: `${(x.size / 1e6).toFixed(1)} МБ` }),
      gm ? h('button', { class: 'ghost au-pick', type: 'button', text: x.id === au.cur && au.playing ? '▶' : 'Играть', onclick: () => audioCtl({ action: 'play', id: x.id }) }) : null,
      gm ? h('button', { class: 'ghost au-del', type: 'button', text: '✕', 'aria-label': `Удалить ${x.name}`, onclick: () => audioDelete(x) }) : null))));
  } else if (gm) kids.push(h('p', { class: 'hint', text: 'Загрузите MP3, OGG, WAV, M4A или FLAC (до 25 МБ, до 12 треков). Играет у всех за столом одновременно; громкость у каждого своя.' }));
  els.audio.replaceChildren(...kids);
}

const CP_PRESETS = ['#e0222d', '#ff7a00', '#ffc400', '#8bc34a', '#25975a', '#12404f', '#00b3b3', '#2b8cff', '#4a3bd6', '#8e44ad', '#d6336c', '#8b5a2b', '#ffffff', '#c9ced8', '#7a8394', '#3a3e48', '#14161b', '#000000'];
const hsv2rgb = (hh, s, v) => { const f = (n) => { const k = (n + hh / 60) % 6; return v - v * s * Math.max(0, Math.min(k, 4 - k, 1)); }; return [f(5), f(3), f(1)].map((x) => Math.round(x * 255)); };
function rgb2hsv([r, g, b]) {
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let hh = 0;
  if (d) { hh = mx === r ? ((g - b) / d) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hh *= 60; if (hh < 0) hh += 360; }
  return [hh, mx ? d / mx : 0, mx];
}
const validHex = (x) => /^#[0-9a-fA-F]{6}$/.test(x);
function pictureColorPicker(c, take) {
  const W = 224, MAXH = 170;
  const cv = h('canvas', { class: 'cp-pic', width: String(W), height: String(MAXH), 'aria-label': `Картинка персонажа ${c.name}: нажмите, чтобы взять цвет`, role: 'img', tabindex: '0' });
  const chip = h('span', { class: 'cp-pic-chip', 'aria-hidden': 'true' });
  const val = h('span', { class: 'cp-pic-hex', text: 'нажмите или ведите по картинке' });
  const box = h('div', { class: 'cp-picbox' }, h('div', { class: 'cp-pic-t', text: 'Цвет с картинки персонажа' }), cv, h('div', { class: 'cp-row' }, chip, val));
  box.hidden = true;
  const api = { box, onsize: null };
  const cx = cv.getContext('2d', { willReadFrequently: true });
  const img = new Image();
  img.onload = () => {
    try {
      const k = Math.min(W / img.naturalWidth, MAXH / img.naturalHeight);
      const w = Math.max(1, Math.round(img.naturalWidth * k)), hh = Math.max(1, Math.round(img.naturalHeight * k));
      cv.width = w; cv.height = hh;
      cx.drawImage(img, 0, 0, w, hh);
      cx.getImageData(0, 0, 1, 1);
      box.hidden = false;
      if (api.onsize) api.onsize();
    } catch {  }
  };
  img.src = `/api/rooms/${S.code}/avatar/${encodeURIComponent(c.id)}?v=${c.avatarV}`;
  const at = (e) => {
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    const x = Math.floor(((e.clientX - r.left) / r.width) * cv.width), y = Math.floor(((e.clientY - r.top) / r.height) * cv.height);
    const x0 = Math.max(0, Math.min(cv.width - 3, x - 1)), y0 = Math.max(0, Math.min(cv.height - 3, y - 1));
    let d; try { d = cx.getImageData(x0, y0, Math.min(3, cv.width), Math.min(3, cv.height)).data; } catch { return null; }
    let R = 0, G = 0, B = 0, n = 0;
    for (let i = 0; i < d.length; i += 4) { if (d[i + 3] < 128) continue; R += d[i]; G += d[i + 1]; B += d[i + 2]; n++; }
    return n ? rgbHex([Math.round(R / n), Math.round(G / n), Math.round(B / n)]) : null;
  };
  const look = (e) => { const x = at(e); if (x) { chip.style.background = x; val.textContent = x.toUpperCase(); } return x; };
  cv.addEventListener('pointerdown', (e) => { e.preventDefault(); try { cv.setPointerCapture(e.pointerId); } catch {  } const x = look(e); if (x) take(x); });
  cv.addEventListener('pointermove', (e) => { const x = look(e); if (x && (e.buttons & 1)) take(x); });
  return api;
}
let cpOpen = null;
function closeColorPop() {
  if (!cpOpen) return;
  const { pop, input, start, off } = cpOpen;
  cpOpen = null;
  off();
  pop.remove();
  if (input.value !== start) input.dispatchEvent(new Event('change', { bubbles: true }));
}
function openColorPop(input, anchor) {
  closeColorPop();
  const start = input.value;
  let [hh, ss, vv] = rgb2hsv(hexRgb(validHex(start) ? start : '#000000'));
  const area = h('div', { class: 'cp-area', tabindex: '0', role: 'slider', 'aria-label': 'Насыщенность (вправо) и яркость (вверх)', 'aria-valuetext': '' });
  const dot = h('span', { class: 'cp-dot' });
  area.append(dot);
  const hue = h('input', { class: 'cp-hue', type: 'range', min: '0', max: '360', step: '1', 'aria-label': 'Оттенок' });
  const hex = h('input', { class: 'field sm cp-hex', type: 'text', maxlength: '7', spellcheck: 'false', 'aria-label': 'Цвет в формате #RRGGBB' });
  const prev = h('span', { class: 'cp-prev', 'aria-hidden': 'true' });
  const paint = () => {
    const x = rgbHex(hsv2rgb(hh, ss, vv));
    area.style.background = `linear-gradient(to top, #000, rgba(0,0,0,0)), linear-gradient(to right, #fff, ${rgbHex(hsv2rgb(hh, 1, 1))})`;
    dot.style.left = (ss * 100) + '%'; dot.style.top = ((1 - vv) * 100) + '%';
    prev.style.background = x;
    hue.value = String(Math.round(hh));
    if (document.activeElement !== hex) hex.value = x;
    area.setAttribute('aria-valuetext', `насыщенность ${Math.round(ss * 100)}%, яркость ${Math.round(vv * 100)}%`);
    return x;
  };
  const push = () => { const x = paint(); input.value = x; input.dispatchEvent(new Event('input', { bubbles: true })); };
  const setHex = (x) => { if (!validHex(x)) return; [hh, ss, vv] = rgb2hsv(hexRgb(x.toLowerCase())); push(); };
  const fromPointer = (e) => { const r = area.getBoundingClientRect(); ss = Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)); vv = 1 - Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)); push(); };
  area.addEventListener('pointerdown', (e) => { e.preventDefault(); area.focus({ preventScroll: true }); try { area.setPointerCapture(e.pointerId); } catch {  } fromPointer(e); });
  area.addEventListener('pointermove', (e) => { if (e.buttons & 1) fromPointer(e); });
  area.addEventListener('keydown', (e) => {
    const st = e.shiftKey ? 0.1 : 0.02;
    const d = { ArrowRight: [st, 0], ArrowLeft: [-st, 0], ArrowUp: [0, st], ArrowDown: [0, -st] }[e.key];
    if (!d) return;
    e.preventDefault(); ss = Math.max(0, Math.min(1, ss + d[0])); vv = Math.max(0, Math.min(1, vv + d[1])); push();
  });
  hue.addEventListener('input', () => { hh = Number(hue.value); push(); });
  hex.addEventListener('input', () => { const x = hex.value.startsWith('#') ? hex.value : '#' + hex.value; if (validHex(x)) setHex(x); });
  hex.addEventListener('blur', () => { hex.value = rgbHex(hsv2rgb(hh, ss, vv)); });
  const eye = typeof window.EyeDropper === 'function'
    ? h('button', { class: 'ghost cp-eye', type: 'button', title: 'Пипетка: взять цвет с любого места экрана', 'aria-label': 'Пипетка',
      onclick: async () => { try { const r = await new window.EyeDropper().open(); if (r && r.sRGBHex) setHex(r.sRGBHex.length === 7 ? r.sRGBHex : rgbHex(hexRgb(r.sRGBHex))); } catch {  } } }, h('span', { class: 'cp-eye-i', 'aria-hidden': 'true', text: '💧' }), ' Пипетка')
    : null;
  const presets = h('div', { class: 'cp-presets', role: 'group', 'aria-label': 'Готовые цвета' },
    CP_PRESETS.map((x) => { const b = h('button', { class: 'cp-pre', type: 'button', 'aria-label': x, title: x, 'data-hex': x, onclick: () => setHex(x) }); b.style.background = x; return b; }));
  const picChar = S.characters.get((input.closest('.char') || {}).dataset ? input.closest('.char').dataset.cid : '') || S.characters.get(S.selected);
  const pic = picChar && picChar.avatarV ? pictureColorPicker(picChar, setHex) : null;
  const pop = h('div', { class: 'cp-pop', role: 'dialog', 'aria-label': (input.getAttribute('aria-label') || 'Цвет') + ': выбор цвета' },
    area, hue, h('div', { class: 'cp-row' }, prev, hex, eye), pic ? pic.box : null, presets,
    h('div', { class: 'cp-row end' }, h('button', { class: 'ghost', type: 'button', text: 'Отмена', onclick: () => { input.value = start; input.dispatchEvent(new Event('input', { bubbles: true })); closeColorPop(); } }), h('button', { class: 'ask-go', type: 'button', text: 'Готово', onclick: closeColorPop })));
  const host = anchor.closest('dialog[open]') || document.body;
  host.append(pop);
  const place = () => {
    const r = anchor.getBoundingClientRect(), pw = pop.offsetWidth, ph = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(r.left, window.innerWidth - pw - 8)) + 'px';
    pop.style.top = Math.max(8, r.bottom + 6 + ph > window.innerHeight ? r.top - ph - 6 : r.bottom + 6) + 'px';
  };
  const away = (e) => { if (!pop.contains(e.target) && !anchor.contains(e.target)) closeColorPop(); };
  const esc = (e) => { if (e.key === 'Escape' && pop.contains(document.activeElement)) { e.preventDefault(); e.stopPropagation(); closeColorPop(); } };
  document.addEventListener('pointerdown', away, true);
  document.addEventListener('keydown', esc, true);
  window.addEventListener('resize', closeColorPop);
  cpOpen = { pop, input, start, off: () => { document.removeEventListener('pointerdown', away, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('resize', closeColorPop); } };
  if (pic) pic.onsize = place;
  paint(); place();
  area.focus({ preventScroll: true });
}
function enhanceColor(input) {
  if (input.dataset.cp) return;
  input.dataset.cp = '1';
  const sw = h('button', { class: 'cp-sw', type: 'button', 'aria-label': (input.getAttribute('aria-label') || 'Цвет') + ': выбрать', title: 'Выбрать цвет' });
  const paint = () => { sw.style.background = input.value; };
  const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  Object.defineProperty(input, 'value', { configurable: true, get() { return desc.get.call(this); }, set(v) { desc.set.call(this, v); paint(); } });
  input.addEventListener('input', paint); input.addEventListener('change', paint);
  input.classList.add('cp-native'); input.tabIndex = -1; input.setAttribute('aria-hidden', 'true');
  input.before(sw);
  sw.addEventListener('click', (e) => { e.preventDefault(); if (cpOpen && cpOpen.input === input) closeColorPop(); else openColorPop(input, sw); });
  paint();
}
function enhanceColors(root) {
  if (root.nodeType !== 1) return;
  if (root.matches('input[type="color"]')) enhanceColor(root);
  root.querySelectorAll('input[type="color"]').forEach(enhanceColor);
}
new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) enhanceColors(n); }).observe(document.body, { childList: true, subtree: true });
enhanceColors(document.body);

const roomMatch = location.pathname.match(/^\/r\/([A-Za-z0-9]+)/);
if (roomMatch) enterRoom(roomMatch[1].toUpperCase()); else landing();
})();
