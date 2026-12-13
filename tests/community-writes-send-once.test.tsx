import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';
import { CommunityPage } from '../src/pages/CommunityPage.tsx';
import { CommunitySidebar } from '../src/components/CommunitySidebar.tsx';
import { account, channels } from '../src/lib/api/endpoints.ts';
import type { Channel, ChannelMessage } from '../src/types/api.ts';
import { heldKey, useInFlightStore } from '../src/stores/useInFlightStore.ts';
import { markers } from '../src/lib/inFlightMarkers.ts';

/**
 * R265: the community page's and the sidebar's writes send once. A double
 * trigger in one tick sends one request, and the control is disabled until
 * the request settles. Each write is stood in for by a request that never
 * settles.
 */

// The mock applies the selector and answers `getState` and `subscribe`, as
// the store does (R285.5, R296.1). The views no longer read the tier: the
// channel's `can_post` decides the composer (R811.3).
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

const t = (key: string) => i18n.t(key);
const never = () => new Promise<never>(() => {});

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

function message(id: string, extra: Partial<ChannelMessage>): ChannelMessage {
  return {
    message_id: id,
    channel_id: 'c1',
    author_id: 'u1',
    author_display_name: 'Test',
    author_removed: false,
    external_author_name: null,
    content: `content ${id}`,
    message_type: 'UserMessage',
    created_at: '2026-09-30T00:00:00Z',
    edited_at: null,
    is_edited: false,
    can_edit: false,
    can_delete: false,
    image_url: null,
    poll_data: null,
    owner_is_founding_echo: false,
    ...extra,
  };
}

beforeEach(() => {
  for (const fn of Object.values(channels)) vi.mocked(fn).mockReset();
  vi.mocked(channels.list).mockResolvedValue([channel]);
  vi.mocked(channels.messages).mockResolvedValue({
    // Newest first, as the server answers (R594).
    data: [
      message('m2', { created_at: '2026-09-30T01:00:00Z' }),
      message('m1', { can_edit: true, can_delete: true }),
    ],
  } as unknown as Awaited<ReturnType<typeof channels.messages>>);
  vi.mocked(account.discordStatus).mockResolvedValue({
    linked: true,
    discord_user_id: '1001',
    discord_username: 'tester',
    sync_display_name: false,
  });
  for (const name of ['editMessage', 'deleteMessage', 'uploadImage'] as const) {
    vi.mocked(channels[name]).mockReturnValue(never());
  }
});

async function mount(view: React.ReactElement) {
  let container!: HTMLElement;
  await act(async () => {
    ({ container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/community']}>{view}</MemoryRouter>
      </I18nextProvider>,
    ));
  });
  return container;
}

async function doubleClick(el: HTMLElement) {
  await act(async () => {
    fireEvent.click(el);
    fireEvent.click(el);
  });
}

function openMenu(index: number) {
  fireEvent.click(
    screen.getAllByRole('button', { name: t('common.messageActions') })[index],
  );
}

const image = () => new File(['x'], 'x.png', { type: 'image/png' });

function fileInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector('input[type="file"]');
  if (!(input instanceof HTMLInputElement)) throw new Error('no file input');
  return input;
}

async function doubleUpload(container: HTMLElement) {
  const input = fileInput(container);
  await act(async () => {
    fireEvent.change(input, { target: { files: [image()] } });
    fireEvent.change(input, { target: { files: [image()] } });
  });
}

async function upload(container: HTMLElement) {
  await act(async () => {
    fireEvent.change(fileInput(container), { target: { files: [image()] } });
  });
}

/** The page and the sidebar mounted together, as at 1920px and wider. */
async function mountBoth() {
  await mount(
    <>
      <div data-testid="page">
        <CommunityPage />
      </div>
      <div data-testid="sidebar">
        <CommunitySidebar />
      </div>
    </>,
  );
  return {
    page: screen.getByTestId('page'),
    sidebar: screen.getByTestId('sidebar'),
  };
}

/** Whether the session now holds `marker` (R296.1). */
const held = (marker: ReturnType<typeof markers.upload>) => {
  const { held: keys, session } = useInFlightStore.getState();
  return keys.has(heldKey(session, marker));
};

describe('CommunityPage writes send once (R265)', () => {
  it('editing a message', async () => {
    await mount(<CommunityPage />);
    openMenu(0);
    fireEvent.click(screen.getByRole('button', { name: t('common.edit') }));
    const save = screen.getByRole('button', { name: t('common.save') });
    await doubleClick(save);
    expect(channels.editMessage).toHaveBeenCalledTimes(1);
    expect(save).toBeDisabled();
  });

  it('deleting a message', async () => {
    await mount(<CommunityPage />);
    openMenu(0);
    await doubleClick(screen.getByRole('button', { name: t('common.delete') }));
    expect(channels.deleteMessage).toHaveBeenCalledTimes(1);
    openMenu(0);
    expect(
      screen.getByRole('button', { name: t('common.delete') }),
    ).toBeDisabled();
  });

  it('uploading an image', async () => {
    const container = await mount(<CommunityPage />);
    await doubleUpload(container);
    expect(channels.uploadImage).toHaveBeenCalledTimes(1);
  });

  it("holds the page's upload marker while its request is in flight (R288.6)", async () => {
    const container = await mount(<CommunityPage />);
    await upload(container);
    expect(held(markers.upload('page', 'c1'))).toBe(true);
  });
});

describe('CommunitySidebar writes send once (R265)', () => {
  it('uploading an image', async () => {
    const container = await mount(<CommunitySidebar />);
    await doubleUpload(container);
    expect(channels.uploadImage).toHaveBeenCalledTimes(1);
  });

  it("holds the sidebar's upload marker while its request is in flight (R288.6)", async () => {
    const container = await mount(<CommunitySidebar />);
    await upload(container);
    expect(held(markers.upload('sidebar', 'c1'))).toBe(true);
  });
});

describe("the page's and the sidebar's upload markers stay apart when both are mounted (R288.6)", () => {
  it("the page's upload in flight leaves the sidebar's upload to that channel free", async () => {
    const { page, sidebar } = await mountBoth();
    await upload(page);
    await upload(sidebar);
    expect(channels.uploadImage).toHaveBeenCalledTimes(2);
  });
});

/** Renders `view` and answers how to unmount it. */
async function mountToLeave(view: React.ReactElement) {
  let unmount!: () => void;
  let container!: HTMLElement;
  await act(async () => {
    ({ unmount, container } = render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={['/community']}>{view}</MemoryRouter>
      </I18nextProvider>,
    ));
  });
  return { unmount, container };
}

describe('a control is disabled by its own marker (R294.2)', () => {
  it('a page mounted while its upload is held shows the upload button disabled', async () => {
    const first = await mountToLeave(<CommunityPage />);
    await upload(first.container);
    first.unmount();
    await mount(<CommunityPage />);
    expect(
      screen.getByRole('button', { name: t('community.uploadImage') }),
    ).toBeDisabled();
  });

  it("an upload held when its page unmounts keeps the next page's upload button disabled until the request settles (R288.2)", async () => {
    let settle!: () => void;
    vi.mocked(channels.uploadImage).mockReturnValue(
      new Promise<void>((resolve) => {
        settle = resolve;
      }) as never,
    );
    const first = await mountToLeave(<CommunityPage />);
    await upload(first.container);
    first.unmount();
    await mount(<CommunityPage />);
    const button = screen.getByRole('button', {
      name: t('community.uploadImage'),
    });
    expect(button).toBeDisabled();
    await act(async () => {
      settle();
    });
    expect(held(markers.upload('page', 'c1'))).toBe(false);
    expect(button).toBeEnabled();
  });

  it('a sidebar mounted while its upload is held shows the upload button disabled', async () => {
    const first = await mountToLeave(<CommunitySidebar />);
    await upload(first.container);
    first.unmount();
    await mount(<CommunitySidebar />);
    expect(screen.getByTitle(t('community.uploadImage'))).toBeDisabled();
  });

  it("an edit in flight disables the message's edit field as well as Save", async () => {
    await mount(<CommunityPage />);
    openMenu(0);
    fireEvent.click(screen.getByRole('button', { name: t('common.edit') }));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: t('common.save') }));
    });
    expect(
      screen.getByRole('textbox', { name: t('community.editMessageLabel') }),
    ).toBeDisabled();
  });
});

describe('a channel the caller may not post in (R811.3)', () => {
  it('has no image composer on the community page', async () => {
    vi.mocked(channels.list).mockResolvedValue([
      { ...channel, can_post: false },
    ]);
    const container = await mount(<CommunityPage />);
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByText(t('community.upgradeToPost'))).toBeInTheDocument();
  });

  it('has no image composer in the sidebar', async () => {
    vi.mocked(channels.list).mockResolvedValue([
      { ...channel, can_post: false },
    ]);
    const container = await mount(<CommunitySidebar />);
    expect(container.querySelector('input[type="file"]')).toBeNull();
    expect(screen.getByText(t('community.upgradeToPost'))).toBeInTheDocument();
  });
});
