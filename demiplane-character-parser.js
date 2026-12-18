'use strict';

function flightText(src) {
  if (Array.isArray(src)) {
    return src.filter((part) => part && part[0] === 1).map((part) => part[1]).join('');
  }
  const re = /self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)/g;
  let out = '';
  let m;
  while ((m = re.exec(src))) out += JSON.parse(m[1]);
  return out;
}

function objectAt(text, start) {
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
    } else if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(start, i + 1);
  }
  throw new Error('Unbalanced JSON: the page data was cut off');
}

function findCharacter(src) {
  const text = flightText(src);
  let anchor = text.indexOf('"characterSheetContent"');
  if (anchor < 0) anchor = text.indexOf('"npcSheetContent"');
  if (anchor < 0) throw new Error('No characterSheetContent: not a character page, or not allowed to view it');
  const key = '"character":';
  const at = text.indexOf(key, anchor);
  if (at < 0) throw new Error('characterSheetContent has no character object');
  return JSON.parse(objectAt(text, at + key.length));
}

const ABILITIES = ['melee', 'agility', 'resilience', 'vigilance', 'ego', 'logic'];

let GRANTS = null;
function grantsTable() {
  if (GRANTS) return GRANTS;
  try {
    const t = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, 'origin-grants.json'), 'utf8'));
    GRANTS = { origins: t.origins || {}, professions: t.professions || {} };
  } catch (_) {
    GRANTS = { origins: {}, professions: {} };
  }
  return GRANTS;
}
const titleSlug = (slug) => slug.split('-').map((w) => (w ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');

function summarize(character) {
  const engines = (character.data && character.data.engines) || [];
  const value = (name) => {
    const e = engines.find((x) => x.name === name);
    return e ? e.value : undefined;
  };
  const slugs = (prefix) =>
    engines
      .map((e) => e.name)
      .filter((n) => typeof n === 'string' && n.startsWith(prefix) && n.endsWith('.eng'))
      .map((n) => n.slice(prefix.length, -4));

  const namesOf = (prefix) => {
    const map = Object.create(null);
    for (const e of engines) {
      if (typeof e.name !== 'string' || !e.name.startsWith(prefix) || !e.name.endsWith('.eng')) continue;
      const shown = e.args && typeof e.args.name === 'string' ? e.args.name : null;
      if (shown) map[e.name.slice(prefix.length, -4)] = shown;
    }
    return map;
  };

  const withTraitNotes = (map) => {
    for (const e of engines) {
      const m = typeof e.name === 'string' && typeof e.value === 'string' && e.value.trim() ? /^trait-([0-9a-f-]{36})[-_].*description$/.exec(e.name) : null;
      if (!m) continue;
      const t = engines.find((x) => typeof x.name === 'string' && x.name.startsWith('tabula/trait/') && x.name.endsWith('.eng') && (x.demiplaneEngineId === m[1] || (x.args && x.args.id === m[1])));
      if (!t) continue;
      const slug = t.name.slice('tabula/trait/'.length, -4);
      const base = map[slug] || (t.args && t.args.name) || slug;
      if (!base.includes(':')) map[slug] = base + ': ' + e.value.trim();
    }
    return map;
  };

  const reliance = Object.create(null);
  const relOf = new Map();
  for (const e of engines) {
    if (typeof e.name === 'string' && e.name.startsWith('power-reliance_')) {
      const kind = e.value === 'tech-reliance' ? 'tech' : e.value === 'magic-item-reliance' ? 'magic' : null;
      if (!kind) continue;
      relOf.set(e.name.slice('power-reliance_'.length), kind);
      if (e.args && typeof e.args.parentEngine === 'string') relOf.set(e.args.parentEngine, kind);
    }
  }
  for (const e of engines) {
    if (typeof e.name !== 'string' || !e.name.startsWith('tabula/power/') || !e.name.endsWith('.eng')) continue;
    const kind = relOf.get(e.demiplaneEngineId);
    if (kind) reliance[e.name.slice('tabula/power/'.length, -4)] = kind;
  }

  const byEngineName = new Map();
  for (const e of engines) if (typeof e.name === 'string') byEngineName.set(e.name, e);
  const truthy = (v) => v === 1 || v === true || v === '1' || v === 'true';
  const powerAlias = Object.create(null);
  for (const e of engines) {
    if (typeof e.name !== 'string' || !e.name.startsWith('tabula/power/') || !e.name.endsWith('.eng') || typeof e.demiplaneEngineId !== 'string') continue;
    const rec = byEngineName.get(`${e.demiplaneEngineId}-name`);
    if (!rec || typeof rec.value !== 'string' || !rec.value.trim()) continue;
    const flag = byEngineName.get(`${e.demiplaneEngineId}-name--overridden`);
    if (flag && !truthy(flag.value)) continue;
    powerAlias[e.name.slice('tabula/power/'.length, -4)] = rec.value.trim();
  }

  const bought = {};
  for (const a of ABILITIES) bought[a] = Number(value(`character_${a}_bought-ability`));
  const overridden = (name) => { const f = value(name + '--overridden'); return f === 1 || f === true || f === '1' || f === 'true'; };
  const abilityOverride = {}, defenseOverride = {};
  for (const a of ABILITIES) {
    const ab = Number(value(`character_${a}_ability-override`)), df = Number(value(`character_${a}_defense`));
    if (overridden(`character_${a}_ability-override`) && Number.isFinite(ab)) abilityOverride[a] = ab;
    if (overridden(`character_${a}_defense`) && Number.isFinite(df)) defenseOverride[a] = df;
  }

  const traitSlugs = slugs('tabula/trait/');
  const traitNameMap = withTraitNotes(namesOf('tabula/trait/'));
  const table = grantsTable();
  const have = new Set(traitSlugs);
  const grantedBy = [];
  for (const [kind, prefix] of [['origins', 'tabula/origin/'], ['professions', 'tabula/profession/']]) {
    for (const rec of engines) {
      if (typeof rec.name !== 'string' || !rec.name.startsWith(prefix) || !rec.name.endsWith('.eng')) continue;
      const slug = rec.name.slice(prefix.length, -4);
      const id = rec.demiplaneEngineId || (rec.args && rec.args.id) || null;
      const notes = Object.create(null);
      if (id) {
        for (const e of engines) {
          const m = typeof e.name === 'string' && typeof e.value === 'string' && e.value.trim()
            ? /^trait-([0-9a-f-]{36})[-_]([a-z0-9-]+?)-granted-.*description$/.exec(e.name) : null;
          if (m && m[1] === id) notes[m[2]] = e.value.trim();
        }
      }
      const row = Object.hasOwn(table[kind], slug) ? table[kind][slug] : null;
      const items = row ? [...row.traits, ...row.tags] : [];
      for (const slugOnly of Object.keys(notes)) if (!items.some((it) => it.slug === slugOnly)) items.push({ slug: slugOnly });
      for (const it of items) {
        if (have.has(it.slug) || !/^[a-z0-9][a-z0-9-]*$/.test(it.slug)) continue;
        have.add(it.slug);
        traitSlugs.push(it.slug);
        grantedBy.push(it.slug);
        const base = it.name || titleSlug(it.slug);
        if (notes[it.slug] && !base.includes(':')) traitNameMap[it.slug] = base + ': ' + notes[it.slug];
        else if (notes[it.slug]) traitNameMap[it.slug] = base.split(':')[0].trim() + ': ' + notes[it.slug];
        else if (it.name) traitNameMap[it.slug] = it.name;
      }
    }
  }

  return {
    uuid: character.uuid,
    name: value('character_name') || character.name,
    realName: value('character_real-name') || null,
    gender: typeof value('character_gender') === 'string' ? value('character_gender') : null,
    rank: Number(value('character_base-rank') ?? (character.formated_data?.format?.rank)),
    avatar: value('character_avatar') || character.avatar_url || null,
    avatarLarge: value('character_avatar-large') || null,
    karmaCurrent: value('character_karma_current') !== undefined ? Number(value('character_karma_current')) : null,
    healthCurrent: value('character_health_current') !== undefined ? Number(value('character_health_current')) : null,
    focusCurrent: value('character_focus_current') !== undefined ? Number(value('character_focus_current')) : null,
    boughtAbilities: bought,
    isNpc: character.is_npc === true,
    abilityOverride,
    defenseOverride,
    abilityPointsSpentRecorded: Number(value('character_ability-points_total--spent')),
    origin: slugs('tabula/origin/'),
    profession: slugs('tabula/profession/'),
    traits: traitSlugs,
    traitNames: traitNameMap,
    grantedTraits: grantedBy,
    powerSets: slugs('tabula/powerset/'),
    powers: slugs('tabula/power/'),
    powerNames: namesOf('tabula/power/'),
    powerAlias,
    reliance,
    updated: character.updated,
  };
}

function parseCharacterPage(src) {
  return summarize(findCharacter(src));
}

module.exports = { parseCharacterPage, findCharacter, summarize, flightText };

if (require.main === module) {
  const fs = require('fs');
  const file = process.argv[2];
  if (!file) {
    console.error('usage: node demiplane-character-parser.js <saved-page.html>');
    process.exit(1);
  }
  console.log(JSON.stringify(parseCharacterPage(fs.readFileSync(file, 'utf8')), null, 2));
}
