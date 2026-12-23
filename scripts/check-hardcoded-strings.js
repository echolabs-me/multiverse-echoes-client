#!/usr/bin/env node
/**
 * Hardcoded string detector — finds English UI text not wrapped in t(), such
 * as <button>Cancel this deletion</button>, which should use a key. A text
 * between tags needs three words in a row, and a prop's two. A hit fails: the pre-commit hook and CI
 * (Client) both run it. It reads every file of src/ by the line, and a text
 * that starts a line by the line before it too, so it catches the obvious
 * misses and not every one.
 *
 * Usage: node scripts/check-hardcoded-strings.js
 */

import { readFileSync, readdirSync, statSync } from 'fs';
import { join, relative } from 'path';
import { fileURLToPath } from 'url';
import { dirname } from 'path';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = join(__dirname, '..');

function collectFiles(dir, extensions) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    if (
      stat.isDirectory() &&
      !entry.startsWith('.') &&
      entry !== 'node_modules'
    ) {
      files.push(...collectFiles(fullPath, extensions));
    } else if (extensions.some((ext) => entry.endsWith(ext))) {
      files.push(fullPath);
    }
  }
  return files;
}

// English that stays: the brand, and LanguageSelectionPage's, which is drawn
// before a language is chosen (R850.10).
const ALLOWED_STRINGS = new Set([
  'Multiverse Echoes',
  'Multiverse Echoes is an autonomous life simulation platform where AI versions of yourself live in parallel worlds. Choose your language to begin.',
  'Multiverse Echoes — Choose your language',
]);

// Attributes that should NOT contain translatable text
const SKIP_ATTRS = new Set([
  'className',
  'class',
  'key',
  'id',
  'name',
  'type',
  'role',
  'href',
  'src',
  'data-testid',
  'data-test',
  'htmlFor',
  'target',
  'rel',
  'method',
  'action',
  'autoComplete',
  'inputMode',
  'pattern',
  'accept',
  'crossOrigin',
  'as',
  'strokeWidth',
  'viewBox',
  'fill',
  'stroke',
  'xmlns',
  'd',
  'variant',
  'position',
  'size',
  'severity',
]);

const warnings = [];

for (const file of collectFiles(join(ROOT, 'src'), ['.ts', '.tsx'])) {
  const content = readFileSync(file, 'utf8');
  const relPath = relative(ROOT, file);
  const lines = content.split('\n');

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNum = i + 1;

    // Skip imports, comments, type annotations
    if (/^\s*(import|\/\/|\/\*|\*|type |interface )/.test(line)) continue;

    // Check for JSX text content: three words of English that start here right
    // after a tag's `>` or a value's `}`, or at the start of a line whose line
    // before ends a tag or a value (an arrow's `=>` ends neither), whatever
    // follows them.
    const jsxTextMatches = [
      ...line.matchAll(/(?:(?<!=)>|\})\s*([A-Z][a-z]+(?:\s+[a-zA-Z]+){2,})/g),
    ];
    const before = lines.slice(0, i).findLast((l) => l.trim() !== '') ?? '';
    const opening = /^\s*([A-Z][a-z]+(?:\s+[a-zA-Z]+){2,})/.exec(line);
    if (opening && /(?:[^=]>|\})\s*$/.test(before)) {
      jsxTextMatches.push(opening);
    }
    for (const m of jsxTextMatches) {
      const text = m[1].trim();
      if (ALLOWED_STRINGS.has(text)) continue;
      warnings.push({ file: relPath, line: lineNum, text, kind: 'JSX text' });
    }

    // Check string props: placeholder="...", title="...", alt="..."
    const propMatches = line.matchAll(
      /([\w-]+)=\{?(["'`])([A-Z][a-z]+(?:(?!\2).)*\s[a-zA-Z](?:(?!\2).)*)\2/g,
    );
    for (const m of propMatches) {
      const attr = m[1];
      const text = m[3];
      if (SKIP_ATTRS.has(attr)) continue;
      if (ALLOWED_STRINGS.has(text)) continue;
      warnings.push({
        file: relPath,
        line: lineNum,
        text: `${attr}="${text}"`,
        kind: 'prop',
      });
    }
  }
}

if (warnings.length > 0) {
  console.error(
    `ERROR: ${warnings.length} potential hardcoded string(s) found:`,
  );
  for (const { file, line, text, kind } of warnings) {
    console.error(`  ${file}:${line} [${kind}] ${text}`);
  }
  console.error('');
  console.error('Review each and either:');
  console.error('  - Replace with t() call and add key to en.json');
  console.error('  - Add to ALLOWED_STRINGS in this script if intentional');
  process.exitCode = 1;
} else {
  console.log(
    'Hardcoded string check passed. No obvious untranslated UI text found.',
  );
}
