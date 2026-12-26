import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { ReactNode } from 'react';
import { render, screen, act, fireEvent, within } from '@testing-library/react';
import { Link, MemoryRouter, Routes, Route } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { useShardStore } from '../src/stores/useShardStore.ts';
import type { Shard } from '../src/types/api.ts';
import { EchoDetailPage } from '../src/pages/EchoDetailPage.tsx';
import { echoes, account } from '../src/lib/api/endpoints.ts';
import { ApiRequestError } from '../src/lib/api/client.ts';
import appI18n from '../src/i18n.ts';
import { formatSimDate } from '../src/lib/formatSimDate.ts';

// A day on which none of the fixtures' deletion dates is past: a past one is
// drawn as today's (`lib/hibernation.ts`).
beforeEach(() => {
  vi.setSystemTime(new Date('2026-02-10T00:00:00Z'));
});
afterEach(() => {
  vi.useRealTimers();
});

// Mutable test state — allows the existing smoke tests to keep exercising
// the null-activeEcho short-circuit path while new loaded-state tests set a
// populated echo via beforeEach. The useEchoStore() closure re-reads the
// current value, so reassignment takes effect on the next render.
//
// vi.fn() identities are stabilised at module scope so returning a fresh
// object on every hook invocation doesn't create new function identities,
// which would retrigger `useEffect(..., [fetchEcho])` in EchoDetailPage and
// produce an infinite render loop (OOM).
let mockActiveEcho: unknown = null;
const stableFetchEcho = vi.fn();
const stableHibernateEcho = vi.fn();
const stableWakeEcho = vi.fn();
const stableDeleteEcho = vi.fn();

// EchoDetailPage renders <MobileEchoSwitcher /> (EchoSidebar.tsx), which
// destructures echoList + fetchEchoes from useEchoStore. Missing
// from the mock would produce TypeErrors once the loaded-state render
// actually reaches the sections we're testing.
const stableEchoList: unknown[] = [];
const stableFetchEchoes = vi.fn().mockResolvedValue(undefined);
const stableReorderEchoes = vi.fn();
vi.mock('../src/stores/useEchoStore.ts', () => ({
  useEchoStore: () => ({
    activeEcho: mockActiveEcho,
    echoList: stableEchoList,
    fetchEcho: stableFetchEcho,
    fetchEchoes: stableFetchEchoes,
    reorderEchoes: stableReorderEchoes,
    hibernateEcho: stableHibernateEcho,
    wakeEcho: stableWakeEcho,
    deleteEcho: stableDeleteEcho,
  }),
}));

const stableFetchPersonalFeed = vi.fn().mockResolvedValue(undefined);
vi.mock('../src/stores/useFeedStore.ts', () => ({
  useFeedStore: () => ({
    personalFeed: [],
    fetchPersonalFeed: stableFetchPersonalFeed,
  }),
}));

// EchoDetailPage selects `addToast` and `play` from these stores, so the
// mocks apply the selector it passes.
const stableAddToast = vi.fn();
vi.mock('../src/stores/useToastStore.ts', () => ({
  useToastStore: (
    select: (s: { addToast: typeof stableAddToast }) => unknown,
  ) => select({ addToast: stableAddToast }),
}));

vi.mock('../src/stores/useSystemStore.ts', () => ({
  useSystemStore: () => ({ tickInterval: 300 }),
}));

const stablePlay = vi.fn();
vi.mock('../src/lib/sounds.ts', () => ({
  useSoundStore: (select: (s: { play: typeof stablePlay }) => unknown) =>
    select({ play: stablePlay }),
}));

vi.mock('../src/stores/index.ts', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ user: { subscription_tier: 'Free', user_id: 'u1' } }),
}));

vi.mock('../src/lib/api/endpoints.ts', () => ({
  echoes: {
    relationships: vi.fn().mockResolvedValue([]),
    memories: vi.fn().mockResolvedValue([]),
    diary: vi.fn().mockResolvedValue({ data: [], next_cursor: null }),
    influence: vi.fn().mockResolvedValue({ remaining: 5, daily_limit: 10 }),
    useInfluence: vi.fn(),
    narrateVideoStart: vi.fn(),
    narrateVideoStatus: vi.fn(),
    narrateVideoResult: vi.fn(),
  },
  // EchoDetailPage calls conversations.list(echoId) in the initial-load
  // useEffect once activeEcho is populated. Mocked here so the loaded-state
  // tests don't crash on `undefined.list`.
  conversations: {
    list: vi.fn().mockResolvedValue([]),
  },
  account: {
    getPrivacy: vi.fn().mockResolvedValue({ solo_mode: false }),
    updatePrivacy: vi.fn(),
  },
}));

vi.mock('../src/lib/analytics.ts', () => ({
  trackEvent: vi.fn(),
}));

vi.mock('../src/hooks/useEchoWebSocket.ts', () => ({
  useEchoWebSocket: () => ({ connected: false }),
}));

// EchoPortrait3D (imported by EchoDetailPage) is a heavy Three.js
// component. Loaded-state tests render it via activeEcho population; the
// bare component initialises WebGL under happy-dom which either crashes
// or hangs. Stub with a placeholder so tests focus on the sections under test.
vi.mock('../src/components/EchoPortrait3D.tsx', () => ({
  EchoPortrait3D: () => <div data-testid="portrait" />,
}));

// The voice dialog asks for the microphone and opens a socket.
vi.mock('../src/components/VoiceSessionModal.tsx', () => ({
  VoiceSessionModal: () => <div role="dialog" aria-label="The voice dialog" />,
}));

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        'echoDetail.echoNotFound': 'Echo not found',
        'echoDetail.whatIf': 'What if...',
        'echoDetail.persona': 'Persona',
        'echoDetail.hibernate': 'Hibernate',
        'echoDetail.wake': 'Wake',
        'echoDetail.wakeShardFull':
          "This Echo's Shard is full, so it can't wake right now. It can wake when a place frees up.",
        'echoDetail.useInfluence': 'Use Influence',
        'echoDetail.rename': 'Rename',
        'echoDetail.editPersona': 'Edit Persona',
        'echoDetail.exportStory': 'Export Story',
        'echoDetail.voiceCall': 'Voice call',
        'export.title': 'Export Echo Story',
        'echoDetail.diary': 'Diary',
        'echoDetail.diaryEmpty': 'No diary entries yet',
        'echoDetail.diaryEmptyDesc': 'Your Echo will write soon',
        'echoDetail.events': 'Life Events',
        'echoDetail.eventsEmpty': 'No events yet',
        'echoDetail.eventsEmptyDesc': 'Events will appear here',
        'echoDetail.relationships': 'Relationships',
        'echoDetail.relationshipsEmpty': 'No relationships yet',
        'echoDetail.relationshipsEmptyDesc': 'Relationships will form',
        'echoDetail.memories': 'Memories',
        'echoDetail.memoriesEmpty': 'No memories yet',
        'echoDetail.memoriesEmptyDesc': 'Memories will accumulate',
        'echoDetail.settings': 'Settings',
        'echoDetail.soloMode': 'Solo Mode',
        'echoDetail.influenceRemaining': '{{remaining}} remaining',
        'echoDetail.nextTick': 'Next tick',
        'echoDetail.hibernated': 'Hibernated',
        'echoDetail.woken': 'Woken',
        'echoDetail.hibernateHint': 'Pauses your Echo',
        'echoDetail.sentiment': 'Sentiment',
        'echoDetail.strength': 'Strength',
        'echoDetail.influenceType': 'Influence type',
        'echoDetail.influenceNudge': 'Nudge',
        'echoDetail.influenceSuggest': 'Suggest',
        'echoDetail.influenceInspire': 'Inspire',
        'echoDetail.influenceDetailsLabel': 'Details',
        'echoDetail.influenceDetailsPlaceholder': 'Describe your influence',
        'echoDetail.delete': 'Delete',
        'echoDetail.deleteConfirmTitle': 'Delete {{name}}?',
        'echoDetail.deleteConfirmAction': 'Delete forever',
        'echoDetail.deleteFailed': 'Could not delete',
        'common.more': 'More',
        'common.close': 'Close',
        'common.back': 'Back',
        'common.cancel': 'Cancel',
        'common.save': 'Save',
        'common.confirm': 'Confirm',
        'common.error': 'Error',
        'common.loadMore': 'Load more',
        // moodLabel.ts aliases 'neutral' → 'neutral', then resolves
        // i18n.t('moods.neutral'). Loaded-state tests use current_mood: 'neutral'.
        'moods.neutral': 'Neutral',
        // ME-MIS-001 §5.2 Surface A hibernated Echo banner. Keep the
        // interpolation shape ({{date}}) identical to en.json so the
        // assertions below resolve the same way in production.
        'tiers.deletion.echoHibernatedBanner':
          'This Echo is hibernated and will be deleted on {{date}} unless you upgrade back or free up a slot to wake it.',
        'tiers.deletion.echoDeletesOn': 'Deletes {{date}}',
        'diary.watch': 'Watch',
        // Worded apart from the literal it replaced (R812.4).
        'echoDetail.sceneImageAlt': '«diary scene»',
        // R284.5: the label and its value are one key each.
        'dashboard.moodValue': 'Mood: {{mood}}',
        'dashboard.tick': 'Tick {{tick}}',
        'echoDetail.dayEntryCount': '[{{number}}]',
        // R839: each worded apart from the server's value, and from what code
        // once wrote.
        'echoDetail.dateAndMood': '{{mood}} on {{date}}',
        'echoStatus.active': '«active»',
        'echoStatus.travelling': '«travelling»',
        'echoStatus.hibernated': '«hibernated»',
        'echoStatus.quarantined': '«quarantined»',
        'echoStatus.deleted': '«deleted»',
        'diary.generatingVideoProgress': 'Generating video: {{progress}}%',
        'diary.videoError': 'Video failed, tap to retry',
        // Worded apart from the old hardcoded "Error:" prefix, so the test
        // tells the locale key from it.
        'diary.videoErrorDetail': 'Video error: {{detail}}',
      },
    },
  },
  lng: 'en',
  interpolation: { escapeValue: false },
});

/** The page at /echoes/e1; `beside` is drawn in the same router. */
function page(beside?: ReactNode) {
  return (
    <I18nextProvider i18n={testI18n}>
      <MemoryRouter initialEntries={['/echoes/e1']}>
        {beside}
        <Routes>
          {/* EchoDetailPage destructures `echoId` from useParams.
              Route path must use `:echoId` to match; `:id` would leave
              echoId undefined and short-circuit loadData. */}
          <Route path="/echoes/:echoId" element={<EchoDetailPage />} />
        </Routes>
      </MemoryRouter>
    </I18nextProvider>
  );
}

function renderPage() {
  return render(page());
}

describe('EchoDetailPage', () => {
  it('renders the echo-not-found empty state when activeEcho is null', async () => {
    // EchoDetailPage renders an EmptyState with
    // t('echoDetail.echoNotFound') when loadData completes and activeEcho
    // is still null. The previous version of this test asserted the
    // loading Spinner — that assertion only passed because the test
    // used Route path="/echoes/:id" while the page reads useParams<{
    // echoId: string }>(), so echoId was undefined and loadData
    // short-circuited at once. The route fix (`:echoId`) was
    // required for the loaded-state tests below; the assertion is
    // updated to match the actual null-activeEcho render path.
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByText('Echo not found')).toBeInTheDocument();
  });

  it('does not crash with null activeEcho', async () => {
    await act(async () => {
      renderPage();
    });
    // No uncaught errors means the component handles null echo gracefully
    expect(document.body).toBeInTheDocument();
  });
});

// Loaded-state tests: populate activeEcho so the page renders past its
// null-short-circuit and into the Life Events + Relationships sections.
// These recover section-rendering coverage that was orphaned when
// dashboard-feed.test.tsx was deleted (content migrated from /dashboard
// to /echoes/:id).
describe('EchoDetailPage — feed sections (loaded state)', () => {
  beforeEach(() => {
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
    };
  });

  afterEach(() => {
    // Reset so the module-level default remains null for any file-scoped
    // test ordering the runner might chose.
    mockActiveEcho = null;
  });

  it('renders Life Events heading once the echo is loaded', async () => {
    // EchoDetailPage: <h2>{t('echoDetail.events')}</h2>
    await act(async () => {
      renderPage();
    });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Life Events' }),
    ).toBeInTheDocument();
  });

  it('shows Life Events empty state when personalFeed is empty', async () => {
    // useFeedStore mock returns personalFeed: [] at top of this file.
    // EchoDetailPage filters to life_event type → empty.
    // EchoDetailPage renders EmptyState with
    // t('echoDetail.eventsEmpty') as the title.
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByText('No events yet')).toBeInTheDocument();
    expect(screen.getByText('Events will appear here')).toBeInTheDocument();
  });

  it('renders Relationships heading once the echo is loaded', async () => {
    // EchoDetailPage: <h2>{t('echoDetail.relationships')}</h2>
    await act(async () => {
      renderPage();
    });
    expect(
      await screen.findByRole('heading', { level: 2, name: 'Relationships' }),
    ).toBeInTheDocument();
  });

  it("names the other Echo's owner through relationships.ownedBy (SR52, TN push 4 read 4)", async () => {
    vi.mocked(echoes.relationships).mockResolvedValueOnce([
      {
        relationship_id: 'r1',
        echo_a_id: 'e1',
        echo_b_id: 'e2',
        other_echo_name: 'Other Echo',
        other_echo_owner_name: 'Ada',
        relationship_type: 'Friend',
        status: 'Active',
        formed_at_tick: 1,
        last_interaction_tick: 2,
        sentiment: 700,
        is_cross_user: true,
        created_at: '2026-04-17T00:00:00Z',
        updated_at: '2026-04-17T00:00:00Z',
      },
    ]);
    testI18n.addResource(
      'en',
      'translation',
      'relationships.ownedBy',
      'kept by {{name}}',
    );
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByText('kept by Ada')).toBeInTheDocument();
    expect(screen.queryByText('by Ada')).not.toBeInTheDocument();
  });

  it('shows Relationships empty state when the fetch returns no rows', async () => {
    // endpoints.ts mock returns echoes.relationships: []
    // EchoDetailPage renders EmptyState with
    // t('echoDetail.relationshipsEmpty') as the title.
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByText('No relationships yet')).toBeInTheDocument();
    expect(screen.getByText('Relationships will form')).toBeInTheDocument();
  });
});

// ME-MIS-001 §5.2 Surface A — hibernated Echo banner. Mirrors the
// card/switcher banner shown on EchoSidebar; on the detail page the
// banner renders as a full-width warning strip above the What-if card
// whenever the Echo is hibernated, with the Status badge swapped to
// the warning variant.
describe('EchoDetailPage — hibernated Echo banner (ME-MIS-001 §5.2 Surface A)', () => {
  afterEach(() => {
    mockActiveEcho = null;
  });

  it('renders the banner with the 90-day deletion date when the Echo is hibernated', async () => {
    // hibernated_at fixed in UTC so the locale-sensitive long-form date
    // below resolves deterministically under en-US: 2026-01-15T12:00Z +
    // 90 days → 2026-04-15.
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Sleepy',
      persona_text: 'p',
      what_if_prompt: 'w',
      status: 'Hibernated',
      current_mood: 'neutral',
      current_tick: 10,
      current_shard_id: 's1',
      birth_hash: 'h',
      created_at: '2026-01-01T00:00:00Z',
      avatar_url: null,
      physical_description: null,
      hibernated_at: '2026-01-15T12:00:00Z',
    };
    await act(async () => {
      renderPage();
    });
    const banner = await screen.findByRole('status');
    expect(banner.textContent).toContain('April 15, 2026');
    expect(banner.textContent).toContain('hibernated');
  });

  it('does NOT render the banner when the Echo is active (hibernated_at is null)', async () => {
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Awake',
      persona_text: 'p',
      what_if_prompt: 'w',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 10,
      current_shard_id: 's1',
      birth_hash: 'h',
      created_at: '2026-01-01T00:00:00Z',
      avatar_url: null,
      physical_description: null,
      hibernated_at: null,
    };
    await act(async () => {
      renderPage();
    });
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('gives an Echo under review no deletion date, and neither Wake nor Hibernate', async () => {
    // Its stamp is of the hibernation before its review (R869).
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Held',
      persona_text: 'p',
      what_if_prompt: 'w',
      status: 'Quarantined',
      current_mood: 'neutral',
      current_tick: 10,
      current_shard_id: 's1',
      birth_hash: 'h',
      created_at: '2026-01-01T00:00:00Z',
      avatar_url: null,
      physical_description: null,
      hibernated_at: '2026-01-15T12:00:00Z',
    };
    await act(async () => {
      renderPage();
    });
    expect(screen.queryByText(/April 15, 2026/)).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'More' }));
    });
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument();
    for (const name of ['Wake', 'Hibernate'])
      expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
  });
});

describe('EchoDetailPage — the delete dialog (R254.2)', () => {
  const DIALOG = 'Delete Test Echo?';

  beforeEach(() => {
    // happy-dom has no showModal: open and close the dialog by its
    // attribute, which is what makes it reachable by role.
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    stableDeleteEcho.mockReset();
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
    };
  });

  afterEach(() => {
    mockActiveEcho = null;
  });

  it('is busy while it deletes, and Escape and the backdrop leave it open', async () => {
    let fail: (reason: unknown) => void = () => undefined;
    stableDeleteEcho.mockReturnValue(
      new Promise<void>((_, reject) => {
        fail = reject;
      }),
    );
    await act(async () => {
      renderPage();
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'More' }));
    });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    });
    const dialog = screen.getByRole('dialog', { name: DIALOG });
    const close = within(dialog).getByRole('button', { name: 'Close' });
    expect(dialog).not.toHaveAttribute('aria-busy');
    expect(close).toBeEnabled();

    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole('button', { name: 'Delete forever' }),
      );
    });
    expect(stableDeleteEcho).toHaveBeenCalledWith('e1');
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(close).toBeDisabled();

    await act(async () => {
      fireEvent(dialog, new Event('cancel', { cancelable: true }));
      fireEvent.click(dialog);
    });
    expect(screen.queryByRole('dialog', { name: DIALOG })).not.toBeNull();

    await act(async () => {
      fail(new Error('server down'));
    });
    expect(dialog).not.toHaveAttribute('aria-busy');
    expect(close).toBeEnabled();
    expect(within(dialog).getByRole('alert')).toHaveTextContent(
      'Could not delete',
    );
  });
});

describe('EchoDetailPage — the hibernate, wake and influence dialogs (R258)', () => {
  function echo(status: 'Active' | 'Hibernated' | 'Quarantined') {
    return {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status,
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
      hibernated_at: null,
    };
  }

  /** A request the test holds open, and the functions that settle it. */
  function held() {
    let resolve: () => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<void>((res, rej) => {
      resolve = () => res();
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async function click(element: HTMLElement) {
    await act(async () => {
      fireEvent.click(element);
    });
  }

  beforeEach(() => {
    HTMLDialogElement.prototype.showModal = function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
    stableHibernateEcho.mockReset();
    stableWakeEcho.mockReset();
    vi.mocked(echoes.useInfluence).mockReset();
  });

  afterEach(() => {
    mockActiveEcho = null;
  });

  describe.each([
    ['Hibernate', 'Active', stableHibernateEcho],
    ['Wake', 'Hibernated', stableWakeEcho],
  ] as const)('the %s dialog', (name, status, request) => {
    async function openDialog() {
      mockActiveEcho = echo(status);
      await act(async () => {
        renderPage();
      });
      await click(screen.getByRole('button', { name: 'More' }));
      await click(screen.getByRole('button', { name }));
      return screen.getByRole('dialog', { name });
    }

    it('sends one request on a double click', async () => {
      const work = held();
      request.mockReturnValue(work.promise);
      const dialog = await openDialog();
      const confirm = within(dialog).getByRole('button', { name: 'Confirm' });

      await act(async () => {
        fireEvent.click(confirm);
        fireEvent.click(confirm);
      });
      expect(request).toHaveBeenCalledTimes(1);

      await act(async () => {
        work.resolve();
      });
      expect(request).toHaveBeenCalledTimes(1);
    });

    it('is busy, with every control disabled, until the request settles, then closes', async () => {
      const work = held();
      request.mockReturnValue(work.promise);
      const dialog = await openDialog();
      expect(dialog).not.toHaveAttribute('aria-busy');

      await click(within(dialog).getByRole('button', { name: 'Confirm' }));
      expect(dialog).toHaveAttribute('aria-busy', 'true');
      for (const control of ['Close', 'Cancel', 'Confirm']) {
        expect(
          within(dialog).getByRole('button', { name: control }),
        ).toBeDisabled();
      }

      await act(async () => {
        work.resolve();
      });
      expect(screen.queryByRole('dialog', { name })).toBeNull();
    });

    it('stays open and is no longer busy when the request fails', async () => {
      const work = held();
      request.mockReturnValue(work.promise);
      const dialog = await openDialog();
      await click(within(dialog).getByRole('button', { name: 'Confirm' }));

      await act(async () => {
        work.reject(new Error('server down'));
      });
      expect(screen.getByRole('dialog', { name })).toBe(dialog);
      expect(dialog).not.toHaveAttribute('aria-busy');
      expect(
        within(dialog).getByRole('button', { name: 'Confirm' }),
      ).toBeEnabled();
    });
  });

  it.each([
    ['Hibernate', 'Active', 'Hibernated'],
    ['Wake', 'Hibernated', 'Active'],
  ] as const)(
    'closes the %s dialog for good when the status changes elsewhere',
    async (name, before, after) => {
      mockActiveEcho = echo(before);
      const { rerender } = render(page());
      await act(async () => undefined);
      await click(screen.getByRole('button', { name: 'More' }));
      await click(screen.getByRole('button', { name }));
      expect(screen.getByRole('dialog', { name })).toBeInTheDocument();

      for (const status of [after, before]) {
        mockActiveEcho = echo(status);
        await act(async () => rerender(page()));
        expect(screen.queryByRole('dialog'), status).toBeNull();
      }
      expect(stableHibernateEcho).not.toHaveBeenCalled();
      expect(stableWakeEcho).not.toHaveBeenCalled();
    },
  );

  it('stays closed when an Echo that could not be read comes back', async () => {
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Hibernate' }));
    expect(
      screen.getByRole('dialog', { name: 'Hibernate' }),
    ).toBeInTheDocument();

    for (const shown of [null, echo('Active')]) {
      mockActiveEcho = shown;
      await act(async () => rerender(page()));
      expect(screen.queryByRole('dialog')).toBeNull();
    }
  });

  it('closes when the page turns to another Echo of the same status', async () => {
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Hibernate' }));
    expect(
      screen.getByRole('dialog', { name: 'Hibernate' }),
    ).toBeInTheDocument();

    mockActiveEcho = { ...echo('Active'), echo_id: 'another-echo' };
    await act(async () => rerender(page()));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(stableHibernateEcho).not.toHaveBeenCalled();
  });

  it('stays closed when an Echo put under review while it was open comes back', async () => {
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Hibernate' }));
    expect(
      screen.getByRole('dialog', { name: 'Hibernate' }),
    ).toBeInTheDocument();

    for (const status of ['Quarantined', 'Active'] as const) {
      mockActiveEcho = echo(status);
      await act(async () => rerender(page()));
      expect(screen.queryByRole('dialog'), status).toBeNull();
    }
  });

  it('closes when the person goes to another Echo', async () => {
    mockActiveEcho = echo('Active');
    render(page(<Link to="/echoes/e2">The other Echo</Link>));
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Hibernate' }));
    expect(
      screen.getByRole('dialog', { name: 'Hibernate' }),
    ).toBeInTheDocument();

    mockActiveEcho = { ...echo('Active'), echo_id: 'e2' };
    await click(screen.getByText('The other Echo'));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  describe.each([
    ['delete', ['More', 'Delete'], 'Delete Test Echo?'],
    ['nudge', [/^Use Influence/], 'Use Influence'],
    ['story export', ['More', 'Export Story'], 'Export Echo Story'],
    ['voice', ['Voice call'], 'The voice dialog'],
  ] as const)('the %s dialog', (_what, buttons, name) => {
    async function open() {
      for (const button of buttons)
        await click(screen.getByRole('button', { name: button }));
      expect(screen.getByRole('dialog', { name })).toBeInTheDocument();
    }

    it('closes when the person goes to another Echo', async () => {
      mockActiveEcho = echo('Active');
      render(page(<Link to="/echoes/e2">The other Echo</Link>));
      await act(async () => undefined);
      await open();

      mockActiveEcho = { ...echo('Active'), echo_id: 'e2' };
      await click(screen.getByText('The other Echo'));
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it.each([
    ['delete', ['More', 'Delete'], 'Delete Test Echo?'],
    ['nudge', [/^Use Influence/], 'Use Influence'],
    ['story export', ['More', 'Export Story'], 'Export Echo Story'],
    ['voice', ['Voice call'], 'The voice dialog'],
  ] as const)(
    'closes the %s dialog for good when another Echo is shown under it',
    async (_what, buttons, name) => {
      mockActiveEcho = echo('Active');
      const { rerender } = render(page());
      await act(async () => undefined);
      for (const button of buttons)
        await click(screen.getByRole('button', { name: button }));
      expect(screen.getByRole('dialog', { name })).toBeInTheDocument();

      for (const id of ['another-echo', 'e1']) {
        mockActiveEcho = { ...echo('Active'), echo_id: id };
        await act(async () => rerender(page()));
        expect(screen.queryByRole('dialog'), id).toBeNull();
      }
    },
  );

  it('names the Echo it deletes, and shows why it failed, over another Echo', async () => {
    const work = held();
    stableDeleteEcho.mockReset();
    stableDeleteEcho.mockReturnValue(work.promise);
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Delete' }));
    const confirm = () =>
      click(screen.getByRole('button', { name: 'Delete forever' }));
    await confirm();

    mockActiveEcho = { ...echo('Active'), echo_id: 'e2', name: 'Another' };
    await act(async () => rerender(page()));
    const name = 'Delete Test Echo?';
    expect(screen.getByRole('dialog', { name })).toBeInTheDocument();
    await act(async () => {
      work.reject(new Error('server down'));
    });
    expect(
      within(screen.getByRole('dialog', { name })).getByRole('alert'),
    ).toBeInTheDocument();

    await confirm();
    expect(stableDeleteEcho.mock.calls).toEqual([['e1'], ['e1']]);
  });

  it("starts another Echo's nudge with no text of the last one", async () => {
    mockActiveEcho = echo('Active');
    render(page(<Link to="/echoes/e2">The other Echo</Link>));
    await act(async () => undefined);
    const nudge = () =>
      click(screen.getByRole('button', { name: /^Use Influence/ }));
    await nudge();
    fireEvent.change(screen.getByLabelText('Details'), {
      target: { value: 'Visit the harbour' },
    });

    mockActiveEcho = { ...echo('Active'), echo_id: 'e2' };
    await click(screen.getByText('The other Echo'));
    await nudge();
    expect(screen.getByLabelText('Details')).toHaveValue('');
  });

  it('keeps a nudge closed unsent for its own Echo, and gives another none of it', async () => {
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    const nudge = () =>
      click(screen.getByRole('button', { name: /^Use Influence/ }));
    const show = async (id: string) => {
      mockActiveEcho = { ...echo('Active'), echo_id: id };
      await act(async () => rerender(page()));
    };
    await nudge();
    fireEvent.change(screen.getByLabelText('Influence type'), {
      target: { value: 'hint_relationship' },
    });
    fireEvent.change(screen.getByLabelText('Details'), {
      target: { value: 'Visit the harbour' },
    });
    await click(screen.getByRole('button', { name: 'Cancel' }));
    await nudge();
    expect(screen.getByLabelText('Influence type')).toHaveValue(
      'hint_relationship',
    );
    expect(screen.getByLabelText('Details')).toHaveValue('Visit the harbour');

    // No navigation: the store shows another Echo under the open dialog.
    await show('another-echo');
    await nudge();
    expect(screen.getByLabelText('Influence type')).toHaveValue('nudge');
    expect(screen.getByLabelText('Details')).toHaveValue('');
  });

  it('closes the nudge dialog for good when the Echo goes to sleep elsewhere', async () => {
    mockActiveEcho = echo('Active');
    const { rerender } = render(page());
    await act(async () => undefined);
    await click(screen.getByRole('button', { name: /^Use Influence/ }));
    expect(
      screen.getByRole('dialog', { name: 'Use Influence' }),
    ).toBeInTheDocument();

    for (const status of ['Hibernated', 'Active'] as const) {
      mockActiveEcho = echo(status);
      await act(async () => rerender(page()));
      expect(screen.queryByRole('dialog'), status).toBeNull();
    }
  });

  it('keeps naming the action it sent while the store flips the status', async () => {
    const work = held();
    stableHibernateEcho.mockImplementation(() => {
      // The store flips the status before the request settles.
      mockActiveEcho = echo('Hibernated');
      return work.promise;
    });
    mockActiveEcho = echo('Active');
    await act(async () => {
      renderPage();
    });
    await click(screen.getByRole('button', { name: 'More' }));
    await click(screen.getByRole('button', { name: 'Hibernate' }));
    const dialog = screen.getByRole('dialog', { name: 'Hibernate' });

    await click(within(dialog).getByRole('button', { name: 'Confirm' }));
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('dialog', { name: 'Hibernate' })).toBe(dialog);
  });

  describe("a refused wake or hibernate's toast, and the wake's sentence (R401.4)", () => {
    const wakeShardFull =
      "This Echo's Shard is full, so it can't wake right now. It can wake when a place frees up.";

    /** Opens the dialog for `name`, has its request fail with `error`, and
     *  returns every toast the page showed, whole. */
    async function refusedWith(name: 'Wake' | 'Hibernate', error: unknown) {
      stableAddToast.mockClear();
      const request = name === 'Wake' ? stableWakeEcho : stableHibernateEcho;
      request.mockRejectedValue(error);
      mockActiveEcho = echo(name === 'Wake' ? 'Hibernated' : 'Active');
      await act(async () => {
        renderPage();
      });
      await click(screen.getByRole('button', { name: 'More' }));
      await click(screen.getByRole('button', { name }));
      const dialog = screen.getByRole('dialog', { name });
      await click(within(dialog).getByRole('button', { name: 'Confirm' }));
      return stableAddToast.mock.calls;
    }

    it("is R401.4's sentence in en.json", () => {
      expect(appI18n.t('echoDetail.wakeShardFull')).toBe(wakeShardFull);
    });

    it("because its Shard is full says so in a wake's own words", async () => {
      const shown = await refusedWith(
        'Wake',
        new ApiRequestError(409, 'SHARD_AT_CAPACITY', 'shard is full'),
      );
      expect(shown).toEqual([
        [wakeShardFull, 'danger', { platformLink: false }],
      ]);
    });

    it("for any other reason keeps the error's own text", async () => {
      const shown = await refusedWith(
        'Wake',
        new ApiRequestError(400, 'NOT_HIBERNATED', 'not hibernated'),
      );
      expect(shown).toEqual([
        [appI18n.t('errors.NOT_HIBERNATED'), 'danger', { platformLink: false }],
      ]);
    });

    it('with no server code keeps the general failure and the status link', async () => {
      const shown = await refusedWith('Wake', new Error('server down'));
      expect(shown).toEqual([['Error', 'danger', { platformLink: true }]]);
    });

    it("leaves a hibernate's SHARD_AT_CAPACITY with the code's shared text", async () => {
      const shown = await refusedWith(
        'Hibernate',
        new ApiRequestError(409, 'SHARD_AT_CAPACITY', 'shard is full'),
      );
      expect(shown).toEqual([
        [
          appI18n.t('errors.SHARD_AT_CAPACITY'),
          'danger',
          { platformLink: false },
        ],
      ]);
    });
  });

  describe('the influence dialog', () => {
    async function openDialog() {
      mockActiveEcho = echo('Active');
      await act(async () => {
        renderPage();
      });
      await click(screen.getByRole('button', { name: /^Use Influence/ }));
      const dialog = screen.getByRole('dialog', { name: 'Use Influence' });
      await act(async () => {
        fireEvent.change(within(dialog).getByLabelText('Details'), {
          target: { value: 'Visit the harbour' },
        });
      });
      return dialog;
    }

    function send(dialog: HTMLElement) {
      return within(dialog).getByRole('button', { name: 'Use Influence' });
    }

    function holdInfluence() {
      const work = held();
      vi.mocked(echoes.useInfluence).mockReturnValue(
        work.promise as unknown as ReturnType<typeof echoes.useInfluence>,
      );
      return work;
    }

    it('sends one request on a double click', async () => {
      const work = holdInfluence();
      const dialog = await openDialog();

      await act(async () => {
        fireEvent.click(send(dialog));
        fireEvent.click(send(dialog));
      });
      expect(echoes.useInfluence).toHaveBeenCalledTimes(1);

      await act(async () => {
        work.resolve();
      });
      expect(echoes.useInfluence).toHaveBeenCalledTimes(1);
    });

    it('is busy, with every control disabled, until the request settles, then closes', async () => {
      const work = holdInfluence();
      const dialog = await openDialog();
      expect(dialog).not.toHaveAttribute('aria-busy');

      await click(send(dialog));
      expect(dialog).toHaveAttribute('aria-busy', 'true');
      for (const control of ['Close', 'Cancel', 'Use Influence']) {
        expect(
          within(dialog).getByRole('button', { name: control }),
        ).toBeDisabled();
      }
      expect(
        within(dialog).getByRole('combobox', { name: 'Influence type' }),
      ).toBeDisabled();
      expect(within(dialog).getByLabelText('Details')).toBeDisabled();

      await act(async () => {
        work.resolve();
      });
      expect(
        screen.queryByRole('dialog', { name: 'Use Influence' }),
      ).toBeNull();
    });

    it('stays open and is no longer busy when the request fails', async () => {
      const work = holdInfluence();
      const dialog = await openDialog();
      await click(send(dialog));

      await act(async () => {
        work.reject(new Error('server down'));
      });
      expect(screen.getByRole('dialog', { name: 'Use Influence' })).toBe(
        dialog,
      );
      expect(dialog).not.toHaveAttribute('aria-busy');
      expect(send(dialog)).toBeEnabled();
    });
  });
});

describe('EchoDetailPage — a failed narration video (R264.5)', () => {
  const entry = {
    diary_id: 'd1',
    echo_id: 'e1',
    tick_id: 1,
    simulated_date: '2026-04-17',
    content: 'A day in the life.',
    content_locale: 'en',
    mood: 'neutral',
    location_name: 'Home',
    shard_id: 'shard-1',
    nudge_source: null,
    image_url: null,
    created_at: '2026-04-17T00:00:00Z',
  };

  beforeEach(() => {
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
    };
    vi.mocked(echoes.diary).mockResolvedValue({
      data: [entry],
      next_cursor: null,
    });
    vi.mocked(echoes.narrateVideoStart).mockReset();
  });

  afterEach(() => {
    mockActiveEcho = null;
    vi.mocked(echoes.diary).mockResolvedValue({ data: [], next_cursor: null });
  });

  async function watch() {
    await act(async () => {
      renderPage();
    });
    const button = await screen.findByRole('button', { name: /Watch/ });
    await act(async () => {
      fireEvent.click(button);
    });
  }

  it("shows the server's error through the translator, in the locale key's frame", async () => {
    vi.mocked(echoes.narrateVideoStart).mockRejectedValue(
      new ApiRequestError(
        400,
        'DAILY_VIDEO_LIMIT',
        'Daily video render limit reached (10/10). Upgrade or wait 24h.',
      ),
    );
    await watch();
    expect(
      await screen.findByText(
        `Video error: ${appI18n.t('errors.DAILY_VIDEO_LIMIT')}`,
      ),
    ).toBeInTheDocument();
  });

  it("shows the button's own failure text for a failure that is not the server's", async () => {
    vi.mocked(echoes.narrateVideoStart).mockRejectedValue(
      new TypeError('Failed to fetch'),
    );
    await watch();
    expect(
      await screen.findByText('Video failed, tap to retry'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Failed to fetch/)).not.toBeInTheDocument();
  });

  it("shows DAILY_VIDEO_LIMIT's text when the endpoint answers with that code (R283.2)", async () => {
    // The real endpoint, with only `fetch` stood in for: the page must get
    // the server's code through the endpoint itself.
    const actual = await vi.importActual<
      typeof import('../src/lib/api/endpoints.ts')
    >('../src/lib/api/endpoints.ts');
    vi.mocked(echoes.narrateVideoStart).mockImplementation(
      actual.echoes.narrateVideoStart,
    );
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(
          JSON.stringify({
            error: {
              code: 'DAILY_VIDEO_LIMIT',
              message: 'Daily video render limit reached (10/10).',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json' } },
        ),
      ),
    );
    await watch();
    expect(
      await screen.findByText(
        `Video error: ${appI18n.t('errors.DAILY_VIDEO_LIMIT')}`,
      ),
    ).toBeInTheDocument();
  });

  it("shows the server's error when the finished video cannot be fetched (R283.2)", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      vi.mocked(echoes.narrateVideoStart).mockResolvedValue({ jobId: 'j1' });
      vi.mocked(echoes.narrateVideoStatus).mockResolvedValue({
        status: 'complete',
      });
      vi.mocked(echoes.narrateVideoResult).mockRejectedValue(
        new ApiRequestError(429, 'DAILY_VIDEO_LIMIT', 'limit reached'),
      );
      await watch();
      // One poll, then three fetches of the result two seconds apart.
      await act(async () => {
        await vi.advanceTimersByTimeAsync(2500 + 2 * 2000 + 100);
      });
      expect(echoes.narrateVideoResult).toHaveBeenCalledTimes(3);
      expect(
        screen.getByText(
          `Video error: ${appI18n.t('errors.DAILY_VIDEO_LIMIT')}`,
        ),
      ).toBeInTheDocument();
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a day's entry count through its key (R284.5)", async () => {
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByText('[1]')).toBeInTheDocument();
  });

  it("shows the video's progress as one key's text with its value (R284.5)", async () => {
    vi.mocked(echoes.narrateVideoStart).mockReturnValue(new Promise(() => {}));
    await watch();
    expect(await screen.findByText('Generating video: 0%')).toBeInTheDocument();
  });
});

describe('EchoDetailPage — the mood line (R284.5)', () => {
  beforeEach(() => {
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
    };
  });

  afterEach(() => {
    mockActiveEcho = null;
  });

  it('sends one solo-mode write on a double click, and holds the toggle (R265)', async () => {
    vi.mocked(account.updatePrivacy).mockReturnValueOnce(new Promise(() => {}));
    await act(async () => {
      renderPage();
    });
    const solo = screen.getByRole('checkbox', { name: 'Solo Mode' });
    await act(async () => {
      fireEvent.click(solo);
      fireEvent.click(solo);
    });
    expect(account.updatePrivacy).toHaveBeenCalledTimes(1);
    expect(solo).toBeDisabled();
  });

  it("shows the mood as one key's text with its value", async () => {
    await act(async () => {
      renderPage();
    });
    const moodLabel = appI18n.t('moods.neutral');
    expect(
      screen.getByText((_, el) =>
        Boolean(
          el?.tagName === 'P' &&
          el.textContent?.startsWith(`Mood: ${moodLabel} `),
        ),
      ),
    ).toBeInTheDocument();
  });
});

describe("EchoDetailPage — a diary entry's scene image (R812.4)", () => {
  beforeEach(() => {
    mockActiveEcho = {
      echo_id: 'e1',
      name: 'Test Echo',
      persona_text: 'A short persona.',
      what_if_prompt: 'What if...',
      status: 'Active',
      current_mood: 'neutral',
      current_tick: 42,
      current_shard_id: 'shard-1',
      birth_hash: 'abcdef',
      created_at: '2026-04-17T00:00:00Z',
      avatar_url: null,
      physical_description: null,
    };
    vi.mocked(echoes.diary).mockResolvedValue({
      data: [
        {
          diary_id: 'd1',
          echo_id: 'e1',
          tick_id: 1,
          simulated_date: '2026-04-17',
          content: 'A day in the life.',
          content_locale: 'en',
          mood: 'neutral',
          location_name: 'Home',
          shard_id: 'shard-1',
          nudge_source: null,
          image_url: '/scene.png',
          created_at: '2026-04-17T00:00:00Z',
        },
      ],
      next_cursor: null,
    });
  });

  afterEach(() => {
    mockActiveEcho = null;
    vi.mocked(echoes.diary).mockResolvedValue({ data: [], next_cursor: null });
  });

  it('takes its alt text from echoDetail.sceneImageAlt', async () => {
    await act(async () => {
      renderPage();
    });
    expect(await screen.findByAltText('«diary scene»')).toBeInTheDocument();
  });
});

describe('EchoDetailPage draws server values through keys (R839)', () => {
  const HAPPY = appI18n.t('moods.happy');

  beforeEach(() => {
    appI18n.addResource('en', 'translation', 'moods.happy', '«happy»');
  });
  afterEach(() => {
    mockActiveEcho = null;
    appI18n.addResource('en', 'translation', 'moods.happy', HAPPY);
    vi.mocked(echoes.diary).mockResolvedValue({
      data: [],
      next_cursor: null,
    } as never);
  });

  const echo = (overrides: Record<string, unknown>) => ({
    echo_id: 'e1',
    name: 'Test Echo',
    persona_text: 'A short persona.',
    what_if_prompt: 'What if...',
    status: 'Active',
    current_mood: 'happy',
    current_tick: 42,
    current_shard_id: 'shard-1',
    birth_hash: 'abcdef',
    created_at: '2026-04-17T00:00:00Z',
    avatar_url: null,
    physical_description: null,
    ...overrides,
  });

  it.each([
    ['Active', '«active»'],
    ['Travelling', '«travelling»'],
    ['Hibernated', '«hibernated»'],
    ['Quarantined', '«quarantined»'],
    ['Deleted', '«deleted»'],
    // A value no map holds is drawn as the server sent it.
    ['Dreaming', 'Dreaming'],
    ['constructor', 'constructor'],
  ])('the status %s as %s', async (status, text) => {
    mockActiveEcho = echo({ status });
    await act(async () => {
      renderPage();
    });
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("names a built-in shard an Echo travels to through the shard's key (R850.2)", async () => {
    const before = useShardStore.getState().shardList;
    testI18n.addResource(
      'en',
      'translation',
      'echoDetail.travellingTo',
      'To {{shard}}',
    );
    testI18n.addResource(
      'en',
      'translation',
      'shardNames.cyber-tokyo-2045',
      '«Tokyo»',
    );
    useShardStore.setState({
      shardList: [
        {
          shard_id: 'shard-1',
          name: 'Cyber Tokyo 2045',
          shard_type: 'Public',
        } as Shard,
      ],
    });
    try {
      mockActiveEcho = echo({});
      await act(async () => {
        renderPage();
      });
      expect(screen.getByText('To «Tokyo»')).toBeInTheDocument();
    } finally {
      useShardStore.setState({ shardList: before });
    }
  });

  it('hides the dot between the mood and the tick from assistive technology', async () => {
    mockActiveEcho = echo({});
    await act(async () => {
      renderPage();
    });
    const dots = screen.getAllByText('·');
    expect(dots.length).toBeGreaterThan(0);
    for (const dot of dots) expect(dot).toHaveAttribute('aria-hidden', 'true');
    // The values beside it stay two texts, each in its own element.
    for (const value of [/^Mood: \S+$/, 'Tick 42'])
      expect(
        screen.getByText(value, { selector: 'p > span' }),
      ).toBeInTheDocument();
  });

  it.each([
    [
      'cuts a long persona at a character, not inside one',
      'a'.repeat(199) + '👩‍👩‍👧' + 'tail',
      'a'.repeat(199) + '👩‍👩‍👧...',
    ],
    [
      'leaves a persona of 200 characters whole',
      '👩‍👩‍👧'.repeat(200),
      '👩‍👩‍👧'.repeat(200),
    ],
  ])('%s', async (_, persona_text, drawn) => {
    mockActiveEcho = echo({ persona_text });
    await act(async () => {
      renderPage();
    });
    expect(screen.getByText(drawn)).toBeInTheDocument();
  });

  it("draws a diary entry's date and mood as one key, and each mood of the filter as its label", async () => {
    mockActiveEcho = echo({ current_mood: 'neutral' });
    vi.mocked(echoes.diary).mockResolvedValue({
      data: [
        {
          diary_id: 'd1',
          echo_id: 'e1',
          tick_id: 1,
          simulated_date: '2087-04-01',
          content: 'An entry.',
          content_locale: 'en',
          mood: 'joyful',
          location_name: 'Here',
          shard_id: 's1',
          nudge_source: null,
          image_url: null,
          created_at: '2026-04-17T00:00:00Z',
        },
      ],
      next_cursor: null,
    } as never);
    await act(async () => {
      renderPage();
    });
    expect(
      await screen.findByText(`«happy» on ${formatSimDate('2087-04-01')}`),
    ).toBeInTheDocument();
    const option = document.querySelector('option[value="happy"]');
    expect(option).toHaveTextContent('«happy»');
    // The search beside it has a name of its own, not a placeholder alone.
    expect(screen.getByRole('textbox')).toHaveAttribute(
      'aria-label',
      'echoDetail.searchDiary',
    );
  });
});
