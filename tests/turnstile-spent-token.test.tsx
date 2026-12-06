// A Turnstile token is spent once a submit sends it: after a failed submit
// the page resets the widget and forgets the token, so a second submit
// before the widget gives a new one is held at the page's captcha check
// and never sends the spent one, nor an empty one. ContactPage does the
// same.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { forwardRef, useImperativeHandle } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from '../src/i18n.ts';

const widget = vi.hoisted(() => ({
  reset: vi.fn(),
  onSuccess: null as null | ((token: string) => void),
  onExpire: null as null | (() => void),
  onError: null as null | (() => void),
}));

vi.mock('@marsidev/react-turnstile', () => ({
  Turnstile: forwardRef(function Turnstile(
    props: {
      onSuccess: (token: string) => void;
      onExpire?: () => void;
      onError?: () => void;
    },
    ref,
  ) {
    widget.onSuccess = props.onSuccess;
    widget.onExpire = props.onExpire ?? null;
    widget.onError = props.onError ?? null;
    useImperativeHandle(ref, () => ({ reset: widget.reset }));
    return null;
  }),
}));

const store = vi.hoisted(() => ({
  register: vi.fn(),
  login: vi.fn(),
}));

vi.mock('../src/stores/useAuthStore.ts', () => ({
  useAuthStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ user: null, login: store.login }),
    {
      getState: () => ({ register: store.register, login: store.login }),
      setState: vi.fn(),
      subscribe: vi.fn(() => () => {}),
    },
  ),
}));

vi.mock('../src/stores/index.ts', () => ({
  useAuthStore: Object.assign(
    (selector: (s: Record<string, unknown>) => unknown) =>
      selector({ user: null, login: store.login }),
    {
      getState: () => ({ register: store.register, login: store.login }),
      setState: vi.fn(),
      subscribe: vi.fn(() => () => {}),
    },
  ),
}));

vi.mock('../src/lib/analytics.ts', () => ({ trackEvent: vi.fn() }));

const t = (key: string) => i18n.t(key);

async function mountPage(path: string, load: () => Promise<React.ReactNode>) {
  const page = await load();
  await act(async () => {
    render(
      <I18nextProvider i18n={i18n}>
        <MemoryRouter initialEntries={[path]}>{page}</MemoryRouter>
      </I18nextProvider>,
    );
  });
}

const typeInto = (label: string, value: string) =>
  fireEvent.change(screen.getByLabelText(label), { target: { value } });

describe('a spent Turnstile token is not sent again', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('VITE_TURNSTILE_SITE_KEY', 'test-site-key');
    localStorage.setItem('locale_selected', 'true');
    widget.reset.mockReset();
    store.register.mockReset();
    store.login.mockReset();
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('Register: a second submit after a failure, before a new token, is held at the captcha check', async () => {
    store.register.mockRejectedValue(new Error('refused'));
    await mountPage('/register', async () => {
      const { RegisterPage } = await import('../src/pages/RegisterPage.tsx');
      return <RegisterPage />;
    });
    typeInto(t('auth.inviteCode'), 'ME-ABC12345');
    typeInto(t('auth.email'), 'a@example.test');
    typeInto(t('auth.displayName'), 'Someone');
    typeInto(t('auth.password'), 'a-long-password');
    typeInto(t('auth.confirmPassword'), 'a-long-password');
    for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
    act(() => widget.onSuccess?.('token-1'));
    const submit = screen.getByRole('button', {
      name: t('auth.createAccount'),
    });

    await act(async () => {
      fireEvent.click(submit);
    });
    expect(store.register).toHaveBeenCalledTimes(1);
    expect(store.register.mock.calls[0][0]).toMatchObject({
      cf_turnstile_response: 'token-1',
    });
    expect(widget.reset).toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(submit);
    });
    expect(store.register).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('auth.captchaRequired'))).toBeInTheDocument();
  });

  it('Login: a second submit after a failure, before a new token, is held at the captcha check', async () => {
    store.login.mockRejectedValue(new Error('refused'));
    await mountPage('/login', async () => {
      const { LoginPage } = await import('../src/pages/LoginPage.tsx');
      return <LoginPage />;
    });
    typeInto(t('auth.email'), 'a@example.test');
    typeInto(t('auth.password'), 'a-long-password');
    act(() => widget.onSuccess?.('token-1'));
    const form = screen.getByLabelText(t('auth.password')).closest('form')!;

    await act(async () => {
      fireEvent.submit(form);
    });
    expect(store.login).toHaveBeenCalledTimes(1);
    expect(store.login.mock.calls[0][0]).toMatchObject({
      cf_turnstile_response: 'token-1',
    });
    expect(widget.reset).toHaveBeenCalled();

    await act(async () => {
      fireEvent.submit(form);
    });
    expect(store.login).toHaveBeenCalledTimes(1);
    expect(screen.getByText(t('auth.captchaRequired'))).toBeInTheDocument();
  });

  it('Login: a submit before the widget gives its first token is held at the captcha check', async () => {
    await mountPage('/login', async () => {
      const { LoginPage } = await import('../src/pages/LoginPage.tsx');
      return <LoginPage />;
    });
    typeInto(t('auth.email'), 'a@example.test');
    typeInto(t('auth.password'), 'a-long-password');
    await act(async () => {
      fireEvent.submit(
        screen.getByLabelText(t('auth.password')).closest('form')!,
      );
    });
    expect(store.login).not.toHaveBeenCalled();
    expect(screen.getByText(t('auth.captchaRequired'))).toBeInTheDocument();
  });

  it.each(['onExpire', 'onError'] as const)(
    'Register: a token the widget reports through %s is not sent',
    async (event) => {
      await mountPage('/register', async () => {
        const { RegisterPage } = await import('../src/pages/RegisterPage.tsx');
        return <RegisterPage />;
      });
      typeInto(t('auth.inviteCode'), 'ME-ABC12345');
      typeInto(t('auth.email'), 'a@example.test');
      typeInto(t('auth.displayName'), 'Someone');
      typeInto(t('auth.password'), 'a-long-password');
      typeInto(t('auth.confirmPassword'), 'a-long-password');
      for (const box of screen.getAllByRole('checkbox')) fireEvent.click(box);
      act(() => widget.onSuccess?.('token-1'));
      act(() => widget[event]?.());
      await act(async () => {
        fireEvent.click(
          screen.getByRole('button', { name: t('auth.createAccount') }),
        );
      });
      expect(store.register).not.toHaveBeenCalled();
      expect(screen.getByText(t('auth.captchaRequired'))).toBeInTheDocument();
    },
  );

  it.each(['onExpire', 'onError'] as const)(
    'Login: a token the widget reports through %s is not sent',
    async (event) => {
      store.login.mockRejectedValue(new Error('refused'));
      await mountPage('/login', async () => {
        const { LoginPage } = await import('../src/pages/LoginPage.tsx');
        return <LoginPage />;
      });
      typeInto(t('auth.email'), 'a@example.test');
      typeInto(t('auth.password'), 'a-long-password');
      act(() => widget.onSuccess?.('token-1'));
      act(() => widget[event]?.());
      await act(async () => {
        fireEvent.submit(
          screen.getByLabelText(t('auth.password')).closest('form')!,
        );
      });
      expect(store.login).not.toHaveBeenCalled();
      expect(screen.getByText(t('auth.captchaRequired'))).toBeInTheDocument();
    },
  );
});
