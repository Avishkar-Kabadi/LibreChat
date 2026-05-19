# LibreChat Integration Guide: Azure AI & SSO Configuration

## 📋 Table of Contents
1. [Project Overview](#project-overview)
2. [Current Azure AI Integration](#current-azure-ai-integration)
3. [Authentication Architecture](#authentication-architecture)
4. [SSO Implementation Guide](#sso-implementation-guide)
5. [Configuration Templates](#configuration-templates)
6. [Login Page Improvements](#login-page-improvements)
7. [Environment Variables Reference](#environment-variables-reference)

---

## 🏗️ Project Overview

**LibreChat** is an open-source chat interface supporting multiple AI providers. It's a monorepo with:

### Architecture
- **Backend (`/api`, `/packages/api`)**: Express.js server (legacy JS) + new TypeScript code
- **Frontend (`/client`, `/packages/client`)**: React/TypeScript SPA
- **Shared (`/packages/data-provider`)**: API types, endpoints, data-service
- **Database**: MongoDB
- **Database Schemas**: `/packages/data-schemas`

### Current Status
✅ **Azure OpenAI is already integrated** via the `azureOpenAI` endpoint in `librechat.yaml`
✅ **Multiple authentication strategies supported**
✅ **OpenID Connect / Azure AD ready for SSO**

---

## 🔌 Current Azure AI Integration

### How It Works Today

Your `librechat.yaml` already connects to Azure OpenAI via:

```yaml
endpoints:
  azureOpenAI:
    titleConvo: true
    titleModel: "gpt-5"
    plugins: true
    groups:
      - group: "gpt-5"
        apiKey: "${AZURE_APIM_KEY}"
        baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
        version: "2025-08-07"
        serverless: true
        models:
          gpt-5:
            deploymentName: gpt-5
```

### Key Components

**Backend Processing** (`/packages/api/src/utils/azure.ts`):
```typescript
// URL Construction
export function genAzureEndpoint({
  azureOpenAIApiInstanceName,
  azureOpenAIApiDeploymentName,
}) {
  return `https://${azureOpenAIApiInstanceName}.openai.azure.com/openai/deployments/${azureOpenAIApiDeploymentName}`;
}

// Credentials from Environment
export const getAzureCredentials = (): AzureOptions => ({
  azureOpenAIApiKey: process.env.AZURE_API_KEY || process.env.AZURE_OPENAI_API_KEY,
  azureOpenAIApiInstanceName: process.env.AZURE_OPENAI_API_INSTANCE_NAME,
  azureOpenAIApiDeploymentName: process.env.AZURE_OPENAI_API_DEPLOYMENT_NAME,
  azureOpenAIApiVersion: process.env.AZURE_OPENAI_API_VERSION,
});

// URL Construction with Placeholder Replacement
export function constructAzureURL({ baseURL, azureOptions }) {
  let finalURL = baseURL;
  if (azureOptions) {
    finalURL = finalURL.replace('${INSTANCE_NAME}', azureOptions.azureOpenAIApiInstanceName ?? '');
    finalURL = finalURL.replace('${DEPLOYMENT_NAME}', azureOptions.azureOpenAIApiDeploymentName ?? '');
  }
  return finalURL;
}
```

### Current Models Available
- `gpt-5` (v2025-08-07)
- `gpt-5.1-chat` (v2025-11-13)
- `gpt-5.2` (v2025-12-11)
- `gpt-5.2-chat` (v2026-02-10)
- `gpt-5.4` (v2026-03-05)
- `gpt-5.4-mini` (v2026-03-17)

### API Key Management
- **Environment Variable**: `AZURE_APIM_KEY` (points to your APIM endpoint)
- **API Instance**: `apim-oda-qa-aishared-eus2` (Azure region: East US 2)
- **Access Pattern**: APIM → Azure OpenAI Deployments

---

## 🔐 Authentication Architecture

LibreChat supports **multiple authentication methods**:

### 1. **Local Password Authentication**
- Email/Password stored in MongoDB
- 2FA support via TOTP
- Controlled in `/api/server/controllers/auth/LoginController.js`

### 2. **OAuth Social Logins**
Available strategies: `['github', 'google', 'discord', 'openid', 'facebook', 'apple', 'saml']`

#### Social Login Flow
1. User clicks social provider button on login page
2. Frontend redirects to `/oauth/{provider}`
3. Backend authenticates with provider
4. User data mapped or created in MongoDB
5. Session established via JWT tokens

**Files**:
- `/api/strategies/` - Passport.js strategies
- `/api/server/routes/auth.js` - OAuth route handlers
- `/api/server/controllers/auth/oauth.js` - OAuth handler logic

### 3. **OpenID Connect (Primary SSO)**
**Status**: ✅ **Fully Implemented & Ready**

This is the recommended approach for enterprise SSO, especially for **Azure AD / Entra ID**.

#### How OpenID Works
```
User → Login Page → /oauth/openid → OpenID Provider (Azure AD)
    ↓
OpenID Provider Returns ID Token + Access Token
    ↓
Backend Verifies & Creates/Updates User → Session
    ↓
User Redirected to Chat (with JWT)
```

#### Key Features
- **Auto-redirect capability** (if configured)
- **JWT-based sessions** (no cookies needed)
- **Email fallback** for user migration
- **Azure AD Group/Role mapping**
- **Access token caching**
- **Tenant support** (multi-tenant configurations)

**Files**:
- `/api/strategies/openidStrategy.js` - Main OpenID strategy
- `/api/strategies/openIdJwtStrategy.js` - JWT validation for OpenID users
- `/packages/api/src/utils/oidc.ts` - OIDC utilities
- `/packages/api/src/auth/openid.ts` - OpenID auth logic

### 4. **SAML Support**
- For legacy enterprise systems
- Implemented via Passport SAML strategy
- Similar flow to OpenID but uses XML-based SAML assertions

**Files**:
- `/api/strategies/samlStrategy.js`

---

## 🎯 SSO Implementation Guide

### Option 1: Azure AD via OpenID Connect (⭐ Recommended)

#### Step 1: Register App in Azure AD

1. **Go to Azure Portal** → Azure AD → App Registrations → New Registration
2. **Name**: "LibreChat"
3. **Redirect URI**:
   ```
   Web: https://your-domain.com/oauth/openid/callback
   ```
4. **Copy these values**:
   - Application (client) ID → `OPENID_CLIENT_ID`
   - Directory (tenant) ID → Part of `OPENID_ISSUER`
   - Secret value → `OPENID_CLIENT_SECRET`

#### Step 2: Grant API Permissions
1. **API permissions** → Add a permission → Microsoft Graph
2. Select:
   - `openid`
   - `profile`
   - `email`
   - `offline_access` (for refresh tokens)
   - `User.Read`
   - `Directory.Read.All` (if you need group claims)

#### Step 3: Configure librechat.yaml

```yaml
# In your librechat.yaml
auth:
  strategies:
    - name: "openid"
      enabled: true
      # Azure AD specific
      issuer: "https://login.microsoftonline.com/{TENANT_ID}/v2.0"
      authorizationURL: "https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/authorize"
      tokenURL: "https://login.microsoftonline.com/{TENANT_ID}/oauth2/v2.0/token"
      userInfoURL: "https://graph.microsoft.com/oidc/userinfo"
      
# Optional: Auto-redirect to provider
  openidAutoRedirect: true
  openidLabel: "Azure AD"
  openidImageUrl: "https://learn.microsoft.com/en-us/azure/media/index/azure.svg"
```

#### Step 4: Set Environment Variables

```bash
# Required
export OPENID_CLIENT_ID="your-app-id"
export OPENID_CLIENT_SECRET="your-client-secret"
export OPENID_ISSUER="https://login.microsoftonline.com/your-tenant-id/v2.0"

# Optional but recommended
export OPENID_LABEL="Azure AD"
export OPENID_IMAGE_URL="https://your-logo-url"
export OPENID_AUTO_REDIRECT="true"  # Auto-redirect to Azure AD on login page
export OPENID_REUSE_TOKENS="true"   # Keep access token for Graph API calls
export REFRESH_TOKEN_EXPIRY="604800" # 7 days in milliseconds

# For Azure AD Groups (if needed)
export OPENID_GROUPS_CLAIM_NAME="groups"  # or roles
export OPENID_REQUIRED_GROUPS="group-id-1,group-id-2"
```

#### Step 5: Handle Azure AD Groups/Roles (Optional)

If you have **group/role-based access**:

**File**: `/api/strategies/openidStrategy.js` (already implemented)

```javascript
// The strategy automatically:
// 1. Resolves group overage from Azure AD (when hasgroups claim present)
// 2. Calls Microsoft Graph to get full group list
// 3. Maps groups to application roles
// 4. Validates required groups for user access

// Example: Azure AD group mapping
// Groups returned: "Admins", "Users", "Analysts"
// Your app can map these to LibreChat roles
```

---

### Option 2: Alternative SSO Providers

#### Google OAuth
```bash
export GOOGLE_CLIENT_ID="your-id.apps.googleusercontent.com"
export GOOGLE_CLIENT_SECRET="your-secret"
export GOOGLE_CALLBACK_URL="https://your-domain/oauth/google/callback"
```

#### Microsoft Entra (Modern Azure AD)
Same as OpenID above - Entra is the modern name for Azure AD.

#### SAML (Legacy Enterprise)
```bash
export SAML_ENTRY_POINT="https://your-idp.com/sso"
export SAML_LOGOUT_URL="https://your-idp.com/logout"
export SAML_CERT="path/to/cert.pem"
```

---

## ⚙️ Configuration Templates

### Complete librechat.yaml - Azure AD SSO Setup

```yaml
version: 1.3.5
cache: true

interface:
  appTitle: "ODA AI Assistant"
  favicon: "https://optimumdataanalytics.com/wp-content/uploads/2025/07/cropped-Add-a-subheading-195x65.png"
  
  # Hide local login if using Azure AD only
  showLoginForm: false  # Set to false if Azure AD is mandatory
  
  # OpenID auto-redirect
  openidLoginEnabled: true
  openidAutoRedirect: true
  openidLabel: "Azure AD"
  openidImageUrl: "https://learn.microsoft.com/en-us/azure/media/index/azure.svg"

registration:
  socialLogins: ['openid']  # Only Azure AD
  # Or include multiple: ['openid', 'google', 'github']

endpoints:
  # Azure OpenAI for Chat Models
  azureOpenAI:
    titleConvo: true
    titleModel: "gpt-5"
    plugins: true
    groups:
      - group: "gpt-5"
        apiKey: "${AZURE_APIM_KEY}"
        baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
        version: "2025-08-07"
        serverless: true
        models:
          gpt-5:
            deploymentName: gpt-5
      - group: "gpt-5.4"
        apiKey: "${AZURE_APIM_KEY}"
        baseURL: "https://apim-oda-qa-aishared-eus2.azure-api.net/aoai/openai/deployments"
        version: "2026-03-05"
        serverless: true
        models:
          gpt-5.4:
            deploymentName: gpt-5.4
  
  # Optional: Anthropic Claude as fallback
  anthropic:
    models:
      - claude-opus-4-1
      - claude-sonnet-4-5

# Authentication strategies
auth:
  strategies:
    openid:
      enabled: true
      label: "Azure AD"
      imageUrl: "https://learn.microsoft.com/en-us/azure/media/index/azure.svg"
```

### .env File Template

```bash
# ============================================
# AZURE AI CONFIGURATION
# ============================================
AZURE_API_KEY=your-apim-key
AZURE_APIM_KEY=your-apim-key
AZURE_OPENAI_API_INSTANCE_NAME=your-instance
AZURE_OPENAI_API_DEPLOYMENT_NAME=gpt-5
AZURE_OPENAI_API_VERSION=2025-08-07

# ============================================
# AZURE AD / OPENID CONFIGURATION
# ============================================
OPENID_CLIENT_ID=your-app-id
OPENID_CLIENT_SECRET=your-client-secret
OPENID_ISSUER=https://login.microsoftonline.com/your-tenant-id/v2.0
OPENID_LABEL=Azure AD
OPENID_AUTO_REDIRECT=true
OPENID_REUSE_TOKENS=true

# ============================================
# DATABASE
# ============================================
MONGODB_URI=mongodb://localhost:27017/librechat

# ============================================
# SESSION & SECURITY
# ============================================
REFRESH_TOKEN_EXPIRY=604800
JWT_SECRET=your-super-secret-jwt-key-change-this
JWT_REFRESH_SECRET=your-super-secret-refresh-key-change-this

# ============================================
# SERVER
# ============================================
NODE_ENV=production
SERVER_URL=https://your-domain.com
PORT=3080

# ============================================
# OPTIONAL: AZURE BLOB STORAGE
# ============================================
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=...
AZURE_CONTAINER_NAME=files
FILE_STRATEGY=azure_blob

# ============================================
# OPTIONAL: EMAIL CONFIGURATION
# ============================================
SENDGRID_API_KEY=your-sendgrid-key
EMAIL_FROM=noreply@your-domain.com
```

---

## 🎨 Login Page Improvements

### Current State
**File**: `/client/src/components/Auth/Login.tsx`

**Issues**:
1. ❌ Generic styling - doesn't match modern UI
2. ❌ No proper branding support
3. ❌ Accessibility could be improved (ARIA labels)
4. ❌ No loading state feedback
5. ❌ Mobile responsiveness needs work
6. ❌ Error messages generic

### Improved Login Component

**File to update**: `/client/src/components/Auth/Login.tsx`

```tsx
import { useEffect, useState } from 'react';
import { ErrorTypes, registerPage } from 'librechat-data-provider';
import { useOutletContext, useSearchParams, useLocation } from 'react-router-dom';
import type { TLoginLayoutContext } from '~/common';
import { getLoginError, persistRedirectToSession } from '~/utils';
import { ErrorMessage } from '~/components/Auth/ErrorMessage';
import SocialButton from '~/components/Auth/SocialButton';
import { useAuthContext } from '~/hooks/AuthContext';
import { useLocalize } from '~/hooks';
import LoginForm from './LoginForm';

interface LoginLocationState {
  redirect_to?: string;
}

function Login() {
  const localize = useLocalize();
  const { error, setError, login } = useAuthContext();
  const { startupConfig } = useOutletContext<TLoginLayoutContext>();
  const [searchParams, setSearchParams] = useSearchParams();
  const location = useLocation();
  const [isLoading, setIsLoading] = useState(false);
  const [isAutoRedirectDisabled, setIsAutoRedirectDisabled] = useState(false);

  const disableAutoRedirect = searchParams.get('redirect') === 'false';

  // Handle redirect parameters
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

    const oauthError = searchParams?.get('error');
    if (oauthError) {
      setError(oauthError);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('error');
      setSearchParams(newParams, { replace: true });
    }
  }, [searchParams, setSearchParams, setError, location.state]);

  // Handle auto-redirect disable
  useEffect(() => {
    if (disableAutoRedirect) {
      setIsAutoRedirectDisabled(true);
      const newParams = new URLSearchParams(searchParams);
      newParams.delete('redirect');
      setSearchParams(newParams, { replace: true });
    }
  }, [disableAutoRedirect, searchParams, setSearchParams]);

  const shouldAutoRedirect =
    startupConfig?.openidLoginEnabled &&
    startupConfig?.openidAutoRedirect &&
    startupConfig?.serverDomain &&
    !isAutoRedirectDisabled;

  // Perform auto-redirect if needed
  useEffect(() => {
    if (shouldAutoRedirect) {
      setIsLoading(true);
      const redirectUrl = `${startupConfig.serverDomain}/oauth/openid`;
      window.location.href = redirectUrl;
    }
  }, [shouldAutoRedirect, startupConfig]);

  if (shouldAutoRedirect) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-50 to-slate-100 p-4">
        <div className="mb-6">
          <div className="h-12 w-12 animate-spin rounded-full border-4 border-slate-200 border-t-blue-600"></div>
        </div>
        <h1 className="mb-2 text-xl font-semibold text-slate-900">
          {localize('com_ui_redirecting_to_provider', {
            0: startupConfig?.openidLabel || 'Identity Provider',
          })}
        </h1>
        <p className="text-sm text-slate-600">
          {localize('com_auth_redirecting')}
        </p>
      </div>
    );
  }

  const hasMultipleProviders =
    (startupConfig?.socialLogins?.length ?? 0) > 1;

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-gradient-to-br from-slate-50 via-white to-slate-50 px-4 py-8">
      <div className="w-full max-w-md">
        {/* Header */}
        <div className="mb-8 text-center">
          {startupConfig?.favicon && (
            <img
              src={startupConfig.favicon}
              alt="Logo"
              className="mb-4 inline-block h-12 w-auto"
            />
          )}
          <h1 className="text-3xl font-bold text-slate-900">
            {startupConfig?.appTitle || 'LibreChat'}
          </h1>
          <p className="mt-2 text-sm text-slate-600">
            {localize('com_auth_welcome')}
          </p>
        </div>

        {/* Error Message */}
        {error && (
          <ErrorMessage
            error={error}
            onDismiss={() => setError(null)}
            role="alert"
            aria-live="polite"
          />
        )}

        {/* Social Login Providers */}
        {startupConfig?.socialLogins && startupConfig.socialLogins.length > 0 && (
          <div className="mb-6 space-y-3">
            {startupConfig.socialLogins.map((provider) => (
              <SocialButton
                key={provider}
                provider={provider}
                enabled={true}
                serverDomain={startupConfig.serverDomain}
                label={startupConfig[`${provider}Label`] || provider}
                imageUrl={startupConfig[`${provider}ImageUrl`]}
                aria-label={localize('com_auth_login_with', {
                  0: startupConfig[`${provider}Label`] || provider,
                })}
              />
            ))}
          </div>
        )}

        {/* Divider */}
        {hasMultipleProviders && (
          <div className="mb-6 flex items-center gap-4">
            <div className="flex-1 border-t border-slate-200" />
            <span className="text-xs text-slate-500 uppercase tracking-wider">
              {localize('com_auth_or')}
            </span>
            <div className="flex-1 border-t border-slate-200" />
          </div>
        )}

        {/* Local Login Form */}
        {startupConfig?.showLoginForm !== false && (
          <div>
            <LoginForm
              onSubmit={async (credentials) => {
                setIsLoading(true);
                try {
                  await login(credentials);
                } finally {
                  setIsLoading(false);
                }
              }}
              isLoading={isLoading}
              error={error}
            />
          </div>
        )}

        {/* Footer Links */}
        <div className="mt-8 flex flex-col gap-3 text-center text-xs text-slate-600">
          <div>
            <span className="mr-1">{localize('com_auth_no_account')}</span>
            <a
              href="/register"
              className="font-semibold text-blue-600 hover:text-blue-700 hover:underline"
            >
              {localize('com_auth_sign_up')}
            </a>
          </div>
          <div>
            <a
              href="/forgot-password"
              className="text-blue-600 hover:text-blue-700 hover:underline"
            >
              {localize('com_auth_forgot_password')}
            </a>
          </div>
        </div>

        {/* Privacy & Terms */}
        {(startupConfig?.privacyPolicy || startupConfig?.termsOfService) && (
          <div className="mt-6 border-t border-slate-200 pt-4 text-center text-xs text-slate-500">
            {startupConfig?.privacyPolicy && (
              <a
                href={startupConfig.privacyPolicy}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {localize('com_auth_privacy_policy')}
              </a>
            )}
            {startupConfig?.privacyPolicy && startupConfig?.termsOfService && (
              <span className="mx-2">·</span>
            )}
            {startupConfig?.termsOfService && (
              <a
                href={startupConfig.termsOfService}
                target="_blank"
                rel="noopener noreferrer"
                className="hover:underline"
              >
                {localize('com_auth_terms_of_service')}
              </a>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export default Login;
```

### LoginForm Component Improvements

**File**: `/client/src/components/Auth/LoginForm.tsx`

```tsx
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { useLocalize } from '~/hooks';

interface LoginFormProps {
  onSubmit: (credentials: { email: string; password: string }) => Promise<void>;
  isLoading?: boolean;
  error?: string;
}

export default function LoginForm({ onSubmit, isLoading = false, error }: LoginFormProps) {
  const localize = useLocalize();
  const { register, handleSubmit, formState: { errors } } = useForm({
    defaultValues: { email: '', password: '' },
  });
  const [showPassword, setShowPassword] = useState(false);

  return (
    <form onSubmit={handleSubmit(onSubmit)} noValidate className="space-y-4">
      {/* Email Input */}
      <div>
        <label htmlFor="email" className="block text-sm font-medium text-slate-700">
          {localize('com_auth_email')}
        </label>
        <input
          id="email"
          type="email"
          placeholder="your.email@example.com"
          {...register('email', {
            required: localize('com_auth_email_required'),
            pattern: {
              value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
              message: localize('com_auth_email_invalid'),
            },
          })}
          aria-label={localize('com_auth_email')}
          aria-describedby={errors.email ? 'email-error' : undefined}
          disabled={isLoading}
          className="mt-1 block w-full rounded-lg border border-slate-300 px-4 py-2.5 text-slate-900 placeholder-slate-500 shadow-sm transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
        />
        {errors.email && (
          <p id="email-error" className="mt-1 text-xs text-red-600">
            {errors.email.message}
          </p>
        )}
      </div>

      {/* Password Input */}
      <div>
        <label htmlFor="password" className="block text-sm font-medium text-slate-700">
          {localize('com_auth_password')}
        </label>
        <div className="relative">
          <input
            id="password"
            type={showPassword ? 'text' : 'password'}
            placeholder="••••••••"
            {...register('password', {
              required: localize('com_auth_password_required'),
              minLength: {
                value: 6,
                message: localize('com_auth_password_min_length'),
              },
            })}
            aria-label={localize('com_auth_password')}
            aria-describedby={errors.password ? 'password-error' : undefined}
            disabled={isLoading}
            className="mt-1 block w-full rounded-lg border border-slate-300 px-4 py-2.5 pr-12 text-slate-900 placeholder-slate-500 shadow-sm transition-colors focus:border-blue-500 focus:ring-2 focus:ring-blue-500 disabled:bg-slate-100 disabled:text-slate-500"
          />
          <button
            type="button"
            onClick={() => setShowPassword(!showPassword)}
            className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-600 hover:text-slate-900"
            aria-label={showPassword ? localize('com_auth_hide_password') : localize('com_auth_show_password')}
          >
            {showPassword ? '🙈' : '👁️'}
          </button>
        </div>
        {errors.password && (
          <p id="password-error" className="mt-1 text-xs text-red-600">
            {errors.password.message}
          </p>
        )}
      </div>

      {/* Submit Button */}
      <button
        type="submit"
        disabled={isLoading}
        aria-busy={isLoading}
        className="w-full rounded-lg bg-blue-600 px-4 py-2.5 font-medium text-white shadow-sm transition-colors hover:bg-blue-700 disabled:bg-slate-400 disabled:cursor-not-allowed"
      >
        {isLoading ? (
          <>
            <span className="inline-block h-4 w-4 animate-spin rounded-full border-2 border-white border-t-transparent mr-2" />
            {localize('com_auth_logging_in')}
          </>
        ) : (
          localize('com_auth_login')
        )}
      </button>

      {/* Error Message */}
      {error && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700 border border-red-200">
          {error}
        </div>
      )}
    </form>
  );
}
```

---

## 📝 Environment Variables Reference

| Variable | Type | Purpose | Example |
|----------|------|---------|---------|
| `AZURE_API_KEY` | string | Azure API key for OpenAI | `your-apim-key` |
| `AZURE_APIM_KEY` | string | APIM-specific key | `your-apim-key` |
| `AZURE_OPENAI_API_INSTANCE_NAME` | string | Azure instance | `apim-oda-qa-aishared-eus2` |
| `AZURE_OPENAI_API_DEPLOYMENT_NAME` | string | Deployment name | `gpt-5` |
| `AZURE_OPENAI_API_VERSION` | string | API version | `2025-08-07` |
| `OPENID_CLIENT_ID` | string | **SSO: Azure AD App ID** | `550e8400-e29b-41d4-a716` |
| `OPENID_CLIENT_SECRET` | string | **SSO: Azure AD Secret** | `your-secret` |
| `OPENID_ISSUER` | string | **SSO: Azure AD Issuer** | `https://login.microsoftonline.com/tenant-id/v2.0` |
| `OPENID_LABEL` | string | Display name for SSO button | `Azure AD` |
| `OPENID_AUTO_REDIRECT` | boolean | Auto-redirect to SSO provider | `true` or `false` |
| `OPENID_REUSE_TOKENS` | boolean | Keep access token for Graph API | `true` or `false` |
| `REFRESH_TOKEN_EXPIRY` | number | Token expiry in milliseconds | `604800000` (7 days) |
| `MONGODB_URI` | string | Database connection | `mongodb://localhost:27017/librechat` |
| `NODE_ENV` | string | Environment | `production` or `development` |
| `SERVER_URL` | string | Server domain | `https://your-domain.com` |
| `JWT_SECRET` | string | JWT signing key | `your-secret-key` |
| `PORT` | number | Server port | `3080` |

---

## 🚀 Deployment Checklist

- [ ] Register app in Azure AD
- [ ] Set `OPENID_CLIENT_ID`, `OPENID_CLIENT_SECRET`, `OPENID_ISSUER`
- [ ] Update `librechat.yaml` with OpenID config
- [ ] Test login with Azure AD account
- [ ] Update login page UI with branding
- [ ] Configure Azure OpenAI API keys
- [ ] Set up MongoDB connection
- [ ] Enable HTTPS for production
- [ ] Configure redirect URIs in Azure AD
- [ ] Test all OAuth flows
- [ ] Set up email notifications (optional)
- [ ] Configure Azure Blob Storage for files (optional)

---

## 📚 Additional Resources

- **LibreChat Docs**: https://www.librechat.ai/docs
- **Azure AD OpenID**: https://learn.microsoft.com/en-us/azure/active-directory/develop/v2-protocols-oidc
- **Passport.js OpenID**: http://www.passportjs.org/packages/passport-openid-client/
- **Monorepo Structure**: See `CLAUDE.md`

---

## 🔧 Architecture Diagram

```
┌─────────────────────────────────────────────────────────────┐
│                    LOGIN FLOW                                │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  User                Browser              Backend            │
│    │                   │                    │                │
│    │─ Click Login ────→│                    │                │
│    │                   │─ /oauth/openid ───→│                │
│    │                   │ (redirect to Azure)                 │
│    │    Azure AD Popup (Authentication)                      │
│    │                   │← ID Token, Access Token             │
│    │                   │                    │                │
│    │                   │← /callback────────→│ (Verify token) │
│    │                   │                    │ (Create/Find   │
│    │                   │                    │  user in DB)   │
│    │                   │← Set JWT Cookie   │                │
│    │                   │                    │                │
│    │← Redirect to /chat                     │                │
│    │─ Access Chat ─────→│ (with JWT cookie) │                │
│    │                    │─────────────────→│ (Validate JWT) │
│    │←─ Chat Page ──────│←─────────────────│ (Allow access) │
│                                                               │
└─────────────────────────────────────────────────────────────┘

┌─────────────────────────────────────────────────────────────┐
│               API REQUEST FLOW (Chat)                        │
├─────────────────────────────────────────────────────────────┤
│                                                               │
│  Frontend                Backend              Azure OpenAI   │
│     │                      │                      │          │
│     │─ POST /chat ────────→│                      │          │
│     │ (with JWT token)     │                      │          │
│     │                      │─ Validate JWT       │          │
│     │                      │                      │          │
│     │                      │─ Get user config    │          │
│     │                      │   (Azure endpoint)  │          │
│     │                      │                      │          │
│     │                      │─ POST /deployments/ │          │
│     │                      │   gpt-5/chat/       │          │
│     │                      │   completions      ─→│          │
│     │                      │ (via APIM)          │          │
│     │                      │                      │          │
│     │                      │←─ Streamed response │          │
│     │←─ Streamed SSE ─────│                      │          │
│     │   (tokens)          │                      │          │
│                                                               │
└─────────────────────────────────────────────────────────────┘
```

---

## 💡 Key Implementation Notes

### Token Handling
- **ID Token**: Used for authentication (contains user info)
- **Access Token**: Used for API calls (refresh every expiry)
- **Refresh Token**: Kept secure on backend, used to get new access tokens

### Azure AD Group Mapping
When `OPENID_GROUPS_CLAIM_NAME` is set:
1. User logs in via Azure AD
2. Token claims include groups array (if not overage)
3. If overage: backend calls Microsoft Graph to fetch full groups
4. Groups mapped to app roles/permissions
5. User access determined by group membership

### Database User Record
Created automatically on first login:

```javascript
{
  _id: ObjectId,
  email: "user@company.com",
  username: "user@company.com",
  provider: "openid",
  openidId: "azure-ad-oid",  // Subject identifier
  name: "User Name",
  avatar: "https://...",
  emailVerified: true,
  role: "admin" | "moderator" | "user",
  groups: ["Admins", "Users"],  // From Azure AD
  createdAt: Date,
  updatedAt: Date,
}
```

### Error Handling
Common OAuth errors in LibreChat:

| Error | Cause | Solution |
|-------|-------|----------|
| `AUTH_FAILED` | Invalid credentials | Check OPENID_* variables |
| `PKCE_STORE_FAILED` | Session/cache issue | Check Redis/cache config |
| `INVALID_REDIRECT_URI` | URI mismatch | Verify Azure AD redirect URI |
| `INVALID_CLIENT` | Wrong client ID/secret | Regenerate Azure AD credentials |

---

**Last Updated**: May 2026
**Version**: 1.0
