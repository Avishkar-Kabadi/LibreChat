import { TStartupConfig } from 'librechat-data-provider';
import { ErrorMessage } from './ErrorMessage';
import { ThemeSelector } from '@librechat/client';
import { TranslationKeys, useLocalize } from '~/hooks';
import SocialLoginRender from './SocialLoginRender';
import { BlinkAnimation } from './BlinkAnimation';
import { Banner } from '../Banners';
import Footer from './Footer';

const TAGLINE =
  'Private, AI-powered assistance for Optimum Data Analytics teams — built for internal workflows, research, and knowledge work.';

function AuthLayout({
  children,
  header,
  isFetching,
  startupConfig,
  startupConfigError,
  pathname,
  error,
}: {
  children: React.ReactNode;
  header: React.ReactNode;
  isFetching: boolean;
  startupConfig: TStartupConfig | null | undefined;
  startupConfigError: unknown | null | undefined;
  pathname: string;
  error: TranslationKeys | null;
}) {
  const localize = useLocalize();

  const hasStartupConfigError = startupConfigError !== null && startupConfigError !== undefined;

  const renderError = () => {
    if (hasStartupConfigError) {
      return (
        <div className="w-full mb-4">
          <ErrorMessage>{localize('com_auth_error_login_server')}</ErrorMessage>
        </div>
      );
    } else if (error === 'com_auth_error_invalid_reset_token') {
      return (
        <div className="w-full mb-4">
          <ErrorMessage>
            {localize('com_auth_error_invalid_reset_token')}{' '}
            <a
              className="font-semibold underline underline-offset-2"
              style={{ color: 'var(--color-secondary)' }}
              href="/forgot-password"
            >
              {localize('com_auth_click_here')}
            </a>{' '}
            {localize('com_auth_to_try_again')}
          </ErrorMessage>
        </div>
      );
    } else if (error != null && error) {
      return (
        <div className="w-full mb-4">
          <ErrorMessage>{localize(error)}</ErrorMessage>
        </div>
      );
    }
    return null;
  };

  return (
    <div
      className="relative flex min-h-screen"
      style={{ backgroundColor: 'var(--color-bg)' }}
    >
      <Banner />

      {/* ─── Left Brand Pane (desktop only) ─────────────────── */}
      <div
        className="hidden lg:flex lg:w-[46%] xl:w-[42%] flex-col justify-between p-12 relative overflow-hidden flex-shrink-0"
        style={{ background: 'var(--gradient-primary)' }}
      >
        {/* Subtle noise overlay */}
        <div
          className="absolute inset-0 pointer-events-none"
          style={{
            backgroundImage:
              "url(\"data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='0.04'/%3E%3C/svg%3E\")",
            backgroundRepeat: 'repeat',
            opacity: 0.6,
          }}
        />

        {/* Top — Logo */}
        <BlinkAnimation active={isFetching}>
          <div className="z-10 relative">
            <img
              src="https://blogs.optimumdataanalytics.com/hubfs/Email%20template/ODA_logo.png"
              className="h-10 w-auto object-contain brightness-0 invert"
              alt={localize('com_ui_logo', { 0: startupConfig?.appTitle ?? 'ODA Assistant' })}
            />
          </div>
        </BlinkAnimation>

        {/* Middle — tagline */}
        <div className="z-10 relative">
          <p
            className="text-4xl font-bold leading-tight text-white mb-6"
            style={{ letterSpacing: '-0.02em' }}
          >
            Your private<br />AI workspace.
          </p>
          <p className="text-base leading-relaxed" style={{ color: 'rgba(255,255,255,0.82)' }}>
            {startupConfig?.appTitle ? `${startupConfig.appTitle} — ` : ''}
            {TAGLINE}
          </p>
        </div>

        {/* Bottom — legal */}
        <p className="z-10 relative text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
          © {new Date().getFullYear()} Optimum Data Analytics. All rights reserved.
        </p>
      </div>

      {/* ─── Right Form Pane ────────────────────────────────── */}
      <div
        className="flex flex-col flex-1 min-h-screen"
        style={{ backgroundColor: 'var(--color-bg)' }}
      >
        {/* Top bar */}
        <div className="flex items-center justify-between px-6 py-4 flex-shrink-0">
          {/* Mobile-only logo */}
          <div className="lg:hidden">
            <img
              src="https://blogs.optimumdataanalytics.com/hubfs/Email%20template/ODA_logo.png"
              className="h-8 w-auto object-contain dark:brightness-0 dark:invert"
              alt="ODA"
            />
          </div>
          <div className="hidden lg:block" />

          {/* Theme Selector — top right */}
          <div className="ml-auto">
            <ThemeSelector />
          </div>
        </div>

        {/* Scrollable form area */}
        <div className="flex flex-col flex-1 items-center justify-center px-4 sm:px-8 pb-8">
          {/* Card */}
          <div
            className="w-full max-w-[420px] rounded-xl shadow-sm"
            style={{
              background: 'var(--color-surface)',
              border: '1px solid var(--color-border)',
              padding: '40px 36px',
            }}
          >
            {/* Gradient accent strip */}
            <div
              className="h-1 w-16 rounded-full mb-8"
              style={{ background: 'var(--gradient-primary)' }}
            />

            {/* Heading */}
            {!hasStartupConfigError && !isFetching && header && (
              <h1
                className="mb-2 text-2xl font-semibold"
                style={{
                  color: 'var(--color-text-primary)',
                  userSelect: 'none',
                  letterSpacing: '-0.01em',
                }}
              >
                {header}
              </h1>
            )}

            {/* Subtitle */}
            <p className="mb-6 text-sm" style={{ color: 'var(--color-text-secondary)' }}>
              {pathname.includes('register')
                ? 'Create your ODA Assistant account'
                : pathname.includes('forgot')
                  ? "Enter your email and we'll send a reset link"
                  : 'Sign in to your ODA Assistant account'}
            </p>

            {/* Layout-level errors (server config / token errors) */}
            {renderError()}

            {/* Page content — Login, Register, ForgotPassword, etc. */}
            {children}

            {/* Social / SSO login buttons — rendered by AuthLayout so they
                appear consistently on both login and register pages */}
            {!pathname.includes('2fa') &&
              (pathname.includes('login') || pathname.includes('register')) && (
                <SocialLoginRender startupConfig={startupConfig} />
              )}
          </div>

          {/* Mobile tagline */}
          <p
            className="lg:hidden mt-6 text-center text-xs max-w-xs"
            style={{ color: 'var(--color-text-secondary)' }}
          >
            {TAGLINE}
          </p>
        </div>

        <Footer startupConfig={startupConfig} />
      </div>
    </div>
  );
}

export default AuthLayout;