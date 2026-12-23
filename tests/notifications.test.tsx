import { describe, it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import appI18n from '../src/i18n.ts';
import { formatDateTime } from '../src/lib/formatDate.ts';
import type { Notification } from '../src/types/api.ts';
import { NotificationsPage } from '../src/pages/NotificationsPage.tsx';

const held = vi.hoisted(() => ({ notifications: [] as Notification[] }));

vi.mock('../src/stores/useNotificationStore.ts', () => ({
  useNotificationStore: () => ({
    notifications: held.notifications,
    unreadCount: 0,
    isLoading: false,
    fetchNotifications: vi.fn(),
    markRead: vi.fn(),
  }),
}));

vi.mock('../src/lib/analytics.ts', () => ({
  trackEvent: vi.fn(),
}));

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        'notifications.title': 'Notifications',
        'notifications.preferencesLink': 'Preferences',
        'notifications.empty': 'No notifications',
        'notifications.emptyDesc': 'You are all caught up',
        'common.back': 'Back',
        'common.markAllRead': 'Mark all read',
      },
    },
  },
  lng: 'en',
  interpolation: { escapeValue: false },
});

function renderPage() {
  return render(
    <I18nextProvider i18n={testI18n}>
      <MemoryRouter initialEntries={['/notifications']}>
        <NotificationsPage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('NotificationsPage', () => {
  it('renders notifications title', async () => {
    await act(async () => {
      renderPage();
    });
    expect(screen.getByText('Notifications')).toBeInTheDocument();
  });

  it('shows empty state', async () => {
    await act(async () => {
      renderPage();
    });
    expect(screen.getByText('No notifications')).toBeInTheDocument();
  });
});

describe('a notification of a category this build does not know (R839.3)', () => {
  it.each(['constructor', '__proto__', 'brand_new'])(
    '%s takes the bell',
    async (category) => {
      held.notifications = [
        {
          notification_id: 'n1',
          category,
          title: 'A title',
          body: 'A body',
          content_locale: 'en',
          link: '/notifications',
          read: false,
          created_at: '2026-10-01T00:00:00Z',
        },
      ];
      try {
        await act(async () => {
          renderPage();
        });
        const row = screen.getByRole('button', { name: /A title/ });
        expect(row.querySelector('svg.lucide-bell')).not.toBeNull();
      } finally {
        held.notifications = [];
      }
    },
  );
});

describe("a notification's time (R839)", () => {
  it("is drawn in the page's language", async () => {
    const created_at = '2026-10-01T12:00:00Z';
    held.notifications = [
      {
        notification_id: 'n1',
        category: 'Diary',
        title: 'A title',
        body: 'A body',
        content_locale: 'en',
        link: '/notifications',
        read: false,
        created_at,
      },
    ];
    try {
      await appI18n.changeLanguage('de');
      await act(async () => {
        renderPage();
      });
      const text = formatDateTime(created_at);
      expect(text).toContain('Okt.');
      expect(screen.getByText(text)).toBeInTheDocument();
    } finally {
      held.notifications = [];
      await appI18n.changeLanguage('en');
    }
  });
});
