import { useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { translateCaughtError } from '../lib/translateError.ts';
import { Sparkles } from 'lucide-react';
import { Turnstile, type TurnstileInstance } from '@marsidev/react-turnstile';
import { Button, Input } from '../components/index.ts';
import { ApiRequestError } from '../lib/api/client.ts';
import { useAuthStore } from '../stores/useAuthStore.ts';
import { trackEvent } from '../lib/analytics.ts';

const TURNSTILE_SITE_KEY = import.meta.env.VITE_TURNSTILE_SITE_KEY as
  string | undefined;

export function RegisterPage() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const codeFromUrl = searchParams.get('code') ?? '';

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [inviteCode, setInviteCode] = useState(codeFromUrl);
  const [tosAccepted, setTosAccepted] = useState(false);
  const [privacyAccepted, setPrivacyAccepted] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [errors, setErrors] = useState<Record<string, string>>({});
  const [turnstileToken, setTurnstileToken] = useState('');
  const turnstileRef = useRef<TurnstileInstance>(null);

  // Redirect to language selection first if the user hasn't chosen a locale yet.
  // Preserve the current URL (with invite code) so /language can send them back.
  if (localStorage.getItem('locale_selected') !== 'true') {
    const returnPath = `/register${window.location.search}`;
    return (
      <Navigate
        to={`/language?redirect=${encodeURIComponent(returnPath)}`}
        replace
      />
    );
  }

  function validate(): Record<string, string> {
    const errs: Record<string, string> = {};
    if (!inviteCode.trim()) errs.inviteCode = t('common.fieldRequired');
    if (!email.trim()) errs.email = t('common.fieldRequired');
    if (password.length < 12) errs.password = t('auth.passwordTooShort');
    if (password !== confirmPassword)
      errs.confirmPassword = t('auth.passwordMismatch');
    if (displayName.length < 3 || displayName.length > 30)
      errs.displayName = t('auth.displayNameInvalid');
    if (!tosAccepted) errs.tos = t('auth.tosRequired');
    if (!privacyAccepted) errs.privacy = t('auth.privacyRequired');
    return errs;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const validationErrors = validate();
    // Require a Turnstile token when the widget is configured. The
    // server rejects a missing token with 400 regardless, but failing
    // on the client avoids an unnecessary round trip and keeps the
    // user's form state intact.
    if (TURNSTILE_SITE_KEY && !turnstileToken) {
      validationErrors.form = t('auth.captchaRequired');
    }
    if (Object.keys(validationErrors).length > 0) {
      setErrors(validationErrors);
      return;
    }
    setErrors({});
    setIsSubmitting(true);

    try {
      const result = await useAuthStore.getState().register({
        email,
        password,
        display_name: displayName,
        tos_accepted: tosAccepted,
        privacy_accepted: privacyAccepted,
        age_confirmed: true,
        cf_turnstile_response: turnstileToken,
        invite_code: inviteCode,
      });
      trackEvent('account.registered', {
        method: 'email',
        locale: navigator.language,
      });

      if (result.email_verified) {
        // Auto-verified (no email provider) — skip to onboarding.
        navigate('/onboarding/welcome');
      } else {
        navigate('/verify-pending', { state: { email } });
      }
    } catch (err) {
      // A taken email or a bad invite code is shown at its own field; any
      // other error shows the translator's text for the form (R264.2).
      if (err instanceof ApiRequestError && err.code === 'EMAIL_TAKEN') {
        setErrors({ email: t('auth.emailTaken') });
      } else if (
        err instanceof ApiRequestError &&
        err.code === 'INVALID_INVITE_CODE'
      ) {
        setErrors({ inviteCode: t('auth.invalidInviteCode') });
      } else {
        setErrors({ form: translateCaughtError(err, t('common.error')) });
      }
    } finally {
      setIsSubmitting(false);
      // A submit spends its token: forget it until the widget gives a
      // new one (ContactPage does the same).
      turnstileRef.current?.reset();
      setTurnstileToken('');
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md">
        <div className="mbe-8 flex flex-col items-center">
          <Sparkles
            size={32}
            className="mbe-3 text-accent"
            aria-hidden="true"
          />
          <h1 className="text-2xl font-bold text-text-primary">
            {t('auth.createAccount')}
          </h1>
        </div>

        {/* Closed beta banner — explains why an invite code is needed */}
        <div className="mbe-6 rounded-lg border border-accent/30 bg-accent/5 p-4 text-center">
          <p className="mbe-3 text-sm text-text-secondary">
            {t('auth.closedBetaBanner')}
          </p>
          <Link
            to="/waitlist"
            className="inline-block rounded-md bg-accent-on-tint px-5 py-2 text-sm font-semibold text-canvas transition-colors hover:bg-accent-hover"
          >
            {t('auth.joinWaitlist')}
          </Link>
        </div>

        <form
          onSubmit={(e) => void handleSubmit(e)}
          className="flex flex-col gap-4"
          noValidate
        >
          <div>
            <Input
              label={t('auth.inviteCode')}
              value={inviteCode}
              onChange={(e) =>
                setInviteCode((e.target as HTMLInputElement).value)
              }
              error={errors.inviteCode}
              placeholder="ME-ABC12345"
              required
              readOnly={!!codeFromUrl}
              autoComplete="off"
            />
            <p className="mbs-1 text-xs text-text-secondary">
              {t('auth.inviteCodeHint')}
            </p>
          </div>

          <Input
            label={t('auth.email')}
            type="email"
            value={email}
            onChange={(e) => setEmail((e.target as HTMLInputElement).value)}
            error={errors.email}
            required
            autoComplete="email"
          />

          <Input
            label={t('auth.displayName')}
            value={displayName}
            onChange={(e) =>
              setDisplayName((e.target as HTMLInputElement).value)
            }
            error={errors.displayName}
            placeholder={t('auth.displayNameHint')}
            required
            autoComplete="username"
          />

          <div>
            <Input
              label={t('auth.password')}
              type="password"
              value={password}
              onChange={(e) =>
                setPassword((e.target as HTMLInputElement).value)
              }
              error={errors.password}
              required
              autoComplete="new-password"
            />
            <p className="mbs-1 text-xs text-text-muted">
              {t('auth.passwordHint')}
            </p>
            <PasswordStrength password={password} />
          </div>

          <Input
            label={t('auth.confirmPassword')}
            type="password"
            value={confirmPassword}
            onChange={(e) =>
              setConfirmPassword((e.target as HTMLInputElement).value)
            }
            error={errors.confirmPassword}
            required
            autoComplete="new-password"
          />

          {/* Separate checkboxes per spec — not bundled */}
          <div className="flex flex-col gap-2">
            <label className="flex items-start gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={tosAccepted}
                onChange={(e) => setTosAccepted(e.target.checked)}
                className="mbs-0.5 accent-accent"
              />
              <span>
                {t('auth.tosAgree')}{' '}
                <a
                  href="/terms-of-service"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline hover:text-accent-hover"
                >
                  {t('auth.tosLink')}
                </a>
              </span>
            </label>
            {errors.tos && (
              <p className="text-xs text-danger" role="alert">
                {errors.tos}
              </p>
            )}

            <label className="flex items-start gap-2 text-sm text-text-secondary">
              <input
                type="checkbox"
                checked={privacyAccepted}
                onChange={(e) => setPrivacyAccepted(e.target.checked)}
                className="mbs-0.5 accent-accent"
              />
              <span>
                {t('auth.privacyAgree')}{' '}
                <a
                  href="/privacy-policy"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-accent underline hover:text-accent-hover"
                >
                  {t('auth.privacyLink')}
                </a>
              </span>
            </label>
            {errors.privacy && (
              <p className="text-xs text-danger" role="alert">
                {errors.privacy}
              </p>
            )}
          </div>

          {errors.form && (
            <p className="text-sm text-danger" role="alert">
              {errors.form}
            </p>
          )}

          {TURNSTILE_SITE_KEY && (
            <Turnstile
              ref={turnstileRef}
              siteKey={TURNSTILE_SITE_KEY}
              onSuccess={setTurnstileToken}
              onExpire={() => setTurnstileToken('')}
              onError={() => setTurnstileToken('')}
              options={{ size: 'flexible', theme: 'dark' }}
            />
          )}

          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? t('common.loading') : t('auth.createAccount')}
          </Button>
        </form>

        <p className="mbs-6 text-center text-sm text-text-secondary">
          {t('auth.alreadyHaveAccount')}{' '}
          <Link
            to="/login"
            className="text-accent underline hover:text-accent-hover"
          >
            {t('auth.logIn')}
          </Link>
        </p>
      </div>
    </div>
  );
}

function getPasswordStrength(password: string): {
  level: number;
  label: string;
} {
  if (!password) return { level: 0, label: '' };
  let score = 0;
  if (password.length >= 12) score += 1;
  if (password.length >= 16) score += 1;
  if (/[A-Z]/.test(password) && /[a-z]/.test(password)) score += 1;
  if (/\d/.test(password)) score += 1;
  if (/[^A-Za-z0-9]/.test(password)) score += 1;

  if (score <= 1) return { level: 1, label: 'auth.strengthWeak' };
  if (score <= 2) return { level: 2, label: 'auth.strengthFair' };
  if (score <= 3) return { level: 3, label: 'auth.strengthGood' };
  return { level: 4, label: 'auth.strengthStrong' };
}

const STRENGTH_COLORS = [
  '',
  'bg-danger',
  'bg-warning',
  'bg-info',
  'bg-success',
];

function PasswordStrength({ password }: { password: string }) {
  const { t } = useTranslation();
  const { level, label } = getPasswordStrength(password);
  if (!password) return null;

  return (
    <div className="mbs-2">
      <div className="flex gap-1">
        {[1, 2, 3, 4].map((i) => (
          <div
            key={i}
            className={`h-1 flex-1 rounded-full transition-colors ${
              i <= level ? STRENGTH_COLORS[level] : 'bg-border'
            }`}
          />
        ))}
      </div>
      <p
        className={`mbs-1 text-xs ${level <= 1 ? 'text-danger' : level <= 2 ? 'text-warning' : 'text-text-muted'}`}
      >
        {t(label)}
      </p>
    </div>
  );
}
