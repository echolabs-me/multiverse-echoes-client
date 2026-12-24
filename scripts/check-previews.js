/**
 * Holds the preview of every prerendered page (R856). Run on `dist/` after
 * `prerender.js`, by `npm run build` and by `deploy-client.yml`. A crawler gets
 * these files as they are, so each public page must carry, once each, the tags
 * a link's preview is made of, in the page's own language, and `index.html`
 * (the language page, and the answer to an address with no page) the home
 * page's English ones.
 *
 * Usage: node scripts/check-previews.js [dist folder]
 */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '..', 'src');
const readJson = (path) => JSON.parse(readFileSync(path, 'utf-8'));

export const { base, locales, routes } = readJson(
  join(HERE, 'public-routes.json'),
);
const IMAGE = `${base}/og-image-v2.png`;

const legal = (name, description) => (texts, locale) => [
  texts.common.legalPageTitle.replace(
    '{{title}}',
    readJson(join(SRC, 'content', 'legal', `${name}.${locale}.json`)).title,
  ),
  description(texts),
];

/** The title and description each route's preview takes from the client's texts. */
const PREVIEWS = {
  '/home': ({ website }) => [website.home.ogTitle, website.home.ogDesc],
  '/about': ({ website }) => [website.about.title, website.about.metaDesc],
  '/plans': ({ payment }) => [payment.pageTitle, payment.subtitle],
  '/waitlist': ({ waitlist }) => [waitlist.ogTitle, waitlist.ogDesc],
  '/contact': ({ contact }) => [contact.metaTitle, contact.metaDesc],
  '/terms': legal('terms', ({ common }) => common.legalMetaDescTerms),
  '/privacy': legal('privacy', ({ common }) => common.legalMetaDescPrivacy),
  '/accessibility': legal(
    'accessibility',
    ({ common }) => common.legalMetaDescAccessibility,
  ),
};

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  '#39': "'",
  '#x27': "'",
  nbsp: '\u00a0',
};
const decode = (value) =>
  value.replace(/&(#?\w+);/g, (whole, name) => ENTITIES[name] ?? whole);

/**
 * Every content of a meta tag, in the form Chromium writes a page out, and a
 * mark for each other place that names the tag.
 */
function contents(html, name) {
  const named = [...html.matchAll(new RegExp(`${name}(?![\\w:])`, 'g'))];
  const read = [
    ...html.matchAll(
      /<meta\s+(?:property|name)="([^"]+)"\s+content="([^"]*)"[^>]*>/g,
    ),
  ]
    .filter(([, found]) => found === name)
    .map(([, , content]) => decode(content));
  return [
    ...read,
    ...Array(named.length - read.length).fill('named in no form read here'),
  ];
}

/** What is wrong with a page's tags: one line each. */
export function faults(html, { locale, title, description, url }) {
  const wanted = {
    'og:title': title,
    'og:description': description,
    'og:image': IMAGE,
    'og:url': url,
    'twitter:card': 'summary_large_image',
    'twitter:title': title,
    'twitter:description': description,
  };
  const found = Object.entries(wanted).flatMap(([name, value]) => {
    const held = contents(html, name);
    return held.length === 1 && held[0] === value
      ? []
      : [`${name} is ${JSON.stringify(held)}, not ${JSON.stringify(value)}`];
  });
  const lang = /<html[^>]*\slang="([^"]*)"/.exec(html)?.[1];
  return lang === locale
    ? found
    : [...found, `lang is ${JSON.stringify(lang)}, not "${locale}"`];
}

/**
 * What the preview of a public page must hold, by its path without a language;
 * `/` is the language page, which previews as the English home page.
 */
export function preview(path, locale) {
  const source = path === '/' ? '/home' : path;
  if (!Object.hasOwn(PREVIEWS, source)) {
    throw new Error(
      `${path} is a public page whose preview check-previews.js does not know`,
    );
  }
  const texts = readJson(join(SRC, 'locales', `${locale}.json`));
  const [title, description] = PREVIEWS[source](texts, locale);
  const address = locale === 'en' ? path : `/${locale}${path}`;
  return {
    locale,
    title,
    description,
    url: `${base}${address.replace(/\/?$/, '/')}`,
  };
}

/** Every page of a build with its faults, by file. */
export function check(dist) {
  const pages = [
    ['index.html', preview('/', 'en')],
    ...locales.flatMap((locale) =>
      routes.map(({ path }) => {
        const folder = locale === 'en' ? path : join(locale, path);
        return [join(folder, 'index.html'), preview(path, locale)];
      }),
    ),
  ];
  return pages.flatMap(([file, wanted]) => {
    const name = join(dist, file);
    if (!existsSync(name)) return [`${file}: no such page`];
    return faults(readFileSync(name, 'utf-8'), wanted).map(
      (fault) => `${file}: ${fault}`,
    );
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wrong = check(process.argv[2] ?? join(HERE, '..', 'dist'));
  for (const line of wrong) console.error(line);
  if (wrong.length > 0) process.exit(1);
  console.log(
    `Each of the ${locales.length * routes.length + 1} pages has its own preview.`,
  );
}
