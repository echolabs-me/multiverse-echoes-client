import type { ComponentType } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import i18n from '../src/i18n.ts';
import { WebsiteLayout } from '../src/components/website/WebsiteLayout.tsx';
import { AboutPage } from '../src/pages/AboutPage.tsx';
import { AccessibilityPage } from '../src/pages/AccessibilityPage.tsx';
import { ContactPage } from '../src/pages/ContactPage.tsx';
import { HomePage } from '../src/pages/HomePage.tsx';
import { LanguageSelectionPage } from '../src/pages/LanguageSelectionPage.tsx';
import { PlansPage } from '../src/pages/PlansPage.tsx';
import { PrivacyPolicyPage } from '../src/pages/PrivacyPolicyPage.tsx';
import { TermsPage } from '../src/pages/TermsPage.tsx';
import { WaitlistPage } from '../src/pages/WaitlistPage.tsx';
import {
  base,
  check,
  faults,
  locales,
  preview,
  routes,
} from '../scripts/check-previews.js';

/**
 * A crawler gets the public pages as a person does, so a link's preview is
 * the page's own tags (R856). `check-previews.js` holds them in the built
 * site; here the same check reads each page as it renders, on every change.
 */

const PAGES: Record<string, ComponentType> = {
  '/home': HomePage,
  '/about': AboutPage,
  '/plans': PlansPage,
  '/waitlist': WaitlistPage,
  '/contact': ContactPage,
  '/terms': TermsPage,
  '/privacy': PrivacyPolicyPage,
  '/accessibility': AccessibilityPage,
};

beforeEach(() => {
  document.head.innerHTML = '';
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new Error('no request in this test'))),
  );
});

afterEach(async () => {
  cleanup();
  vi.unstubAllGlobals();
  await i18n.changeLanguage('en');
});

const page = () => document.documentElement.outerHTML;

describe('the preview of each public page', () => {
  it('knows every public page', () => {
    expect(Object.keys(PAGES)).toEqual(
      routes.map(({ path }: { path: string }) => path),
    );
  });

  it.each(
    Object.keys(PAGES).flatMap((path) => [
      ['en', path],
      ['ar', path],
    ]),
  )('in %s, %s shows its own title and description', async (locale, path) => {
    await i18n.changeLanguage(locale);
    const Page = PAGES[path];
    const address = locale === 'en' ? path : `/${locale}${path}`;
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={[address]}>
          <Routes>
            <Route element={<WebsiteLayout />}>
              <Route path={address} element={<Page />} />
            </Route>
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );
    await waitFor(() =>
      expect(faults(page(), preview(path, locale))).toEqual([]),
    );
  });

  it('the language page previews as the English home page, in any language', async () => {
    await i18n.changeLanguage('ar');
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={['/']}>
          <LanguageSelectionPage />
        </MemoryRouter>
      </HelmetProvider>,
    );
    // The page itself is prerendered in English; only its tags are looked at.
    document.documentElement.lang = 'en';
    await waitFor(() => expect(faults(page(), preview('/', 'en'))).toEqual([]));
  });
});

describe('the check of the built site', () => {
  let dist: string;
  const file = (path: string, locale: string) =>
    join(dist, locale === 'en' ? '' : locale, path, 'index.html');
  const escape = (value: string) =>
    value.replaceAll('&', '&amp;').replaceAll('"', '&quot;');
  const html = (path: string, locale: string) => {
    const { title, description, url } = preview(path, locale);
    const tags = {
      'og:title': title,
      'og:description': description,
      'og:image': `${base}/og-image-v2.png`,
      'og:url': url,
      'twitter:card': 'summary_large_image',
      'twitter:title': title,
      'twitter:description': description,
    };
    return `<html lang="${locale}"><head>${Object.entries(tags)
      .map(
        ([name, value]) =>
          `<meta ${name.startsWith('og:') ? 'property' : 'name'}="${name}" content="${escape(value)}" data-rh="true">`,
      )
      .join('')}</head></html>`;
  };
  const write = (path: string, locale: string, text: string) => {
    mkdirSync(dirname(file(path, locale)), { recursive: true });
    writeFileSync(file(path, locale), text);
  };

  beforeEach(() => {
    dist = mkdtempSync(join(tmpdir(), 'previews-'));
    write('/', 'en', html('/', 'en'));
    for (const locale of locales) {
      for (const { path } of routes) write(path, locale, html(path, locale));
    }
  });
  afterEach(() => rmSync(dist, { recursive: true }));

  it('names a tag that is there a second time in another form', () => {
    const wanted = preview('/', 'en');
    const second = '<meta content="Another" property="og:title" /></head>';
    const found = faults(html('/', 'en').replace('</head>', second), wanted);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('og:title is');
  });

  it('reads a title with the characters HTML writes another way', () => {
    const wanted = { ...preview('/', 'en'), title: `"A" & <B>'s` };
    const text = html('/', 'en').replaceAll(
      `title" content="${escape(preview('/', 'en').title)}"`,
      'title" content="&quot;A&quot; &amp; &lt;B&gt;\'s"',
    );
    expect(faults(text, wanted)).toEqual([]);
  });

  it('passes a site whose every page has its own', () => {
    expect(check(dist)).toEqual([]);
  });

  it("names a page with another's title, one language's in another, a tag missing, a tag twice, and no page", () => {
    write('/plans', 'en', html('/home', 'en').replace('/home/', '/plans/'));
    write(
      '/about',
      'ja',
      html('/about', 'en').replace('/about/', '/ja/about/'),
    );
    write('/terms', 'de', html('/terms', 'de').replace('twitter:card', 'x'));
    write(
      '/home',
      'ur',
      html('/home', 'ur').replace(
        '<head>',
        '<head><meta property="og:title" content="a">',
      ),
    );
    rmSync(file('/contact', 'ko'));
    const found = check(dist);
    const of = (name: string) =>
      found.filter((line: string) => line.startsWith(name));
    expect(of('/plans/index.html: og:title')).toHaveLength(1);
    expect(of('/plans/index.html: twitter:description')).toHaveLength(1);
    expect(of('ja/about/index.html: og:description')).toHaveLength(1);
    expect(of('ja/about/index.html: lang')).toHaveLength(1);
    expect(of('de/terms/index.html')).toEqual([
      'de/terms/index.html: twitter:card is [], not "summary_large_image"',
    ]);
    expect(of('ur/home/index.html')).toHaveLength(1);
    expect(of('ko/contact/index.html')).toEqual([
      'ko/contact/index.html: no such page',
    ]);
  });
});
