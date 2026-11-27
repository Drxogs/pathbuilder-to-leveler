// Turns bookmarklet-src.js into the javascript: link the page offers (bookmarklet.txt).
// Run: node build-bookmarklet.mjs
import { readFileSync, writeFileSync } from 'node:fs';

const src = readFileSync(new URL('./bookmarklet-src.js', import.meta.url), 'utf8')
  .split('\n')
  .map((line) => line.replace(/^\s+/, ''))
  .filter((line) => line && !line.startsWith('//'))
  .join('\n');
new Function(src); // throws if the code doesn't parse
const link = `javascript:${encodeURIComponent(src)}`;
writeFileSync(new URL('./bookmarklet.txt', import.meta.url), link);
console.log(`bookmarklet.txt: ${link.length} characters`);
