import {
  describe,
  it,
  expect,
  vi,
  beforeAll,
  beforeEach,
  afterAll,
} from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import type { ReactElement } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import { countedKeys, flattenLeaves } from '../scripts/i18n-catalogues.js';
import i18n from '../src/i18n.ts';
import en from '../src/locales/en.json';
import {
  channels,
  echoes,
  marketplace,
  search,
  subscription,
} from '../src/lib/api/endpoints.ts';
import { OracleSidebar } from '../src/components/OracleSidebar.tsx';
import { TickTimer } from '../src/components/TickTimer.tsx';
import { CommunityPage } from '../src/pages/CommunityPage.tsx';
import { ContactPage } from '../src/pages/ContactPage.tsx';
import { DeleteAccountPage } from '../src/pages/DeleteAccountPage.tsx';
import { DowngradeChoicePage } from '../src/pages/DowngradeChoicePage.tsx';
import { DowngradeConfirmPage } from '../src/pages/DowngradeConfirmPage.tsx';
import { MarketplacePage } from '../src/pages/MarketplacePage.tsx';
import { SearchPage } from '../src/pages/SearchPage.tsx';

/**
 * R852.12: a counted text takes the reader's plural form, and its number is
 * drawn as the reader's language writes it. The app is set to Bengali, which
 * has two forms and digits of its own, so a number drawn raw fails whatever
 * its size, and each form is worded apart, so a call without its `count`
 * fails too.
 */

const mocks = vi.hoisted(() => ({
  addToast: vi.fn(),
  tier: 'Core',
  seconds: 1,
}));

vi.mock('../src/stores/useAuthStore.ts', () => {
  const state = () => ({
    user: {
      user_id: 'u1',
      display_name: 'Test',
      subscription_tier: mocks.tier,
    },
    logout: async () => undefined,
  });
  return {
    useAuthStore: Object.assign(
      (select: (s: unknown) => unknown) => select(state()),
      { getState: state, subscribe: () => () => {} },
    ),
  };
});
vi.mock('../src/stores/useToastStore.ts', () => ({
  useToastStore: (select: (s: unknown) => unknown) =>
    select({ addToast: mocks.addToast }),
}));
vi.mock('../src/hooks/useTickTimer.ts', () => ({
  useTickTimer: () => ({
    state: 'counting_down',
    secondsRemaining: mocks.seconds,
    tickInterval: 5000,
  }),
}));
vi.mock('../src/hooks/useEchoWebSocket.ts', () => ({
  useEchoWebSocket: vi.fn(),
}));
vi.mock('../src/lib/analytics.ts', () => ({ trackEvent: vi.fn() }));
vi.mock('../src/lib/api/endpoints.ts', () => {
  const emptyPage = () =>
    vi.fn().mockResolvedValue({ data: [], next_cursor: null });
  return {
    account: {
      deleteAccount: vi.fn(async () => undefined),
      discordStatus: vi.fn(async () => ({ linked: false })),
    },
    channels: { list: vi.fn(), messages: vi.fn() },
    reports: { create: vi.fn() },
    marketplace: { list: vi.fn(), inventory: emptyPage() },
    search: {
      echoes: emptyPage(),
      diary: emptyPage(),
      events: emptyPage(),
      shards: emptyPage(),
      messages: emptyPage(),
    },
    subscription: { downgradePending: vi.fn(), tierLimits: vi.fn() },
    echoes: { list: vi.fn() },
    shards: { get: vi.fn(async (id: string) => ({ name: id })) },
  };
});

/** Each counted text and the names of the numbers it draws. */
const COUNTED: Record<string, string[]> = {
  'tickTimer.countdown': ['seconds'],
  'community.voteCount': ['count'],
  'community.totalVotes': ['count'],
  'settings.deleteAccountGrace': ['days'],
  'search.resultCount': ['count'],
  'oracle.rateLimit': ['limit'],
  'marketplace.priceCoins': ['count'],
  'tiers.downgrade.timeoutWarning': ['hours'],
  'tiers.deletion.consent.echoesHibernateCount': ['count', 'total'],
  'tiers.deletion.consent.echoesNoneHibernated': ['total', 'cap'],
  'tiers.deletion.consent.shardsDecisionCount': ['count'],
  'contact.charsRemaining': ['count'],
  'contact.errorMessageTooLong': ['max'],
};

it('are every text en.json counts but the website’s, which reader-language.test.tsx holds', () => {
  expect(
    [...countedKeys(flattenLeaves(en))]
      .filter((key) => key !== 'website.social.waitlistCount')
      .sort(),
  ).toEqual(Object.keys(COUNTED).sort());
});

/** The text as marked: its key, its form, its numbers. */
const marked = (key: string, form: string, ...numbers: string[]) =>
  `«${key} ${form} ${numbers.join(' ')}»`;

beforeAll(async () => {
  await i18n.changeLanguage('bn');
  for (const [key, names] of Object.entries(COUNTED)) {
    for (const form of ['one', 'other']) {
      i18n.addResource(
        'bn',
        'translation',
        `${key}_${form}`,
        marked(key, form, ...names.map((n) => `{{${n}}}`)),
      );
    }
  }
});
afterAll(async () => {
  await i18n.changeLanguage('en');
});
beforeEach(() => {
  mocks.addToast.mockReset();
});

async function draw(page: ReactElement, at = '/') {
  await act(async () => {
    render(
      <HelmetProvider>
        <MemoryRouter initialEntries={[at]}>{page}</MemoryRouter>
      </HelmetProvider>,
    );
  });
}

type Reply<F extends (...args: never[]) => unknown> = Awaited<ReturnType<F>>;

describe('a counted text (R852.12)', () => {
  it.each([
    [1, 'one', '১'],
    [4321, 'other', '৪,৩২১'],
  ])('the time to the next tick, %i', async (seconds, form, drawn) => {
    mocks.seconds = seconds;
    await draw(<TickTimer />);
    expect(
      screen.getByLabelText(marked('tickTimer.countdown', form, drawn)),
    ).toBeInTheDocument();
  });

  it("the Oracle's questions a minute", async () => {
    await draw(<OracleSidebar />);
    expect(
      screen.getByText(marked('oracle.rateLimit', 'other', '১০')),
    ).toBeInTheDocument();
  });

  it("a poll's votes and their total", async () => {
    vi.mocked(channels.list).mockResolvedValue([
      {
        channel_id: 'c1',
        name: 'general',
        channel_type: 'Global',
        status: 'Active',
        description: '',
        can_post: true,
      },
    ] as unknown as Reply<typeof channels.list>);
    vi.mocked(channels.messages).mockResolvedValue({
      data: [
        {
          message_id: 'm1',
          channel_id: 'c1',
          author_id: 'u2',
          author_display_name: 'Other',
          content: 'a poll',
          message_type: 'UserMessage',
          created_at: '2026-09-30T00:00:00Z',
          poll_data: JSON.stringify({
            question: 'Which?',
            options: [
              { id: 1, text: 'A', votes: 1 },
              { id: 2, text: 'B', votes: 1234 },
            ],
          }),
        },
      ],
    } as unknown as Reply<typeof channels.messages>);
    await draw(<CommunityPage />);
    for (const text of [
      marked('community.voteCount', 'one', '১'),
      marked('community.voteCount', 'other', '১,২৩৪'),
      marked('community.totalVotes', 'other', '১,২৩৫'),
    ]) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });

  it("the contact form's characters left and its limit", async () => {
    await draw(<ContactPage />);
    const message = screen.getByLabelText(
      i18n.t('contact.labelMessage'),
    ) as HTMLTextAreaElement;
    const type = (el: HTMLElement, value: string) =>
      fireEvent.change(el, { target: { value } });
    expect(
      screen.getByText(marked('contact.charsRemaining', 'other', '২,০০০')),
    ).toBeInTheDocument();
    type(message, 'x'.repeat(1999));
    expect(
      screen.getByText(marked('contact.charsRemaining', 'one', '১')),
    ).toBeInTheDocument();

    type(screen.getByLabelText(i18n.t('contact.labelName')), 'A');
    type(
      screen.getByLabelText(i18n.t('contact.labelEmail')),
      'a@example.invalid',
    );
    type(message, 'x'.repeat(2001));
    await act(async () => {
      fireEvent.submit(message.closest('form') as HTMLFormElement);
    });
    expect(
      screen.getByText(marked('contact.errorMessageTooLong', 'other', '২,০০০')),
    ).toBeInTheDocument();
  });

  it("the days to cancel an account's deletion", async () => {
    await draw(<DeleteAccountPage />);
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: 'DELETE' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: i18n.t('settings.deleteAccount') }),
      );
    });
    expect(mocks.addToast.mock.calls).toEqual([
      [marked('settings.deleteAccountGrace', 'other', '৩০'), 'info'],
    ]);
  });

  it("the marketplace's prices", async () => {
    const item = (item_id: string, price_coins: number) => ({
      item_id,
      name: item_id,
      description: '',
      price_coins,
      price_tier_required: 'Free',
      category: 'DashboardTheme',
      item_type: 'DashboardTheme',
      status: 'Active',
    });
    vi.mocked(marketplace.list).mockResolvedValue({
      data: [item('a', 1), item('b', 1500)],
      next_cursor: null,
    } as unknown as Reply<typeof marketplace.list>);
    await draw(<MarketplacePage />);
    for (const text of [
      marked('marketplace.priceCoins', 'one', '১'),
      marked('marketplace.priceCoins', 'other', '১,৫০০'),
    ]) {
      expect(await screen.findByText(text)).toBeInTheDocument();
    }
  });

  it.each([
    [1, 'one', '১'],
    [12, 'other', '১২'],
  ])("the search's %i results", async (found, form, drawn) => {
    vi.mocked(search.echoes).mockResolvedValueOnce({
      data: Array.from({ length: found }, (_, i) => ({
        item_type: 'echo',
        feed_item_type: null,
        item_id: `i${i}`,
        echo_id: null,
        snippet: 'A find',
        created_at: '2026-09-30T00:00:00Z',
      })),
      next_cursor: null,
    } as unknown as Reply<typeof search.echoes>);
    await draw(<SearchPage />);
    const input = screen.getByRole('searchbox');
    fireEvent.change(input, { target: { value: 'find' } });
    await act(async () => {
      fireEvent.submit(input.closest('form') as HTMLFormElement);
    });
    expect(
      await screen.findByText(marked('search.resultCount', form, drawn)),
    ).toBeInTheDocument();
  });
});

describe('the counted texts of a downgrade (R852.12)', () => {
  const session = (state: string, hours: number, shards: number) =>
    ({
      session_id: 's1',
      created_at: '2026-04-20T00:00:00Z',
      // Half an hour short of the hour, which the page rounds up.
      expires_at: new Date(
        Date.now() + (hours - 0.5) * 3_600_000,
      ).toISOString(),
      old_tier: 'Core',
      new_tier: 'Starter',
      state,
      picked_included_shard_id: null,
      pending_decisions: Array.from({ length: shards }, (_, i) => ({
        shard_id: `sh-${i}`,
        decision: 'Undecided',
      })),
    }) as unknown as Reply<typeof subscription.downgradePending>;

  it.each([
    ['PickingIncluded', 1, 'one', '১'],
    ['PickingIncluded', 23, 'other', '২৩'],
    ['AwaitingShardDecisions', 1, 'one', '১'],
    ['AwaitingShardDecisions', 23, 'other', '২৩'],
  ])('the time to decide, %s, %i h', async (state, hours, form, drawn) => {
    vi.mocked(subscription.downgradePending).mockResolvedValue(
      session(state, hours, 2),
    );
    await draw(
      <DowngradeChoicePage />,
      '/subscription/downgrade-choice?consented=1',
    );
    expect(
      await screen.findByText(
        marked('tiers.downgrade.timeoutWarning', form, drawn),
      ),
    ).toBeInTheDocument();
  });

  it.each([
    {
      active: 1235,
      cap: 1234,
      shards: 1,
      echoesText: ['echoesHibernateCount', 'one', '১', '১,২৩৫'],
      shardsText: ['shardsDecisionCount', 'one', '১'],
    },
    {
      active: 1236,
      cap: 2,
      shards: 1002,
      echoesText: ['echoesHibernateCount', 'other', '১,২৩৪', '১,২৩৬'],
      shardsText: ['shardsDecisionCount', 'other', '১,০০২'],
    },
    {
      active: 1,
      cap: 1234,
      shards: 1,
      echoesText: ['echoesNoneHibernated', 'one', '১', '১,২৩৪'],
      shardsText: ['shardsDecisionCount', 'one', '১'],
    },
    {
      active: 1100,
      cap: 1234,
      shards: 2,
      echoesText: ['echoesNoneHibernated', 'other', '১,১০০', '১,২৩৪'],
      shardsText: ['shardsDecisionCount', 'other', '২'],
    },
  ])(
    'what a person consents to, $active of $cap Echoes and $shards Shards',
    async ({ active, cap, shards, echoesText, shardsText }) => {
      vi.mocked(subscription.downgradePending).mockResolvedValue(
        session('PickingIncluded', 5, shards),
      );
      vi.mocked(subscription.tierLimits).mockResolvedValue([
        { tier: 'Starter', echo_count_limit: cap },
      ] as unknown as Reply<typeof subscription.tierLimits>);
      vi.mocked(echoes.list).mockResolvedValue(
        Array.from({ length: active }, (_, i) => ({
          echo_id: `e${i}`,
          status: 'Active',
        })) as unknown as Reply<typeof echoes.list>,
      );
      await draw(<DowngradeConfirmPage />);
      for (const [key, form, ...numbers] of [echoesText, shardsText]) {
        expect(
          await screen.findByText(
            marked(`tiers.deletion.consent.${key}`, form, ...numbers),
          ),
        ).toBeInTheDocument();
      }
    },
  );
});
