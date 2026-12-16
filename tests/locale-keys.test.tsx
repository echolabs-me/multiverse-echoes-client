import { describe, it, expect } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import i18next from 'i18next';
import en from '../src/locales/en.json';
import appI18n from '../src/i18n.ts';
import { translateError } from '../src/lib/translateError.ts';
import { HomePage } from '../src/pages/HomePage.tsx';

// R812: text the public pages draw comes from a locale key, a hint is not cut
// short, and the repeat refusal says what the server refuses.

/** Every string value in a locale tree, with its dotted key. */
function strings(node: unknown, path = ''): Array<[string, string]> {
  if (typeof node === 'string') return [[path, node]];
  if (node && typeof node === 'object') {
    return Object.entries(node).flatMap(([k, v]) =>
      strings(v, path ? `${path}.${k}` : k),
    );
  }
  return [];
}

describe('en.json (R812.1)', () => {
  it('has no value that ends in a backslash', () => {
    const cut = strings(en).filter(([, v]) => v.endsWith('\\'));
    expect(cut, `values ending in a backslash: ${JSON.stringify(cut)}`).toEqual(
      [],
    );
  });

  it("gives an anxious Echo's fifth hint as a whole sentence", () => {
    expect(appI18n.t('activityHints.anxious.4', { lng: 'en' })).toBe(
      "rehearsing conversations that haven't happened yet",
    );
  });
});

describe('the repeat refusal (R812.6)', () => {
  it("draws SPAM_REJECTED as a repeat of any message in the channel within the window, not the caller's last", async () => {
    // translateError reads the app's language, so the English is pinned.
    await appI18n.changeLanguage('en');
    expect(appI18n.language).toBe('en');
    expect(
      translateError({ code: 'SPAM_REJECTED', message: 'server text' }),
    ).toBe(
      'You posted that message in this channel a moment ago. Wait a little before posting it again.',
    );
  });
});

describe("the home page's images (R812.4)", () => {
  // Each alt key worded apart from the English it replaced, so an image that
  // still carries its old literal fails.
  const marked = {
    diaryPortraitAlt: '«portrait alt»',
    diarySceneAlt: '«scene alt»',
    nudgeAlt: '«nudge alt»',
  };
  const instance = i18next.createInstance();
  const bundle = structuredClone(en);
  Object.assign(bundle.website.features, marked);
  void instance.use(initReactI18next).init({
    resources: { en: { translation: bundle } },
    lng: 'en',
    interpolation: { escapeValue: false },
  });

  it('take their alt text from website.features', async () => {
    await act(async () => {
      render(
        <HelmetProvider>
          <I18nextProvider i18n={instance}>
            <MemoryRouter>
              <HomePage />
            </MemoryRouter>
          </I18nextProvider>
        </HelmetProvider>,
      );
    });
    for (const alt of Object.values(marked)) {
      expect(screen.getByAltText(alt)).toBeInTheDocument();
    }
  });
});
