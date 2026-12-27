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
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { HelmetProvider } from 'react-helmet-async';
import i18n from '../src/i18n.ts';
import { adminBilling, search } from '../src/lib/api/endpoints.ts';
import { formatSimDate } from '../src/lib/formatSimDate.ts';
import { formatDateTime } from '../src/lib/formatDate.ts';
import { AccessibilityPage } from '../src/pages/AccessibilityPage.tsx';
import { PrivacyPolicyPage } from '../src/pages/PrivacyPolicyPage.tsx';
import { TermsPage } from '../src/pages/TermsPage.tsx';
import { TopBar } from '../src/components/TopBar.tsx';
import { AboutPage } from '../src/pages/AboutPage.tsx';
import { ContactPage } from '../src/pages/ContactPage.tsx';
import { HomePage } from '../src/pages/HomePage.tsx';
import { NotificationsPage } from '../src/pages/NotificationsPage.tsx';
import { PersonalFeedPage } from '../src/pages/PersonalFeedPage.tsx';
import { SearchPage } from '../src/pages/SearchPage.tsx';
import { ShardBrowserPage } from '../src/pages/ShardBrowserPage.tsx';
import { ShardViewPage } from '../src/pages/ShardViewPage.tsx';
import { SocialFeedPage } from '../src/pages/SocialFeedPage.tsx';
import { WaitlistPage } from '../src/pages/WaitlistPage.tsx';
import {
  EchoSidebar,
  MobileEchoSwitcher,
} from '../src/components/EchoSidebar.tsx';
import { EchoActivityHint } from '../src/components/EchoActivityHint.tsx';
import { MoodHistoryStrip } from '../src/components/MoodHistoryStrip.tsx';
import { OverrideDunningPhaseModal } from '../src/components/admin/billing/OverrideDunningPhaseModal.tsx';
import { TriggerSnapshotButton } from '../src/components/admin/billing/TriggerSnapshotButton.tsx';
import type { DiaryEntry } from '../src/types/api.ts';

/**
 * R850: what the client draws is in the reader's language, whatever the
 * browser's. The app is set to German and the browser stays English (the
 * runtime's own default), and each key read here is worded apart from its
 * English and from the server's value, so a value drawn raw fails.
 */

const stores = vi.hoisted(() => ({
  activeShard: null as unknown,
  shardEchoes: [] as unknown[],
  shardList: [] as unknown[],
  echoList: [] as unknown[],
  feed: [] as unknown[],
  notifications: [] as unknown[],
  addToast: vi.fn(),
  nothing: async () => undefined,
}));

vi.mock('../src/stores/useShardStore.ts', () => ({
  useShardStore: () => ({
    activeShard: stores.activeShard,
    shardList: stores.shardList,
    isLoading: false,
    fetchShard: stores.nothing,
    fetchShards: stores.nothing,
  }),
}));
vi.mock('../src/stores/useEchoStore.ts', () => ({
  useEchoStore: () => ({
    echoList: stores.echoList,
    fetchEchoes: stores.nothing,
    reorderEchoes: stores.nothing,
  }),
}));
vi.mock('../src/stores/useFeedStore.ts', () => ({
  useFeedStore: () => ({
    personalFeed: stores.feed,
    socialFeed: stores.feed,
    isLoading: false,
    fetchPersonalFeed: stores.nothing,
    fetchSocialFeed: stores.nothing,
  }),
}));
vi.mock('../src/stores/useNotificationStore.ts', () => ({
  useNotificationStore: () => ({
    notifications: stores.notifications,
    unreadCount: 0,
    isLoading: false,
    fetchNotifications: stores.nothing,
    markRead: stores.nothing,
  }),
}));
vi.mock('../src/stores/useToastStore.ts', () => ({
  useToastStore: (
    select: (s: { addToast: typeof stores.addToast }) => unknown,
  ) => select({ addToast: stores.addToast }),
}));
vi.mock('../src/lib/api/endpoints.ts', () => {
  const emptyPage = () =>
    vi.fn().mockResolvedValue({ data: [], next_cursor: null });
  return {
    adminBilling: { triggerRevenueSnapshot: vi.fn() },
    shards: { echoes: vi.fn(async () => stores.shardEchoes) },
    echoes: { travel: vi.fn(), diary: emptyPage() },
    feeds: { shard: emptyPage() },
    account: {
      getPrivacy: vi.fn(() => new Promise(() => undefined)),
      acknowledgeSharedShardNotice: vi.fn(),
    },
    contact: { submit: vi.fn() },
    search: {
      echoes: emptyPage(),
      diary: emptyPage(),
      events: emptyPage(),
      shards: emptyPage(),
      messages: emptyPage(),
    },
  };
});
vi.mock('../src/lib/analytics.ts', () => ({ trackEvent: vi.fn() }));
// ShardEnvironment3D renders Three.js under happy-dom and crashes.
vi.mock('../src/components/ShardEnvironment3D.tsx', () => ({
  ShardEnvironment3D: () => null,
}));

const WORDS = {
  'echoStatus.active': '«aktiv»',
  'echoStatus.travelling': '«unterwegs»',
  'echoStatus.hibernated': '«schläft»',
  'echoStatus.quarantined': '«gesperrt»',
  'echoStatus.deleted': '«gelöscht»',
  'shardNames.cyber-tokyo-2045': '«Tokio»',
  'shardDescriptions.cyber-tokyo-2045': '«Neonstadt»',
  'admin.billing.dunning.phase.renewalPending': '«Verlängerung»',
  'admin.billing.dunning.phase.renewalImminent': '«Verlängerung bald»',
  'admin.billing.dunning.phase.gracePeriod': '«Frist»',
  'admin.billing.dunning.phase.lapsed': '«abgelaufen»',
  'admin.billing.snapshot.alreadyExistsToast': '«schon da {{period}}»',
  'echoDetail.moodDateRange': '«bis {{to}} von {{from}}»',
  'notifications.unread': '«ungelesen»',
  'community.unknownUser': '«niemand»',
  'common.legalMetaDescAccessibility': '«zugänglich»',
  'common.legalMetaDescPrivacy': '«privat»',
  'common.legalMetaDescTerms': '«Regeln»',
  'moods.happy': '«froh»',
  'moods.calm': '«ruhig»',
  'website.social.waitlistCount_one': '«{{count, number}} Mensch»',
  'website.social.waitlistCount_other': '«{{count, number}} Menschen»',
  'website.social.waitlistCountUnknown': '«viele»',
};

beforeAll(async () => {
  await i18n.changeLanguage('de');
  for (const [key, value] of Object.entries(WORDS)) {
    i18n.addResource('de', 'translation', key, value);
  }
  HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
});
afterAll(async () => {
  await i18n.changeLanguage('en');
});
beforeEach(() => {
  stores.addToast.mockReset();
});

async function draw(page: ReactElement, at = '/', path = '*') {
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(
      <HelmetProvider>
        <MemoryRouter initialEntries={[at]}>
          <Routes>
            <Route path={path} element={page} />
          </Routes>
        </MemoryRouter>
      </HelmetProvider>,
    );
  });
  return view;
}

/** Answers the waitlist's count with `total`, or refuses it for `null`. */
function waitlistOf(total: number | null) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () =>
      total === null
        ? new Response(null, { status: 503 })
        : new Response(JSON.stringify({ total }), { status: 200 }),
    ),
  );
}

const tokyo = {
  shard_id: 's1',
  name: 'Cyber Tokyo 2045',
  description: 'A neon city.',
  shard_type: 'Public',
  status: 'Active',
  tags: [],
  current_active_count: 1,
  current_hibernated_count: 0,
  max_active_echoes: 50,
  max_hibernated_echoes: 50,
  allows_travel: true,
  banner_image: 'https://example.invalid/b.png',
  created_at: '2026-01-01T00:00:00Z',
  content_locale: 'en',
  provisioning_type: 'Included',
  archived_at: null,
  archive_expires_at: null,
};

function echo(echo_id: string, status: string, current_mood = 'calm') {
  return {
    echo_id,
    name: `Echo ${echo_id}`,
    status,
    current_mood,
    current_shard_id: 's1',
    hibernated_at: null,
    avatar_url: null,
  };
}

describe("a shard's page (R850.1, R850.2)", () => {
  it("draws the shard's name and description, and each Echo's status, through their keys", async () => {
    stores.activeShard = tokyo;
    stores.shardEchoes = [
      echo('1', 'Active'),
      echo('2', 'Travelling'),
      echo('3', 'Hibernated'),
      echo('4', 'Quarantined'),
      echo('5', 'Deleted'),
      echo('6', 'constructor'),
    ];
    await draw(<ShardViewPage />, '/shards/s1', '/shards/:shardId');

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      '«Tokio»',
    );
    expect(screen.getByText('«Neonstadt»')).toBeInTheDocument();
    expect(screen.getByRole('img', { name: '«Tokio»' })).toBeInTheDocument();
    for (const text of [
      '«aktiv»',
      '«unterwegs»',
      '«schläft»',
      '«gesperrt»',
      '«gelöscht»',
      // One the map lacks is drawn as the server sent it.
      'constructor',
    ]) {
      expect(screen.getByText(text)).toBeInTheDocument();
    }
  });
});

describe("a user's own shard that has a built-in one's name (R850.2)", () => {
  const own = {
    ...tokyo,
    shard_id: 's2',
    shard_type: 'Private',
    description: 'Mein eigenes Tokio.',
  };

  it('is drawn on its page as its owner wrote it', async () => {
    stores.activeShard = own;
    stores.shardEchoes = [];
    await draw(<ShardViewPage />, '/shards/s2', '/shards/:shardId');
    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent(
      'Cyber Tokyo 2045',
    );
    expect(screen.getByText('Mein eigenes Tokio.')).toBeInTheDocument();
  });

  it('stands beside the built-in one in the list, each with its own words', async () => {
    stores.shardList = [tokyo, own];
    await draw(<ShardBrowserPage />);
    expect(screen.getByText('«Tokio»')).toBeInTheDocument();
    expect(screen.getByText('«Neonstadt»')).toBeInTheDocument();
    expect(screen.getByText('Cyber Tokyo 2045')).toBeInTheDocument();
    expect(screen.getByText('Mein eigenes Tokio.')).toBeInTheDocument();
  });
});

describe("the shard list's search (R850.2)", () => {
  it.each([
    ['the name drawn', 'tokio'],
    ['the description drawn', 'NEONSTADT'],
    ["the server's name", 'cyber tokyo'],
    ["the server's description", 'neon city'],
  ])('finds a shard by %s', async (_, typed) => {
    stores.shardList = [
      tokyo,
      { ...tokyo, shard_id: 's2', name: 'Mein Garten', description: 'Grün.' },
    ];
    await draw(<ShardBrowserPage />);
    expect(screen.getByText('Mein Garten')).toBeInTheDocument();
    fireEvent.change(screen.getByRole('textbox'), { target: { value: typed } });
    expect(screen.getByText('«Tokio»')).toBeInTheDocument();
    expect(screen.queryByText('Mein Garten')).not.toBeInTheDocument();
  });
});

describe('separators a screen reader skips (R850.3)', () => {
  it("hides the shard card's dot", async () => {
    stores.shardList = [tokyo];
    await draw(<ShardBrowserPage />);
    expect(screen.getByText('·')).toHaveAttribute('aria-hidden', 'true');
  });

  it("hides the contact page's dot", async () => {
    await draw(<ContactPage />);
    expect(screen.getByText('·')).toHaveAttribute('aria-hidden', 'true');
  });

  it("hides the dash between the search page's two dates", async () => {
    await draw(<SearchPage />);
    expect(screen.getByText('—')).toHaveAttribute('aria-hidden', 'true');
  });

  it("hides the home page's arrow", async () => {
    waitlistOf(1);
    await draw(<HomePage />);
    expect(
      screen.getByRole('link', { name: i18n.t('website.founder.readMore') }),
    ).toHaveTextContent('→');
  });
});

describe('the mood strip (R850.3)', () => {
  it('draws its two simulated dates in one text', async () => {
    const day = (diary_id: string, simulated_date: string) =>
      ({ diary_id, simulated_date, mood: 'calm' }) as DiaryEntry;
    // Newest first, as the page passes them.
    await draw(
      <MoodHistoryStrip
        entries={[day('b', 'Day 102 Hour 4'), day('a', 'Day 100 Hour 1')]}
      />,
    );
    expect(
      screen.getByText(
        `«bis ${formatSimDate('Day 102 Hour 4')} von ${formatSimDate('Day 100 Hour 1')}»`,
      ),
    ).toBeInTheDocument();
  });
});

describe("a search result's type (R850.4)", () => {
  it.each(['constructor', '__proto__', 'poem'])(
    '%s, which no map holds, heads its group as the server sent it',
    async (item_type) => {
      vi.mocked(search.echoes).mockResolvedValueOnce({
        data: [
          {
            item_type,
            feed_item_type: null,
            item_id: 'x',
            echo_id: null,
            snippet: 'A find',
            created_at: '2026-09-30T00:00:00Z',
            owner_is_founding_echo: false,
          },
        ],
        next_cursor: null,
      } as unknown as Awaited<ReturnType<typeof search.echoes>>);
      await draw(<SearchPage />);
      const input = screen.getByRole('searchbox');
      await act(async () => {
        fireEvent.change(input, { target: { value: 'find' } });
      });
      await act(async () => {
        fireEvent.submit(input.closest('form') as HTMLFormElement);
      });
      expect(
        await screen.findByRole('heading', { name: new RegExp(item_type) }),
      ).toBeInTheDocument();
      expect(screen.getByRole('button', { name: /find/i })).toBeInTheDocument();
    },
  );
});

describe('the dunning phases (R850.5)', () => {
  it('are the shared labels in the override dialog', async () => {
    await draw(
      <OverrideDunningPhaseModal
        open
        userId="u1"
        provider="nowpayments"
        currentPhase="active"
        onClose={() => undefined}
        onSuccess={() => undefined}
      />,
    );
    const options = [
      ...screen.getByTestId('override-target-phase-select').children,
    ].map((o) => o.textContent);
    expect(options).toEqual([
      '«Verlängerung»',
      '«Verlängerung bald»',
      '«Frist»',
      '«abgelaufen»',
    ]);
  });
});

describe('a state colour alone told (R850.6)', () => {
  it('an unread notification says so, and a read one does not', async () => {
    const note = (notification_id: string, title: string, read: boolean) => ({
      notification_id,
      category: 'Diary',
      title,
      body: 'Text',
      content_locale: 'en',
      link: '/notifications',
      read,
      created_at: '2026-10-01T12:00:00Z',
    });
    stores.notifications = [note('1', 'Neu', false), note('2', 'Alt', true)];
    await draw(<NotificationsPage />);
    expect(screen.getByRole('button', { name: /Neu/ })).toHaveAccessibleName(
      /«ungelesen»/,
    );
    expect(
      screen.getByRole('button', { name: /Alt/ }),
    ).not.toHaveAccessibleName(/«ungelesen»/);
  });

  it("the mobile switcher's dots name their moods", async () => {
    stores.shardList = [tokyo];
    stores.echoList = [
      echo('1', 'Active', 'happy'),
      echo('2', 'Active', 'calm'),
    ];
    await draw(<MobileEchoSwitcher />, '/echoes/1', '/echoes/:echoId');
    const button = screen.getByRole('button', { name: /Echo 1/ });
    expect(button).toHaveAccessibleName(/«froh»/);
    await act(async () => {
      fireEvent.click(button);
    });
    expect(screen.getByRole('button', { name: /Echo 2/ })).toHaveAccessibleName(
      /«ruhig»/,
    );
    expect(screen.getAllByRole('img', { name: '«froh»' })).toHaveLength(2);
  });
});

describe("a built-in shard's name in the list of Echoes (R850.2)", () => {
  it.each([
    ['sidebar', <EchoSidebar key="s" forceVisible />, false],
    ['mobile switcher', <MobileEchoSwitcher key="m" />, true],
  ])('is drawn through its key in the %s', async (_, list, opens) => {
    stores.shardList = [tokyo];
    stores.echoList = [echo('1', 'Active'), echo('2', 'Active')];
    await draw(list, '/echoes/1', '/echoes/:echoId');
    if (opens) {
      await act(async () => {
        fireEvent.click(screen.getByRole('button', { name: /Echo 1/ }));
      });
    }
    expect(screen.getAllByText('«Tokio»')).toHaveLength(2);
    expect(screen.queryByText(tokyo.name)).toBeNull();
  });
});

describe("dates and numbers in the app's language, not the browser's (R850.7)", () => {
  it.each([
    ['personal', <PersonalFeedPage key="p" />],
    ['social', <SocialFeedPage key="s" />],
  ])("the %s feed's times", async (_, page) => {
    const created_at = '2026-10-01T12:00:00Z';
    stores.feed = [
      {
        item_id: 'i1',
        item_type: 'life_event',
        echo_id: 'e1',
        shard_id: 's1',
        title: 'Sakura',
        body: 'Text',
        significance: 0,
        tick_id: 3,
        created_at,
        is_public: true,
        content_locale: 'en',
        owner_is_founding_echo: false,
      },
    ];
    await draw(page);
    const text = formatDateTime(created_at);
    expect(text).toContain('Okt.');
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("the about page's lines of code", async () => {
    waitlistOf(null);
    await draw(<AboutPage />);
    expect(screen.getByText('95.000')).toBeInTheDocument();
  });

  it.each([
    ['home', <HomePage key="h" />],
    ['about', <AboutPage key="a" />],
    ['waitlist', <WaitlistPage key="w" />],
  ])("the %s page's count", async (_, page) => {
    waitlistOf(12345);
    await draw(page);
    expect(await screen.findByText('12.345')).toBeInTheDocument();
  });

  describe.each([
    ['home', <HomePage key="h" />],
    ['waitlist', <WaitlistPage key="w" />],
  ])("the %s page's sentence (R873.5)", (_, page) => {
    it.each([
      [12345, '«12.345 Menschen»'],
      [1, '«1 Mensch»'],
      [0, '«0 Menschen»'],
      [null, '«viele»'],
    ])('for a count of %s is %s', async (total, sentence) => {
      waitlistOf(total);
      await draw(page);
      const said = await screen.findByText(sentence);
      expect(said.closest('[aria-hidden]')).toBeNull();
      // The number over it says the same, or nothing, so it is not read out.
      expect(said.previousElementSibling).toHaveAttribute(
        'aria-hidden',
        'true',
      );
    });
  });

  it("the snapshot button's day", async () => {
    vi.mocked(adminBilling.triggerRevenueSnapshot).mockResolvedValue({
      outcome: 'already_exists',
      period_start: '2026-10-01T00:00:00Z',
    } as Awaited<ReturnType<typeof adminBilling.triggerRevenueSnapshot>>);
    await draw(<TriggerSnapshotButton onInserted={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(stores.addToast.mock.calls).toEqual([
      ['«schon da 1. Okt. 2026»', 'info'],
    ]);
  });
});

describe('a value this build does not know', () => {
  it.each([
    ['personal', <PersonalFeedPage key="p" />],
    ['social', <SocialFeedPage key="s" />],
  ])('an item type the %s feed does not know, as sent', async (_, page) => {
    stores.feed = [
      {
        item_id: 'i1',
        item_type: 'a_new_type',
        echo_id: 'e1',
        title: 'Sakura',
        body: 'Text',
        created_at: '2026-10-01T12:00:00Z',
      },
    ];
    await draw(page);
    expect(screen.getByText('a_new_type')).toBeInTheDocument();
  });
});

describe("the activity hint's text (R850.8)", () => {
  it('is drawn at full strength once shown', async () => {
    const { container } = await draw(<EchoActivityHint mood="calm" />);
    expect(container.querySelector('p')).toHaveClass('opacity-100');
  });
});

describe('English that stood in the code (R850.9)', () => {
  it.each([
    ['accessibility', <AccessibilityPage key="a" />, '«zugänglich»'],
    ['privacy', <PrivacyPolicyPage key="p" />, '«privat»'],
    ['terms', <TermsPage key="t" />, '«Regeln»'],
  ])("the %s page's description comes from a key", async (_, page, text) => {
    await draw(page);
    await vi.waitFor(() =>
      expect(
        document.head.querySelector('meta[name="description"]'),
      ).toHaveAttribute('content', text),
    );
  });

  it("the top bar's portrait of a person with no name", async () => {
    await draw(<TopBar avatarSrc="/a.png" />);
    expect(screen.getByAltText('«niemand»')).toBeInTheDocument();
  });
});
