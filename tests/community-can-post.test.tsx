import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import type { ReactElement } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { CommunityPage } from '../src/pages/CommunityPage.tsx';
import { CommunitySidebar } from '../src/components/CommunitySidebar.tsx';
import { useToastStore } from '../src/stores/useToastStore.ts';
import { account, channels } from '../src/lib/api/endpoints.ts';
import type { Channel, ChannelMessage } from '../src/types/api.ts';
import {
  spyOnScrolling,
  listHolding,
  expectScrolledToEnd,
} from './scroll-spies.ts';

// R811: both views post only where the server's `can_post` allows, and say
// why not where it does not, Locked first; a message's menu is drawn on
// every message with an action, and shown on hover, focus and touch; the
// sidebar scrolls once its list is drawn. The caller is a Free user, so a
// view that still read the tier itself would hide the composer where
// `can_post` is true.
vi.mock('../src/stores/useAuthStore.ts', () => {
  const state = () => ({
    user: { user_id: 'u1', display_name: 'Test', subscription_tier: 'Free' },
  });
  return {
    useAuthStore: Object.assign(
      (selector: (s: unknown) => unknown) => selector(state()),
      { getState: state, subscribe: () => () => {} },
    ),
  };
});

vi.mock('../src/hooks/useEchoWebSocket.ts', () => ({
  useEchoWebSocket: vi.fn(),
}));

vi.mock('../src/lib/analytics.ts', () => ({ trackEvent: vi.fn() }));

vi.mock('../src/lib/api/endpoints.ts', () => ({
  channels: {
    list: vi.fn(),
    messages: vi.fn(),
    sendMessage: vi.fn(),
    editMessage: vi.fn(),
    deleteMessage: vi.fn(),
    uploadImage: vi.fn(),
    createPoll: vi.fn(),
  },
  account: { discordStatus: vi.fn() },
  reports: { create: vi.fn() },
}));

const t = (key: string) => i18n.t(key);

function aChannel(overrides: Partial<Channel>): Channel {
  return {
    channel_id: 'c1',
    name: 'general',
    channel_type: 'Global',
    scope_id: null,
    status: 'Active',
    description: '',
    is_read_only: false,
    slow_mode_seconds: 0,
    created_at: '2026-09-30T00:00:00Z',
    can_post: true,
    ...overrides,
  };
}

function message(
  id: string,
  content: string,
  canEdit: boolean,
): ChannelMessage {
  return {
    message_id: id,
    channel_id: 'c1',
    author_id: 'u1',
    author_display_name: 'Test',
    author_removed: false,
    external_author_name: null,
    content,
    message_type: 'UserMessage',
    created_at: '2026-09-30T00:01:00Z',
    edited_at: null,
    is_edited: false,
    can_edit: canEdit,
    can_delete: true,
    image_url: null,
    poll_data: null,
    owner_is_founding_echo: false,
  };
}

type Page = Awaited<ReturnType<typeof channels.messages>>;

const views: Array<[string, () => ReactElement]> = [
  ['CommunityPage', () => <CommunityPage />],
  ['CommunitySidebar', () => <CommunitySidebar />],
];

async function mount(view: ReactElement) {
  await act(async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/community']}>{view}</MemoryRouter>
      </I18nextProvider>,
    );
  });
}

const linked = {
  linked: true,
  discord_user_id: '1001',
  discord_username: 'tester',
  sync_display_name: false,
};

beforeEach(() => {
  useToastStore.setState({ toasts: [] });
  localStorage.clear();
  for (const fn of Object.values(channels)) vi.mocked(fn).mockReset();
  vi.mocked(account.discordStatus).mockResolvedValue(linked);
  vi.mocked(channels.messages).mockResolvedValue({
    data: [message('m1', 'a message', true)],
    next_cursor: null,
  } as unknown as Page);
});

/** What the view draws where its composer goes: the composer, or which of
 *  the three notices. */
function composerOrNotice(): string[] {
  const shown: string[] = [];
  if (screen.queryByPlaceholderText(t('community.messagePlaceholder')))
    shown.push('composer');
  for (const key of [
    'community.channelLocked',
    'community.announcementsOnly',
    'community.upgradeToPost',
  ]) {
    if (screen.queryByText(t(key))) shown.push(key);
  }
  return shown;
}

const cases: Array<[string, Partial<Channel>, string]> = [
  [
    'a channel the server lets the caller post in (feedback, for a Free caller)',
    { name: 'feedback', can_post: true },
    'composer',
  ],
  [
    'a Locked channel, read-only too',
    { status: 'Locked', is_read_only: true, can_post: false },
    'community.channelLocked',
  ],
  [
    'a read-only channel',
    { is_read_only: true, can_post: false },
    'community.announcementsOnly',
  ],
  [
    "a channel the caller's tier cannot post in",
    { can_post: false },
    'community.upgradeToPost',
  ],
];

describe.each(views)(
  '%s posts only where can_post allows (R811.3)',
  (_, view) => {
    it.each(cases)(
      '%s shows only its own answer',
      async (_case, channel, want) => {
        vi.mocked(channels.list).mockResolvedValue([aChannel(channel)]);
        await mount(view());
        expect(screen.getByText('a message')).toBeInTheDocument();
        expect(composerOrNotice()).toEqual([want]);
      },
    );
  },
);

describe("CommunityPage's message menu (R811.4)", () => {
  it('is drawn transparent until hover, focus within the row, or a coarse pointer', async () => {
    vi.mocked(channels.list).mockResolvedValue([aChannel({})]);
    await mount(<CommunityPage />);
    const button = screen.getByRole('button', {
      name: t('common.messageActions'),
    });
    const wrapper = button.parentElement as HTMLElement;
    const classes = wrapper.className.split(/\s+/);
    expect(
      [
        'opacity-0',
        'group-hover/msg:opacity-100',
        'group-focus-within/msg:opacity-100',
        'pointer-coarse:opacity-100',
      ].filter((c) => !classes.includes(c)),
      'the menu classes the wrapper lacks',
    ).toEqual([]);
    expect(
      classes.filter((c) => c === 'hidden' || c === 'group-hover:flex'),
      'the classes that hid the menu',
    ).toEqual([]);
  });
});

describe("CommunityPage's message menu, where it is drawn (R811.4)", () => {
  it('has no button on a message the caller can neither edit nor delete, and says whether it is open', async () => {
    vi.mocked(channels.list).mockResolvedValue([aChannel({})]);
    vi.mocked(channels.messages).mockResolvedValue({
      data: [
        { ...message('m2', 'not mine', false), can_delete: false },
        message('m1', 'mine', true),
      ],
      next_cursor: null,
    } as unknown as Page);
    await mount(<CommunityPage />);
    expect(screen.getByText('not mine')).toBeInTheDocument();
    const buttons = screen.getAllByRole('button', {
      name: t('common.messageActions'),
    });
    expect(
      buttons,
      'one menu button, on the message with actions',
    ).toHaveLength(1);
    expect(buttons[0].getAttribute('aria-expanded')).toBe('false');
    await act(async () => {
      buttons[0].click();
    });
    expect(buttons[0].getAttribute('aria-expanded')).toBe('true');
  });
});

describe("CommunitySidebar's scroll (R811.5)", () => {
  it('scrolls to the end when its channel read lands before the Discord status answers', async () => {
    let answer: (s: typeof linked) => void = () => {};
    vi.mocked(account.discordStatus).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    vi.mocked(channels.list).mockResolvedValue([aChannel({})]);
    const spies = spyOnScrolling();
    try {
      await mount(<CommunitySidebar />);
      expect(channels.messages).toHaveBeenCalled();
      expect(screen.queryByText('a message')).toBeNull();
      await act(async () => {
        answer(linked);
      });
      const list = listHolding(screen.getByText('a message'));
      expectScrolledToEnd(spies, list);
    } finally {
      spies.restore();
    }
  });
});

describe('marks that only decorate (R839.6)', () => {
  it("hides the dash before a channel's description", async () => {
    vi.mocked(channels.list).mockResolvedValue([
      aChannel({ description: 'Talk about anything' }),
    ]);
    await mount(<CommunityPage />);
    // The channel list and the open channel's header both draw it; only the
    // header has the dash.
    const drawn = await screen.findAllByText(/Talk about anything/);
    const dashes = drawn.flatMap((el) => [
      ...el.querySelectorAll('[aria-hidden="true"]'),
    ]);
    expect(dashes.map((dash) => dash.textContent?.trim())).toEqual(['—']);
  });

  it("hides the plus before the poll form's add button", async () => {
    vi.mocked(channels.list).mockResolvedValue([aChannel({})]);
    await mount(<CommunitySidebar />);
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: t('community.createPoll') }),
      );
    });
    const add = screen.getByRole('button', { name: t('community.addOption') });
    expect(add.querySelector('[aria-hidden="true"]')).toHaveTextContent('+');
  });
});
