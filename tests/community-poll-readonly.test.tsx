import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { CommunityPage } from '../src/pages/CommunityPage.tsx';
import { CommunitySidebar } from '../src/components/CommunitySidebar.tsx';
import { account, channels } from '../src/lib/api/endpoints.ts';
import type { Channel, ChannelMessage } from '../src/types/api.ts';

/**
 * R764: Discord lets no app vote in a poll, so the community page and the
 * sidebar show a poll's results read-only: each option's text and vote
 * count as a list item, and nothing inside the poll a person can press.
 */

vi.mock('../src/stores/useAuthStore.ts', () => {
  const state = () => ({
    user: {
      user_id: 'u1',
      display_name: 'Test',
      subscription_tier: 'Starter',
    },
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

const QUESTION = 'Which shard?';
const OPTIONS = [
  { id: 1, text: 'Tokyo', votes: 3 },
  { id: 2, text: 'Florence', votes: 5 },
];

const channel: Channel = {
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
};

const pollMessage: ChannelMessage = {
  message_id: 'm1',
  channel_id: 'c1',
  author_id: 'u2',
  author_display_name: 'Other',
  author_removed: false,
  external_author_name: null,
  content: 'a poll',
  message_type: 'UserMessage',
  created_at: '2026-09-30T00:00:00Z',
  edited_at: null,
  is_edited: false,
  can_edit: false,
  can_delete: false,
  image_url: null,
  poll_data: JSON.stringify({
    question: QUESTION,
    options: OPTIONS,
    discord_message_id: 'd1',
    discord_channel_id: 'dc1',
  }),
  owner_is_founding_echo: false,
};

beforeEach(() => {
  for (const fn of Object.values(channels)) vi.mocked(fn).mockReset();
  vi.mocked(channels.list).mockResolvedValue([channel]);
  vi.mocked(channels.messages).mockResolvedValue({
    data: [pollMessage],
  } as unknown as Awaited<ReturnType<typeof channels.messages>>);
  vi.mocked(account.discordStatus).mockResolvedValue({
    linked: true,
    discord_user_id: '1001',
    discord_username: 'tester',
    sync_display_name: false,
  });
});

async function mount(view: React.ReactElement) {
  await act(async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/community']}>{view}</MemoryRouter>
      </I18nextProvider>,
    );
  });
}

/** The element that holds the poll: the question's parent. */
function pollBox(): HTMLElement {
  const box = screen.getByText(QUESTION).parentElement;
  if (!box) throw new Error('the poll question has no parent');
  return box;
}

describe.each([
  ['CommunityPage', () => <CommunityPage />],
  ['CommunitySidebar', () => <CommunitySidebar />],
] as const)('%s shows a poll read-only (R764)', (_, view) => {
  it("lists each option's text and vote count, with nothing to press", async () => {
    await mount(view());
    const box = pollBox();
    const items = within(box).getAllByRole('listitem');
    expect(items).toHaveLength(OPTIONS.length);
    OPTIONS.forEach((option, i) => {
      expect(items[i]).toHaveTextContent(option.text);
      expect(items[i]).toHaveTextContent(String(option.votes));
    });
    expect(within(box).queryAllByRole('button')).toHaveLength(0);
    expect(
      box.querySelectorAll('[tabindex], a[href], input, select, textarea'),
    ).toHaveLength(0);
  });
});

/** The poll message with `options` in place of the fixture's. */
function pollWith(options: { id: number; text: string; votes: number }[]) {
  return {
    ...pollMessage,
    poll_data: JSON.stringify({ question: QUESTION, options }),
  };
}

describe('CommunityPage counts a poll in words (R781.13)', () => {
  it('reads "1 vote" beside one vote and "2 votes" beside two, and the total likewise', async () => {
    vi.mocked(channels.messages).mockResolvedValue({
      data: [
        pollWith([
          { id: 1, text: 'Tokyo', votes: 1 },
          { id: 2, text: 'Florence', votes: 2 },
        ]),
      ],
    } as unknown as Awaited<ReturnType<typeof channels.messages>>);
    await mount(<CommunityPage />);
    const box = pollBox();
    const items = within(box).getAllByRole('listitem');
    expect(within(items[0]).getByText('1 vote')).toBeInTheDocument();
    expect(within(items[1]).getByText('2 votes')).toBeInTheDocument();
    expect(within(box).getByText('3 total votes')).toBeInTheDocument();
  });

  it('reads "1 total vote" when the poll has one vote in all', async () => {
    vi.mocked(channels.messages).mockResolvedValue({
      data: [
        pollWith([
          { id: 1, text: 'Tokyo', votes: 1 },
          { id: 2, text: 'Florence', votes: 0 },
        ]),
      ],
    } as unknown as Awaited<ReturnType<typeof channels.messages>>);
    await mount(<CommunityPage />);
    const box = pollBox();
    expect(within(box).getByText('1 total vote')).toBeInTheDocument();
    expect(within(box).getByText('0 votes')).toBeInTheDocument();
  });
});
