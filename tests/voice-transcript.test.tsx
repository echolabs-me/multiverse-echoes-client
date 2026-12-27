import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  afterAll,
  afterEach,
} from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import en from '../src/locales/en.json';
import { VoiceSessionModal } from '../src/components/VoiceSessionModal.tsx';
import type { VoiceTurn } from '../src/lib/voiceAudio.ts';

/**
 * The caller's own turns take no colour of their own, so they keep
 * the transcript's text-text-secondary, which measures at least 4.5:1 on its
 * bg-surface-raised in both themes; text-text-muted measures 4.14:1 (light)
 * and 4.38:1 (dark) there (TN, Copilot's review of #413). The call timer
 * takes no colour class (push 2 read 1).
 */

const bridge = vi.hoisted(() => ({
  onTurn: undefined as ((turn: VoiceTurn) => void) | undefined,
  onConnected: undefined as (() => void) | undefined,
}));

vi.mock('../src/lib/api/endpoints.ts', () => ({
  echoes: {
    startVoiceSession: vi.fn(async () => ({
      voice_ws_url: '/voice/ws',
      session_nonce: 'n',
      session_duration_seconds: 600,
    })),
    stopVoiceSession: vi.fn(async () => undefined),
  },
}));

vi.mock('../src/lib/voiceAudio.ts', () => ({
  VoiceAudioBridge: class {
    constructor(cb: {
      onTurn: (turn: VoiceTurn) => void;
      onConnected: () => void;
    }) {
      bridge.onTurn = cb.onTurn;
      bridge.onConnected = cb.onConnected;
    }
    connect = vi.fn(async () => undefined);
    disconnect = vi.fn(async () => undefined);
    sendEndOfUtterance = vi.fn();
  },
}));

class FakeAudioContext {
  state = 'running';
  resume = vi.fn(async () => undefined);
  close = vi.fn(async () => undefined);
}

describe('the voice transcript', () => {
  beforeAll(() => {
    // Worded apart from its English, so a name drawn raw fails.
    i18n.addResource('en', 'translation', 'voice.you', '«You»');
    i18n.addResource('en', 'translation', 'conversation.echo', '«Echo»');
  });
  afterAll(() => {
    i18n.addResource('en', 'translation', 'voice.you', en.voice.you);
    i18n.addResource(
      'en',
      'translation',
      'conversation.echo',
      en.conversation.echo,
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  async function startCall(
    echoName = 'Test Echo',
    avatarUrl: string | null = null,
  ) {
    vi.stubGlobal('AudioContext', FakeAudioContext);
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{}', { status: 200 })),
    );
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: vi.fn(async () => ({ getTracks: () => [] })) },
    });
    await act(async () => {
      render(
        <I18nextProvider i18n={i18n}>
          <VoiceSessionModal
            echoId="e1"
            echoName={echoName}
            avatarUrl={avatarUrl}
            onClose={vi.fn()}
          />
        </I18nextProvider>,
      );
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: i18n.t('voice.startCall') }),
      );
    });
    act(() => bridge.onConnected?.());
  }

  function say(...turns: VoiceTurn[]) {
    expect(bridge.onTurn).toBeDefined();
    act(() => turns.forEach((turn) => bridge.onTurn?.(turn)));
  }

  /** The turn that holds `text`, whole. */
  function turnOf(text: string) {
    const turn = screen.getByText(text).closest('p');
    expect(turn).not.toBeNull();
    return turn as HTMLElement;
  }

  it("names the speaker of each turn, by the reader's word and the Echo's name (R873.1)", async () => {
    await startCall();
    say(
      { speaker: 'user', text: 'hello' },
      { speaker: 'echo', text: '[You]: said by the Echo' },
      { speaker: 'user', text: 'and again' },
    );
    expect(turnOf('hello')).toHaveTextContent(/^«You» hello$/);
    expect(turnOf('[You]: said by the Echo')).toHaveTextContent(
      /^Test Echo \[You\]: said by the Echo$/,
    );
    expect(turnOf('and again')).toHaveTextContent(/^«You» and again$/);
  });

  it("tells an Echo named as the reader's word for themselves from the reader (R873.1)", async () => {
    await startCall(' «YOU» ');
    say(
      { speaker: 'user', text: 'hello' },
      { speaker: 'echo', text: 'hi there' },
    );
    expect(turnOf('hello')).toHaveTextContent(/^«You» hello$/);
    expect(turnOf('hi there')).toHaveTextContent(/^«Echo» hi there$/);
  });

  it.each([
    ['nothing', '', '«Echo»'],
    ['spaces', '  ', '«Echo»'],
    ['a blank braille pattern', '\u2800', '«Echo»'],
    ['a zero-width space', '\u200b', '«Echo»'],
    ["the reader's word and a word joiner", '«You»\u2060', '«You»\u2060'],
    ["the reader's word with a joiner inside", '«Yo\u200du»', '«Yo\u200du»'],
  ])(
    'names an Echo whose name is %s by what it is',
    async (_, name, heading) => {
      await startCall(name, '/a.png');
      say({ speaker: 'echo', text: 'hi there' });
      expect(turnOf('hi there')).toHaveTextContent(/^«Echo» hi there$/);
      // The call's heading and picture are named too, by the name as it is
      // where it shows something.
      expect(screen.getByRole('heading').textContent).toBe(heading);
      expect(screen.getByRole('img').getAttribute('alt')).toBe(heading);
    },
  );

  it.each([
    ['tr', 'Siz', 'S\u0130Z'],
    ['vi', 'B\u1ea1n', 'Ba\u0323n'],
  ])(
    'does so in %s, whatever its letters are made of',
    async (locale, you, name) => {
      i18n.addResource(locale, 'translation', 'voice.you', you);
      i18n.addResource(locale, 'translation', 'conversation.echo', '«Echo»');
      await i18n.changeLanguage(locale);
      try {
        await startCall(name);
        say({ speaker: 'echo', text: 'hi there' });
        expect(turnOf('hi there')).toHaveTextContent(/^«Echo» hi there$/);
      } finally {
        await i18n.changeLanguage('en');
        i18n.removeResourceBundle(locale, 'translation');
      }
    },
  );

  it("keeps the second line of a person's words theirs (R873.1)", async () => {
    await startCall();
    say(
      { speaker: 'user', text: 'first line\nsecond line' },
      { speaker: 'echo', text: 'hi there' },
    );
    const words = screen.getByText(/first line/);
    expect(words.textContent).toBe('first line\nsecond line');
    expect(words.className).toBe('whitespace-pre-line');
    expect(screen.getAllByText('«You»')).toHaveLength(1);
    expect(words.closest('p')?.className).toBe('');
  });

  it("draws the caller's turns in the transcript's own colour and the Echo's in the accent", async () => {
    await startCall();
    say(
      { speaker: 'user', text: 'hello' },
      { speaker: 'echo', text: 'hi there' },
    );
    const mine = turnOf('hello');
    const theirs = turnOf('hi there');
    expect(mine.className).toBe('');
    expect(mine.parentElement?.className).toContain('bg-surface-raised');
    expect(mine.parentElement?.className).toContain('text-text-secondary');
    expect(theirs.className).toBe('text-accent');
    // The call timer sets no text colour of its own: it shows the modal's
    // primary text, as it did before TN (its old class named no token).
    // Found by the clock's form, not its first value, so a tick of the
    // countdown before the lookup cannot fail it (Copilot 4952676914).
    const timer = screen.getByText(/^\d{1,2}:\d{2}$/);
    expect(timer?.className).toContain('inset-bs-4');
    expect(timer?.className).not.toMatch(/(^|\s)text-(?!sm(\s|$))/);
  });
});
