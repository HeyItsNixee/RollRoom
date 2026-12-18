'use strict';

const ABILITIES = ['melee', 'agility', 'resilience', 'vigilance', 'ego', 'logic'];


const NOT_IMPLEMENTED = [
  'Попал ли удар: Defense врага приложение не спрашивает (Defense персонажа только показывается), сравнивайте Result с защитой сами',
  'Что ещё даёт Fantastic: приложение ставит метку «M» и удваивает урон; особые эффекты Fantastic у отдельных сил (оглушить цель, сбить с ног и т. п.) остаются текстом на карточке',
  'Эффекты сил и черт автоматизированы не у всех: стол умеет считать эффект сам у 105 из 406 сил и 41 из 134 черт и тегов каталога. У остальных эффект не сводится к числу на проверке, защите, урону или состоянию (перемещение, телепорт, создание предметов, копирование, разведка, нарратив) и показан только текстом',
  'Из эффектов с данными не считаются: действия, которые меняют чужие броски или чужие значения задним числом (Combat Support, Instant Replay, Rally On Me, Energy Absorption, Never Surrender, Let\'s Go, Hard to Kill), копирование и обмен силами (Copy, Clone, Swap), всё, что зависит от расстояния или позиции. Эффекты, которые действуют на врагов, показаны только строкой «Против него»',
  'Длительность («1 раунд», «до начала хода», «до конца сцены») сервер не отсчитывает совсем: состояния, эффекты от союзников и готовность силы к броску снимает игрок кнопкой ✕. Сами снимаются только состояния, у которых в книге есть прямое условие (Health или Focus выше 0, Bleeding при лечении) и эффект союзника, когда тот, кто его дал, перестал концентрироваться',
  'Обрыв концентрации автоматический только по состояниям: Demoralized, Stunned, Unconscious, Shattered обрывают всю концентрацию; Blinded и Deafened обрывают лишь три иллюзорные силы, про которые так прямо сказано (силы, которым нужны зрение или слух, но это не записано, остаются под контролем игрока). Отбрасывание, движение и прочие причины ставьте вручную кнопкой «Прервать всё»',
  'Доступ к листам устроен без учётных записей: «игрок» это ключ, который браузер создаёт и хранит у себя. Эта страница только для игроков, роли Narrator в ней нет (страница для Narrator будет отдельной). Потерянный ключ (очистка данных браузера) восстановить нельзя: персонажа можно получить заново только кодом передачи от другого игрока. Роль и ключ не проверяются ничем, кроме знания ключа; по обычному HTTP ключ в заголовках виден тому, кто слушает сеть',
  'Подробности заражения (Infected) и порядок инициативы: приложение бросает инициативу и показывает результат, но список очерёдности не строит',
  'Удвоение урона показывается при любом Fantastic на броске, а по книге оно положено только при Fantastic success (итог не ниже TN). TN приложение не знает: если итог ниже TN, это Fantastic failure и урона нет, и это решаете вы. То, что 6 M 6 даёт успех автоматически, приложение тоже не отмечает',
  'Половина урона у сил вроде Fast Attacks («успех: половина, Fantastic: полный»): книги не говорят, как округлять, приложение округляет вниз',
  'Karma в начале игры получает только персонаж с тегом Heroic (база = ранг), остальные начинают с 0 и зарабатывают её за день. Приложение смотрит на тег в списке черт листа: если на листе героя тега нет, у него будет 0, а число можно вписать вручную. Как Karma-Edge сочетается с уже применённым Trouble, в книге не сказано: Edge просто добавляется к проверке',
  'Exhausted: надбавка к цене силы (+5 Focus за каждые сутки) не ограничена правилом «не больше 5 × rank»',
  'Силы с параметром (например «Elemental Burst (Energy)»): стол узнаёт силу по названию и пробует до четырёх вариантов написания. Если Demiplane называет её иначе, у силы будет только название, без автоматики. Переименованные вами силы узнаются по книжному названию, оно написано мелко под вашим',
  'Stunts (проверено по тексту раздела Stunts, присланному пользователем 2026-11-18): приложение не следит за тем, как персонаж их учит (нужен Fantastic success с предпосылками, не больше одного станта за раз): станты приходят с листа Demiplane как уже выученные',
  'Stunts: под броском предлагаются только станты «к Fantastic». Какой обычный эффект Fantastic заменён, приложение не отмечает на цели; станты-замены и постоянные станты это только текст. Стоимость в Focus из текста (Venom Stun: 10 Focus за round, Elemental Exploit: 5 Focus на 1 Health DR) только показывается и не списывается; продолжительность Venom Stun не считается. Приложение не знает TN, Fantastic success это решение игрока',
  'Одна кнопка «бросок + Focus» у сил, которые и бросаются, и стоят Focus: заплатить Focus без броска у них больше нельзя. Силы с Concentration оставлены с двумя кнопками: книга не говорит, как концентрация и цена связаны',
  'Реакции: приложение раунды не считает, точки реакций сбрасываются «Бой окончен», «Долгий отдых» или нажатием. Combat Reflexes добавляет реакцию без ограничений. Always Ready и Fast Hands считаются как обычные реакции, хотя дополнительную можно потратить только на силу своей группы (Martial Arts или Ranged Weapons). Если у героя есть другой источник реакций, приложение его не знает: впишите число вручную.',
  'Концентрация: потраченный Focus = применённая сила = взятая концентрация. В книге Core о том, как цена и концентрация связаны, ничего не сказано, это решение стола, а не правило. Если мест нет, приложение спрашивает, какую концентрацию прекратить.',
  'Полученный урон вписывается итоговым числом (Damage Reduction вы учитываете сами): сервер не знает атаку Narrator и не вычитает Defense/DR. Anathema считает только Marvel die × 3, без бонусов.',
];

const FACES = 6;
const DICE_COUNT = 3;
const MAX_STACK = 9;

function makeDie(randomInt, marvel) {
  const value = randomInt(1, FACES + 1);
  const fantastic = marvel && value === 1;
  return { value, marvel, counts: fantastic ? FACES : value, fantastic };
}

function totalOf(dice, abilityMod, extraMod) {
  return dice.reduce((sum, d) => sum + d.counts, 0) + abilityMod + extraMod;
}

function faceLabel(d) {
  return d.fantastic ? 'M' : String(d.value);
}

function rollAbility(randomInt, abilityValue, extraMod) {
  const dice = [makeDie(randomInt, false), makeDie(randomInt, true), makeDie(randomInt, false)];
  return { dice, total: totalOf(dice, abilityValue, extraMod) };
}

function stack(n) {
  const v = Math.trunc(Number(n));
  return Number.isFinite(v) ? Math.max(0, Math.min(MAX_STACK, v)) : 0;
}

function netEdge(edge, trouble) {
  const net = stack(edge) - stack(trouble);
  if (net > 0) return { kind: 'edge', count: Math.min(net, DICE_COUNT) };
  if (net < 0) return { kind: 'trouble', count: Math.min(-net, DICE_COUNT) };
  return { kind: null, count: 0 };
}

function troubleOrder(dice) {
  return dice
    .map((_, i) => i)
    .sort((a, b) =>
      dice[b].counts - dice[a].counts
      || Number(dice[a].marvel) - Number(dice[b].marvel)
      || a - b);
}

const snap = (d) => ({ value: d.value, fantastic: d.fantastic });

const rankOf = (d) => d.counts * 2 + (d.fantastic ? 1 : 0);

function rerollDice(randomInt, dice, kind, indices) {
  const next = dice.map((d) => ({ ...d }));
  const changes = [];
  for (const i of indices) {
    const old = next[i];
    const rolled = makeDie(randomInt, old.marvel);
    const takeNew = kind === 'edge' ? rankOf(rolled) > rankOf(old) : rankOf(rolled) < rankOf(old);
    if (takeNew) next[i] = rolled;
    changes.push({ kind, index: i, from: snap(old), rolled: snap(rolled), to: snap(next[i]), kept: takeNew ? 'new' : 'old' });
  }
  return { dice: next, changes };
}

function isUltimate(dice) {
  return dice.length === DICE_COUNT && dice.every((d) => (d.marvel ? d.fantastic : d.value === FACES));
}

function applyTrouble(randomInt, dice, count) {
  const n = Math.max(0, Math.min(DICE_COUNT, Math.trunc(count)));
  if (isUltimate(dice)) return { dice: dice.map((d) => ({ ...d })), changes: [], ignored: true };
  let current = dice;
  const changes = [];
  for (let k = 0; k < n; k++) {
    const r = rerollDice(randomInt, current, 'trouble', [troubleOrder(current)[0]]);
    current = r.dice;
    changes.push(...r.changes);
  }
  return { dice: current.map((d) => ({ ...d })), changes, ignored: false };
}

function applyEdge(randomInt, dice, indices, allowed) {
  if (!Array.isArray(indices) || indices.length === 0) throw new Error('Выберите хотя бы один кубик.');
  if (indices.length > allowed) throw new Error(`Можно перебросить не больше, чем у вас осталось Edge (${allowed}).`);
  for (const i of indices) {
    if (!Number.isInteger(i) || i < 0 || i >= dice.length) throw new Error('Такого кубика нет.');
  }
  return rerollDice(randomInt, dice, 'edge', indices);
}

const ATTACK_ABILITIES = ['melee', 'agility', 'ego', 'logic'];
const MAX_MULTIPLIER = 20;

function attackOutcome({ dice, abilityValue, mult, dr, s = 1, f = 2, abFactor = 1, bonus = 0 }) {
  const marvel = dice.find((d) => d.marvel);
  const face = marvel.counts;
  const reduction = Math.abs(Math.trunc(Number(dr)) || 0);
  const effMult = mult - reduction;
  const blocked = effMult < 1;
  const abilityTerm = abilityValue * abFactor + bonus;
  const base = blocked ? 0 : Math.max(0, face * effMult + abilityTerm);
  const fantastic = marvel.fantastic === true;
  const factor = fantastic ? f : s;
  return {
    face, reduction, mult, effMult, blocked, abilityValue,
    abilityTerm,
    base,
    fantastic,
    factor,
    damage: Math.floor(base * factor),
  };
}

module.exports = {
  FACES, ABILITIES, ATTACK_ABILITIES, MAX_MULTIPLIER, NOT_IMPLEMENTED, DICE_COUNT, MAX_STACK,
  makeDie, totalOf, faceLabel, rollAbility, netEdge, troubleOrder, isUltimate, applyTrouble, applyEdge, attackOutcome,
};
