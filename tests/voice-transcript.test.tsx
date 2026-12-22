import { describe, it, expect, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { VoiceSessionModal } from '../src/components/VoiceSessionModal.tsx';

/**
 * The caller's own transcript lines take no colour of their own, so they keep
 * the transcript's text-text-secondary, which measures at least 4.5:1 on its
 * bg-surface-raised in both themes; text-text-muted measures 4.14:1 (light)
 * and 4.38:1 (dark) there (TN, Copilot's review of #413). The call timer
 * takes no colour class (push 2 read 1).
 */

const bridge = vi.hoisted(() => ({
  onText: undefined as ((text: string) => void) | undefined,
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
    constructor(cb: { onText: (t: string) => void; onConnected: () => void }) {
      bridge.onText = cb.onText;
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
  it("draws the caller's lines in the transcript's own colour and the Echo's in the accent", async () => {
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
            echoName="Test Echo"
            avatarUrl={null}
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
    expect(bridge.onText).toBeDefined();
    act(() => {
      bridge.onConnected?.();
      bridge.onText?.('[You] hello\n[Echo] hi there\n');
    });
    const mine = screen.getByText('[You] hello');
    const theirs = screen.getByText('[Echo] hi there');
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
    vi.unstubAllGlobals();
  });
});
