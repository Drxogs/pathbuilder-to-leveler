# Pathbuilder to Leveler

Turns a [Pathbuilder 2e](https://pathbuilder2e.com) character into the two files the
[PF2e Leveler](https://foundryvtt.com/packages/pf2e-leveler) Foundry VTT module imports:
a level-1 character for its creation wizard, and a level plan for everything after.

**Use it:** https://drxogs.github.io/pathbuilder-to-leveler/

Everything runs in your browser. Nothing is uploaded anywhere.

## How to use it

1. Open the converter and drag the **Pathbuilder → Leveler** button at the bottom to your bookmarks bar.
2. In Pathbuilder 2e, open a character and click the bookmark. It runs Pathbuilder's Export JSON and reads
   the skill picks the export leaves out (which skill you raised at each level). It doesn't change the character.
3. Click **Open in converter** in the box it shows. The converter opens with the character loaded.
4. Answer anything the converter asks, then download the two files.
5. In Foundry: make a level-1 character with no class, click **Create Character**, **Import** the
   `…-creation-plan.json` file and apply it. Then click **Plan Levels** and **Import** the `…-level-plan.json` file.

A plain Pathbuilder JSON export also works (drop it in step 1), but without the exact skill picks.

## What it handles

- Ancestry, heritage, background, class and subclass, boosts, languages and lores
- Feats at every level, including Free Archetype, Ancestral Paragon, Gradual Ability Boosts, feats granted by
  other feats, and Pathbuilder's custom feat choices
- Skills level by level: training, skill increases, Intelligence bonuses and skills from feats
- Spells: known spells for spontaneous and spellbook casters, and the full common list for clerics, druids and animists
- Dual class characters (turn on Leveler's **Dual Class Support** setting in the Foundry world first)

## Files

| File | What it is |
| --- | --- |
| `index.html` | The converter page |
| `convert.js` | The conversion logic (no browser code; also runs in Node) |
| `index.json` | PF2e compendium data the converter matches names against, built from the PF2e system's packs |
| `bookmarklet-src.js` | The bookmark's source |
| `add-skill-rules.mjs` | Adds skill rules to `index.json` that change with level, class-feature skill grants, and skill-only choices like Assurance (`node add-skill-rules.mjs <pf2e packs> index.json`) |
| `add-renames.mjs` | Adds the names Pathbuilder changes (e.g. Chosen One → Chosen of Lamashtu) to `index.json`, from [Pathmuncher](https://github.com/MrPrimate/pathmuncher)'s lists |
| `bookmarklet.txt` | The bookmark as a `javascript:` link, built with `node build-bookmarklet.mjs` |

The bookmark reads Pathbuilder's screens, so a Pathbuilder redesign can break it until it's updated.
