#!/usr/bin/env bash
# Creates (or reuses) the Entra objects Kabinet needs. Safe to run again.
#   - group kabinet-sql-admins (SQL admin), with the signed-in user as a member
#   - app "Kabinet Admin" (SPA sign-in for /admin, exposes the admin.access scope)
#   - app "Kabinet GitHub Deploy" with OIDC federated credentials for GitHub Actions
# Prints the ids as KEY=VALUE lines for infra/scripts/deploy.sh.
set -euo pipefail

GITHUB_REPO="${GITHUB_REPO:?set GITHUB_REPO=owner/name}"
WEB_APP_NAME="${WEB_APP_NAME:?set WEB_APP_NAME}"
RG="${RG:?set RG to the resource group}"
SUB_ID="$(az account show --query id -o tsv)"
ME="$(az ad signed-in-user show --query id -o tsv)"

group_id="$(az ad group list --display-name kabinet-sql-admins --query '[0].id' -o tsv)"
if [ -z "$group_id" ]; then
  group_id="$(az ad group create --display-name kabinet-sql-admins --mail-nickname kabinet-sql-admins --query id -o tsv)"
fi
az ad group member check --group "$group_id" --member-id "$ME" --query value -o tsv | grep -qi true \
  || az ad group member add --group "$group_id" --member-id "$ME"

# Admin SPA app registration
admin_app="$(az ad app list --display-name 'Kabinet Admin' --query '[0].appId' -o tsv)"
if [ -z "$admin_app" ]; then
  admin_app="$(az ad app create --display-name 'Kabinet Admin' --sign-in-audience AzureADMyOrg --query appId -o tsv)"
fi
admin_obj="$(az ad app show --id "$admin_app" --query id -o tsv)"
scope_id="$(az ad app show --id "$admin_app" --query 'api.oauth2PermissionScopes[0].id' -o tsv)"
[ -z "$scope_id" ] && scope_id="$(python -c 'import uuid;print(uuid.uuid4())')"
body_file="$(mktemp)"
cat > "$body_file" <<JSON
{
  "identifierUris": ["api://$admin_app"],
  "spa": { "redirectUris": ["https://$WEB_APP_NAME.azurewebsites.net/admin/", "https://$WEB_APP_NAME.azurewebsites.net/approve/", "http://localhost:5173/admin/"] },
  "api": {
    "requestedAccessTokenVersion": 2,
    "oauth2PermissionScopes": [{
      "id": "$scope_id", "value": "admin.access", "type": "User", "isEnabled": true,
      "adminConsentDisplayName": "Use the Kabinet admin dashboard",
      "adminConsentDescription": "Lets the signed-in admin call the Kabinet admin API.",
      "userConsentDisplayName": "Use the Kabinet admin dashboard",
      "userConsentDescription": "Lets you call the Kabinet admin API."
    }],
    "preAuthorizedApplications": [{ "appId": "04b07795-8ddb-461a-bbee-02f9e1bf7b46", "delegatedPermissionIds": ["$scope_id"] }]
  },
  "optionalClaims": { "accessToken": [{ "name": "email", "essential": false }], "idToken": [{ "name": "auth_time", "essential": false }, { "name": "email", "essential": false }] }
}
JSON
az rest --method PATCH --url "https://graph.microsoft.com/v1.0/applications/$admin_obj" \
  --headers 'Content-Type=application/json' --body "@$(cygpath -w "$body_file" 2>/dev/null || echo "$body_file")" >/dev/null
az ad sp show --id "$admin_app" >/dev/null 2>&1 || az ad sp create --id "$admin_app" >/dev/null
# Only assigned users may sign in to the admin app.
admin_sp="$(az ad sp show --id "$admin_app" --query id -o tsv)"
az ad sp update --id "$admin_app" --set appRoleAssignmentRequired=true >/dev/null
az rest --method GET --url "https://graph.microsoft.com/v1.0/servicePrincipals/$admin_sp/appRoleAssignedTo" --query "value[?principalId=='$ME'].id" -o tsv | grep -q . \
  || az rest --method POST --url "https://graph.microsoft.com/v1.0/servicePrincipals/$admin_sp/appRoleAssignedTo" \
       --headers 'Content-Type=application/json' \
       --body "{\"principalId\":\"$ME\",\"resourceId\":\"$admin_sp\",\"appRoleId\":\"00000000-0000-0000-0000-000000000000\"}" >/dev/null

# GitHub Actions deploy identity (OIDC, no client secret)
gh_app="$(az ad app list --display-name 'Kabinet GitHub Deploy' --query '[0].appId' -o tsv)"
if [ -z "$gh_app" ]; then
  gh_app="$(az ad app create --display-name 'Kabinet GitHub Deploy' --query appId -o tsv)"
fi
az ad sp show --id "$gh_app" >/dev/null 2>&1 || az ad sp create --id "$gh_app" >/dev/null
gh_sp="$(az ad sp show --id "$gh_app" --query id -o tsv)"
# GitHub may send either "repo:owner/name" or the immutable form "repo:owner@<id>/name@<id>". Register both.
owner_id="$(gh api "repos/$GITHUB_REPO" --jq .owner.id 2>/dev/null || true)"
repo_id="$(gh api "repos/$GITHUB_REPO" --jq .id 2>/dev/null || true)"
prefixes=("repo:$GITHUB_REPO")
[ -n "$owner_id" ] && [ -n "$repo_id" ] && prefixes+=("repo:${GITHUB_REPO%%/*}@$owner_id/${GITHUB_REPO##*/}@$repo_id")
subjects=()
for pfx in "${prefixes[@]}"; do subjects+=("$pfx:ref:refs/heads/main" "$pfx:pull_request" "$pfx:environment:production" "$pfx:ref:refs/tags/v1.0.0"); done
for subject in "${subjects[@]}"; do
  name="$(echo "$subject" | tr -c 'a-zA-Z0-9-' '-' | cut -c1-120)"
  if ! az ad app federated-credential list --id "$gh_app" --query "[?subject=='$subject'].name" -o tsv | grep -q .; then
    az ad app federated-credential create --id "$gh_app" --parameters "{\"name\":\"$name\",\"issuer\":\"https://token.actions.githubusercontent.com\",\"subject\":\"$subject\",\"audiences\":[\"api://AzureADTokenExchange\"]}" >/dev/null
  fi
done
az ad group member check --group "$group_id" --member-id "$gh_sp" --query value -o tsv | grep -qi true \
  || az ad group member add --group "$group_id" --member-id "$gh_sp"

rg_id="/subscriptions/$SUB_ID/resourceGroups/$RG"
for role in Contributor "Role Based Access Control Administrator"; do
  az role assignment list --assignee "$gh_sp" --scope "$rg_id" --role "$role" --query '[0].id' -o tsv | grep -q . \
    || az role assignment create --assignee-object-id "$gh_sp" --assignee-principal-type ServicePrincipal --role "$role" --scope "$rg_id" >/dev/null
done

echo "SQL_ADMIN_GROUP_ID=$group_id"
echo "ADMIN_CLIENT_ID=$admin_app"
echo "OWNER_OBJECT_ID=$ME"
echo "GITHUB_DEPLOY_CLIENT_ID=$gh_app"
echo "GITHUB_DEPLOY_SP_ID=$gh_sp"
echo "TENANT_ID=$(az account show --query tenantId -o tsv)"
echo "SUBSCRIPTION_ID=$SUB_ID"
