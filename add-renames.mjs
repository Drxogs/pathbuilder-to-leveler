// Adds Pathbuilder's renamed items (names it changes to avoid Paizo's product identity, remaster
// renames, spelling differences) to index.json, from Pathmuncher's lists.
// Run: node add-renames.mjs <pathmuncher src/data dir> <index.json>
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { join } from 'node:path';

const [dataDir = '/root/pathmuncher/src/data', indexPath = 'site/index.json'] = process.argv.slice(2);
const features = await import(pathToFileURL(join(dataDir, 'features.js')));
const spells = await import(pathToFileURL(join(dataDir, 'spells.js')));
const idx = JSON.parse(readFileSync(indexPath, 'utf8'));
const norm = (n) => String(n ?? '').toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, ' ').trim();

const known = (list) => new Set(list.map((e) => norm(e.name)));
const featNames = new Set([...known(idx.feats), ...known(idx.heritages), ...known(idx.backgrounds), ...known(idx.ancestries), ...known(idx.subclasses), ...known(idx.deities)]);
const spellNames = known(idx.spells);

const collect = (entries, names) => {
  const out = {};
  for (const e of entries) {
    if (!e?.pbName || !e.foundryName || e.system === 'sf2e' || e.module) continue;
    if (norm(e.pbName) === norm(e.foundryName) || !names.has(norm(e.foundryName))) continue;
    out[norm(e.pbName)] ??= e.foundryName;
  }
  return out;
};
idx.renames = {
  feats: collect(features.FEAT_RENAME_STATIC_MAP, featNames),
  spells: collect([...spells.PATHBUILDER_SPELLINGS, ...spells.REMASTER_NAMES], spellNames),
};
writeFileSync(indexPath, JSON.stringify(idx));
console.log(`renames: ${Object.keys(idx.renames.feats).length} feats/other, ${Object.keys(idx.renames.spells).length} spells`);
