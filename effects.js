'use strict';

const rules = require('./rules');

const ABILITIES = rules.ABILITIES;
const intIn = (v, min, max, fb) => (Number.isInteger(v) && v >= min && v <= max ? v : fb);
const txt = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max) : '');
const isAb = (a) => typeof a === 'string' && ABILITIES.includes(a);
const has = (o, k) => o && typeof o === 'object' && Object.hasOwn(o, k);

const CONDITIONS = {
  ablaze: { ru: 'Ablaze', eot: 5, check: { ab: 'agility', tn: 10 }, btn: 'Потушить', yes: 'потушил огонь', no: 'огонь не потушен', endsOnSuccess: true, note: 'Теряет 5 Health в конце каждого своего хода. Потушить: действие + Agility TN 10, вода, огнетушитель.' },
  bleeding: { ru: 'Bleeding', eot: 5, check: { ab: 'logic', tn: 10 }, btn: 'Остановить кровотечение', yes: 'кровь остановлена', no: 'кровь идёт', endsOnSuccess: true, note: 'Теряет 5 Health в конце каждого своего хода. Остановить: действие + Logic TN 10; кончается, когда восстановлено 1+ Health.' },
  blinded: { ru: 'Blinded', endsConc: 'los', speedHalf: true,
    inc: [{ k: 'edge', l: 'проверки врагов против персонажа, если защита «разумно» требует зрения' }],
    sit: { n: -1, l: 'Blinded: проверка требует зрения' }, note: 'Силы с линией видимости, на которых шла концентрация, закончились. Скорость вдвое.' },
  corroding: { ru: 'Corroding', eot: 5, note: 'Теряет 5 Health в конце каждого своего хода. Смыть: много воды.' },
  deafened: { ru: 'Deafened', endsConc: 'earshot', sit: { n: -1, l: 'Deafened: проверка требует слуха' }, note: 'Силы «в пределах слышимости», на которых шла концентрация, закончились.' },
  demoralized: { ru: 'Demoralized', endsConc: 'all', troubleAll: true, note: 'Trouble на все action checks. Наступает, когда Focus дошёл до 0.' },
  exhausted: { ru: 'Exhausted', troubleAll: true, counter: true, note: '+5 к цене Focus каждой силы за каждые 24 часа (мимо обычного предела трат). Trouble на все действия. Проходит после долгого отдыха.' },
  dodging: { ru: 'Dodging', inc: [{ k: 'trouble', l: 'все атаки по персонажу, пока он уклоняется (до начала его следующего хода, самое позднее до конца следующего раунда)' }],
    note: 'Действие Dodge: любые атаки по персонажу с trouble до начала его следующего хода (самое позднее до конца следующего раунда). Снимите вручную или кнопкой «Бой окончен».' },
  grabbing: { ru: 'Grabbing', note: 'Действие Grab удалось: персонаж держит цель. Ни он, ни цель не могут двигаться, пока один не унесёт другого. Отпустить можно в любой момент (реакция Release); цель вырывается проверкой Escape.' },
  frightened: { ru: 'Frightened', check: { ab: 'ego', tn: 13, when: 'сразу' }, btn: 'Проверка страха', yes: 'страх преодолён', no: 'страх держит',
    note: 'Ego vs TN 13. Провал: паралич на раунд. Успех: бегство от источника страха. Fantastic: страх прошёл.' },
  grabbed: { ru: 'Grabbed', escape: { ab: 'melee' }, btn: 'Попытаться освободиться', yes: 'вырвался', no: 'не вырвался', inc: [{ k: 'trouble', l: 'атаки по схваченным; при промахе та же проверка против другого (Agility defense)' }], note: 'Никто из двоих не может двигаться, пока не унесёт другого. Освободиться нужно проверкой.' },
  infected: { ru: 'Infected', check: { ab: 'resilience', tn: 12, when: 'при заражении' }, btn: 'Проверка заражения', yes: 'устоял', no: 'болезнь берёт своё',
    note: 'Resilience vs TN болезни (обычно 12). Fantastic: иммунитет на сутки. Эффект и срок зависят от болезни (простуда: trouble на все действия на следующий день).' },
  paralyzed: { ru: 'Paralyzed', escape: { ab: 'melee' }, needsHold: true, btn: 'Вырваться', yes: 'вырвался', no: 'не вырвался', noActions: ['melee', 'agility'],
    inc: [{ k: 'note', l: 'close-атаки попадают автоматически; Agility defense против дальних атак = 10' }], note: 'Не может двигаться и действовать проверками Melee и Agility.' },
  pinned: { ru: 'Pinned', escape: { ab: 'melee' }, btn: 'Попытаться освободиться', yes: 'вырвался', no: 'не вырвался', troubleAb: ['melee', 'agility'], inc: [{ k: 'trouble', l: 'атаки по ним (как при Grabbed)' }], note: 'Как Grabbed, но trouble на Melee и Agility, нельзя двигаться.' },
  poisoned: { ru: 'Poisoned', btn: 'Проверка яда', yes: 'устоял', no: 'яд действует', check: { ab: 'resilience', tn: 18, when: 'в начале каждого своего хода' },
    note: 'В начале хода Resilience vs TN 18: провал = −1 Health, Fantastic = яд ушёл. Через 24 часа яд уходит сам.' },
  prone: { ru: 'Prone', troubleAtk: ['melee'],
    inc: [{ k: 'edge', vs: 'close', l: 'close-атаки по персонажу' }, { k: 'trouble', vs: 'ranged', l: 'дальние атаки по персонажу' }], note: 'Trouble на все Melee-атаки. Встать = 1 клетка движения.' },
  shattered: { ru: 'Shattered', endsConc: 'all', noActions: 'all', inc: [{ k: 'edge', l: 'все атаки по персонажу (как при Stunned)' }], note: 'Постоянное оглушение, действовать нельзя. Вернуть: сила Restore.' },
  stunned: { ru: 'Stunned', endsConc: 'all', troubleAll: true, inc: [{ k: 'edge', l: 'все атаки по персонажу' }],
    note: 'По новым правилам (Avengers, Secret Wars): trouble на все стандартные действия и реакции, нельзя двигаться, атаки по персонажу с edge. Обычно 1 раунд.' },
  surprised: { ru: 'Surprised', iniTrouble: true, inc: [{ k: 'edge', l: 'атаки тех, кто застал врасплох, на один раунд' }],
    note: 'В начале боя: trouble на инициативу, не ходит в бонусном раунде.' },
  unconscious: { ru: 'Unconscious', endsConc: 'all', noActions: 'all', defTen: true,
    inc: [{ k: 'note', l: 'close-атаки попадают автоматически; все защиты = 10' }], note: 'Наступает при 0 Health.' },
};
const TAG_CHECKS = {
  connections: { ru: 'Connections', check: { ab: 'ego', tn: 10 }, yes: 'дозвонились', no: 'не дозвонились',
    note: 'В книге у Connections проверка Ego, а TN назначает Narrator: здесь по умолчанию TN 10. Narrator может назначить другой.' },
};
const CONDITION_IDS = Object.keys(CONDITIONS);
const CONDITION_SRC = { _default: 'Core Rulebook → Combat → Conditions Summary', stunned: 'Avengers Expansion → New Rules Part 1 → Stunning', shattered: '' };
const condSrc = (id) => { const v = Object.hasOwn(CONDITION_SRC, id) ? CONDITION_SRC[id] : CONDITION_SRC._default; return v ? ` (см. ${v})` : ''; };
const MAX_CONDITIONS = 24;

function cleanHold(h) {
  if (!h || typeof h !== 'object' || Array.isArray(h)) return null;
  const tn = intIn(h.tn, 1, 60, 0), base = intIn(h.base, 1, 60, 0);
  if (!tn || !base) return null;
  const o = { tn, base };
  if (Number.isInteger(h.step) && h.step >= 1 && h.step <= 10) { o.step = h.step; o.max = intIn(h.max, base, 60, base); }
  o.boost = intIn(h.boost, 0, 9, 0);
  o.src = txt(h.src, 60) || '';
  o.slug = typeof h.slug === 'string' && /^[a-z0-9-]{1,80}$/.test(h.slug) ? h.slug : '';
  o.by = typeof h.by === 'string' && /^[A-Za-z0-9-]{1,40}$/.test(h.by) ? h.by : '';
  o.byName = txt(h.byName, 60) || '';
  if (Number.isInteger(h.entry) && h.entry >= 0) o.entry = h.entry;
  return o;
}
function cleanConditions(list) {
  const out = [];
  for (const c of Array.isArray(list) ? list.slice(0, MAX_CONDITIONS * 2) : []) {
    if (!c || typeof c !== 'object' || typeof c.id !== 'string' || !Object.hasOwn(CONDITIONS, c.id) || out.some((x) => x.id === c.id)) continue;
    const e = { id: c.id };
    if (CONDITIONS[c.id].counter) e.n = intIn(c.n, 1, 99, 1);
    if (c.auto === true) e.auto = true;
    const hd = cleanHold(c.hold);
    if (hd) e.hold = hd;
    out.push(e);
    if (out.length >= MAX_CONDITIONS) break;
  }
  return out;
}

function cleanInc(list) {
  const out = [];
  for (const i of Array.isArray(list) ? list.slice(0, 4) : []) {
    if (!i || typeof i !== 'object') continue;
    const k = ['edge', 'trouble'].includes(i.k) ? i.k : null;
    const l = txt(i.l, 120);
    if (!k || !l) continue;
    const e = { k, l };
    if (['close', 'ranged', 'all'].includes(i.vs)) e.vs = i.vs;
    out.push(e);
  }
  return out;
}
function abMap(raw, min, max) {
  const out = {};
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    for (const a of ABILITIES) if (has(raw, a) && Number.isInteger(raw[a]) && raw[a] >= min && raw[a] <= max && raw[a] !== 0) out[a] = raw[a];
  }
  return Object.keys(out).length ? out : null;
}
const FACTORS = [0, 0.5, 1, 2, 3];
const SPEED_MUL = ['run', 'climb', 'jump', 'swim'];
const SPEED_GRANT = ['climb', 'jump', 'fly', 'glide', 'swing'];
const SPEED_LABEL = { run: 'Run', climb: 'Climb', jump: 'Jump', swim: 'Swim', fly: 'Fly', glide: 'Glide', swing: 'Swingline' };
function cleanFx(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const fx = {};
  let v;
  if ((v = abMap(raw.nc, -9, 9))) fx.nc = v;
  if ((v = abMap(raw.def, -9, 9))) fx.def = v;
  if (Array.isArray(raw.alt)) {
    const alt = raw.alt.slice(0, 6).filter((p) => Array.isArray(p) && p.length === 2 && isAb(p[0]) && isAb(p[1]) && p[0] !== p[1]).map((p) => [p[0], p[1]]);
    if (alt.length) fx.alt = alt;
  }
  if (raw.dr && typeof raw.dr === 'object') {
    const dr = {};
    for (const k of ['health', 'focus']) if (has(raw.dr, k) && Number.isInteger(raw.dr[k]) && raw.dr[k] >= 1 && raw.dr[k] <= 20) dr[k] = raw.dr[k];
    if (Object.keys(dr).length) fx.dr = dr;
  }
  for (const k of ['fp', 'hp']) if (Number.isInteger(raw[k]) && raw[k] >= 1 && raw[k] <= 300) fx[k] = raw[k];
  if (Number.isInteger(raw.ini) && raw.ini >= -3 && raw.ini <= 3 && raw.ini !== 0) fx.ini = raw.ini;
  if (Array.isArray(raw.pe)) {
    const pe = [];
    for (const p of raw.pe.slice(0, 4)) {
      if (!p || !['all', 'attack', 'check'].includes(p.on) || !Number.isInteger(p.n) || p.n < -3 || p.n > 3 || p.n === 0) continue;
      const e = { on: p.on, n: p.n };
      if (isAb(p.ab)) e.ab = p.ab;
      pe.push(e);
    }
    if (pe.length) fx.pe = pe;
  }
  if (Array.isArray(raw.sit)) {
    const sit = [];
    for (const s of raw.sit.slice(0, 6)) {
      if (!s || !(isAb(s.ab) || s.ab === 'any') || !Number.isInteger(s.n) || s.n < -3 || s.n > 3 || s.n === 0) continue;
      const l = txt(s.l, 100);
      if (l) sit.push({ ab: s.ab, n: s.n, l });
    }
    if (sit.length) fx.sit = sit;
  }
  if (raw.dmgX && typeof raw.dmgX === 'object') {
    const d = {};
    for (const a of rules.ATTACK_ABILITIES) if (has(raw.dmgX, a) && Number.isInteger(raw.dmgX[a]) && raw.dmgX[a] >= 1 && raw.dmgX[a] <= 4) d[a] = raw.dmgX[a];
    if (Object.keys(d).length) fx.dmgX = d;
  }
  if ((v = cleanInc(raw.inc)).length) fx.inc = v;
  if (raw.eot && typeof raw.eot === 'object' && (raw.eot.health === 'resilience' || Number.isInteger(raw.eot.health))) {
    fx.eot = { health: raw.eot.health === 'resilience' ? 'resilience' : intIn(raw.eot.health, 1, 99, 1) };
  }
  if (Array.isArray(raw.noTrouble)) {
    const nt = raw.noTrouble.filter((c) => typeof c === 'string' && Object.hasOwn(CONDITIONS, c)).slice(0, 6);
    if (nt.length) fx.noTrouble = nt;
  }
  if (Number.isInteger(raw.split) && raw.split >= 2 && raw.split <= (raw.aoe === true ? 30 : 12)) fx.split = raw.split;
  if (raw.aoe === true) { fx.aoe = true; if (!fx.split) fx.split = 30; }
  if (fx.aoe && raw.area && typeof raw.area === 'object') {
    const ar = {};
    if (raw.area.reach === true) ar.reach = true;
    if (raw.area.plusRank === true) ar.plusRank = true;
    if (Number.isInteger(raw.area.r) && raw.area.r >= 0 && raw.area.r <= 100) ar.r = raw.area.r;
    if (raw.area.point === true) ar.point = true;
    if (ar.reach || ar.r !== undefined) fx.area = ar;
  }
  if (raw.hold && typeof raw.hold === 'object' && Number.isInteger(raw.hold.tn) && raw.hold.tn >= 5 && raw.hold.tn <= 40) {
    const hd = { tn: raw.hold.tn };
    if (Number.isInteger(raw.hold.step) && raw.hold.step >= 1 && raw.hold.step <= 10 && Number.isInteger(raw.hold.max) && raw.hold.max > raw.hold.tn && raw.hold.max <= 60) { hd.step = raw.hold.step; hd.max = raw.hold.max; }
    fx.hold = hd;
  }
  if (raw.solo === true && fx.split) fx.solo = true;
  if (raw.together === true) fx.together = true;
  if (Array.isArray(raw.on)) {
    const on = [];
    for (const e of raw.on.slice(0, 6)) {
      if (!e || typeof e !== 'object' || !['hit', 'succ', 'fant'].includes(e.w) || !['target', 'self'].includes(e.to)) continue;
      const o = { w: e.w, to: e.to };
      if (typeof e.cond === 'string' && Object.hasOwn(CONDITIONS, e.cond)) o.cond = e.cond;
      else if (['half', 'full'].includes(e.drain) && e.to === 'self') { o.drain = e.drain; o.stat = e.stat === 'focus' ? 'focus' : 'health'; }
      else continue;
      const l = txt(e.l, 60);
      if (l) o.l = l;
      on.push(o);
    }
    if (on.length) fx.on = on;
  }
  if (raw.roll && typeof raw.roll === 'object') {
    const r = {};
    if (Number.isInteger(raw.roll.edge) && raw.roll.edge >= 1 && raw.roll.edge <= 3) r.edge = raw.roll.edge;
    if (Number.isInteger(raw.roll.trouble) && raw.roll.trouble >= 1 && raw.roll.trouble <= 3) r.trouble = raw.roll.trouble;
    if (FACTORS.includes(raw.roll.s)) r.s = raw.roll.s;
    if (FACTORS.includes(raw.roll.f)) r.f = raw.roll.f;
    if (raw.roll.igDR === true) r.igDR = true;
    if (Object.keys(r).length) fx.roll = r;
  }
  if (raw.speed && typeof raw.speed === 'object' && !Array.isArray(raw.speed)) {
    const sp = {};
    if (Number.isInteger(raw.speed.runAdd) && raw.speed.runAdd >= -2 && raw.speed.runAdd <= 2 && raw.speed.runAdd !== 0) sp.runAdd = raw.speed.runAdd;
    const kOf = (x, lo) => (x === 'rank' ? 'rank' : Number.isInteger(x) && x >= lo && x <= 9 ? x : null);
    for (const [key, modes, lo] of [['mul', SPEED_MUL, 2], ['grant', SPEED_GRANT, 1]]) {
      const src = raw.speed[key];
      if (!src || typeof src !== 'object') continue;
      const out = {};
      for (const m of modes) if (has(src, m) && kOf(src[m], lo) !== null) out[m] = kOf(src[m], lo);
      if (Object.keys(out).length) sp[key] = out;
    }
    if (Object.keys(sp).length) fx.speed = sp;
  }
  if (Array.isArray(raw.needs)) {
    const nd = raw.needs.filter((x) => x === 'sight' || x === 'hearing').slice(0, 2);
    if (nd.length) fx.needs = nd;
  }
  if (raw.arm && typeof raw.arm === 'object' && ['attack', 'check'].includes(raw.arm.on)) {
    const a = { on: raw.arm.on };
    if (raw.arm.M === true) a.M = true;
    if (raw.arm.noTrouble === true) a.noTrouble = true;
    if (raw.arm.once === 'battle') a.once = 'battle';
    if (raw.arm.rankVs === 'ge' || raw.arm.rankVs === 'le') a.rankVs = raw.arm.rankVs;
    const l = txt(raw.arm.l, 100);
    if (l) a.l = l;
    fx.arm = a;
  }
  if (raw.scale && typeof raw.scale === 'object') {
    const s = { min: intIn(raw.scale.min, 0, 100, 0) };
    if (Number.isInteger(raw.scale.per) && raw.scale.per >= 1 && raw.scale.per <= 10) s.per = raw.scale.per;
    if (raw.scale.heal && typeof raw.scale.heal === 'object') {
      const h = {};
      for (const k of ['health', 'focus']) if (has(raw.scale.heal, k) && Number.isInteger(raw.scale.heal[k]) && raw.scale.heal[k] >= 1 && raw.scale.heal[k] <= 5) h[k] = raw.scale.heal[k];
      if (Object.keys(h).length) s.heal = h;
    }
    if (raw.scale.other === true) s.other = true;
    if (raw.scale.free === true) {
      s.free = true;
      if (Number.isInteger(raw.scale.unit) && raw.scale.unit >= 2 && raw.scale.unit <= 50) s.unit = raw.scale.unit;
      const each = txt(raw.scale.each, 160);
      if (each) s.each = each;
    }
    if (s.per || s.heal || s.free) fx.scale = s;
  }
  if (raw.use && typeof raw.use === 'object') {
    const u = {};
    if (['self', 'allies'].includes(raw.use.to)) u.to = raw.use.to;
    if (Number.isInteger(raw.use.edge) && raw.use.edge >= 1 && raw.use.edge <= 3) u.edge = raw.use.edge;
    if ((v = cleanInc(raw.use.inc)).length) u.inc = v;
    if (['turn', 'conc'].includes(raw.use.until)) u.until = raw.use.until;
    if (Array.isArray(raw.use.cure)) {
      const cure = raw.use.cure.filter((c) => typeof c === 'string' && Object.hasOwn(CONDITIONS, c)).slice(0, 6);
      if (cure.length) u.cure = cure;
    }
    if (raw.use.heal && typeof raw.use.heal === 'object' && (raw.use.heal.focus === 'vigilance' || Number.isInteger(raw.use.heal.focus))) {
      u.heal = { focus: raw.use.heal.focus === 'vigilance' ? 'vigilance' : intIn(raw.use.heal.focus, 1, 99, 1) };
    }
    if (u.edge || u.inc || u.cure || u.heal) { if (!u.to && (u.edge || u.inc)) u.to = 'self'; fx.use = u; }
  }
  return Object.keys(fx).length ? fx : null;
}

const GRADE = /^(.+)-([1-9])$/;
function gradeOf(slug) {
  const m = typeof slug === 'string' ? GRADE.exec(slug) : null;
  return m ? { fam: m[1], lvl: Number(m[2]) } : null;
}
function topGrades(list) {
  const slugs = Array.isArray(list) ? list : [];
  const best = new Map();
  for (const s of slugs) { const g = gradeOf(s); if (g && !(best.get(g.fam) >= g.lvl)) best.set(g.fam, g.lvl); }
  return slugs.filter((s) => { const g = gradeOf(s); return !g || best.get(g.fam) === g.lvl; });
}
function topLevel(list, fam) {
  let top = 0;
  for (const s of Array.isArray(list) ? list : []) { const g = gradeOf(s); if (g && g.fam === fam && g.lvl > top) top = g.lvl; }
  return top;
}

const SIZES = {
  big:        { ru: 'Big',        fam: 'grow',   def: -1, mult: 1, x: 2,    need: 1, cells: 2 },
  huge:       { ru: 'Huge',       fam: 'grow',   def: -2, mult: 2, x: 5,    need: 1, cells: 3 },
  gigantic:   { ru: 'Gigantic',   fam: 'grow',   def: -3, mult: 4, x: 20,   need: 2, cells: 4 },
  titanic:    { ru: 'Titanic',    fam: 'grow',   def: -4, mult: 6, x: 80,   need: 3, cells: 5 },
  gargantuan: { ru: 'Gargantuan', fam: 'grow',   def: -5, mult: 8, x: 320,  need: 4, cells: 6 },
  little:     { ru: 'Little',     fam: 'shrink', def: 2,  mult: 0, x: 0.25, need: 1, cells: 0, vis: 0.6 },
  tiny:       { ru: 'Tiny',       fam: 'shrink', def: 3,  mult: 0, x: 0,    need: 2, cells: 0, vis: 0.45 },
  miniature:  { ru: 'Miniature',  fam: 'shrink', def: 4,  mult: 0, x: 0,    need: 3, cells: 0, vis: 0.32 },
  microscopic:{ ru: 'Microscopic',fam: 'shrink', def: 5,  mult: 0, x: 0,    need: 4, cells: 0, vis: 0.2 },
};
const SIZE_IDS = Object.keys(SIZES);
const sizesFor = (lvl, fam = 'grow') => SIZE_IDS.filter((id) => SIZES[id].fam === fam && SIZES[id].need <= lvl);
function sizeOf(ch) {
  const id = typeof ch.size === 'string' ? ch.size : '';
  return Object.hasOwn(SIZES, id) && SIZES[id].need <= topLevel(ch.powers, SIZES[id].fam) ? id : '';
}
const cellsOfSize = (id) => (Object.hasOwn(SIZES, id) ? SIZES[id].cells : 1);

const RELIANCE = ['tech', 'magic'];
const relianceOf = (ch, slug) => {
  const r = ch && ch.reliance && typeof ch.reliance === 'object' && Object.hasOwn(ch.reliance, slug) ? ch.reliance[slug] : null;
  return RELIANCE.includes(r) ? r : null;
};
const isDisabled = (ch, slug) => { const k = relianceOf(ch, slug); return !!k && Array.isArray(ch.off) && ch.off.includes(k); };

function sources(ch, look, conc) {
  const out = [];
  const concSet = new Set(conc || []);
  const seen = new Set();
  for (const slug of topGrades(ch.powers)) {
    if (typeof slug !== 'string' || seen.has('p' + slug)) continue;
    seen.add('p' + slug);
    const info = look.power(slug);
    if (!info || !info.fx) continue;
    if (isDisabled(ch, slug)) continue;
    if (info.concentration === true && !concSet.has(slug)) continue;
    out.push({ kind: 'p', slug, fx: info.fx, name: nameOf(ch.powerNames, slug) });
  }
  for (const slug of Array.isArray(ch.traits) ? ch.traits : []) {
    if (typeof slug !== 'string' || seen.has('t' + slug)) continue;
    seen.add('t' + slug);
    const info = look.trait(slug);
    if (info && info.fx) out.push({ kind: 't', slug, fx: info.fx, name: nameOf(ch.traitNames, slug) });
  }
  return out;
}
function nameOf(names, slug) {
  const n = names && typeof names === 'object' && Object.hasOwn(names, slug) ? names[slug] : null;
  return typeof n === 'string' && n ? n : slug.replace(/-/g, ' ');
}

const condIds = (ch) => cleanConditions(ch.conditions).map((c) => c.id);

function computeSpeeds(ch, src, agility) {
  const rank = intIn(ch.rank, 0, 20, 0);
  const k = (x) => (x === 'rank' ? Math.max(1, rank) : x);
  let run = 5 + Math.floor(Math.max(0, agility) / 5);
  for (const s of src) if (s.fx.speed && s.fx.speed.runAdd) run += s.fx.speed.runAdd;
  run = Math.max(0, run);
  const base = { run, climb: Math.ceil(run / 2), jump: Math.ceil(run / 2), swim: Math.ceil(run / 2) };
  const mul = {}, from = {};
  for (const s of src) {
    for (const [m, x] of Object.entries((s.fx.speed && s.fx.speed.mul) || {})) {
      if (!(k(x) > (mul[m] || 1))) continue;
      mul[m] = k(x); from[m] = s.name;
    }
  }
  const out = {}, why = {};
  for (const m of SPEED_MUL) { out[m] = base[m] * (mul[m] || 1); if (mul[m]) why[m] = from[m]; }
  const effRun = out.run;
  for (const s of src) {
    for (const [m, x] of Object.entries((s.fx.speed && s.fx.speed.grant) || {})) {
      const v = k(x) * effRun;
      if (v > (out[m] === undefined ? 0 : out[m])) { out[m] = v; why[m] = s.name; }
    }
  }
  const order = ['run', 'climb', 'jump', 'swim', 'fly', 'glide', 'swing'];
  const sz = sizeOf(ch);
  if (sz) for (const m of order) if (out[m] !== undefined) out[m] = Math.floor(out[m] * SIZES[sz].x);
  return order.filter((m) => out[m] !== undefined).map((m) => ({ id: m, label: SPEED_LABEL[m], v: out[m], ...(why[m] ? { src: why[m] } : {}) }));
}

function computeStats(ch, look, conc) {
  const abilities = {};
  const src = sources(ch, look, conc);
  const conds = cleanConditions(ch.conditions);
  const ids = conds.map((c) => c.id);
  const score = (a) => intIn(ch.abilities && typeof ch.abilities === 'object' ? ch.abilities[a] : 0, -10, 30, 0);
  const defBase = {};
  for (const a of ABILITIES) {
    let def = 10 + score(a), nc = score(a);
    for (const s of src) {
      if (s.fx.def && has(s.fx.def, a)) def += s.fx.def[a];
      if (s.fx.nc && has(s.fx.nc, a)) nc += s.fx.nc[a];
    }
    defBase[a] = def;
    abilities[a] = { score: score(a), def, nc };
  }
  const size = sizeOf(ch);
  const sizeNotes = [];
  if (size) {
    for (const a of ['melee', 'agility']) { abilities[a].def += SIZES[size].def; defBase[a] += SIZES[size].def; }
    const z = SIZES[size];
    sizeNotes.push(`Размер ${z.ru}: Melee и Agility defense ${z.def > 0 ? '+' : ''}${z.def}${z.mult ? `, множитель Melee +${z.mult}` : ''}; скорости, досягаемость и дальность броска ×${z.x === 0.25 ? '¼' : z.x}${z.cells > 1 ? `; занимает куб ${z.cells}×${z.cells} клеток` : z.cells === 0 ? '; клетку делит с другими' : ''}`);
  }
  for (const s of src) {
    for (const [to, from] of s.fx.alt || []) {
      if (defBase[from] > abilities[to].def) abilities[to].def = defBase[from];
    }
  }
  if (ch.defenseOverride && typeof ch.defenseOverride === 'object') {
    for (const a of ABILITIES) if (Object.hasOwn(ch.defenseOverride, a) && Number.isInteger(ch.defenseOverride[a])) abilities[a].def = intIn(ch.defenseOverride[a], 0, 60, abilities[a].def);
  }
  const defNotes = [...sizeNotes];
  if (ids.includes('unconscious')) {
    for (const a of ABILITIES) abilities[a].def = 10;
    defNotes.push('Unconscious: все защиты 10');
  }
  if (ids.includes('paralyzed')) defNotes.push('Paralyzed: Agility defense против дальних атак = 10, close-атаки попадают автоматически');
  const dr = { health: 0, focus: 0 };
  let fpBonus = 0, hpBonus = 0, iniEdge = 0;
  const pe = [], sit = [], inc = [], dmgX = {}, noTrouble = new Set(), eotSources = [];
  for (const s of src) {
    const f = s.fx;
    if (f.dr) { dr.health = Math.max(dr.health, f.dr.health || 0); dr.focus = Math.max(dr.focus, f.dr.focus || 0); }
    if (f.eot) eotSources.push({ name: s.name, health: f.eot.health });
    fpBonus += f.fp || 0; hpBonus += f.hp || 0; iniEdge += f.ini || 0;
    for (const p of f.pe || []) pe.push({ ...p, src: s.name });
    (f.sit || []).forEach((x, i) => sit.push({ id: `${s.kind}:${s.slug}:${i}`, ab: x.ab, n: x.n, l: x.l, src: s.name }));
    for (const i of f.inc || []) inc.push({ ...i, src: s.name });
    for (const [a, k] of Object.entries(f.dmgX || {})) dmgX[a] = Math.max(dmgX[a] || 1, k);
    for (const c of f.noTrouble || []) noTrouble.add(c);
  }
  for (const c of conds) {
    const def = CONDITIONS[c.id];
    for (const i of def.inc || []) inc.push({ ...i, src: def.ru });
    if (def.sit) sit.push({ id: `c:${c.id}:0`, ab: 'any', n: def.sit.n, l: def.sit.l, src: def.ru });
  }
  const given = [];
  for (const e of Array.isArray(ch.effects) ? ch.effects : []) {
    if (!e || typeof e !== 'object') continue;
    given.push(e);
    for (const i of cleanInc(e.inc)) inc.push({ ...i, src: txt(e.src, 40) });
  }
  const memo = [];
  const hurt = ids.filter((c) => CONDITIONS[c].eot);
  if (hurt.length) {
    const total = hurt.reduce((sum, c) => sum + CONDITIONS[c].eot, 0);
    const shield = Math.min(total, 5 * dr.health);
    const loss = total - shield;
    const parts = hurt.map((c) => `${CONDITIONS[c].ru} ${CONDITIONS[c].eot}`).join(' + ');
    memo.push({ kind: 'damage', when: 'end', n: loss, total, shield,
      text: loss > 0 ? `В конце хода получить ${loss} урона (${parts}${dr.health ? `; Health DR ${dr.health} защищает от ${shield}` : ''})`
        : `В конце хода урон от состояний (${parts}) полностью гасит Health DR ${dr.health}: терять нечего` });
  }
  for (const e of eotSources) {
    const amount = e.health === 'resilience' ? Math.max(0, score('resilience')) : e.health;
    memo.push({ kind: 'heal', when: 'end', n: amount, text: `В конце хода восстановить ${amount} Health (${e.name})` });
  }
  for (const c of ids) {
    const chk = CONDITIONS[c].check;
    if (c === 'poisoned' && chk) memo.push({ kind: 'check', when: 'start', cond: c, text: `В начале хода: проверка ${chk.ab[0].toUpperCase() + chk.ab.slice(1)} против TN ${chk.tn}. Провал: −1 Health, Fantastic: яд ушёл` });
  }
  return {
    abilities, dr, defNotes, memo,
    speeds: computeSpeeds(ch, src, score('agility')),
    ini: { mod: score('vigilance'), edge: Math.max(0, iniEdge) },
    fpBonus, hpBonus, pe, sit, inc, dmgX, eotSources,
    noTrouble: [...noTrouble],
    conditions: conds,
  };
}

function rollMods(ch, look, conc, opts) {
  const { ability, attack, powerSlug, sitIds, initiative, fight } = opts;
  const stats = computeStats(ch, look, conc);
  const notes = [];
  let edge = 0, trouble = 0;
  const add = (n, text) => {
    if (!n) return;
    if (n > 0) edge += n; else trouble += -n;
    notes.push({ k: n > 0 ? 'edge' : 'trouble', n: Math.abs(n), text });
  };
  const conds = stats.conditions.map((c) => c.id);
  const exempt = new Set(stats.noTrouble);
  if (initiative) {
    add(stats.ini.edge, 'Initiative: Edge дают ваши силы или черты');
    for (const c of conds) if (CONDITIONS[c].iniTrouble) add(-1, `Состояние ${CONDITIONS[c].ru} даёт Trouble на Initiative${condSrc(c)}`);
  } else {
    for (const p of stats.pe) {
      if (p.on === 'attack' && !attack) continue;
      if (p.on === 'check' && (attack || fight)) continue;
      if (p.ab && p.ab !== ability) continue;
      add(p.n, p.src);
    }
    for (const c of conds) {
      const d = CONDITIONS[c];
      if (exempt.has(c)) continue;
      if (d.troubleAll || (d.troubleAb && d.troubleAb.includes(ability)) || (attack && d.troubleAtk && d.troubleAtk.includes(ability))) add(-1, `Состояние ${d.ru} даёт Trouble на этот бросок${condSrc(c)}`);
    }
    for (const e of Array.isArray(ch.effects) ? ch.effects : []) {
      if (e && Number.isInteger(e.edge) && e.edge > 0) add(Math.min(e.edge, 3), `${txt(e.src, 40)}${e.from ? ' от ' + txt(e.from, 30) : ''}`);
    }
    const chosen = new Set(Array.isArray(sitIds) ? sitIds : []);
    for (const s of stats.sit) {
      if (!chosen.has(s.id)) continue;
      if (s.ab !== 'any' && s.ab !== ability) continue;
      add(s.n, `${s.src}: ${s.l}`);
    }
  }
  const mods = { edge, trouble, notes, M: false, noTrouble: false, s: 1, f: 2, igDR: false, armed: [], dmgX: 1, warn: [] };
  if (powerSlug) {
    const info = look.power(powerSlug);
    const r = info && info.fx && info.fx.roll;
    if (r) {
      if (r.edge) add(r.edge, 'так бьёт сама эта сила: её атака идёт с Edge');
      if (r.trouble) add(-r.trouble, 'так бьёт сама эта сила: её атака идёт с Trouble');
      const divided = !(info.fx.solo === true) || (Number.isInteger(opts.targets) && opts.targets >= 2);
      if (divided && r.s !== undefined) mods.s = r.s;
      if (divided && r.f !== undefined) mods.f = r.f;
      if (r.igDR) mods.igDR = true;
    }
  }
  mods.edge = edge; mods.trouble = trouble;
  for (const a of Array.isArray(ch.armed) ? ch.armed : []) {
    if (!a || typeof a.slug !== 'string') continue;
    const info = look.power(a.slug), arm = info && info.fx && info.fx.arm;
    if (!arm) continue;
    if (arm.on === 'attack' && !attack) continue;
    if (arm.rankVs) {
      const mine = Number.isInteger(ch.rank) ? ch.rank : null;
      const ranks = Array.isArray(opts.foeRanks) ? opts.foeRanks : [];
      const bad = mine === null ? [] : ranks.filter((r) => Number.isInteger(r) && (arm.rankVs === 'ge' ? r < mine : r > mine));
      const name = nameOf(ch.powerNames, a.slug);
      const need = arm.rankVs === 'ge' ? 'того же или более высокого ранга, чем у вас' : 'того же или более низкого ранга, чем у вас';
      if (bad.length) { mods.warn.push(`${name} не сработала: она действует против целей ${need} (ваш Rank ${mine}, цель: Rank ${bad[0]}). Сила осталась наготове.`); continue; }
      if (!ranks.length || ranks.some((r) => !Number.isInteger(r))) mods.warn.push(`${name}: стол не знает ранг цели. Сила действует только против целей ${need}: проверьте сами.`);
    }
    if (arm.M) mods.M = true;
    if (arm.noTrouble) mods.noTrouble = true;
    mods.armed.push(a.slug);
    notes.push({ k: 'note', text: `${nameOf(ch.powerNames, a.slug)}: ${arm.l || 'эффект'}` });
  }
  if (attack && has(stats.dmgX, ability)) mods.dmgX = stats.dmgX[ability];
  for (const c of conds) {
    const d = CONDITIONS[c];
    if (d.noActions === 'all' || (Array.isArray(d.noActions) && d.noActions.includes(ability))) mods.warn.push(`${d.ru}: по правилам такое действие недоступно`);
  }
  return mods;
}

module.exports = {
  condSrc, RELIANCE, relianceOf, isDisabled, SIZES, SIZE_IDS, sizesFor, sizeOf, cellsOfSize, gradeOf, topGrades, topLevel, CONDITIONS, TAG_CHECKS, CONDITION_IDS, cleanConditions, cleanFx, computeStats, rollMods, condIds };
