import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const VERSION_DIRECTORY = '_asset-versions';
const VERSION_ROOT = `/${VERSION_DIRECTORY}`;
const LOCAL_ORIGIN = 'https://luxentia-static-assets.invalid';
const ATTRIBUTE_RE = /\b(src|href)(\s*=\s*)(["'])(.*?)\3/i;
const TAG_RE = /<(?:script|link)\b[^>]*>/gi;
const HASHED_PATH_RE = new RegExp(`^/${VERSION_DIRECTORY}/([a-f0-9]{64})(/.*)$`, 'i');

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

async function collectHtmlFiles(directory, relative = '') {
  const entries = await readdir(directory, { withFileTypes: true });
  const files = [];
  for (const entry of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (entry.name === VERSION_DIRECTORY || entry.name.startsWith('.manus-')) continue;
    const relativePath = relative ? `${relative}/${entry.name}` : entry.name;
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await collectHtmlFiles(absolutePath, relativePath));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.html')) {
      files.push({ absolutePath, relativePath });
    }
  }
  return files;
}

function referencePath(value) {
  let url;
  try {
    url = new URL(value, LOCAL_ORIGIN);
  } catch {
    return null;
  }
  if (url.origin !== LOCAL_ORIGIN || !/\.(?:js|css)$/i.test(url.pathname)) return null;
  if (!value.startsWith('/')) {
    throw new Error(`Local JS/CSS references must be root-relative before pinning: ${value}`);
  }
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(url.pathname);
  } catch {
    throw new Error(`Invalid percent-encoding in local asset URL: ${value}`);
  }
  if (decodedPath.includes('\\') || decodedPath.split('/').some(part => part === '.' || part === '..')) {
    throw new Error(`Unsafe local asset URL: ${value}`);
  }
  const hashed = decodedPath.match(HASHED_PATH_RE);
  const sourcePath = hashed ? hashed[2] : decodedPath;
  if (!sourcePath.startsWith('/') || sourcePath.startsWith(`${VERSION_ROOT}/`)) {
    throw new Error(`Invalid versioned asset source path: ${value}`);
  }
  return { url, sourcePath };
}

function localFilePath(publicRoot, urlPath) {
  const absolutePath = path.resolve(publicRoot, `.${urlPath}`);
  const relativePath = path.relative(publicRoot, absolutePath);
  if (!relativePath || relativePath.startsWith(`..${path.sep}`) || relativePath === '..' || path.isAbsolute(relativePath)) {
    throw new Error(`Asset path escapes the public directory: ${urlPath}`);
  }
  return absolutePath;
}

async function resolveAssetReference(publicRoot, value, { writeAssets }) {
  const parsed = referencePath(value);
  if (!parsed) return { value, changed: false, local: false };

  const sourceFile = localFilePath(publicRoot, parsed.sourcePath);
  const bytes = await readFile(sourceFile).catch(error => {
    if (error.code === 'ENOENT') throw new Error(`Missing local JS/CSS source for ${value}: ${sourceFile}`);
    throw error;
  });
  const digest = sha256(bytes);
  const versionedPath = `${VERSION_ROOT}/${digest}${parsed.sourcePath}`;
  const versionedFile = localFilePath(publicRoot, versionedPath);
  if (writeAssets) {
    await mkdir(path.dirname(versionedFile), { recursive: true });
    try {
      const existing = await readFile(versionedFile);
      if (!existing.equals(bytes) || sha256(existing) !== digest) {
        throw new Error(`Existing content-hash asset does not match its URL: ${versionedPath}`);
      }
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
      await writeFile(versionedFile, bytes, { flag: 'wx' });
    }
  } else {
    const existing = await readFile(versionedFile).catch(error => {
      if (error.code === 'ENOENT') throw new Error(`Missing pinned asset: ${versionedPath}`);
      throw error;
    });
    if (sha256(existing) !== digest || !existing.equals(bytes)) {
      throw new Error(`Pinned asset content/hash mismatch: ${versionedPath}`);
    }
  }

  const nextUrl = new URL(parsed.url.href);
  nextUrl.pathname = versionedPath;
  const nextValue = `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`;
  if (!writeAssets && nextValue !== value) {
    throw new Error(`Asset reference is not pinned to the current source bytes: ${value}; expected ${nextValue}`);
  }
  return { value: nextValue, changed: nextValue !== value, local: true, sourcePath: parsed.sourcePath, digest };
}

async function processHtml(publicRoot, htmlFile, { writeAssets }) {
  const original = await readFile(htmlFile.absolutePath, 'utf8');
  let references = 0;
  let localReferences = 0;
  let changedReferences = 0;
  const updated = await replaceAsync(original, TAG_RE, async tag => {
    const attribute = tag.match(ATTRIBUTE_RE);
    if (!attribute) return tag;
    const [, name, separator, quote, value] = attribute;
    const resolved = await resolveAssetReference(publicRoot, value, { writeAssets });
    if (!resolved.local) return tag;
    references += 1;
    localReferences += 1;
    if (!resolved.changed) return tag;
    changedReferences += 1;
    return tag.replace(attribute[0], `${name}${separator}${quote}${resolved.value}${quote}`);
  });
  if (writeAssets && updated !== original) await writeFile(htmlFile.absolutePath, updated);
  return { references, localReferences, changedReferences, changedHtml: updated !== original };
}

async function replaceAsync(input, regex, replacer) {
  const matches = [...input.matchAll(regex)];
  if (!matches.length) return input;
  const replacements = await Promise.all(matches.map(match => replacer(match[0])));
  let output = '';
  let cursor = 0;
  for (let index = 0; index < matches.length; index += 1) {
    const match = matches[index];
    output += input.slice(cursor, match.index) + replacements[index];
    cursor = match.index + match[0].length;
  }
  return output + input.slice(cursor);
}

export async function pinStaticAssets({ publicRoot }) {
  const root = path.resolve(publicRoot);
  const files = await collectHtmlFiles(root);
  let references = 0;
  let changedReferences = 0;
  let changedHtmlFiles = 0;
  const sourceAssets = new Set();
  for (const file of files) {
    const result = await processHtml(root, file, { writeAssets: true });
    references += result.references;
    changedReferences += result.changedReferences;
    if (result.changedHtml) changedHtmlFiles += 1;
    const html = await readFile(file.absolutePath, 'utf8');
    for (const tag of html.matchAll(TAG_RE)) {
      const attribute = tag[0].match(ATTRIBUTE_RE);
      if (!attribute) continue;
      const parsed = referencePath(attribute[4]);
      if (parsed) sourceAssets.add(parsed.sourcePath);
    }
  }
  return {
    htmlSurfaces: files.length,
    references,
    uniqueAssets: sourceAssets.size,
    changedReferences,
    changedHtmlFiles,
  };
}

export async function checkPinnedAssets({ publicRoot }) {
  const root = path.resolve(publicRoot);
  const files = await collectHtmlFiles(root);
  let references = 0;
  const sourceAssets = new Set();
  for (const file of files) {
    const result = await processHtml(root, file, { writeAssets: false });
    references += result.references;
    const html = await readFile(file.absolutePath, 'utf8');
    for (const tag of html.matchAll(TAG_RE)) {
      const attribute = tag[0].match(ATTRIBUTE_RE);
      if (!attribute) continue;
      const parsed = referencePath(attribute[4]);
      if (parsed) sourceAssets.add(parsed.sourcePath);
    }
  }
  return { htmlSurfaces: files.length, references, uniqueAssets: sourceAssets.size };
}

const thisFile = fileURLToPath(import.meta.url);
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(thisFile).href) {
  const projectRoot = path.resolve(path.dirname(thisFile), '..');
  const publicRoot = path.join(projectRoot, 'public');
  try {
    const checkOnly = process.argv.includes('--check');
    const result = checkOnly
      ? await checkPinnedAssets({ publicRoot })
      : await pinStaticAssets({ publicRoot });
    if (checkOnly && result.references === 0) throw new Error('No local JS/CSS references were found to verify.');
    console.log(`${checkOnly ? 'Verified' : 'Pinned'} ${result.references} local JS/CSS references across ${result.htmlSurfaces} HTML surfaces (${result.uniqueAssets} unique source assets).${result.changedReferences === undefined ? '' : ` Rewrote ${result.changedReferences} references in ${result.changedHtmlFiles} HTML files; previous hash snapshots are retained.`}`);
  } catch (error) {
    console.error(`Static asset versioning failed: ${error.message}`);
    process.exitCode = 1;
  }
}
