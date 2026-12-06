import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { scrollToEnd } from '../src/lib/scrollToEnd.ts';
import { OraclePanel } from '../src/components/OraclePanel.tsx';
import { OracleSidebar } from '../src/components/OracleSidebar.tsx';
import { EchoConversationPanel } from '../src/components/EchoConversationPanel.tsx';
import { EchoConversationPage } from '../src/pages/EchoConversationPage.tsx';
import { useOracleStore } from '../src/stores/useOracleStore.ts';
import type { OracleMessage } from '../src/stores/useOracleStore.ts';
import { conversations } from '../src/lib/api/endpoints.ts';
import type { ConversationMessage } from '../src/types/api.ts';
import {
  spyOnScrolling,
  listHolding,
  expectScrolledToEnd,
  type ScrollSpies,
} from './scroll-spies.ts';

// R766.5(a): each message list scrolls its own scrolling element to its end
// on mount and on each new message, and never calls scrollIntoView, which in
// Chrome moves where the next Tab press starts. The community lists are in
// community-message-order.test.tsx, beside their live-message mounts.

const auth = vi.hoisted(() => {
  const state = () => ({
    user: { user_id: 'u1', display_name: 'Test', subscription_tier: 'Core' },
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

let spies: ScrollSpies;
beforeEach(() => {
  spies = spyOnScrolling();
});
afterEach(() => {
  spies.restore();
});

describe('scrollToEnd', () => {
  it('scrolls the container to its scrollHeight with the behaviour given, and does nothing for null', () => {
    const el = document.createElement('div');
    el.appendChild(document.createElement('p'));
    scrollToEnd(el, 'smooth');
    expect(spies.scrollTo).toHaveBeenCalledTimes(1);
    expect(spies.scrollTo.mock.contexts[0]).toBe(el);
    expect(spies.scrollTo).toHaveBeenCalledWith({
      top: 17,
      behavior: 'smooth',
    });
    scrollToEnd(null, 'auto');
    expect(spies.scrollTo).toHaveBeenCalledTimes(1);
    expect(spies.scrollIntoView).not.toHaveBeenCalled();
  });
});

function oracleMessage(id: string, text: string): OracleMessage {
  return { id, role: 'oracle', text, timestamp: 1 };
}

const oracleViews: Array<[string, () => ReactElement]> = [
  ['OraclePanel', () => <OraclePanel />],
  ['OracleSidebar', () => <OracleSidebar />],
];

describe.each(oracleViews)(
  '%s scrolls its list to the end (R766.5(a))',
  (_, view) => {
    it('on mount and after one more message, with no scrollIntoView', async () => {
      useOracleStore.setState({
        isOpen: true,
        messages: [oracleMessage('1', 'first answer')],
        isLoading: false,
        error: null,
        context: {},
      });
      await act(async () => {
        render(
          <I18nextProvider i18n={i18n}>
            <MemoryRouter initialEntries={['/dashboard']}>
              {view()}
            </MemoryRouter>
          </I18nextProvider>,
        );
      });
      const list = listHolding(screen.getByText('first answer'));
      const atMount = expectScrolledToEnd(spies, list);
      const heightAtMount = list.scrollHeight;

      await act(async () => {
        useOracleStore.setState({
          messages: [
            oracleMessage('1', 'first answer'),
            oracleMessage('2', 'second answer'),
          ],
        });
      });
      expect(screen.getByText('second answer')).toBeInTheDocument();
      expect(list.scrollHeight).toBeGreaterThan(heightAtMount);
      expect(expectScrolledToEnd(spies, list)).toBeGreaterThan(atMount);
    });
  },
);

function talk(
  id: string,
  role: 'user' | 'echo',
  content: string,
): ConversationMessage {
  return { message_id: id, role, content, created_at: '2026-12-05T00:00:00Z' };
}

const conversationViews: Array<[string, () => ReactElement]> = [
  [
    'EchoConversationPanel',
    () => (
      <EchoConversationPanel
        echoId="e1"
        echoName="Test Echo"
        echoMood="curious"
        onClose={() => {}}
        resumeConversationId="c1"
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

describe.each(conversationViews)(
  '%s scrolls its list to the end (R766.5(a))',
  (_, view) => {
    it('on mount and after one more message, with no scrollIntoView', async () => {
      const earlier = [
        talk('m1', 'user', 'hello there'),
        talk('m2', 'echo', 'hello back'),
      ];
      vi.mocked(conversations.messages).mockResolvedValue(earlier);
      vi.mocked(conversations.findActive).mockResolvedValue({
        conversation_id: 'c1',
        resumed: true,
        messages: earlier,
      } as Awaited<ReturnType<typeof conversations.findActive>>);
      vi.mocked(conversations.sendMessage).mockResolvedValue(
        talk('m4', 'echo', 'a reply') as Awaited<
          ReturnType<typeof conversations.sendMessage>
        >,
      );
      await act(async () => {
        render(
          <I18nextProvider i18n={i18n}>
            <MemoryRouter initialEntries={['/echoes/e1/talk']}>
              {view()}
            </MemoryRouter>
          </I18nextProvider>,
        );
      });
      const list = listHolding(await screen.findByText('hello back'));
      const atMount = expectScrolledToEnd(spies, list);
      const heightAtMount = list.scrollHeight;

      const input = screen.getByPlaceholderText(
        i18n.t('conversation.inputPlaceholder'),
      );
      fireEvent.change(input, { target: { value: 'one more' } });
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: i18n.t('conversation.send') }),
        );
      });
      expect(await screen.findByText('one more')).toBeInTheDocument();
      expect(list.scrollHeight).toBeGreaterThan(heightAtMount);
      expect(expectScrolledToEnd(spies, list)).toBeGreaterThan(atMount);
    });
  },
);
