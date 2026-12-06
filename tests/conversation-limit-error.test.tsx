// A conversation at its tier's message limit refuses one more message with
// the limit's text, never its locale key: both views draw `error` as it is
// stored, so the key is translated where it is set. The composer is disabled
// at the limit, so the submit is fired on the form directly.
import { describe, it, expect, vi } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { EchoConversationPanel } from '../src/components/EchoConversationPanel.tsx';
import { EchoConversationPage } from '../src/pages/EchoConversationPage.tsx';
import { conversations } from '../src/lib/api/endpoints.ts';
import type { ConversationMessage } from '../src/types/api.ts';

const auth = vi.hoisted(() => {
  const state = () => ({
    user: { user_id: 'u1', display_name: 'Test', subscription_tier: 'Free' },
  });
  return Object.assign(
    (selector: (s: unknown) => unknown) => selector(state()),
    { getState: state, subscribe: () => () => {} },
  );
});
vi.mock('../src/stores/useAuthStore.ts', () => ({ useAuthStore: auth }));
vi.mock('../src/stores/index.ts', () => ({
  useAuthStore: auth,
  useEchoStore: () => ({
    activeEcho: { echo_id: 'e1', name: 'Test Echo', current_mood: 'curious' },
    fetchEcho: vi.fn(),
  }),
}));
vi.mock('../src/lib/analytics.ts', () => ({ trackEvent: vi.fn() }));
vi.mock('../src/lib/api/endpoints.ts', () => ({
  conversations: {
    findActive: vi.fn(),
    messages: vi.fn(),
    sendMessage: vi.fn(),
    saveAsDiary: vi.fn(),
  },
}));

// A Free conversation holds 10 user messages (TIER_LIMITS in both views).
// Each message is typed where it is built, so a field the server's message
// does not carry fails the typecheck.
const atLimit = Array.from({ length: 10 }, (_, i): ConversationMessage => ({
  message_id: `m${i}`,
  role: 'user',
  content: `message ${i}`,
  created_at: new Date(2026, 0, 1, 0, i).toISOString(),
}));

const views: [string, () => ReactElement][] = [
  [
    'EchoConversationPanel',
    () => (
      <EchoConversationPanel
        echoId="e1"
        echoName="Test Echo"
        echoMood="curious"
        onClose={() => {}}
      />
    ),
  ],
  [
    'EchoConversationPage',
    () => (
      <Routes>
        <Route path="/echoes/:echoId/talk" element={<EchoConversationPage />} />
      </Routes>
    ),
  ],
];

describe.each(views)('%s at its message limit', (_name, view) => {
  it('refuses one more message with the limit text, not its key', async () => {
    vi.mocked(conversations.findActive).mockResolvedValue({
      conversation_id: 'c1',
      resumed: true,
      messages: atLimit,
    } as Awaited<ReturnType<typeof conversations.findActive>>);
    await act(async () => {
      render(
        <MemoryRouter initialEntries={['/echoes/e1/talk']}>
          <I18nextProvider i18n={i18n}>{view()}</I18nextProvider>
        </MemoryRouter>,
      );
    });
    const textarea = screen.getByRole('textbox');
    fireEvent.change(textarea, { target: { value: 'one more' } });
    await act(async () => {
      fireEvent.submit(textarea.closest('form')!);
    });
    expect(conversations.sendMessage).not.toHaveBeenCalled();
    const text = i18n.t('conversation.messageLimitReached');
    expect(text).not.toBe('conversation.messageLimitReached');
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(
      screen.queryByText('conversation.messageLimitReached'),
    ).not.toBeInTheDocument();
  });
});
