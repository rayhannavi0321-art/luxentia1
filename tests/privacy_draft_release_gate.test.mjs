import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const publicRoot = path.join(root, 'public');
const publicFiles = await readdir(publicRoot);
assert.ok(!publicFiles.includes('privacy.html'), 'The working privacy notice must not ship from public/.');
const draft = await readFile(path.join(root, 'docs', 'privacy-draft.html'), 'utf8');
assert.match(draft, /working draft for review/i, 'The retained source must remain labeled as a draft.');
assert.match(draft, /not legal advice or a statement that any particular law has been satisfied/i);
for (const file of publicFiles.filter(name => /\.(?:html|js|xml)$/i.test(name))) {
  const text = await readFile(path.join(publicRoot, file), 'utf8');
  assert.doesNotMatch(text, /(?:href=|=|\()\s*["']\/privacy(?:[/?#"']|$)/i,
    `${file} must not link to or route visitors to an unpublished /privacy path.`);
}
const config = await readFile(path.join(root, 'wrangler.jsonc'), 'utf8');
assert.doesNotMatch(config, /["']\/privacy["']/i, 'The public candidate must not explicitly route /privacy.');
console.log('Privacy release gate passed: the draft is internal, absent from public assets, and unlinked from public routes.');
