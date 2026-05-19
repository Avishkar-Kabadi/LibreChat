# LibreChat Implementation Guide: Azure AI & SSO

## Quick Start (5 Minutes)

### Prerequisites
- LibreChat cloned and running
- MongoDB running locally or remote
- Node.js v20+
- Azure subscription access

### Step 1: Azure AD App Registration (Azure Portal)

```
1. Go to https://portal.azure.com
2. Search for "App registrations"
3. Click "+ New registration"
4. Fill form:
   Name: "LibreChat"
   Supported account types: "Accounts in this organizational directory only"
   Redirect URI: "Web" → https://localhost:3090/oauth/openid/callback
5. Click "Register"
```

### Step 2: Get Credentials

```
In App registration page:
- Overview tab → Copy "Application (Client) ID"
- Overview tab → Copy "Directory (Tenant) ID"
- Certificates & secrets → + New client secret
  - Description: "LibreChat backend"
  - Expires: "1 year" (or longer)
  - Copy "Value" (not ID!)
```

### Step 3: Create .env File

```bash
# Create .env in LibreChat root
cat > .env << 'EOF'
# Azure AD
OPENID_CLIENT_ID="<YOUR_CLIENT_ID>"
OPENID_CLIENT_SECRET="<YOUR_CLIENT_SECRET>"
OPENID_ISSUER="https://login.microsoftonline.com/<YOUR_TENANT_ID>/v2.0"
OPENID_AUTO_REDIRECT="true"

# Database
MONGODB_URI="mongodb://localhost:27017/librechat"

# Security (generate with: openssl rand -base64 32)
JWT_SECRET="<RANDOM_32_CHAR_SECRET>"
JWT_REFRESH_SECRET="<RANDOM_32_CHAR_SECRET>"

# Server
NODE_ENV="development"
SERVER_URL="http://localhost:3080"
PORT="3080"

# Azure OpenAI
AZURE_API_KEY="<YOUR_APIM_KEY>"
AZURE_APIM_KEY="<YOUR_APIM_KEY>"
AZURE_OPENAI_API_INSTANCE_NAME="apim-oda-qa-aishared-eus2"
AZURE_OPENAI_API_DEPLOYMENT_NAME="gpt-5"
AZURE_OPENAI_API_VERSION="2025-08-07"
EOF
```

### Step 4: Start Application

```bash
# Terminal 1: Backend
npm run backend:dev

# Terminal 2: Frontend
npm run frontend:dev

# Terminal 3: MongoDB (if local)
mongod
```

### Step 5: Test Login

1. Open http://localhost:3090
2. Click "Azure AD" button
3. Sign in with your Azure AD account
4. Accept permissions
5. Should redirect to chat interface ✅

---

## Deep Dive: OAuth Flow Implementation

### How It Works (Behind the Scenes)

```
┌─────────────────────────────────────────────────────────────────┐
│                      AUTHENTICATION FLOW                         │
└─────────────────────────────────────────────────────────────────┘

1. USER INITIATES LOGIN
   └─ User clicks "Azure AD" button on login page
   └─ URL: /login

2. REDIRECT TO AZURE AD
   └─ Frontend redirects to: /oauth/openid
   └─ Backend sends user to Azure AD authorization endpoint
   └─ User sees Azure login form
   └─ URL: https://login.microsoftonline.com/...

3. AZURE AD AUTHENTICATES USER
   └─ User enters credentials
   └─ MFA (if enabled)
   └─ Consent screen (first time)

4. AZURE AD RETURNS AUTHORIZATION CODE
   └─ Browser redirected to: /oauth/openid/callback?code=xyz&state=abc
   └─ Backend receives code + state

5. BACKEND EXCHANGES CODE FOR TOKENS
   └─ Backend sends code to Azure AD token endpoint
   └─ Receives: id_token, access_token, refresh_token
   └─ Validates token signature (JWKS)
   └─ Decodes token claims

6. BACKEND FINDS/CREATES USER
   File: /api/strategies/openidStrategy.js
   └─ Check if user exists by OpenID subject (sub)
   └─ Fallback: Check by email
   └─ If new user: Create in MongoDB
   └─ If exists: Update login timestamp + groups

7. BACKEND CREATES SESSION
   File: /api/server/services/AuthService.js
   └─ Generate JWT with user info
   └─ Set refresh token in database
   └─ Send JWT as cookie

8. USER REDIRECTED TO CHAT
   └─ Browser redirected to: /
   └─ Frontend reads JWT cookie
   └─ Authenticates all subsequent requests
   └─ Chat interface loaded
```

### Code Flow: OpenID Strategy

**File**: `/api/strategies/openidStrategy.js`

```javascript
const { Strategy: OpenIDStrategy } = require('openid-client/passport');

// 1. Initialize OpenID client
async function initializeOpenIDStrategy() {
  const issuer = await Issuer.discover(process.env.OPENID_ISSUER);
  
  const client = new issuer.Client({
    client_id: process.env.OPENID_CLIENT_ID,
    client_secret: process.env.OPENID_CLIENT_SECRET,
    redirect_uris: ['https://your-domain/oauth/openid/callback'],
  });

  return client;
}

// 2. Create Passport strategy
const strategy = new OpenIDStrategy(
  {
    client: openIDClient,
    usePKCE: 'auto',
    params: {
      scope: 'openid profile email offline_access',
    },
  },
  async (tokenset, userinfo, done) => {
    // 3. Callback when user authenticates
    try {
      // Find or create user
      let user = await findOpenIDUser(userinfo.sub);
      
      if (!user) {
        // Create new user
        user = await createUser({
          email: userinfo.email,
          username: userinfo.email,
          name: userinfo.name,
          provider: 'openid',
          openidId: userinfo.sub,
          avatar: userinfo.picture,
        });
      } else {
        // Update existing user
        user = await updateUser(user._id, {
          name: userinfo.name,
          avatar: userinfo.picture,
          lastLogin: new Date(),
        });
      }

      // Store tokenset for token refresh
      user.tokenset = tokenset;
      return done(null, user);
    } catch (err) {
      return done(err);
    }
  }
);

passport.use('openid', strategy);
```

### Routes Involved

**File**: `/api/server/routes/auth.js`

```javascript
// 1. Initiate OAuth
router.get('/oauth/openid', passport.authenticate('openid', {
  session: false,
}));

// 2. Handle callback
router.get('/oauth/openid/callback',
  passport.authenticate('openid', { session: false }),
  createOAuthHandler('/api/auth/openid/callback')
);

// 3. OAuth handler (createOAuthHandler from /api/server/controllers/auth/oauth.js)
function createOAuthHandler(redirectUri = 'http://localhost:3090') {
  return async (req, res) => {
    try {
      // Set authentication tokens (JWT)
      const token = await setAuthTokens(req.user._id, res, null, req);
      
      // Create redirect URL with token
      const redirectUrl = new URL(redirectUri);
      redirectUrl.searchParams.set('token', token);
      
      // Redirect back to chat
      return res.redirect(redirectUrl.toString());
    } catch (err) {
      logger.error('OAuth callback error:', err);
      return res.redirect(`${redirectUri}?error=AUTH_FAILED`);
    }
  };
}
```

---

## Advanced: Azure AD Groups & Roles

### Setup: Enable Groups in Token

1. **Azure Portal** → Your App Registration
2. **Token configuration** → Add groups claim
3. Choose "Security groups" or "Directory roles"
4. Make sure you have groups in your tenant

### Implementation

**File**: `/packages/api/src/utils/oidc.ts`

```typescript
/**
 * Extract groups from OpenID token
 * Handles group overage (when too many groups for token)
 */
export async function resolveUserGroups(
  decodedToken: any,
  accessToken: string
): Promise<string[]> {
  // Check for direct groups claim
  if (decodedToken.groups && Array.isArray(decodedToken.groups)) {
    return decodedToken.groups;
  }

  // Check for group overage indicator
  if (decodedToken._claim_names?.groups && 
      decodedToken._claim_sources?.[decodedToken._claim_names.groups]) {
    // Fetch groups from Graph API
    const graphUrl = decodedToken._claim_sources[decodedToken._claim_names.groups].endpoint;
    
    const response = await fetch(graphUrl, {
      headers: {
        'Authorization': `Bearer ${accessToken}`,
      },
    });
    
    const data = await response.json();
    return data.value || [];
  }

  return [];
}
```

### Map Groups to Roles

**File**: `/api/strategies/openidStrategy.js` (in verify callback)

```javascript
async (tokenset, userinfo, done) => {
  try {
    // Get groups from token
    const groups = await resolveUserGroups(
      jwtDecode(tokenset.id_token),
      tokenset.access_token
    );

    // Map groups to role
    const role = mapGroupsToRole(groups);

    // Create/update user with role
    let user = await findOrCreateUser({
      email: userinfo.email,
      openidId: userinfo.sub,
      name: userinfo.name,
      groups: groups,
      role: role, // 'admin', 'moderator', 'user'
    });

    return done(null, user);
  } catch (err) {
    return done(err);
  }
}
```

---

## Frontend: JWT Authentication

### How Frontend Uses JWT

**File**: `/client/src/hooks/AuthContext.tsx`

```typescript
import { useQuery } from '@tanstack/react-query';
import { useRequest } from '~/utils';

export function useAuth() {
  const { request } = useRequest();

  // Check if user is authenticated
  const { data: user, isLoading } = useQuery({
    queryKey: ['auth', 'user'],
    queryFn: async () => {
      const res = await request.get('/api/user');
      return res.data.user;
    },
  });

  // Make authenticated API calls
  const makeRequest = async (endpoint: string, options = {}) => {
    return request.get(endpoint, {
      headers: {
        'Authorization': `Bearer ${localStorage.getItem('token')}`,
      },
      ...options,
    });
  };

  return { user, isLoading, makeRequest };
}
```

### Backend JWT Validation

**File**: `/api/server/middleware/auth.js`

```javascript
const jwt = require('jsonwebtoken');

function authMiddleware(req, res, next) {
  // Get token from cookie or Authorization header
  const token = req.cookies.token || 
                req.headers.authorization?.replace('Bearer ', '');

  if (!token) {
    return res.status(401).json({ error: 'No token provided' });
  }

  try {
    // Verify token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    req.user = decoded;
    next();
  } catch (err) {
    // Try refresh token if access token expired
    if (err.name === 'TokenExpiredError') {
      return refreshTokens(req, res, next);
    }

    return res.status(401).json({ error: 'Invalid token' });
  }
}

module.exports = authMiddleware;
```

---

## API Calls: Chat Completions

### Frontend: Send Message

**File**: `/client/src/hooks/useChat.ts`

```typescript
export function useChat() {
  const { request } = useRequest();

  const sendMessage = useMutation({
    mutationFn: async (message: string) => {
      const response = await request.post('/api/ask', {
        message,
        conversationId: conversationId,
        model: selectedModel,
        endpoint: 'azureOpenAI',
      });

      return response.data;
    },
  });

  return { sendMessage };
}
```

### Backend: Handle Request

**File**: `/api/server/routes/ask.js`

```javascript
router.post('/ask', authMiddleware, async (req, res) => {
  const { message, conversationId, model, endpoint } = req.body;

  try {
    // Get user's config for this endpoint
    const config = await getAppConfig(req.user.id, endpoint);
    
    // Create OpenAI client with Azure credentials
    const client = new OpenAI({
      apiKey: config.AZURE_APIM_KEY,
      baseURL: config.AZURE_BASE_URL,
      defaultQuery: { 'api-version': config.AZURE_VERSION },
      defaultHeaders: { 'api-key': config.AZURE_APIM_KEY },
    });

    // Stream response back to client
    const stream = client.beta.chat.completions.stream({
      model: model,
      messages: [
        { role: 'system', content: 'You are a helpful assistant.' },
        { role: 'user', content: message },
      ],
      stream: true,
    });

    // Send as Server-Sent Events (SSE)
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');

    for await (const chunk of stream) {
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
    }

    res.write('data: [DONE]\n\n');
    res.end();
  } catch (err) {
    logger.error('Chat error:', err);
    res.status(500).json({ error: err.message });
  }
});
```

---

## Deployment: Production Setup

### Environment Variables (Production)

```bash
# Use secure secrets manager (AWS Secrets, Azure Key Vault, etc.)
export OPENID_CLIENT_ID="<from-secrets>"
export OPENID_CLIENT_SECRET="<from-secrets>"
export JWT_SECRET="<from-secrets>"
export JWT_REFRESH_SECRET="<from-secrets>"
export AZURE_API_KEY="<from-secrets>"

# Application configuration
export NODE_ENV="production"
export SERVER_URL="https://your-domain.com"
export MONGODB_URI="mongodb+srv://user:pass@cluster.mongodb.net/librechat?ssl=true"
```

### Docker Compose Setup

**File**: `docker-compose.yml`

```yaml
version: '3.8'

services:
  mongodb:
    image: mongo:7
    container_name: librechat-db
    ports:
      - "27017:27017"
    environment:
      MONGO_INITDB_ROOT_USERNAME: admin
      MONGO_INITDB_ROOT_PASSWORD: password
    volumes:
      - mongodb_data:/data/db

  backend:
    build:
      context: .
      dockerfile: Dockerfile
    container_name: librechat-backend
    ports:
      - "3080:3080"
    environment:
      NODE_ENV: production
      SERVER_URL: https://your-domain.com
      MONGODB_URI: mongodb://admin:password@mongodb:27017/librechat?authSource=admin
      OPENID_CLIENT_ID: ${OPENID_CLIENT_ID}
      OPENID_CLIENT_SECRET: ${OPENID_CLIENT_SECRET}
      JWT_SECRET: ${JWT_SECRET}
      JWT_REFRESH_SECRET: ${JWT_REFRESH_SECRET}
      AZURE_API_KEY: ${AZURE_API_KEY}
      AZURE_APIM_KEY: ${AZURE_APIM_KEY}
    depends_on:
      - mongodb
    restart: unless-stopped

  frontend:
    build:
      context: ./client
    container_name: librechat-frontend
    ports:
      - "3090:3090"
    environment:
      VITE_API_URL: https://your-domain.com/api
      VITE_SOCKET_URL: https://your-domain.com
    depends_on:
      - backend
    restart: unless-stopped

volumes:
  mongodb_data:
```

### HTTPS Setup (Let's Encrypt + Nginx)

```nginx
server {
    listen 443 ssl http2;
    server_name your-domain.com;

    ssl_certificate /etc/letsencrypt/live/your-domain.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/your-domain.com/privkey.pem;

    # Security headers
    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;

    # Backend
    location /api {
        proxy_pass http://backend:3080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }

    # Frontend
    location / {
        proxy_pass http://frontend:3090;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}

server {
    listen 80;
    server_name your-domain.com;
    return 301 https://$server_name$request_uri;
}
```

---

## Troubleshooting Common Issues

### 1. Login Redirects But Fails

**Symptoms**: Clicks Azure AD button → redirects to login → comes back with `?error=AUTH_FAILED`

**Causes & Fixes**:
```bash
# 1. Check OPENID_CLIENT_ID and OPENID_CLIENT_SECRET
echo $OPENID_CLIENT_ID
echo $OPENID_CLIENT_SECRET

# 2. Verify redirect URI matches in Azure AD
#    Should be: https://your-domain/oauth/openid/callback
#    NOT: https://your-domain:3090/oauth/openid/callback (wrong port)

# 3. Check MongoDB is running
mongosh localhost:27017

# 4. Check backend logs
tail -f ./logs/librechat.log
```

### 2. Token Validation Fails

**Symptoms**: "Invalid token" or 401 errors on chat requests

**Causes & Fixes**:
```bash
# 1. Verify JWT_SECRET is set and consistent
echo $JWT_SECRET

# 2. Check token hasn't expired
# Tokens expire after 1 hour (default)
# Refresh token should automatically renew

# 3. Browser console - check Authorization header
# DevTools → Network → Check "Authorization: Bearer ..."
```

### 3. Groups Not Appearing in Token

**Symptoms**: Azure AD groups not synced to LibreChat user record

**Causes & Fixes**:
```bash
# 1. Enable groups claim in Azure AD:
#    App Registration → Token configuration 
#    → + Add groups claim → Select group types

# 2. Check group overage resolution:
#    Enable debug logging:
export DEBUG_OPENID_REQUESTS=true

# 3. Verify app has Microsoft Graph permission:
#    Directory.Read.All scope required
```

### 4. MongoDB Connection Error

**Symptoms**: "Cannot connect to MongoDB" error on backend

**Causes & Fixes**:
```bash
# 1. Check MongoDB is running
ps aux | grep mongod

# 2. Start if needed
mongod --dbpath ./data

# 3. Verify connection string
echo $MONGODB_URI

# 4. Test connection
mongosh "$MONGODB_URI"
```

---

## Performance Optimization Tips

### 1. Enable Redis Caching

```bash
export CACHE_ENABLED=true
export REDIS_URL="redis://localhost:6379"
```

### 2. Use Connection Pooling

```javascript
const mongoose = require('mongoose');

mongoose.connect(process.env.MONGODB_URI, {
  maxPoolSize: 10,
  minPoolSize: 5,
});
```

### 3. CDN for Images

```bash
# Store avatars in Azure Blob Storage
export FILE_STRATEGY=azure_blob
export AZURE_CONTAINER_NAME=librechat-files
```

### 4. Enable Compression

```javascript
const compression = require('compression');
app.use(compression());
```

---

## Testing Your Setup

### Unit Tests

```bash
cd packages/api
npm test

cd ../client
npm test
```

### Integration Tests

```bash
# Test OpenID flow
npm run test:integration -- openid

# Test chat completions
npm run test:integration -- azure
```

### Manual Testing Checklist

- [ ] Login with Azure AD account
- [ ] Verify user created in MongoDB
- [ ] Send chat message
- [ ] Receive response from Azure OpenAI
- [ ] Check token refresh after 1 hour
- [ ] Logout and login again
- [ ] Test with multiple users
- [ ] Test with different models
- [ ] Test streaming responses
- [ ] Check error handling

---

## Next Steps

1. **Security Review**
   - Enable HTTPS
   - Set strong secrets
   - Review Azure AD conditional access
   - Enable audit logging

2. **Monitoring**
   - Set up application insights
   - Monitor token refresh failures
   - Alert on API errors

3. **Scaling**
   - Use dedicated MongoDB
   - Add Redis cache
   - Use CDN for static assets
   - Consider load balancing

4. **User Management**
   - Set up email verification
   - Add password reset flow
   - Configure role-based access

---

**Documentation Version**: 1.0 (May 2026)
