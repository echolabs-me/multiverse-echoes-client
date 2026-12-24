import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { MemoryRouter } from 'react-router-dom';
import { OracleSidebar } from '../src/components/OracleSidebar.tsx';
import { useOracleStore } from '../src/stores/useOracleStore.ts';

// The cases of the removed OraclePanel's test (R812.5) whose behaviour the
// mounted OracleSidebar has and no other test of it covers: its empty state,
// its tier's rate limit, its messages with their deep links, its send button
// and its loading line. The panel's floating button, its pre-auth hiding and
// its dialog's open and close went with the panel.

const auth = vi.hoisted(() => ({ tier: 'Free' }));

vi.mock('../src/stores/useAuthStore.ts', () => ({
  useAuthStore: (selector: (s: Record<string, unknown>) => unknown) =>
    selector({ user: { subscription_tier: auth.tier } }),
}));

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        'oracle.welcomeMessage': 'Ask me anything about Multiverse Echoes.',
        'oracle.inputPlaceholder': 'Ask the Oracle...',
        'oracle.send': 'Send message',
        'oracle.thinking': 'Oracle is thinking...',
        'oracle.rateLimit_one': '{{limit}} question per minute',
        'oracle.rateLimit_other': '{{limit}} questions per minute',
      },
    },
  },
  lng: 'en',
  interpolation: { escapeValue: false },
});

function renderSidebar() {
  return render(
    <MemoryRouter initialEntries={['/dashboard']}>
      <I18nextProvider i18n={testI18n}>
        <OracleSidebar />
      </I18nextProvider>
    </MemoryRouter>,
  );
}

describe('OracleSidebar', () => {
  beforeEach(() => {
    auth.tier = 'Free';
    useOracleStore.setState({
      messages: [],
      isLoading: false,
      error: null,
      context: {},
    });
  });

  it('shows the welcome message when there are no messages', () => {
    renderSidebar();
    expect(
      screen.getByText('Ask me anything about Multiverse Echoes.'),
    ).toBeInTheDocument();
  });

  it("shows a Free user's rate limit", () => {
    renderSidebar();
    expect(screen.getByText('3 questions per minute')).toBeInTheDocument();
  });

  // Free's limit equals the lookup's fallback, so a Starter user proves the
  // lookup reads the tier.
  it("shows a Starter user's rate limit", () => {
    auth.tier = 'Starter';
    renderSidebar();
    expect(screen.getByText('6 questions per minute')).toBeInTheDocument();
  });

  it('shows the lowest limit for a tier this build does not know', () => {
    auth.tier = 'constructor';
    renderSidebar();
    expect(screen.getByText('3 questions per minute')).toBeInTheDocument();
  });

  it("draws the user's and the Oracle's messages with the Oracle's deep links", () => {
    useOracleStore.setState({
      messages: [
        { id: '1', role: 'user', text: 'What is a Shard?', timestamp: 1 },
        {
          id: '2',
          role: 'oracle',
          text: 'A Shard is a themed world.',
          deep_links: [{ label: 'Browse Shards', path: '/shards/browse' }],
          timestamp: 2,
        },
      ],
    });
    renderSidebar();
    expect(screen.getByText('What is a Shard?')).toBeInTheDocument();
    expect(screen.getByText('A Shard is a themed world.')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Browse Shards' }),
    ).toBeInTheDocument();
  });

  it('disables the send button while the input is empty', () => {
    renderSidebar();
    expect(screen.getByRole('button', { name: 'Send message' })).toBeDisabled();
  });

  it('shows the loading line while the Oracle answers', () => {
    useOracleStore.setState({ isLoading: true });
    renderSidebar();
    expect(screen.getByText('Oracle is thinking...')).toBeInTheDocument();
  });
});
