// Pathbuilder 2e JSON -> PF2e Leveler (creation plan + level plan)
// Pure functions, no DOM. Works in the browser page and in Node tests.
//
//   const state = analyze(pathbuilderJson, index)   // detects everything, proposes answers
//   const out = build(state, answers)                // { creation, plan, report }
//
// `answers` holds the user's choices for the gaps Pathbuilder doesn't record
// (level-1 skill picks, skill increases, apparitions, subclass, deity...).

const ATTRS = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const SKILLS = ['acrobatics', 'arcana', 'athletics', 'crafting', 'deception', 'diplomacy', 'intimidation', 'medicine', 'nature', 'occultism', 'performance', 'religion', 'society', 'stealth', 'survival', 'thievery'];
const RANK_NAMES = ['Untrained', 'Trained', 'Expert', 'Master', 'Legendary'];
const MIN_LEVEL_FOR_RANK = { 1: 1, 2: 2, 3: 7, 4: 15 };
const GRADUAL_LEVELS = [2, 3, 4, 5, 7, 8, 9, 10, 12, 13, 14, 15, 17, 18, 19, 20];
const STANDARD_BOOST_LEVELS = [5, 10, 15, 20];
const APPARITION_SLOTS = { 1: 2, 7: 3, 15: 4 };
const SUBCLASS_NOISE = new Set(['bloodline', 'school', 'of', 'the', 'cleric', 'doctrine', 'muse', 'order', 'instinct', 'patron', 'mystery', 'research', 'field', 'practice', 'racket', 'way', 'style', 'cause', 'methodology', 'innovation', 'study', 'hybrid', 'gate', 'eidolon', 'conscious', 'mind', 'edge', 'hunters', 'arcane']);

export function sluggify(name) {
  return String(name ?? '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
}

function norm(name) {
  return String(name ?? '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();
}

function coreWords(name) {
  return norm(name).replace(/[^a-z0-9 ]/g, ' ').split(' ').filter((w) => w && !SUBCLASS_NOISE.has(w)).join(' ');
}

function attrSlug(v) {
  return String(v ?? '').toLowerCase().slice(0, 3);
}

function rankFromProf(p) {
  return Math.max(0, Math.min(4, Math.floor(Number(p ?? 0) / 2)));
}

function ref(e, extra = {}) {
  return e ? { uuid: e.uuid, name: e.name, img: e.img, slug: e.slug, ...extra } : null;
}

// ---------------------------------------------------------------- lookups

function makeLookups(index) {
  const byName = (list) => {
    const m = new Map();
    for (const e of list) {
      const k = norm(e.name);
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(e);
    }
    return m;
  };
  const L = {
    ancestries: byName(index.ancestries),
    heritages: byName(index.heritages),
    backgrounds: byName(index.backgrounds),
    classes: byName(index.classes),
    feats: byName(index.feats),
    spells: byName(index.spells),
    deities: byName(index.deities),
    spellByUuid: new Map(index.spells.map((s) => [s.uuid, s])),
  };
  // names Pathbuilder changes (Paizo's product identity, remaster renames, spellings), from Pathmuncher's lists
  for (const k of ['ancestries', 'heritages', 'backgrounds', 'feats', 'deities']) L[k]._renames = index.renames?.feats ?? {};
  L.spells._renames = index.renames?.spells ?? {};
  return L;
}

function findIn(map, name) {
  const hits = findName(map, name);
  if (hits.length || !map._renames) return hits;
  const renamed = map._renames[String(name ?? '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim()];
  return renamed ? findName(map, renamed) : [];
}

function findName(map, name) {
  const k = norm(name);
  if (map.has(k)) return map.get(k);
  const stripped = k.replace(/\s*\((legacy|remaster)\)$/i, '');
  if (map.has(stripped)) return map.get(stripped);
  // the compendium tells same-named items apart with a suffix: "Blessed Blood (Nephilim)"
  if (!map._base) {
    map._base = new Map();
    for (const [key, list] of map) {
      const base = key.replace(/\s*\([^)]*\)$/, '');
      if (base !== key) { if (!map._base.has(base)) map._base.set(base, []); map._base.get(base).push(...list); }
    }
  }
  return map._base.get(stripped) ?? [];
}

function pickFeat(L, name, { category = null, traits = [] } = {}) {
  const hits = findIn(L.feats, name);
  if (hits.length <= 1) return hits[0] ?? null;
  const scored = hits.map((f) => {
    let s = 0;
    if (category && f.category === category) s += 4;
    for (const t of traits) if (t && f.traits.includes(t)) s += 2;
    return [s, f];
  });
  scored.sort((a, b) => b[0] - a[0]);
  return scored[0][1];
}

// ------------------------------------------------------------- feats

function classifyFeats(pb, L, cls, ancestry, dualCls = null) {
  const notes = [];
  const note = (level, text) => notes.push({ level, text });
  const picks = [];
  const children = [];
  (pb.feats ?? []).forEach((f, idx) => {
    const [name, choice, type, level, slot, , parent] = f;
    if (type === 'Heritage') return;
    if (type === 'Awarded Feat') { note('info', `${name}: granted automatically (class/background), skipped.`); return; }
    const slotLabel = String(slot ?? '');
    // a feat picked through another choice that is really a heritage (Chosen One, Adopted Ancestry...)
    if (parent && /heritage/i.test(String(type ?? ''))) { note('info', `${name}: a heritage picked through ${String(parent).replace(/^.*?Feat \d+$/, (m) => m)}; PF2e will ask for it when that feat is applied.`); return; }
    if (parent) { children.push({ name, choice, type, level: Number(level) || 1, slotLabel, parent: String(parent), idx }); return; }
    let key; let category = null;
    const dualRe = dualCls ? new RegExp(`^${dualCls.name}\\b`, 'i') : null;
    // Pathbuilder's Custom Feat Choice slots are labelled with an ID instead of a name
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(slotLabel)) { key = 'custom'; category = null; }
    else if (dualRe && (dualRe.test(slotLabel) || dualRe.test(String(type ?? '')))) { key = 'dual'; category = 'class'; }
    else if (/free archetype/i.test(slotLabel)) { key = 'archetype'; category = 'archetype'; }
    else if (/ancestry paragon/i.test(slotLabel)) key = 'paragon';
    else if (/general feat/i.test(slotLabel)) { key = 'general'; category = 'general'; }
    else if (/skill feat/i.test(slotLabel)) { key = 'skill'; category = 'skill'; }
    else if (/mythic/i.test(slotLabel)) key = 'mythic';
    else if (type === 'Ancestry Feat' || (ancestry && new RegExp(`^${ancestry.name}\\b`, 'i').test(slotLabel))) { key = 'ancestry'; category = 'ancestry'; }
    else if (type === 'Class Feat' || new RegExp(`^${cls.name}\\b`, 'i').test(slotLabel) || type === 'Archetype Feat') { key = 'class'; category = type === 'Archetype Feat' ? 'archetype' : 'class'; }
    else if (type === 'General Feat') { key = 'general'; category = 'general'; }
    else if (type === 'Skill Feat') { key = 'skill'; category = 'skill'; }
    else { note('warn', `${name}: unknown slot "${slotLabel || type}", skipped.`); return; }
    const feat = pickFeat(L, name, { category: key === 'paragon' ? 'ancestry' : category, traits: [key === 'dual' ? dualCls.slug : cls.slug, ancestry?.slug] });
    if (!feat) { note('error', `${name} (level ${level}, ${slotLabel || type}) wasn't found in the compendium. Add it by hand.`); return; }
    if (choice && !feat.sg && !(feat.skillChoiceFlag && skillSlugFromName(choice))) note('info', `${feat.name}: Pathbuilder choice "${choice}" — PF2e will ask for it when the feat is applied.`);
    picks.push({ key: `${Number(level) || 1}:${idx}`, key0: key, level: Number(level) || 1, feat, choice, slotLabel, childFeats: {} });
  });

  // Feats picked through another feat (Natural Ambition, General Training, Multitalented,
  // a dedication's skill feat...). Pathbuilder names the parent by its slot label, plus the
  // parent's name when it's nested further down.
  const findParent = (label) => [...picks].reverse().find((p) => p.slotLabel === label);
  // parents first, so grandchildren find their parent
  children.sort((a, b) => a.parent.length - b.parent.length);
  for (const c of children) {
    const parent = findParent(c.parent);
    const typeCat = { 'Skill Feat': 'skill', 'General Feat': 'general', 'Class Feat': 'class', 'Ancestry Feat': 'ancestry', 'Archetype Feat': 'archetype' }[c.type] ?? null;
    const feat = pickFeat(L, c.name, { category: typeCat, traits: [cls.slug, dualCls?.slug, ancestry?.slug] });
    if (!feat) { note('error', `${c.name} (level ${c.level}, from ${c.parent}) wasn't found in the compendium. Add it by hand.`); continue; }
    if (!parent) { note('warn', `${feat.name}: couldn't tell which feat granted it (${c.parent}); PF2e will ask when you apply.`); continue; }
    const flag = (parent.feat.fc ?? []).find((fl) => !(fl in parent.childFeats));
    if (flag) { parent.childFeats[flag] = feat.uuid; (parent.childNames ??= {})[flag] = feat.name; }
    else note('info', `${parent.feat.name}: PF2e will ask which feat it grants; Pathbuilder has ${feat.name}.`);
    picks.push({ key: `${c.level}:${c.idx}`, key0: 'child', level: c.level, feat, slotLabel: c.slotLabel, parentKey: parent.key, childFeats: {} });
  }
  return { picks, notes };
}

// ------------------------------------------------------------- analysis

export function analyze(input, index) {
  const pb = input?.build ?? input;
  if (!pb || typeof pb !== 'object' || !pb.class) throw new Error("This doesn't look like a Pathbuilder export (no class found).");
  const L = makeLookups(index);
  const notes = [];
  const note = (level, text) => notes.push({ level, text });
  const buildLevel = Number(pb.level) || 1;

  // ---- core picks
  const cls = findIn(L.classes, pb.class)[0] ?? null;
  if (!cls) throw new Error(`Class "${pb.class}" isn't in the PF2e compendium index.`);
  const classDef = index.classDefs[cls.slug] ?? null;
  if (!classDef) note('warn', `PF2e Leveler doesn't have a plan definition for ${cls.name}; only the level-1 file will be useful.`);
  let dualCls = null;
  if (pb.dualClass) {
    dualCls = findIn(L.classes, pb.dualClass)[0] ?? null;
    if (!dualCls) note('error', `Dual class "${pb.dualClass}" isn't in the PF2e compendium index; only ${cls.name} is converted.`);
    else if (dualCls.slug === cls.slug) dualCls = null;
  }
  const dualClassDef = dualCls ? index.classDefs[dualCls.slug] ?? null : null;
  if (dualCls && !dualClassDef) note('warn', `PF2e Leveler doesn't have a plan definition for ${dualCls.name}; its later feats won't be planned.`);

  const ancestry = findIn(L.ancestries, pb.ancestry)[0] ?? null;
  if (!ancestry) note('error', `Ancestry "${pb.ancestry}" wasn't found.`);

  let heritage = null;
  const hHits = findIn(L.heritages, pb.heritage);
  heritage = hHits.find((h) => h.ancestrySlug === ancestry?.slug) ?? hHits.find((h) => !h.ancestrySlug) ?? hHits[0] ?? null;
  if (pb.heritage && !heritage) note('error', `Heritage "${pb.heritage}" wasn't found.`);

  const background = findIn(L.backgrounds, pb.background)[0] ?? null;
  if (pb.background && !background) note('error', `Background "${pb.background}" wasn't found.`);

  // ---- deity / font / sanctification
  const deityName = pb.deity && !/^not set$/i.test(pb.deity) ? pb.deity : null;
  const deity = deityName ? findIn(L.deities, deityName)[0] ?? null : null;
  if (deityName && !deity) note('warn', `Deity "${deityName}" wasn't found; pick it below.`);
  const specials = (pb.specials ?? []).filter((s) => s && s !== 'Not Selected');
  const needsDeity = ['cleric', 'champion'].includes(cls.slug) || ['cleric', 'champion'].includes(dualCls?.slug);

  // ---- subclass (one per class)
  const featNames = (pb.feats ?? []).map((f) => f[0]);
  const pool = [...specials, ...featNames];
  const subclassFor = (c) => {
    const tag = c ? index.classDefs._subclassTags?.[c.slug] ?? null : null;
    const options = tag ? index.subclasses.filter((s) => s.tag === tag) : [];
    const found = options.length
      ? options.find((s) => pool.some((p) => norm(p) === norm(s.name)))
        ?? options.find((s) => pool.some((p) => coreWords(p) && coreWords(p) === coreWords(s.name)))
        ?? null
      : null;
    return { options, found };
  };
  const { options: subclassOptions, found: subclass } = subclassFor(cls);
  const { options: dualSubclassOptions, found: dualSubclass } = subclassFor(dualCls);

  // ---- variants
  const feats = pb.feats ?? [];
  const slotLabels = feats.map((f) => String(f[4] ?? ''));
  const freeArchetype = slotLabels.some((s) => /free archetype/i.test(s));
  const ancestralParagon = slotLabels.some((s) => /ancestry paragon/i.test(s));
  const boostMap = pb.abilities?.breakdown?.mapLevelledBoosts ?? {};
  const gradualBoosts = Object.keys(boostMap).some((k) => Number(k) > 1 && !STANDARD_BOOST_LEVELS.includes(Number(k)));
  const variants = { freeArchetype, ancestralParagon, gradualBoosts };

  // ---- feats (classified once; build() turns them into Leveler entries)
  const featInfo = classifyFeats(pb, L, cls, ancestry, dualCls);
  notes.push(...featInfo.notes);

  // ---- skills
  const finalRanks = {};
  for (const s of SKILLS) finalRanks[s] = rankFromProf(pb.proficiencies?.[s]);
  const deitySkill = needsDeity && deity?.skill ? String(deity.skill).toLowerCase() : null;
  const autoTrained = new Set([
    ...(cls.trainedSkills ?? []),
    ...(dualCls?.trainedSkills ?? []),
    ...(background?.trainedSkills ?? []),
    ...(subclass?.grantedSkills ?? []),
    ...(dualSubclass?.grantedSkills ?? []),
    ...(heritage?.grantedSkills ?? []),
  ].filter((s) => SKILLS.includes(s)));

  const bd = pb.abilities?.breakdown ?? {};
  const intBoosts = [...(bd.ancestryBoosts ?? []), ...(bd.ancestryFree ?? []), ...(bd.backgroundBoosts ?? []), ...(bd.classBoosts ?? []), ...(boostMap['1'] ?? [])]
    .filter((a) => attrSlug(a) === 'int').length;
  const intFlaws = (bd.ancestryFlaws ?? []).filter((a) => attrSlug(a) === 'int').length;
  const intModL1 = intBoosts - intFlaws;
  // dual class: the better of the two classes' extra skills
  // a background skill your class (or subclass, or deity) also trains gives one more pick, as in Leveler
  const classAuto = [...(cls.trainedSkills ?? []), ...(dualCls?.trainedSkills ?? []), ...(subclass?.grantedSkills ?? []), ...(dualSubclass?.grantedSkills ?? [])];
  const backgroundSkills = (background?.trainedSkills ?? []).filter((s) => SKILLS.includes(s));
  const freeSkillBase = Math.max(0, Math.max(cls.additionalSkills ?? 0, dualCls?.additionalSkills ?? 0) + intModL1);
  const freeSkillCount = freeSkillBase + backgroundSkills.filter((s) => classAuto.includes(s) || s === deitySkill).length;

  // Intelligence gains after level 1 (each +1 modifier = one new trained skill and one language)
  const intGains = {};
  let intMod = intModL1;
  for (let lv = 2; lv <= Math.min(20, buildLevel); lv++) {
    if (!(boostMap[lv] ?? []).some((x) => attrSlug(x) === 'int')) continue;
    const next = intMod < 4 ? intMod + 1 : intMod + 0.5;
    const gain = Math.trunc(next) - Math.trunc(intMod);
    intMod = next;
    if (gain > 0) intGains[lv] = gain;
  }

  // dual class: a skill increase at every level either class gets one
  const increaseLevels = [...new Set([...(classDef?.skillIncreaseSchedule ?? []), ...(dualClassDef?.skillIncreaseSchedule ?? [])])]
    .filter((l) => l <= buildLevel).sort((x, y) => x - y);
  const classSlugs = [cls.slug, dualCls?.slug].filter(Boolean);
  const featureGrants = specials.map((n) => index.features?.[String(n).toLowerCase()]).filter((g) => g && g.level > 1
    && (!g.traits.length || g.traits.some((t) => classSlugs.includes(t))));
  const timeline = buildSkillTimeline({ featPicks: featInfo.picks, intGains, increaseLevels, buildLevel, featureGrants });

  // languages: level 1 gets ancestry extras + Int; the rest arrive with Int gains
  const grantedLangs = new Set(ancestry?.languages ?? []);
  const pbLangs = (pb.languages ?? []).filter((l) => l && !/none selected/i.test(l)).map(sluggify).filter((l) => !grantedLangs.has(l));
  const l1LangCount = (ancestry?.addLangs ?? 0) + Math.max(0, intModL1);
  const langDefaults = { level1: pbLangs.slice(0, l1LangCount), byLevel: {} };
  let li = l1LangCount;
  for (const [lv, n] of Object.entries(intGains)) { langDefaults.byLevel[lv] = pbLangs.slice(li, li + n); li += n; }

  const skillState = { finalRanks, autoTrained: [...autoTrained], deitySkill, freeSkillCount, timeline, freeSkillBase, backgroundSkills, classAuto };
  const skillProposal = proposeSkills(skillState);
  const proposalCheck = checkSkills(skillState, skillProposal);
  void proposalCheck;

  // ---- apparitions
  let apparitionSlots = 0;
  if (cls.slug === 'animist' || dualCls?.slug === 'animist') {
    for (const [lvl, n] of Object.entries(APPARITION_SLOTS)) if (buildLevel >= Number(lvl)) apparitionSlots = n;
  }

  // ---- divine font / sanctification defaults
  const fonts = (deity?.font ?? []).map((f) => (/harm/i.test(f) ? 'harmful' : 'healing'));
  const fontFromSpecials = specials.some((s) => /harmful font/i.test(s)) ? 'harmful' : specials.some((s) => /healing font/i.test(s)) ? 'healing' : null;
  const sanctOptions = deity?.sanctification?.what ?? [];
  const sanctFromSpecials = specials.find((s) => /^(holy|unholy)$/i.test(s))?.toLowerCase() ?? null;

  // ---- questions the page should ask
  const questions = [];
  if (subclassOptions.length && !subclass) questions.push('subclass');
  if (dualSubclassOptions.length && !dualSubclass) questions.push('dualSubclass');
  if (needsDeity && !deity) questions.push('deity');
  const hasCleric = cls.slug === 'cleric' || dualCls?.slug === 'cleric';
  if (hasCleric && !(fontFromSpecials || fonts.length === 1)) questions.push('divineFont');
  if (needsDeity && sanctOptions.length > 1 && !sanctFromSpecials) questions.push('sanctification');
  if (apparitionSlots) questions.push('apparitions');
  if (isFullListCaster({ classDef, index, cls }) || (dualCls && isFullListCaster({ classDef: dualClassDef, index, cls: dualCls }))) questions.push('fullList');
  questions.push('skills');

  return {
    pb, index, L, notes, buildLevel, cls, classDef, ancestry, heritage, background,
    specials, variants, finalRanks, autoTrained: [...autoTrained], deitySkill, freeSkillCount, freeSkillBase, backgroundSkills, classAuto, increaseLevels,
    pbLores: (pb.lores ?? []).map((l) => loreSlug(l[0])),
    timeline, intGains, pbLangs, l1LangCount, featPicks: featInfo.picks,
    subclassOptions, needsDeity, apparitionSlots, questions, hasCleric,
    dual: dualCls ? { cls: dualCls, classDef: dualClassDef, subclassOptions: dualSubclassOptions } : null,
    defaults: {
      subclassUuid: subclass?.uuid ?? null,
      dualSubclassUuid: dualSubclass?.uuid ?? null,
      deityUuid: deity?.uuid ?? null,
      divineFont: fontFromSpecials ?? (fonts.length === 1 ? fonts[0] : fonts[0] ?? null),
      sanctification: sanctFromSpecials ?? (sanctOptions.length === 1 ? sanctOptions[0] : null),
      apparitions: [],
      primaryApparition: null,
      level1Skills: skillProposal.level1Skills,
      slots: skillProposal.slots,
      languages: langDefaults,
      fullList: true,
      dualFullList: true,
    },
  };
}

// ---------------------------------------------------------------- skills
//
// The skill timeline lists every moment a character gains skill training or a
// rank, in level order. Pathbuilder only keeps final ranks, so the page asks the
// user to fill each slot; proposeSkills() pre-fills a guess that reaches them.
//
//   fixed : a feat trains a named skill (if already trained, the feat gives a free pick instead)
//   slot  : one choice — kind 'feat' (options list or 'any'), 'int' (any), 'inc' (skill increase)

export function buildSkillTimeline({ featPicks, intGains, increaseLevels, buildLevel, featureGrants = [] }) {
  const events = [];
  for (const p of featPicks) {
    const sg = p.feat.sg;
    if (!sg || p.level > buildLevel) continue;
    for (const skill of sg.f ?? []) {
      events.push({ type: 'fixed', id: `fx:${p.key}:${skill}`, level: p.level, skill, toRank: sg.r?.[skill] ?? 1, upgrade: (sg.u ?? []).includes(skill), source: p.feat.name, featKey: p.key });
      // ranks that rise on their own later (Acrobat Dedication: master at 7, legendary at 15); PF2e applies these itself
      for (const [lv, rank] of sg.steps?.[skill] ?? []) {
        if (lv > p.level && lv <= buildLevel) events.push({ type: 'fixed', id: `fx:${p.key}:${skill}:${lv}`, level: lv, skill, toRank: rank, source: p.feat.name, featKey: p.key, auto: true });
      }
    }
    (sg.c ?? []).forEach((c, n) => events.push({
      type: 'slot', kind: 'feat', id: `ft:${p.key}:${n}`, level: p.level, options: c.o, flag: c.flag, values: c.v ?? {},
      source: p.feat.name, label: c.label ?? (Array.isArray(c.o) ? c.o.map(cap).join(' or ') : 'a skill of your choice'), featKey: p.key,
    }));
  }
  // class features that train a named skill (Exemplar epithets...); if it's already trained you pick another
  for (const g of featureGrants) {
    if (g.level > buildLevel) continue;
    for (const [skill, rank] of Object.entries(g.skills)) events.push({ type: 'fixed', id: `fx:cf-${sluggify(g.name)}:${skill}`, level: g.level, skill, toRank: rank, source: g.name, featKey: null, feature: true });
  }
  for (const [lv, n] of Object.entries(intGains)) {
    for (let k = 0; k < n; k++) events.push({ type: 'slot', kind: 'int', id: `int:${lv}:${k}`, level: Number(lv), options: 'any', source: 'Intelligence increase', label: 'a new trained skill' });
  }
  for (const lv of increaseLevels) events.push({ type: 'slot', kind: 'inc', id: `inc:${lv}`, level: lv, options: 'any', source: 'Skill increase', label: 'raise one skill' });
  const order = { fixed: 0, feat: 1, int: 2, inc: 3 };
  events.sort((a, b) => a.level - b.level || order[a.type === 'fixed' ? 'fixed' : a.kind] - order[b.type === 'fixed' ? 'fixed' : b.kind]);
  return events;
}

function cap(s) { return s.charAt(0).toUpperCase() + s.slice(1); }

// Replays the timeline with a set of answers. Returns per-event results and final ranks.
export function checkSkills(st, answers) {
  const auto = autoSet(st, answers);
  const level1 = answers.level1Skills ?? [];
  const slots = answers.slots ?? {};
  const problems = [];
  const ranks = {};
  for (const s of SKILLS) ranks[s] = 0;
  for (const s of auto) ranks[s] = 1;
  for (const s of level1) {
    if (ranks[s] >= 1) problems.push(`Level 1: ${cap(s)} is already trained, so picking it wastes a pick.`);
    ranks[s] = Math.max(ranks[s], 1);
  }
  const allowed = freeSkillsFor(st, answers);
  if (level1.length > allowed) problems.push(`You picked ${level1.length} level-1 skills; the build allows ${allowed}.`);
  const results = {};
  const replacements = [];
  for (const ev of st.timeline) {
    if (ev.type === 'fixed') {
      if (ev.toRank >= 2) { ranks[ev.skill] = Math.max(ranks[ev.skill], ev.toRank); continue; }
      if (ev.upgrade && ranks[ev.skill] >= 1) { ranks[ev.skill] = Math.max(ranks[ev.skill], 2); continue; }
      if (ranks[ev.skill] >= 1) {
        // already trained: the feat lets you pick another skill instead
        const repId = `rep:${ev.id}`;
        replacements.push({ ...ev, id: repId, kind: 'rep', options: 'any', label: `${cap(ev.skill)} was already trained: pick another skill` });
        const pick = slots[repId];
        results[repId] = trainOne(pick, ranks, ev.level, problems, `${ev.source} (level ${ev.level})`);
      } else ranks[ev.skill] = 1;
      continue;
    }
    const pick = slots[ev.id] ?? null;
    if (!pick) { results[ev.id] = null; continue; }
    if (ev.kind === 'inc') {
      if (pick.endsWith('-lore')) { results[ev.id] = { skill: pick, toRank: null }; continue; }
      const to = ranks[pick] + 1;
      if (to > 4) { problems.push(`Level ${ev.level}: ${cap(pick)} is already Legendary.`); continue; }
      if (MIN_LEVEL_FOR_RANK[to] > ev.level) { problems.push(`Level ${ev.level}: ${cap(pick)} can't reach ${RANK_NAMES[to]} before level ${MIN_LEVEL_FOR_RANK[to]}.`); continue; }
      ranks[pick] = to;
      results[ev.id] = { skill: pick, toRank: to };
    } else {
      if (Array.isArray(ev.options) && !ev.options.includes(pick)) { problems.push(`Level ${ev.level}: ${ev.source} can't train ${cap(pick)}.`); continue; }
      results[ev.id] = trainOne(pick, ranks, ev.level, problems, `${ev.source} (level ${ev.level})`);
    }
  }
  const mismatches = SKILLS.filter((s) => ranks[s] !== st.finalRanks[s]);
  return { ranks, problems, mismatches, results, replacements };
}

function skillLabelText(slug) { return slug.endsWith('-lore') ? slug.replace(/-lore$/, '').split('-').map(cap).join(' ') + ' Lore' : cap(slug); }

export function freeSkillsFor(st, answers = {}) {
  if (st.freeSkillBase == null) return st.freeSkillCount;
  const deity = answers.deitySkill ?? st.deitySkill;
  return st.freeSkillBase + (st.backgroundSkills ?? []).filter((s) => (st.classAuto ?? []).includes(s) || s === deity).length;
}

export function autoSet(st, answers = {}) {
  const set = new Set(st.autoTrained);
  const deity = answers.deitySkill ?? st.deitySkill;
  if (deity && SKILLS.includes(deity)) set.add(deity);
  return set;
}

export function loreSlug(name) {
  const n = String(name ?? '').replace(/^lore:\s*/i, '').replace(/\s*lore$/i, '');
  return `${sluggify(n)}-lore`;
}

export function skillSlugFromName(name) {
  const n = String(name ?? '').trim();
  if (/^lore:|\blore$/i.test(n)) return loreSlug(n);
  const s = n.toLowerCase();
  return SKILLS.includes(s) ? s : null;
}

function trainOne(skill, ranks, level, problems, where) {
  if (!skill) return null;
  if (skill.endsWith('-lore')) return { skill, toRank: 1 };
  if (ranks[skill] >= 1) { problems.push(`${where}: ${cap(skill)} is already trained.`); return null; }
  ranks[skill] = 1;
  return { skill, toRank: 1 };
}

// Turns a file from the Pathbuilder bookmark (exact per-level picks) into answers.
// Pathbuilder shows a "Skill Training" slot for every grant, including fixed ones (Bouncy Goblin's
// Acrobatics), so a pick that matches a fixed grant at that level is that grant, not a free pick.
// Picks Pathbuilder doesn't show a slot for (a background skill your class also trains, an Exemplar
// epithet's skill you already had) are filled afterwards from the skills Pathbuilder ends with.
export function answersFromPicks(st, file) {
  const notes = [];
  const out = { level1Skills: [], slots: {} };
  if (file?.format !== 'pathbuilder-picks') throw new Error("That file isn't from the Pathbuilder bookmark.");
  const taken = new Set();
  const free = (pred) => st.timeline.find((e) => e.type === 'slot' && !taken.has(e.id) && pred(e));
  const fixedAt = (lv) => st.timeline.filter((e) => e.type === 'fixed' && !e.auto && (lv <= 1 ? e.level <= 1 : e.level === lv) && (e.toRank ?? 1) <= 1);
  const auto = autoSet(st, {});
  const allowed = freeSkillsFor(st, {});
  const deferred = [];
  for (const slot of file.slots ?? []) {
    const picks = (slot.picks ?? []).map((p) => ({ ...p, slug: skillSlugFromName(p.skill) }));
    for (const p of picks) {
      if (!p.slug) { notes.push(`Level ${slot.level}: "${p.skill}" isn't a skill the converter knows; skipped.`); continue; }
      const kind = /increase/i.test(slot.slot) ? 'inc' : /intelligence/i.test(slot.slot) ? 'int' : /deity/i.test(slot.slot) ? 'deity' : 'train';
      if (kind === 'deity') { out.deitySkill = p.slug; continue; }
      if (kind === 'train') {
        // the fixed grant itself
        const own = fixedAt(slot.level).find((f) => f.skill === p.slug && !taken.has(f.id));
        if (own) { taken.add(own.id); continue; }
      }
      let ev = null;
      if (kind === 'inc') ev = free((e) => e.kind === 'inc' && e.level === slot.level);
      else if (kind === 'int') ev = free((e) => e.kind === 'int' && e.level === slot.level);
      else {
        const lvOk = (e) => (slot.level <= 1 ? e.level <= 1 : e.level === slot.level);
        ev = free((e) => lvOk(e) && e.kind === 'feat' && Array.isArray(e.options) && e.options.includes(p.slug))
          ?? (slot.level > 1 ? free((e) => lvOk(e) && e.kind === 'feat' && e.options === 'any') : null);
        if (!ev && slot.level <= 1) { deferred.push(p.slug); continue; }
        if (!ev) {
          const fx = fixedAt(slot.level).find((f) => !taken.has(`rep:${f.id}`));
          if (fx) { taken.add(`rep:${fx.id}`); out.slots[`rep:${fx.id}`] = p.slug; continue; }
        }
      }
      if (!ev) { notes.push(`Level ${slot.level}: no matching slot for ${p.skill} (${slot.slot}).`); continue; }
      taken.add(ev.id);
      out.slots[ev.id] = p.slug;
    }
  }
  // level-1 free picks first, then the "pick another" slot of a level-1 grant you already had
  for (const sk of deferred) {
    if (out.level1Skills.length < allowed) { out.level1Skills.push(sk); continue; }
    const fx = fixedAt(1).find((f) => auto.has(f.skill) && !taken.has(`rep:${f.id}`));
    if (fx) { taken.add(`rep:${fx.id}`); out.slots[`rep:${fx.id}`] = sk; } else out.level1Skills.push(sk);
  }
  fillGaps(st, out, notes);
  return { answers: out, notes };
}

// Fills training slots the picks left empty with skills Pathbuilder shows as trained but nothing trains yet.
function fillGaps(st, out, notes) {
  for (let pass = 0; pass < 4; pass++) {
    const run = checkSkills(st, out);
    const missing = SKILLS.filter((s) => st.finalRanks[s] >= 1 && run.ranks[s] === 0);
    if (!missing.length) return;
    const allowed = freeSkillsFor(st, out);
    if (out.level1Skills.length < allowed) {
      const sk = missing[0];
      out.level1Skills.push(sk);
      notes.push(`Level 1: Pathbuilder doesn't show where ${cap(sk)} was picked (probably a background skill your class also trains); added it to your level-1 skills.`);
      continue;
    }
    const open = [...st.timeline.filter((e) => e.type === 'slot' && e.kind !== 'inc'), ...run.replacements]
      .find((e) => !out.slots[e.id] && (e.options === 'any' || (Array.isArray(e.options) && e.options.includes(missing[0]))));
    if (!open) return;
    out.slots[open.id] = missing[0];
    notes.push(`Level ${open.level}: Pathbuilder doesn't show the pick for ${open.source}; used ${cap(missing[0])}, the trained skill left over.`);
  }
}

// Greedy guess: train skills Pathbuilder shows as trained, raise the rest with increases.
export function proposeSkills(st) {
  const auto = autoSet(st, {});
  const ranks = {};
  for (const s of SKILLS) ranks[s] = auto.has(s) ? 1 : 0;
  const need = (s) => st.finalRanks[s] >= 1 && ranks[s] === 0;
  const byNeed = (list) => list.filter(need).sort((a, b) => st.finalRanks[b] - st.finalRanks[a]);
  const slots = {};

  // level-1 feat choices and fixed grants come before free picks
  const l1 = st.timeline.filter((e) => e.level <= 1);
  for (const ev of l1) {
    if (ev.type !== 'fixed') continue;
    if (ranks[ev.skill] >= 1 && (ev.toRank ?? 1) <= 1) {
      const pick = byNeed(SKILLS)[0] ?? null;
      if (pick) { slots[`rep:${ev.id}`] = pick; ranks[pick] = 1; }
    } else ranks[ev.skill] = Math.max(ranks[ev.skill], ev.toRank ?? 1);
  }
  for (const ev of l1.filter((e) => e.type === 'slot')) {
    const pick = byNeed(ev.options === 'any' ? SKILLS : ev.options)[0] ?? null;
    if (pick) { slots[ev.id] = pick; ranks[pick] = 1; }
  }
  const level1Skills = byNeed(SKILLS).slice(0, freeSkillsFor(st, {}));
  for (const s of level1Skills) ranks[s] = 1;

  const later = st.timeline.filter((e) => e.level > 1);
  later.forEach((ev, idx) => {
    if (ev.type === 'fixed') {
      if (ev.toRank >= 2) { ranks[ev.skill] = Math.max(ranks[ev.skill], ev.toRank); return; }
      if (ev.upgrade && ranks[ev.skill] >= 1) { ranks[ev.skill] = Math.max(ranks[ev.skill], 2); return; }
      if (ranks[ev.skill] >= 1) {
        const pick = byNeed(SKILLS)[0] ?? null;
        if (pick) { slots[`rep:${ev.id}`] = pick; ranks[pick] = 1; }
      } else ranks[ev.skill] = 1;
      return;
    }
    if (ev.kind !== 'inc') {
      let pick = byNeed(ev.options === 'any' ? SKILLS : ev.options)[0] ?? null;
      if (!pick && Array.isArray(ev.options)) pick = ev.options.find((s) => ranks[s] === 0) ?? null;
      if (pick) { slots[ev.id] = pick; ranks[pick] = 1; }
      return;
    }
    // skill increase: train an untrained skill only when later training slots can't cover them all
    const futureTraining = later.slice(idx + 1).filter((e) => e.type === 'slot' && e.kind !== 'inc').length;
    const untrained = byNeed(SKILLS);
    const raisable = SKILLS.filter((s) => ranks[s] >= 1 && ranks[s] < st.finalRanks[s] && MIN_LEVEL_FOR_RANK[ranks[s] + 1] <= ev.level)
      .sort((a, b) => (st.finalRanks[b] - ranks[b]) - (st.finalRanks[a] - ranks[a]));
    let pick = null;
    if (untrained.length > futureTraining) pick = untrained[0];
    else pick = raisable[0] ?? untrained[0] ?? null;
    if (pick) { slots[ev.id] = pick; ranks[pick] += 1; }
  });
  return { level1Skills, slots };
}

// ---------------------------------------------------------------- build

export function build(state, answers = {}) {
  const a = { ...state.defaults, ...answers };
  const { pb, index, L, cls, classDef, buildLevel, variants } = state;
  const report = [...state.notes];
  const note = (level, text) => report.push({ level, text });
  const bd = pb.abilities?.breakdown ?? {};
  const boostMap = bd.mapLevelledBoosts ?? {};

  const subclass = state.subclassOptions.find((s) => s.uuid === a.subclassUuid) ?? null;
  const dual = state.dual;
  const dualSubclass = dual ? dual.subclassOptions.find((s) => s.uuid === a.dualSubclassUuid) ?? null : null;
  const deity = index.deities.find((d) => d.uuid === a.deityUuid) ?? null;
  if (state.subclassOptions.length && !subclass) note('warn', 'No subclass chosen; pick it in the wizard (doing so clears level-1 spells, so pick it before checking spells).');
  if (dual && dual.subclassOptions.length && !dualSubclass) note('warn', `No ${dual.cls.name} subclass chosen; pick it in the wizard.`);
  if (dual) note('warn', `Dual class (${cls.name} / ${dual.cls.name}): turn on PF2e Leveler's "Dual Class Support" setting in the Foundry world before importing, or Leveler will ignore the second class.`);
  const classEntry = (c) => ({
    ...ref(c),
    publication: c.publication ?? null,
    sourcePack: c.sourcePack ?? 'pf2e.classes',
    sourcePackage: c.sourcePackage ?? 'pf2e',
    keyAbility: [...(c.keyAbility ?? [])],
    subclassTag: c.subclassTag ?? null,
  });
  const subclassEntry = (sub, def) => (sub ? {
    ...ref(sub),
    tradition: sub.tradition ?? def?.spellcasting?.tradition ?? null,
    spellUuids: sub.spellUuids ?? [],
    grantedSkills: sub.grantedSkills ?? [],
    grantedLores: sub.grantedLores ?? [],
    choiceSets: [],
    choices: {},
    choiceCurricula: {},
    curriculum: sub.curriculum ?? null,
  } : null);

  // ------------------------------------------------ creation (level 1)
  const handler = emptyHandler();
  const dualHandler = emptyHandler();
  const creation = {
    version: 1,
    ancestry: state.ancestry ? ref(state.ancestry, { traits: state.ancestry.traits }) : null,
    heritage: state.heritage ? ref(state.heritage, { traits: state.heritage.traits, grantedSkills: state.heritage.grantedSkills ?? [] }) : null,
    mixedAncestry: null,
    background: state.background ? ref(state.background) : null,
    class: classEntry(cls),
    dualClass: dual ? classEntry(dual.cls) : null,
    flexiblePreparation: false,
    dualFlexiblePreparation: false,
    subclass: subclassEntry(subclass, classDef),
    dualSubclass: subclassEntry(dualSubclass, dual?.classDef),
    classSelections: { class: handler, dualClass: dualHandler },
    alternateAncestryBoosts: false,
    boosts: { free: [] },
    languages: [],
    lores: [],
    selectedLoreSkills: [],
    skills: [...(a.level1Skills ?? [])],  // feat picks at level 1 are appended below
    ancestryFeat: null,
    ancestryParagonFeat: null,
    classFeat: null,
    dualClassFeat: null,
    skillFeat: null,
    mythicCalling: null,
    grantedFeatSections: [],
    grantedFeatChoices: {},
    featGrants: [],
    spells: { cantrips: [], rank1: [] },
    dualSpells: { cantrips: [], rank1: [] },
    curriculumSpells: { cantrips: [], rank1: [] },
    dualCurriculumSpells: { cantrips: [], rank1: [] },
    equipment: [],
  };

  // deity & friends
  const usesDeity = (c) => ['cleric', 'champion'].includes(c?.slug);
  const deityHandlers = [usesDeity(cls) && [handler, cls], dual && usesDeity(dual.cls) && [dualHandler, dual.cls]].filter(Boolean);
  if (deity) for (const [h, c] of deityHandlers) {
    h.deity = {
      uuid: deity.uuid, name: deity.name, img: deity.img,
      font: (deity.font ?? []).map((f) => (/harm/i.test(f) ? 'harmful' : 'healing')),
      sanctification: deity.sanctification ?? {},
      domains: deity.domains ?? { primary: [], alternate: [] },
      skill: a.deitySkill ?? (deity.skill ? String(deity.skill).toLowerCase() : null),
    };
    if (c.slug === 'cleric') h.divineFont = a.divineFont ?? null;
    h.sanctification = a.sanctification ?? null;
  }

  // Exemplar ikons: the three Pathbuilder lists among the specials
  const exemplarHandler = cls.slug === 'exemplar' ? handler : dual?.cls.slug === 'exemplar' ? dualHandler : null;
  if (exemplarHandler) {
    const picked = (index.ikons ?? []).filter((k) => state.specials.some((sp) => norm(sp) === norm(k.name))).slice(0, 3);
    exemplarHandler.ikons = picked.map((k) => ({ uuid: k.uuid, name: k.name, img: k.img }));
    if (picked.length < 3) note('warn', `Pick ${3 - picked.length} more ikon${picked.length === 2 ? '' : 's'} in the wizard (found ${picked.map((k) => k.name).join(', ') || 'none'} in Pathbuilder).`);
  }

  // apparitions
  const animistHandler = cls.slug === 'animist' ? handler : dual?.cls.slug === 'animist' ? dualHandler : null;
  if (animistHandler) {
    const chosen = (a.apparitions ?? []).map((u) => index.apparitions.find((x) => x.uuid === u)).filter(Boolean);
    const firstTwo = chosen.slice(0, 2);
    animistHandler.apparitions = firstTwo.map((x) => ({ uuid: x.uuid, name: x.name, img: x.img, lores: x.lores ?? [], spells: x.spells ?? {}, vesselSpell: x.vesselSpell ?? null }));
    animistHandler.primaryApparition = firstTwo.some((x) => x.uuid === a.primaryApparition) ? a.primaryApparition : firstTwo[0]?.uuid ?? null;
    if (firstTwo.length < 2) note('warn', 'Pick two apparitions in the wizard (Pathbuilder doesn\'t name them).');
  }

  // mirror handler selections at the top level, like Leveler does
  for (const [k, v] of Object.entries(handler)) creation[k] = structuredClone(v);

  // boosts
  const ancFree = (bd.ancestryFree ?? []).map(attrSlug);
  creation.boosts.ancestry = ancFree;
  creation.alternateAncestryBoosts = !!(state.ancestry?.hasFixedBoosts && ancFree.length >= 2 && !(bd.ancestryBoosts ?? []).length);
  creation.boosts.background = (bd.backgroundBoosts ?? []).map(attrSlug);
  creation.boosts.class = pb.keyability ? [attrSlug(pb.keyability)] : (bd.classBoosts ?? []).map(attrSlug);
  creation.boosts.free = (boostMap['1'] ?? []).map(attrSlug);
  if (dual) {
    // the second class's key attribute boost: Pathbuilder lists it after the first class's
    const classBoosts = (bd.classBoosts ?? []).map(attrSlug);
    const dualKey = classBoosts.find((x, i) => i > 0 || x !== creation.boosts.class[0])
      ?? (dual.cls.keyAbility?.length === 1 ? dual.cls.keyAbility[0] : null);
    creation.boosts.dualClass = dualKey ? [dualKey] : [];
    if (!dualKey) note('warn', `Pick ${dual.cls.name}'s key attribute boost in the wizard (Pathbuilder's file doesn't say which).`);
  }


  // lores: report only — Leveler derives granted lores itself
  const lores = (pb.lores ?? []).map((l) => `${l[0]} Lore (${RANK_NAMES[rankFromProf(l[1])]})`);
  if (lores.length) note('info', `Lores in Pathbuilder: ${lores.join(', ')}. Leveler adds background/apparition/feat lores itself; add any free-pick lores in the skills step.`);

  // ------------------------------------------------ feats
  const plan = {
    version: 1,
    classSlug: cls.slug,
    dualClassSlug: dual?.cls.slug ?? null,
    apparitions: [],
    levels: {},
    importedFrom: { source: 'pathbuilder', name: pb.name ?? null, level: buildLevel },
  };
  for (let l = 2; l <= 20; l++) plan.levels[l] = {};
  const lvl = (l) => plan.levels[l];
  const push = (l, key, entry) => { (lvl(l)[key] ??= []).length = 0; lvl(l)[key].push(entry); };

  const skillRun = checkSkills(state, a);
  const res = skillRun.results;
  let featCount = 0;
  const featEntries = {};
  const childOf = new Map(state.featPicks.filter((p) => p.parentKey).map((p) => [p.key, p]));
  for (const p of state.featPicks) {
    const feat = p.feat;
    featCount++;
    // flagged choices (e.g. Rogue Dedication's Stealth/Thievery) are stored on the feat so PF2e applies them
    const choices = { ...(p.childFeats ?? {}) };
    // a feat that just picks a skill (Assurance): Pathbuilder's choice goes straight on the feat
    const pickedSkill = feat.skillChoiceFlag && p.choice ? skillSlugFromName(p.choice) : null;
    if (pickedSkill && !pickedSkill.endsWith('-lore')) choices[feat.skillChoiceFlag] = pickedSkill;
    const extraTraining = [];
    for (const ev of state.timeline.filter((e) => e.featKey === p.key && e.type === 'slot')) {
      const r = res[ev.id];
      if (!r) continue;
      // a granted (child) feat's own choices can't be pre-set; PF2e asks when it's added
      if (ev.flag && !p.parentKey) choices[ev.flag] = ev.values?.[r.skill] ?? r.skill;
      else extraTraining.push(r);
      if (ev.flag && p.parentKey) note('info', `${feat.name} (level ${p.level}): when PF2e asks for ${ev.label}, pick ${skillLabelText(r.skill)}.`);
    }
    for (const rep of skillRun.replacements.filter((e) => e.featKey === p.key)) if (res[rep.id]) extraTraining.push(res[rep.id]);

    if (p.parentKey) {
      for (const n of Object.values(p.childNames ?? {})) note('info', `${feat.name} (level ${p.level}): when PF2e asks which feat it grants, pick ${n}.`);
      // granted through its parent's choice; only its skill training needs a home
      if (p.level >= 2 && p.level <= 20) for (const t of extraTraining) (lvl(p.level).customSkillIncreases ??= []).push({ skill: t.skill, toRank: 1 });
      else for (const t of extraTraining) if (!creation.skills.includes(t.skill)) creation.skills.push(t.skill);
      continue;
    }
    if (p.key0 === 'custom') {
      if (p.level >= 2 && p.level <= 20) {
        (lvl(p.level).customFeats ??= []).push({ uuid: feat.uuid, name: feat.name, slug: feat.slug, img: feat.img, level: feat.level ?? null, traits: [...(feat.traits ?? [])], choices });
        note('info', `${feat.name}: a custom (bonus) feat in Pathbuilder; planned as an extra feat at level ${p.level}.`);
      } else note('warn', `${feat.name}: a custom (bonus) feat at level 1 in Pathbuilder; add it by hand after the wizard.`);
      for (const t of extraTraining) (lvl(Math.max(2, p.level)).customSkillIncreases ??= []).push({ skill: t.skill, toRank: 1 });
      continue;
    }
    if (p.level <= 1) {
      const entry = { uuid: feat.uuid, name: feat.name, slug: feat.slug, img: feat.img, choices };
      const field = { ancestry: 'ancestryFeat', paragon: 'ancestryParagonFeat', class: 'classFeat', dual: 'dualClassFeat', skill: 'skillFeat', mythic: 'mythicCalling' }[p.key0];
      if (field && !creation[field]) creation[field] = entry;
      else note('warn', `${feat.name}: no level-1 ${p.key0} slot left for it; add it in the wizard.`);
      for (const t of extraTraining) if (!creation.skills.includes(t.skill)) creation.skills.push(t.skill);
      if (extraTraining.length) note('info', `${feat.name}: added ${extraTraining.map((t) => cap(t.skill)).join(', ')} to your level-1 skills; the wizard may show one extra pick.`);
      continue;
    }
    if (p.level > 20) continue;
    const planKey = { ancestry: 'ancestryFeats', paragon: 'ancestryFeats', class: 'classFeats', dual: 'dualClassFeats', skill: 'skillFeats', general: 'generalFeats', archetype: 'archetypeFeats', mythic: 'mythicFeats' }[p.key0];
    if (lvl(p.level)[planKey]?.length) { note('warn', `Level ${p.level}: two feats for one ${planKey} slot; kept ${lvl(p.level)[planKey][0].name}, skipped ${feat.name}.`); continue; }
    push(p.level, planKey, { uuid: feat.uuid, name: feat.name, slug: feat.slug, img: feat.img, level: feat.level ?? null, traits: [...(feat.traits ?? [])], choices });
    for (const t of extraTraining) (lvl(p.level).customSkillIncreases ??= []).push({ skill: t.skill, toRank: 1 });
    featEntries[p.key] = true;
  }

  // ------------------------------------------------ boosts, Int bonuses, skill increases
  for (const [k, list] of Object.entries(boostMap)) {
    const l = Number(k);
    if (l < 2 || l > 20) continue;
    lvl(l).abilityBoosts = list.map(attrSlug);
  }
  for (const rep of skillRun.replacements.filter((e) => e.feature)) {
    const r = res[rep.id];
    if (!r) continue;
    if (rep.level >= 2 && rep.level <= 20) (lvl(rep.level).customSkillIncreases ??= []).push({ skill: r.skill, toRank: 1 });
    else if (!creation.skills.includes(r.skill)) creation.skills.push(r.skill);
    note('info', `${rep.source} (level ${rep.level}): ${cap(rep.skill)} was already trained, so it trains ${skillLabelText(r.skill)} instead; planned as an extra skill at that level.`);
  }
  for (const ev of state.timeline) {
    const r = res[ev.id];
    if (!r || ev.level < 2) continue;
    if (ev.kind === 'int') (lvl(ev.level).intBonusSkills ??= []).push(r.skill);
    if (ev.kind === 'inc') lvl(ev.level).skillIncreases = [{ skill: r.skill, toRank: r.toRank ?? 2 }];
  }
  const langs = a.languages ?? { level1: [], byLevel: {} };
  creation.languages = [...(langs.level1 ?? [])];
  for (const [lv, list] of Object.entries(langs.byLevel ?? {})) {
    const picked = (list ?? []).filter(Boolean);
    if (picked.length && Number(lv) >= 2) lvl(Number(lv)).intBonusLanguages = picked;
  }
  const placedLangs = new Set([...(langs.level1 ?? []), ...Object.values(langs.byLevel ?? {}).flat()]);
  const unplacedLangs = state.pbLangs.filter((l) => !placedLangs.has(l));
  if (unplacedLangs.length) note('info', `Languages without an Intelligence slot (probably from feats): ${unplacedLangs.join(', ')}. Add them in Leveler if they don't appear.`);
  if (skillRun.problems.length || skillRun.mismatches.length) note('warn', `Your skill picks don't reach every Pathbuilder rank yet (${skillRun.mismatches.map(skillLabelText).join(', ') || 'see the Skills step'}). Fix them in the Skills step.`);

  // ------------------------------------------------ apparitions in the plan
  if (animistHandler) {
    plan.apparitions = (a.apparitions ?? []).map((u) => index.apparitions.find((x) => x.uuid === u)?.slug).filter(Boolean);
  }

  // ------------------------------------------------ spells
  const sides = [{ cls, classDef, subclass, spellsKey: 'spells', entryType: 'primary', fullListKey: 'fullList' }];
  if (dual) sides.push({ cls: dual.cls, classDef: dual.classDef, subclass: dualSubclass, spellsKey: 'dualSpells', entryType: `class:${dual.cls.slug}`, fullListKey: 'dualFullList', isDual: true });
  const spellStats = { spellsPlaced: 0, spellsSkipped: 0 };
  for (const side of sides) {
    const st = convertSpells({ ...state, cls: side.cls, classDef: side.classDef }, creation, plan, side, note, a);
    spellStats.spellsPlaced += st.spellsPlaced;
    spellStats.spellsSkipped += st.spellsSkipped;
  }

  // clean empty levels
  for (const [l, d] of Object.entries(plan.levels)) if (!Object.keys(d).length) delete plan.levels[l];

  const variantNames = [variants.freeArchetype && 'Free Archetype', variants.ancestralParagon && 'Ancestral Paragon', variants.gradualBoosts && 'Gradual Ability Boosts'].filter(Boolean);
  if (variantNames.length) note('warn', `This build uses ${variantNames.join(', ')}. The Foundry world needs the same variant rules turned on, or Leveler will hide those slots.`);
  if (buildLevel < 20) note('info', `Pathbuilder build is level ${buildLevel}, so planned feats, boosts and skills stop at level ${buildLevel}. Plan the rest in Leveler, or re-export from Pathbuilder at a higher level.`);

  return {
    creation: { format: 'pf2e-leveler-creation', version: 1, data: creation },
    plan,
    report,
    summary: { featCount, ...spellStats },
  };
}

function emptyHandler() {
  return {
    implement: null, tactics: [], ikons: [], innovationItem: null, innovationModification: null,
    kineticGateMode: null, secondElement: null, kineticImpulses: [], subconsciousMind: null, thesis: null,
    apparitions: [], primaryApparition: null, deity: null, sanctification: null, divineFont: null, devotionSpell: null,
  };
}

// Classes that prepare from their whole tradition list (cleric, druid, animist...).
export function isFullListCaster(state) {
  const sc = state.classDef?.spellcasting;
  if (!sc) return false;
  const spellbook = (state.index.classDefs._spellbookClasses ?? []).includes(state.cls.slug);
  return !spellbook && (sc.type === 'prepared' || sc.type === 'dual');
}

// The classes (one or two) that prepare from their whole list, with what the page needs to describe them.
export function fullListSides(state) {
  const sides = [{ key: 'fullList', cls: state.cls, classDef: state.classDef }];
  if (state.dual) sides.push({ key: 'dualFullList', cls: state.dual.cls, classDef: state.dual.classDef });
  return sides
    .filter((sd) => sd.classDef && isFullListCaster({ ...state, cls: sd.cls, classDef: sd.classDef }))
    .map((sd) => ({ ...sd, ...fullListSchedule({ ...state, cls: sd.cls, classDef: sd.classDef }) }));
}

// Every common spell of the tradition, grouped by the level its rank becomes castable.
export function fullListSchedule(state) {
  const sc = state.classDef.spellcasting;
  const slots = sc.slots ?? {};
  const firstLevel = { 0: 1 };
  for (let lv = 1; lv <= 20; lv++) {
    for (const key of Object.keys(slots[lv] ?? {})) {
      const r = key === 'cantrips' ? 0 : Number(key);
      if (r >= 1 && r <= 9 && !(r in firstLevel)) firstLevel[r] = lv;
    }
  }
  const byLevel = {};
  const spells = state.index.spells
    .filter((s) => s.rarity === 'common' && !s.isFocus && !s.isRitual && (s.traditions ?? []).includes(sc.tradition) && s.rank in firstLevel)
    .sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  for (const s of spells) {
    const r = s.isCantrip ? 0 : s.rank;
    const lv = firstLevel[r];
    if (!lv) continue;
    (byLevel[lv] ??= []).push({ spell: s, rank: r });
  }
  return { byLevel, total: spells.length, tradition: sc.tradition };
}

function convertSpells(state, creation, plan, side, note, answers = {}) {
  const { pb, cls, classDef, L, index } = state;
  const subclass = side.subclass;
  const out = creation[side.spellsKey];
  const sc = classDef?.spellcasting;
  const stats = { spellsPlaced: 0, spellsSkipped: 0 };
  if (!sc) return stats;
  const spellbook = (index.classDefs._spellbookClasses ?? []).includes(cls.slug);
  const spontaneous = sc.type === 'spontaneous';
  if (isFullListCaster(state)) {
    if (answers[side.fullListKey] === false) {
      note('info', `${cls.name} prepares from the whole ${sc.tradition} list; you chose not to add it, so no spells are carried over.`);
      return stats;
    }
    const { byLevel, total } = fullListSchedule(state);
    const entryType = sc.type === 'dual' ? 'animist' : side.entryType;
    for (const [lvStr, list] of Object.entries(byLevel)) {
      const lv = Number(lvStr);
      if (lv === 1) {
        out.cantrips = list.filter((x) => x.rank === 0).map((x) => ({ uuid: x.spell.uuid, name: x.spell.name, img: x.spell.img }));
        out.rank1 = list.filter((x) => x.rank === 1).map((x) => ({ uuid: x.spell.uuid, name: x.spell.name, img: x.spell.img }));
      } else {
        (plan.levels[lv].spells ??= []).push(...list.map(({ spell: s, rank }) => ({
          uuid: s.uuid, name: s.name, img: s.img, rank, baseRank: s.rank, isCantrip: rank === 0,
          entryType, traits: [...(s.traits ?? []), ...(s.traditions ?? [])],
        })));
      }
      stats.spellsPlaced += list.length;
    }
    const later = Object.keys(byLevel).filter((l) => l !== '1').join(', ');
    note('info', `${cls.name}: added all ${total} common ${sc.tradition} spells: cantrips and rank 1 at level 1, and each new rank at the level you can first cast it (levels ${later}). Leveler adds each batch when you reach that level.`);
    note('warn', `That's ${total} spells on one character. Applying level 1 adds them one at a time and can take a minute; let it finish.`);
    return stats;
  }

  const casters = (pb.spellCasters ?? []).filter((c) => !c.innate && c.spellcastingType !== 'focus');
  // with two classes, never take the other class's spellcasting entry
  const otherNames = [pb.class, pb.dualClass].filter((n) => n && norm(n) !== norm(cls.name)).map(norm);
  const entry = casters.find((c) => norm(c.name).includes(norm(cls.name)))
    ?? casters.find((c) => c.magicTradition === sc.tradition && !otherNames.some((o) => norm(c.name).includes(o)))
    ?? null;
  if (!entry) return stats;

  const found = [];
  for (const block of entry.spells ?? []) {
    const r = Number(block.spellLevel) || 0;
    for (const name of block.list ?? []) {
      const sp = findIn(L.spells, name).find((s) => !s.isFocus) ?? null;
      if (!sp) { note('error', `Spell "${name}" wasn't found.`); stats.spellsSkipped++; continue; }
      found.push([r, sp]);
    }
  }

  // Spells the subclass grants on its own aren't picks. For subclasses with a
  // sub-choice (e.g. a dragon or element), use the option whose spells best match the build.
  const granted = new Set([...(subclass?.grantedSpells ?? []), ...Object.values(subclass?.curriculum ?? {}).flat()]);
  if (subclass?.grantedChoices) {
    const have = new Set(found.map(([, s]) => s.uuid));
    let best = null; let bestHits = 0;
    for (const [opt, list] of Object.entries(subclass.grantedChoices)) {
      const hits = list.filter((u) => have.has(u)).length;
      if (hits > bestHits) { best = opt; bestHits = hits; }
    }
    if (best) {
      subclass.grantedChoices[best].forEach((u) => granted.add(u));
      note('info', `${subclass.name}: your spells match the "${best}" option; set that choice in the wizard if it asks.`);
    }
  }
  const queues = {};
  for (const [r, sp] of found) {
    if (granted.has(sp.uuid)) continue;
    (queues[r] ??= []).push(sp);
  }
  const take = (r, n) => (queues[r] ?? []).splice(0, Math.max(0, n));
  const mini = (s) => ({ uuid: s.uuid, name: s.name, img: s.img });

  const slots = sc.slots ?? {};
  const count = (lv, key) => {
    const v = slots[lv]?.[key];
    return Array.isArray(v) ? v[0] : Number(v ?? 0);
  };

  // level 1
  const l1c = spellbook ? (cls.slug === 'magus' ? 8 : 10) : count(1, 'cantrips');
  const l1r = spellbook ? (cls.slug === 'magus' ? 5 : 5) : Math.max(0, count(1, '1') - ((subclass?.grantedSpells ?? []).length ? 1 : 0));
  out.cantrips = take(0, l1c).map(mini);
  out.rank1 = take(1, l1r).map(mini);
  stats.spellsPlaced += out.cantrips.length + out.rank1.length;

  // levels 2..build level
  const add = (lv, s, rank) => {
    (plan.levels[lv].spells ??= []).push({
      uuid: s.uuid, name: s.name, img: s.img, rank, baseRank: s.rank, isCantrip: rank === 0,
      entryType: side.entryType, traits: [...(s.traits ?? []), ...(s.traditions ?? [])],
    });
    stats.spellsPlaced++;
  };
  for (let lv = 2; lv <= Math.min(20, state.buildLevel); lv++) {
    if (spontaneous) {
      for (const key of Object.keys(slots[lv] ?? {})) {
        const r = key === 'cantrips' ? 0 : Number(key);
        const n = count(lv, key) - count(lv - 1, key);
        for (const s of take(r, n)) add(lv, s, r);
      }
    } else {
      // spellbook casters add two spells of any rank they can cast each level
      const maxRank = Math.min(10, Math.ceil(lv / 2));
      let left = 2;
      for (let r = maxRank; r >= 1 && left > 0; r--) for (const s of take(r, left)) { add(lv, s, r); left--; }
    }
  }
  const leftovers = Object.entries(queues).flatMap(([r, list]) => list.map((s) => `${s.name} (rank ${r})`));
  if (leftovers.length) {
    stats.spellsSkipped += leftovers.length;
    note('warn', `Spells that didn't fit a normal pick (feats, signature swaps, or extra spellbook copies): ${leftovers.join(', ')}. Add them as custom spells in Leveler.`);
  }
  return stats;
}

export const CONSTANTS = { SKILLS, RANK_NAMES, ATTRS };
