#!/bin/bash

################################################################################
# LibreChat Azure AD / Entra ID SSO Setup Script
# This script helps you configure OpenID Connect SSO with Azure AD
################################################################################

set -e

echo "╔════════════════════════════════════════════════════════════╗"
echo "║        LibreChat - Azure AD SSO Configuration Setup        ║"
echo "╚════════════════════════════════════════════════════════════╝"
echo ""

# Color definitions
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Function to print colored output
print_info() {
  echo -e "${BLUE}ℹ${NC} $1"
}

print_success() {
  echo -e "${GREEN}✓${NC} $1"
}

print_warning() {
  echo -e "${YELLOW}⚠${NC} $1"
}

print_error() {
  echo -e "${RED}✗${NC} $1"
}

# Check for required tools
check_requirements() {
  print_info "Checking requirements..."
  
  if ! command -v jq &> /dev/null; then
    print_warning "jq not found. Install for JSON parsing (optional)"
  fi
  
  if [ ! -f "librechat.yaml" ]; then
    print_error "librechat.yaml not found in current directory"
    echo "Please run this script from the LibreChat root directory"
    exit 1
  fi
  
  print_success "Requirements check complete"
}

# Collect Azure AD credentials
collect_credentials() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  print_info "Azure AD Application Registration Information"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  print_info "You need to register an app in Azure AD. Steps:"
  echo "  1. Go to Azure Portal: https://portal.azure.com"
  echo "  2. Navigate to: Azure AD → App Registrations → + New Registration"
  echo "  3. Name: 'LibreChat'"
  echo "  4. Redirect URI (Web): https://YOUR-DOMAIN/oauth/openid/callback"
  echo "  5. Register and copy the values below"
  echo ""
  
  read -p "$(echo -e ${BLUE}→${NC} 'Azure AD Tenant ID: ')" TENANT_ID
  read -p "$(echo -e ${BLUE}→${NC} 'Application (Client) ID: ')" CLIENT_ID
  read -s -p "$(echo -e ${BLUE}→${NC} 'Client Secret Value: ')" CLIENT_SECRET
  echo ""
  read -p "$(echo -e ${BLUE}→${NC} 'Your Domain (e.g., your-domain.com): ')" DOMAIN
  
  # Validate inputs
  if [ -z "$TENANT_ID" ] || [ -z "$CLIENT_ID" ] || [ -z "$CLIENT_SECRET" ] || [ -z "$DOMAIN" ]; then
    print_error "All fields are required"
    exit 1
  fi
  
  print_success "Credentials collected"
}

# Generate environment template
generate_env_template() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  print_info "Generating environment configuration"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  
  cat > .env.azure-sso.example << 'EOF'
################################################################################
# AZURE AD / OPENID CONFIGURATION
################################################################################
OPENID_CLIENT_ID=YOUR_CLIENT_ID
OPENID_CLIENT_SECRET=YOUR_CLIENT_SECRET
OPENID_ISSUER=https://login.microsoftonline.com/YOUR_TENANT_ID/v2.0

# Optional: SSO behavior
OPENID_LABEL="Azure AD"
OPENID_AUTO_REDIRECT=true
OPENID_IMAGE_URL="https://learn.microsoft.com/en-us/azure/media/index/azure.svg"

# Optional: Token reuse for Microsoft Graph API calls
OPENID_REUSE_TOKENS=true
REFRESH_TOKEN_EXPIRY=604800000  # 7 days in milliseconds

# Optional: Group-based access control
OPENID_GROUPS_CLAIM_NAME=groups
# Comma-separated list of required group IDs/names
OPENID_REQUIRED_GROUPS=group-id-1,group-id-2

################################################################################
# DATABASE
################################################################################
MONGODB_URI=mongodb://localhost:27017/librechat

################################################################################
# SESSION & SECURITY
################################################################################
JWT_SECRET=CHANGE_THIS_TO_A_RANDOM_SECRET_KEY
JWT_REFRESH_SECRET=CHANGE_THIS_TO_ANOTHER_RANDOM_SECRET_KEY

################################################################################
# SERVER
################################################################################
NODE_ENV=production
SERVER_URL=https://your-domain.com
PORT=3080

################################################################################
# AZURE OPENAI (Chat Models)
################################################################################
AZURE_API_KEY=your-apim-key
AZURE_APIM_KEY=your-apim-key
AZURE_OPENAI_API_INSTANCE_NAME=apim-oda-qa-aishared-eus2
AZURE_OPENAI_API_DEPLOYMENT_NAME=gpt-5
AZURE_OPENAI_API_VERSION=2025-08-07

################################################################################
# OPTIONAL: FILE STORAGE
################################################################################
# Azure Blob Storage
AZURE_STORAGE_CONNECTION_STRING=DefaultEndpointsProtocol=https;AccountName=...;AccountKey=...;EndpointSuffix=core.windows.net
AZURE_CONTAINER_NAME=librechat-files
FILE_STRATEGY=azure_blob

################################################################################
# OPTIONAL: EMAIL (for password reset, etc.)
################################################################################
SENDGRID_API_KEY=your-sendgrid-api-key
EMAIL_FROM=noreply@your-domain.com
SUPPORT_EMAIL=support@your-domain.com
EOF

  print_success "Created .env.azure-sso.example"
  
  # Create .env with actual values
  cat > .env.azure-sso << EOF
OPENID_CLIENT_ID=$CLIENT_ID
OPENID_CLIENT_SECRET=$CLIENT_SECRET
OPENID_ISSUER=https://login.microsoftonline.com/$TENANT_ID/v2.0
OPENID_AUTO_REDIRECT=true
OPENID_LABEL=Azure AD
OPENID_IMAGE_URL=https://learn.microsoft.com/en-us/azure/media/index/azure.svg
OPENID_REUSE_TOKENS=true
REFRESH_TOKEN_EXPIRY=604800000

MONGODB_URI=mongodb://localhost:27017/librechat
JWT_SECRET=$(openssl rand -base64 32)
JWT_REFRESH_SECRET=$(openssl rand -base64 32)
NODE_ENV=production
SERVER_URL=https://$DOMAIN
PORT=3080

AZURE_API_KEY=your-apim-key
AZURE_APIM_KEY=your-apim-key
EOF

  print_success "Created .env.azure-sso (with generated secrets)"
  echo ""
  print_warning "Store .env.azure-sso securely - it contains credentials!"
}

# Generate librechat.yaml configuration
generate_yaml_config() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  print_info "Generating librechat.yaml snippet"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  
  cat > librechat.yaml.azure-sso-patch << 'EOF'
# Add this to your librechat.yaml

interface:
  appTitle: "ODA AI Assistant"
  favicon: "https://optimumdataanalytics.com/wp-content/uploads/2025/07/cropped-Add-a-subheading-195x65.png"
  
  # Hide local login if using Azure AD only
  showLoginForm: true  # Set to false to disable local login
  showSignUpButton: false  # Hide sign-up if using Azure AD only
  
  # OpenID auto-redirect settings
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

auth:
  strategies:
    openid:
      enabled: true
      label: "Azure AD"
      imageUrl: "https://learn.microsoft.com/en-us/azure/media/index/azure.svg"
EOF

  print_success "Created librechat.yaml.azure-sso-patch"
}

# Generate verification checklist
generate_checklist() {
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  print_success "Setup files generated!"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  
  cat > AZURE_SSO_SETUP_CHECKLIST.md << 'EOF'
# Azure AD SSO Setup Checklist

## Pre-Setup: Azure Portal

- [ ] Go to Azure Portal: https://portal.azure.com
- [ ] Navigate to Azure AD → App Registrations
- [ ] Create new registration named "LibreChat"
- [ ] Add Redirect URI: `https://your-domain/oauth/openid/callback`
- [ ] Go to Certificates & secrets
- [ ] Create new client secret (store securely!)
- [ ] Copy Application (Client) ID
- [ ] Copy Directory (Tenant) ID
- [ ] Copy Client Secret Value

## API Permissions (Optional - for groups/roles)

- [ ] Go to API permissions in your app registration
- [ ] Add permission: Microsoft Graph → Delegated permissions
- [ ] Select: `openid`, `profile`, `email`, `offline_access`
- [ ] If using groups: Select `Directory.Read.All`
- [ ] Grant admin consent

## LibreChat Setup

- [ ] Load `.env.azure-sso` environment file
- [ ] Update `librechat.yaml` with Azure AD settings
- [ ] Set MongoDB connection: `MONGODB_URI`
- [ ] Set JWT secrets: `JWT_SECRET`, `JWT_REFRESH_SECRET`
- [ ] Update server domain: `SERVER_URL`
- [ ] Configure Azure OpenAI keys: `AZURE_API_KEY`, `AZURE_OPENAI_*`

## Testing

- [ ] Start LibreChat backend: `npm run backend`
- [ ] Visit login page: `http://localhost:3090`
- [ ] Click "Azure AD" button
- [ ] Authenticate with your Azure AD account
- [ ] Verify redirect back to chat
- [ ] Check MongoDB for user record

## Troubleshooting

If login fails:
1. Check browser console for errors
2. Review backend logs for OPENID_* issues
3. Verify redirect URI matches exactly in Azure AD
4. Ensure MongoDB is running
5. Check JWT secrets are set
6. Review environment variables

Common issues:
- **INVALID_REDIRECT_URI**: Redirect URI doesn't match Azure AD config
- **INVALID_CLIENT**: Wrong CLIENT_ID or CLIENT_SECRET
- **Connection refused**: MongoDB not running
- **Invalid token**: Check JWT_SECRET, JWT_REFRESH_SECRET

## Production Deployment

- [ ] Use HTTPS (required for Azure AD)
- [ ] Store secrets in secrets manager (not .env)
- [ ] Enable Azure AD Multi-Tenant (if needed)
- [ ] Set up email domain restrictions
- [ ] Configure conditional access in Azure AD
- [ ] Enable audit logging in Azure AD
- [ ] Set up backup authentication method
- [ ] Configure SSL/TLS certificates

## Documentation

- [Azure AD Developer Guide](https://learn.microsoft.com/en-us/azure/active-directory/develop/)
- [OpenID Connect Protocol](https://learn.microsoft.com/en-us/azure/active-directory/develop/v2-protocols-oidc)
- [LibreChat Documentation](https://www.librechat.ai/docs)

## Additional Notes

- Tokens are cached by default for performance
- Users are auto-created on first login
- Group membership is synced from Azure AD (if configured)
- Access token is refreshed automatically
- Logout redirects users to Azure AD logout (if configured)
EOF

  print_success "Created AZURE_SSO_SETUP_CHECKLIST.md"
  
  echo ""
  print_info "Files generated:"
  echo "  • .env.azure-sso (⚠️ contains credentials)"
  echo "  • .env.azure-sso.example (template)"
  echo "  • librechat.yaml.azure-sso-patch (configuration)"
  echo "  • AZURE_SSO_SETUP_CHECKLIST.md (steps)"
  echo "  • ./backend/azure-group-mapping.js (optional)"
}

# Generate group mapping helper (optional)
generate_group_mapping() {
  cat > azure-group-mapping.js << 'EOF'
/**
 * Azure AD Group to LibreChat Role Mapping
 * This helper maps Azure AD groups to LibreChat roles/permissions
 * 
 * Usage: Call this when a user logs in via OpenID to map their groups
 */

const roleMapping = {
  // Azure AD Group ID -> LibreChat Role
  'librechat-admins': 'admin',
  'librechat-moderators': 'moderator',
  'librechat-users': 'user',
};

const permissionMapping = {
  // Azure AD Group ID -> Feature permissions
  'librechat-advanced-users': {
    canCreateAgents: true,
    canShareAgents: true,
    canAccessAPIs: true,
    canExportData: true,
  },
  'librechat-basic-users': {
    canCreateAgents: false,
    canShareAgents: false,
    canAccessAPIs: false,
    canExportData: false,
  },
};

/**
 * Map Azure AD groups to LibreChat role
 * @param {Array<string>} azureGroups - User's Azure AD groups
 * @returns {string} - LibreChat role
 */
function mapGroupsToRole(azureGroups = []) {
  // Check for admin role first (priority)
  if (azureGroups.some(g => roleMapping[g] === 'admin')) {
    return 'admin';
  }
  
  // Check for moderator role
  if (azureGroups.some(g => roleMapping[g] === 'moderator')) {
    return 'moderator';
  }
  
  // Default to user
  return 'user';
}

/**
 * Map Azure AD groups to feature permissions
 * @param {Array<string>} azureGroups - User's Azure AD groups
 * @returns {Object} - Feature permissions
 */
function mapGroupsToPermissions(azureGroups = []) {
  const permissions = {
    canCreateAgents: false,
    canShareAgents: false,
    canAccessAPIs: false,
    canExportData: false,
  };

  // Merge all matching group permissions (most permissive wins)
  for (const group of azureGroups) {
    if (permissionMapping[group]) {
      Object.assign(permissions, permissionMapping[group]);
    }
  }

  return permissions;
}

/**
 * Update user record with Azure AD group mappings
 * @param {Object} user - User document from MongoDB
 * @param {Array<string>} azureGroups - Groups from Azure AD token
 * @returns {Object} - Updated user object
 */
function updateUserWithGroupMappings(user, azureGroups = []) {
  return {
    ...user,
    role: mapGroupsToRole(azureGroups),
    permissions: mapGroupsToPermissions(azureGroups),
    azureGroups: azureGroups, // Store for reference
    groupsUpdatedAt: new Date(),
  };
}

module.exports = {
  mapGroupsToRole,
  mapGroupsToPermissions,
  updateUserWithGroupMappings,
};
EOF

  print_success "Created azure-group-mapping.js (optional helper)"
}

# Main execution
main() {
  check_requirements
  collect_credentials
  generate_env_template
  generate_yaml_config
  generate_group_mapping
  generate_checklist
  
  echo ""
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  print_success "Azure AD SSO Setup Complete!"
  echo "━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━"
  echo ""
  echo "Next steps:"
  echo "  1. Review AZURE_SSO_SETUP_CHECKLIST.md"
  echo "  2. Load environment: source .env.azure-sso"
  echo "  3. Update librechat.yaml with patch settings"
  echo "  4. Start backend: npm run backend"
  echo "  5. Test login at http://localhost:3090"
  echo ""
  print_warning "Remember to:"
  echo "  • Keep .env.azure-sso secure (add to .gitignore)"
  echo "  • Use HTTPS in production"
  echo "  • Update SERVER_URL to your actual domain"
  echo "  • Generate strong JWT_SECRET and JWT_REFRESH_SECRET"
  echo ""
}

main "$@"
