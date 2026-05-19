import { useEffect, useState } from 'react';
import { ErrorTypes } from 'librechat-data-provider';
import { useOutletContext, useSearchParams, useLocation } from 'react-router-dom';
import type { TLoginLayoutContext } from '~/common';
import { getLoginError, persistRedirectToSession } from '~/utils';
import { useAuthContext } from '~/hooks/AuthContext';
import { useLocalize } from '~/hooks';
import LoginForm from './LoginForm';

interface LoginLocationState {
  redirect_to?: string;
}

/**
 * Login page — renders form content only.
 * The full-page shell (layout, brand pane, card, SSO buttons) is
 * owned by AuthLayout. This component only provides what goes
 * inside the card, below the heading and subtitle.
 */
function Login() {
  const localize = useLocalize();
  const { error, setError, login } = useAuthContext();
  const { startupConfig } = useOutletContext<TLoginLayoutContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [isLoading, setIsLoading] = useState(false);
  const [isAutoRedirectDisabled, setIsAutoRedirectDisabled] = useState(false);

  const disableAutoRedirect = searchParams.get('redirect') === 'false';

  // ── Persist deep-link redirect target ──────────────────────────
  useEffect(() => {
    const redirectTo = searchParams.get('redirect_to');
    if (redirectTo) {
      persistRedirectToSession(redirectTo);
    } else {
      const state = location.state as LoginLocationState | null;
      if (state?.redirect_to) {
        persistRedirectToSession(state.redirect_to);
      }
    }

    // Surface OAuth errors passed back as query params
    const oauthError = searchParams.get('error');
    if (oauthError) {
      setError(
        oauthError === ErrorTypes.AUTH_FAILED
          ? localize('com_auth_error_oauth_failed')
          : oauthError,
      );
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('error');
      setSearchParams(newParams, { replace: true });
    }
  }, [searchParams, setSearchParams, setError, localize, location.state]);

  // ── Honour ?redirect=false to suppress auto-redirect ───────────
  useEffect(() => {
    if (disableAutoRedirect) {
      setIsAutoRedirectDisabled(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('redirect');
      setSearchParams(newParams, { replace: true });
    }
  }, [disableAutoRedirect, searchParams, setSearchParams]);

  // ── Auto-redirect to SSO provider when configured ──────────────
  const shouldAutoRedirect =
    startupConfig?.openidLoginEnabled &&
    startupConfig?.openidAutoRedirect &&
    startupConfig?.serverDomain &&
    !isAutoRedirectDisabled;

  useEffect(() => {
    if (shouldAutoRedirect) {
      const redirectUrl = `${startupConfig.serverDomain}/oauth/openid`;
      const timer = setTimeout(() => {
        window.location.href = redirectUrl;
      }, 300);
      return () => clearTimeout(timer);
    }
  }, [shouldAutoRedirect, startupConfig]);

  // ── Loading spinner while auto-redirecting to SSO ──────────────
  // Rendered inside the AuthLayout card — no full-page wrapper here
  if (shouldAutoRedirect) {
    return (
      <div className="flex flex-col items-center justify-center py-8 gap-4">
        <div className="h-10 w-10 rounded-full border-4 border-t-transparent animate-spin"
          style={{ borderColor: 'var(--color-border)', borderTopColor: 'var(--color-primary)' }}
        />
        <p className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
          {localize('com_ui_redirecting_to_provider', {
            0: startupConfig?.openidLabel || 'Identity Provider',
          })}
        </p>
      </div>
    );
  }

  const showLocalLogin = startupConfig?.showLoginForm !== false;

  const renderFormError = () => {
    if (!error) return null;
    return (
      <div
        role="alert"
        aria-live="polite"
        aria-atomic="true"
        className="mb-4 rounded-lg px-4 py-3 text-sm"
        style={{
          background: 'var(--color-error-bg, #fef2f2)',
          border: '1px solid var(--color-error-border, #fecaca)',
          color: 'var(--color-error-text, #dc2626)',
        }}
      >
        {error}
      </div>
    );
  };

  // ── Nothing to show ─────────────────────────────────────────────
  if (!showLocalLogin) {
    // SSO buttons are rendered by AuthLayout via SocialLoginRender.
    // If local login is disabled, just render the error if any.
    return <>{renderFormError()}</>;
  }

  // ── Standard email/password form ────────────────────────────────
  return (
    <>
      {renderFormError()}

      <LoginForm
        onSubmit={async (credentials) => {
          setIsLoading(true);
          try {
            await login(credentials);
          } catch (err) {
            setError(err instanceof Error ? err.message : 'Login failed');
          } finally {
            setIsLoading(false);
          }
        }}
        isLoading={isLoading}
        error={error}
      />

      {/* Forgot password link */}
      <div className="mt-4 text-center">
        <a
          href="/forgot-password"
          className="text-sm transition-colors duration-200"
          style={{ color: 'var(--color-text-secondary)' }}
          onMouseEnter={(e) =>
            ((e.target as HTMLElement).style.color = 'var(--color-text-primary)')
          }
          onMouseLeave={(e) =>
            ((e.target as HTMLElement).style.color = 'var(--color-text-secondary)')
          }
        >
          {localize('com_auth_forgot_password')}
        </a>
      </div>

      {/* Register link — only shown when registration is open */}
      {startupConfig?.showSignUpButton !== false && (
        <div className="mt-3 text-center">
          <span className="text-sm" style={{ color: 'var(--color-text-secondary)' }}>
            {localize('com_auth_no_account')}{' '}
          </span>
          <a
            href="/register"
            className="text-sm font-semibold transition-colors duration-200"
            style={{ color: 'var(--color-primary)' }}
          >
            {localize('com_auth_sign_up')}
          </a>
        </div>
      )}
    </>
  );
}

export default Login;