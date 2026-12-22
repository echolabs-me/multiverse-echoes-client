import { describe, it, expect, vi } from 'vitest';
import { render as rtlRender, screen, act } from '@testing-library/react';
import type { ReactElement } from 'react';
import i18next from 'i18next';
import { I18nextProvider, initReactI18next } from 'react-i18next';
import { EchoBirthAnimation } from '../src/components/EchoBirthAnimation.tsx';
import en from '../src/locales/en.json';

// The two fallback texts are given values no literal in the component could
// match, so each assertion below passes only when the text comes from its key.
const CREATING = 'sentinel: echo.birthCreating';
const COMPLETE = 'sentinel: echo.birthComplete';
const translation = {
  ...en,
  echo: { ...en.echo, birthCreating: CREATING, birthComplete: COMPLETE },
};

const i18n = i18next.createInstance();
void i18n.use(initReactI18next).init({
  resources: { en: { translation } },
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

function render(ui: ReactElement) {
  return rtlRender(<I18nextProvider i18n={i18n}>{ui}</I18nextProvider>);
}

// happy-dom has no WebGL → reduced motion fallback renders in all cases.

describe('EchoBirthAnimation', () => {
  it('renders reduced-motion fallback with echo initial', () => {
    const onComplete = vi.fn();
    render(<EchoBirthAnimation echoName="Sakura" onComplete={onComplete} />);
    // Fallback shows first letter.
    expect(screen.getByText('S')).toBeInTheDocument();
  });

  it.each([
    ['🌸Sakura', '🌸'],
    ['🇯🇵 Kyoto', '🇯🇵'],
    ['  Sakura', 'S'],
    ['', '?'],
    ['   ', '?'],
  ])('draws %j by its first whole character, %s', (echoName, initial) => {
    render(<EchoBirthAnimation echoName={echoName} onComplete={vi.fn()} />);
    expect(screen.getByText(initial)).toBeInTheDocument();
  });

  it('shows echo.birthCreating text initially', () => {
    const onComplete = vi.fn();
    render(<EchoBirthAnimation echoName="Test" onComplete={onComplete} />);
    expect(screen.getByText(CREATING)).toBeInTheDocument();
  });

  it('calls onComplete after fallback delay', async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<EchoBirthAnimation echoName="Test" onComplete={onComplete} />);

    expect(onComplete).not.toHaveBeenCalled();

    // Advance past the 3-second reduced-motion delay.
    await act(async () => {
      vi.advanceTimersByTime(3100);
    });

    expect(onComplete).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('transitions to echo.birthComplete text after delay', async () => {
    vi.useFakeTimers();
    const onComplete = vi.fn();
    render(<EchoBirthAnimation echoName="Echo" onComplete={onComplete} />);

    await act(async () => {
      vi.advanceTimersByTime(3100);
    });

    expect(screen.getByText(COMPLETE)).toBeInTheDocument();
    vi.useRealTimers();
  });
});
