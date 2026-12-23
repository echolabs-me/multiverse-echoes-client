// Lane H Commit 4 D5: ShareModal — server-issued-token wiring tests.
//
// The pre-Commit-4 ShareModal received `shareUrl` from the parent and the
// parent built it as `${origin}/share/${item.item_id}` — a URL the
// og-router Worker would always 404 (it expects a token UUID, not an
// item id). Commit 4 fixed that by switching ShareModal to take an
// `itemId` prop and POST to `/feeds/{itemId}/share` to receive the
// server-canonical share URL.
//
// These tests pin the new contract:
//   - On open, useCreateShare.create is called once with the itemId.
//   - During isLoading, copy/share/download buttons are disabled and a
//     loading indicator is shown.
//   - On success, the canonical share URL is rendered and the copy
//     button writes that URL (and only that URL) to the clipboard.
//   - On error, an error banner appears and action buttons stay disabled.
//   - Close + reopen mints a new token (per-share-token contract).

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  render,
  screen,
  act,
  fireEvent,
  waitFor,
} from '@testing-library/react';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import i18n from 'i18next';
import * as fs from 'fs';
import * as path from 'path';
import { ShareModal } from '../src/components/ShareModal.tsx';

// Mock the hook BEFORE importing anything that pulls it in transitively.
// `vi.hoisted` keeps the mock state declarations available to the
// `vi.mock` factory, which executes before module loads.
const hookState = vi.hoisted(() => {
  return {
    create: vi.fn(),
    isLoading: false,
    error: null as Error | null,
    reset: vi.fn(),
  };
});

vi.mock('../src/hooks/useCreateShare.ts', () => ({
  useCreateShare: () => ({
    create: hookState.create,
    isLoading: hookState.isLoading,
    error: hookState.error,
    reset: hookState.reset,
  }),
}));

const CANONICAL_URL =
  'https://echolabsme.com/share/0193f9b8-1234-7000-8000-000000000001';

const SAMPLE_RESPONSE = {
  item_id: 'item-id-fixture',
  token: '0193f9b8-1234-7000-8000-000000000001',
  share_url: CANONICAL_URL,
  include_display_name: false,
  is_public: true,
  expires_at: null,
};

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        common: { close: 'Close', copied: 'Copied!', loading: 'Loading...' },
        share: {
          title: 'Share',
          copyLink: 'Copy link',
          shareToSocial: 'Share to social media',
          downloadImage: 'Download as image',
          previewDisclaimer:
            'AI-generated content — does not represent real events or people.',
          imageDisclaimer: 'AI-generated content — Multiverse Echoes',
          creating: 'Creating share link...',
          errorCreating: 'Could not create share link. Please try again.',
        },
      },
    },
  },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

function renderModal(
  open: boolean,
  itemId = 'item-id-fixture',
  title = 'Sample headline',
  body = 'Sample body text describing the share.',
) {
  return render(
    <I18nextProvider i18n={testI18n}>
      <ShareModal
        open={open}
        onClose={() => {}}
        title={title}
        body={body}
        itemId={itemId}
      />
    </I18nextProvider>,
  );
}

beforeEach(() => {
  hookState.create.mockReset();
  hookState.create.mockResolvedValue(SAMPLE_RESPONSE);
  hookState.reset.mockReset();
  hookState.isLoading = false;
  hookState.error = null;
});

describe('ShareModal — server-issued token wiring (Lane H Commit 4)', () => {
  it('calls useCreateShare.create exactly once with itemId on open', async () => {
    renderModal(true, 'fixture-item-id-123');
    await waitFor(() => {
      expect(hookState.create).toHaveBeenCalledTimes(1);
    });
    expect(hookState.create).toHaveBeenCalledWith('fixture-item-id-123');
  });

  it('disables copy/share/download buttons + shows loading indicator while isLoading', async () => {
    hookState.isLoading = true;
    // Make create() never resolve so the post-resolution setShareData
    // doesn't fire after the test ends — eliminates the act() warning
    // without suppressing the loading-state assertion itself.
    hookState.create.mockReturnValue(new Promise(() => {}));
    await act(async () => {
      renderModal(true);
    });
    expect(screen.getByTestId('share-modal-loading')).toBeInTheDocument();
    expect(screen.getByTestId('share-modal-copy')).toBeDisabled();
    expect(screen.getByTestId('share-modal-download')).toBeDisabled();
  });

  it('on success: copy button writes the canonical server-issued URL to clipboard', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    renderModal(true);
    // Wait for the create promise to resolve and shareData to populate.
    await waitFor(() => {
      expect(screen.getByTestId('share-modal-copy')).not.toBeDisabled();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('share-modal-copy'));
    });
    expect(writeText).toHaveBeenCalledTimes(1);
    expect(writeText).toHaveBeenCalledWith(CANONICAL_URL);
  });

  it('on error: error banner displayed + action buttons remain disabled', async () => {
    hookState.error = new Error('boom');
    // Make create() reject (consistent with the error-state we manually
    // primed) so neither path leaves a setState scheduled after the
    // test ends.
    hookState.create.mockRejectedValue(new Error('boom'));
    await act(async () => {
      renderModal(true);
    });
    const banner = screen.getByTestId('share-modal-error');
    // The danger pair the Badge measures; `error` names no colour token.
    expect(banner).toHaveClass('bg-danger/15', 'text-danger-on-tint');
    expect(screen.getByTestId('share-modal-copy')).toBeDisabled();
    expect(screen.getByTestId('share-modal-download')).toBeDisabled();
  });

  it('close + reopen: mints a new token (per-share-token contract)', async () => {
    const { rerender } = renderModal(true, 'fixture-item-id-123');
    await waitFor(() => {
      expect(hookState.create).toHaveBeenCalledTimes(1);
    });

    // Close
    rerender(
      <I18nextProvider i18n={testI18n}>
        <ShareModal
          open={false}
          onClose={() => {}}
          title="Sample headline"
          body="Sample body text describing the share."
          itemId="fixture-item-id-123"
        />
      </I18nextProvider>,
    );

    // Reopen — should fire create a second time, NOT cache the first.
    rerender(
      <I18nextProvider i18n={testI18n}>
        <ShareModal
          open={true}
          onClose={() => {}}
          title="Sample headline"
          body="Sample body text describing the share."
          itemId="fixture-item-id-123"
        />
      </I18nextProvider>,
    );

    await waitFor(() => {
      expect(hookState.create).toHaveBeenCalledTimes(2);
    });
  });
});

/** The first value `token` is given in `css`. Every line that names the token
 *  must be, whole, a six-digit lower-case value, another token's use of it or
 *  a comment, so a value written any other way fails here by its line and is
 *  never passed over for a later one. */
function firstTokenValue(css: string, token: string): string {
  const named = new RegExp(`${token}(?![\\w-])`);
  const given = new RegExp(`^  ${token}: (#[0-9a-f]{6});$`);
  const used = new RegExp(`^  --[a-z-]+: var\\(${token}\\);$`);
  const comment = /^ {2}\/\* [^*]+ \*\/$/;
  const values: string[] = [];
  css.split('\n').forEach((line, i) => {
    if (!named.test(line)) return;
    const value = given.exec(line);
    if (value) values.push(value[1]);
    else if (!used.test(line) && !comment.test(line))
      throw new Error(
        `tokens.css:${i + 1}: ${token} in no form this test reads: ${line}`,
      );
  });
  if (values.length === 0) throw new Error(`tokens.css: ${token} has no value`);
  return values[0];
}

describe('ShareModal — what leaves the page (R839.5, R839.7)', () => {
  const FAMILY = '👩‍👩‍👧';

  afterEach(() => {
    vi.restoreAllMocks();
    Reflect.deleteProperty(navigator, 'share');
  });

  /** Opens the modal, downloads the image and answers each text drawn on it
   *  with the colour it was drawn in, and each rectangle's colour. */
  async function drawImage(title: string) {
    const drawn: { text: string; colour: string }[] = [];
    const filled: string[] = [];
    const context = {
      fillStyle: '',
      font: '',
      fillRect() {
        filled.push(this.fillStyle);
      },
      fillText(text: string) {
        drawn.push({ text, colour: this.fillStyle });
      },
      measureText: () => ({ width: 0 }),
    };
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
      context as never,
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(
      'data:image/png;base64,',
    );
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockReturnValue();
    renderModal(true, 'item-id-fixture', title, 'The body');
    await waitFor(() =>
      expect(screen.getByTestId('share-modal-download')).toBeEnabled(),
    );
    fireEvent.click(screen.getByTestId('share-modal-download'));
    return { drawn, filled };
  }

  it("cuts the image's title at a character, not inside one", async () => {
    const { drawn } = await drawImage('t'.repeat(59) + FAMILY + 'tail');
    expect(drawn[0].text).toBe('t'.repeat(59) + FAMILY);
  });

  it('cuts the shared text at a character, not inside one', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'share', {
      value: share,
      configurable: true,
    });
    renderModal(
      true,
      'item-id-fixture',
      'Title',
      'b'.repeat(199) + FAMILY + 'tail',
    );
    const button = await screen.findByRole('button', {
      name: 'Share to social media',
    });
    await waitFor(() => expect(button).toBeEnabled());
    await act(async () => {
      fireEvent.click(button);
    });
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'b'.repeat(199) + FAMILY }),
    );
  });

  it.each([
    ['  --muted: #AABBCC;', 'an upper-case value'],
    ['  --muted: #aabbcc; /* why */', 'a comment after it'],
    ['    --muted: #aabbcc;', 'another indentation'],
    ['  --muted : #aabbcc;', 'a space before the colon'],
    ['  color: var(--muted, #aabbcc);', 'a use with a fallback'],
  ])('refuses the token line %j: %s', (line) => {
    const css = `:root {\n${line}\n  --muted: #112233;\n}\n`;
    expect(() => firstTokenValue(css, '--muted')).toThrow(
      `tokens.css:2: --muted in no form this test reads: ${line}`,
    );
  });

  it('reads the first value of a token beside its uses, comments and longer names', () => {
    const css =
      '  /* --muted on --surface */\n  --muted-hover: #AABBCC;\n' +
      '  --mood: var(--muted);\n  --muted: #112233;\n  --muted: #445566;\n';
    expect(firstTokenValue(css, '--muted')).toBe('#112233');
    expect(() => firstTokenValue(css, '--absent')).toThrow(
      'tokens.css: --absent has no value',
    );
  });

  // The test page has no stylesheet, so each colour is the one written in
  // code for a token that cannot be read.
  it("falls back to each colour token's own dark value", async () => {
    const css = fs.readFileSync(
      path.resolve(__dirname, '../src/styles/tokens.css'),
      'utf-8',
    );
    const dark = (token: string) => firstTokenValue(css, token);
    const { drawn, filled } = await drawImage('Title');
    const colourOf = (text: string) =>
      drawn.find((d) => d.text.trim() === text)?.colour;
    expect(filled).toEqual([dark('--canvas'), dark('--accent')]);
    expect(colourOf('Title')).toBe(dark('--text-primary'));
    expect(colourOf('The body')).toBe(dark('--text-secondary'));
    expect(colourOf('AI-generated content — Multiverse Echoes')).toBe(
      dark('--text-muted'),
    );
    // The brand draws `--accent-on-tint`, which is the accent in the dark theme.
    expect(css.match(/^ {2}--accent-on-tint: (.+);$/m)?.[1]).toBe(
      'var(--accent)',
    );
    expect(colourOf('Multiverse Echoes')).toBe(dark('--accent'));
  });

  it("draws the brand in the theme's own text accent", async () => {
    const root = document.documentElement;
    root.style.setProperty('--accent', '#010203');
    root.style.setProperty('--accent-on-tint', '#040506');
    try {
      const { drawn } = await drawImage('Title');
      expect(
        drawn.find((d) => d.text.trim() === 'Multiverse Echoes')?.colour,
      ).toBe('#040506');
    } finally {
      root.style.removeProperty('--accent');
      root.style.removeProperty('--accent-on-tint');
    }
  });
});
