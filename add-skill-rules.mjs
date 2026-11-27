// Adds two things to index.json from the PF2e packs:
//  - feats whose skill rank rises with level (Acrobat Dedication: expert, master at 7, legendary at 15) → sg.steps
//  - class features (not subclasses) that train a named skill (Exemplar's The Brave → Athletics) → index.features
// Run: node add-skill-rules.mjs <pf2e packs dir> <index.json>
import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

const [packs = '/root/pf2e/packs/pf2e', indexPath = 'site/index.json'] = process.argv.slice(2);
const idx = JSON.parse(readFileSync(indexPath, 'utf8'));
const walk = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? walk(p) : p.endsWith('.json') ? [p] : []; });
const SKILL_RANK = /^system\.skills\.([a-z-]+)\.rank$/;
const skillRules = (d) => (Array.isArray(d.system?.rules) ? d.system.rules : []).filter((r) => r?.key === 'ActiveEffectLike' && SKILL_RANK.test(String(r.path ?? '')));

// "ternary(gte(@actor.level,15),4,ternary(gte(@actor.level,7),3,2))" → base 2, steps [[7,3],[15,4]]
function parseTernary(v) {
  const steps = [];
  let s = String(v).replace(/\s+/g, '');
  let m;
  while ((m = s.match(/^ternary\(gte\(@actor\.level,(\d+)\),(\d+),(.*)\)$/))) { steps.push([Number(m[1]), Number(m[2])]); s = m[3]; }
  const base = Number(s);
  if (!steps.length || !Number.isFinite(base)) return null;
  return { base, steps: steps.sort((a, b) => a[0] - b[0]) };
}

const byUuid = new Map(idx.feats.map((f) => [f.uuid.split('.').pop(), f]));
let stepped = 0;
for (const file of walk(join(packs, 'feats'))) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  const feat = d && byUuid.get(d._id);
  if (!feat) continue;
  for (const r of skillRules(d)) {
    if (typeof r.value !== 'string') continue;
    const t = parseTernary(r.value);
    if (!t) continue;
    const skill = r.path.match(SKILL_RANK)[1];
    feat.sg ??= { f: [], c: [] };
    if (!feat.sg.f.includes(skill)) feat.sg.f.push(skill);
    (feat.sg.r ??= {})[skill] = t.base;
    (feat.sg.steps ??= {})[skill] = t.steps;
    stepped++;
  }
}

// A skill ChoiceSet that only picks a skill (Assurance) doesn't train anything: drop it from the
// training slots and remember its flag so the converter can pre-set Pathbuilder's choice.
let dropped = 0;
for (const file of walk(join(packs, 'feats'))) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  const feat = d && byUuid.get(d._id);
  if (!feat?.sg?.c?.length) continue;
  const rules = Array.isArray(d.system?.rules) ? d.system.rules : [];
  const trains = (flag) => rules.some((r) => r?.key === 'ActiveEffectLike' && String(r.path ?? '').includes(`rulesSelections.${flag}`));
  const skillPick = (flag) => rules.some((r) => r?.key === 'ChoiceSet' && r.flag === flag && (r.choices?.config === 'skills' || r.choices === 'skills'));
  feat.sg.c = feat.sg.c.filter((c) => {
    if (!c.flag || Object.keys(c.v ?? {}).length || trains(c.flag) || !skillPick(c.flag)) return true;
    feat.skillChoiceFlag = c.flag;
    dropped++;
    return false;
  });
  if (!feat.sg.f.length && !feat.sg.c.length && !feat.sg.r) delete feat.sg;
}

const subclassNames = new Set(idx.subclasses.map((s) => s.name.toLowerCase()));
const features = {};
for (const file of walk(join(packs, 'class-features'))) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  if (!d?.name || !d.system || subclassNames.has(d.name.toLowerCase())) continue;
  const skills = {};
  for (const r of skillRules(d)) {
    if (r.predicate) continue;  // conditional grants (archetype interactions etc.)
    const v = Number(r.value);
    if (!Number.isFinite(v) || v < 1) continue;
    skills[r.path.match(SKILL_RANK)[1]] = v;
  }
  if (!Object.keys(skills).length) continue;
  features[d.name.toLowerCase()] = { name: d.name, level: Number(d.system?.level?.value) || 1, traits: d.system?.traits?.value ?? [], skills };
}
idx.features = features;

// Exemplar ikons (Pathbuilder lists the chosen three among the specials)
idx.ikons = [];
for (const file of walk(join(packs, 'class-features'))) {
  const d = JSON.parse(readFileSync(file, 'utf8'));
  if (!d?.system?.traits?.otherTags?.includes('exemplar-ikon')) continue;
  idx.ikons.push({ uuid: `Compendium.pf2e.classfeatures.Item.${d._id}`, name: d.name, img: d.img });
}
writeFileSync(indexPath, JSON.stringify(idx));
console.log(`stepped feat rules: ${stepped}; pick-only skill choices: ${dropped}; class features with skills: ${Object.keys(features).length}; ikons: ${idx.ikons.length}`);
