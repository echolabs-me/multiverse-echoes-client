import { describe, it, expect, vi } from 'vitest';
import { render, screen, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { OnboardingProfilePage } from '../src/pages/OnboardingProfilePage.tsx';

vi.mock('../src/lib/analytics.ts', () => ({
  trackEvent: vi.fn(),
}));

const testI18n = i18n.createInstance();
void testI18n.use(initReactI18next).init({
  resources: {
    en: {
      translation: {
        'onboarding.profileTitle': 'Set up your profile',
        'onboarding.avatar': 'Choose an avatar',
        'onboarding.bio': 'Bio',
        'onboarding.bioHint': 'Max 500 characters',
        'onboarding.timezone': 'Timezone',
        'common.skip': 'Skip',
        'common.continue': 'Continue',
        // R284.5: the label and the number are one key. The test text
        // differs from what code once wrote, so a join in code fails here.
        'onboarding.selectAvatarNumbered': 'Pick avatar {{number}}',
      },
    },
  },
  lng: 'en',
  interpolation: { escapeValue: false },
});

function renderPage() {
  return render(
    <I18nextProvider i18n={testI18n}>
      <MemoryRouter initialEntries={['/onboarding/profile']}>
        <OnboardingProfilePage />
      </MemoryRouter>
    </I18nextProvider>,
  );
}

describe('OnboardingProfilePage', () => {
  it('fills each avatar with its on-tint token, the sixth with --text-secondary (R840)', async () => {
    const root = document.documentElement;
    const tokens = [
      '--accent-on-tint',
      '--success-on-tint',
      '--info-on-tint',
      '--warning-on-tint',
      '--danger-on-tint',
      '--text-secondary',
    ];
    tokens.forEach((t, i) => root.style.setProperty(t, `#00000${i + 1}`));
    try {
      await act(async () => {
        renderPage();
      });
      expect(
        tokens.map((_, i) =>
          screen
            .getByText(String(i + 1), { selector: '.me-avatar-tint' })
            .style.getPropertyValue('--me-avatar-bg'),
        ),
      ).toEqual(tokens.map((_, i) => `#00000${i + 1}`));
      // The colour badge-contrast.test.ts measures on each fill.
      tokens.forEach((_, i) =>
        expect(
          screen.getByText(String(i + 1), { selector: '.me-avatar-tint' }),
        ).toHaveClass('text-canvas'),
      );
    } finally {
      tokens.forEach((t) => root.style.removeProperty(t));
    }
  });

  it('renders profile setup title', async () => {
    await act(async () => {
      renderPage();
    });
    expect(screen.getByText('Set up your profile')).toBeInTheDocument();
  });

  it('renders skip and continue buttons', async () => {
    await act(async () => {
      renderPage();
    });
    expect(screen.getByRole('button', { name: 'Skip' })).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Continue' }),
    ).toBeInTheDocument();
  });

  it('renders bio textarea', async () => {
    await act(async () => {
      renderPage();
    });
    expect(screen.getByLabelText('Bio')).toBeInTheDocument();
  });

  it("names each avatar with one key's text and its number (R284.5)", async () => {
    await act(async () => {
      renderPage();
    });
    for (const n of ['1', '2', '3', '4', '5', '6']) {
      expect(
        screen.getByRole('button', { name: `Pick avatar ${n}` }),
      ).toBeInTheDocument();
    }
  });
});
