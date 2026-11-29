#!/usr/bin/env bash
# Creates Key Vault secrets that must exist before the app starts.
# Existing secrets are never overwritten, so this is safe to run again.
set -euo pipefail
export MSYS_NO_PATHCONV=1

KV="${KV:?set KV to the Key Vault name}"
ADMIN_EMAILS="${ADMIN_EMAILS:-}"
ADMIN_OIDS="${ADMIN_OIDS:-}"

put_if_missing() {
  local name="$1" value="$2"
  if az keyvault secret show --vault-name "$KV" -n "$name" --query id -o tsv >/dev/null 2>&1; then
    echo "kept   $name"
  else
    az keyvault secret set --vault-name "$KV" -n "$name" --value "$value" -o none
    echo "set    $name"
  fi
}

rand_b64() { python -c "import os,base64;print(base64.b64encode(os.urandom($1)).decode())"; }
rand_digits() { python -c "import secrets;print(''.join(secrets.choice('0123456789') for _ in range($1)))"; }

put_if_missing field-encryption-key "$(rand_b64 32)"
put_if_missing otp-pepper "$(rand_b64 32)"
put_if_missing approval-signing-key "$(rand_b64 32)"
put_if_missing refresh-pepper "$(rand_b64 32)"
put_if_missing admin-emails "$ADMIN_EMAILS"
put_if_missing admin-oids "$ADMIN_OIDS"
put_if_missing config-snaps-per-day "20"
put_if_missing config-daily-token-ceiling "2000000"
# Reviewer login for Google Play app review. Fixed address, fixed code, only for that address.
put_if_missing reviewer-email "${REVIEWER_EMAIL:?set REVIEWER_EMAIL to the Play reviewer address}"
put_if_missing reviewer-phone "+2348000000000"
put_if_missing reviewer-otp-code "$(rand_digits 6)"

# Function key the API uses to call agent triggers (read from the deployed Function App).
if [ -n "${FUNC_APP:-}" ]; then
  key="$(az functionapp keys list -g "${RG:?set RG to the resource group}" -n "$FUNC_APP" --query functionKeys.default -o tsv 2>/dev/null)"
  [ -n "$key" ] && az keyvault secret set --vault-name "$KV" -n functions-key --value "$key" -o none && echo "set    functions-key"
fi
