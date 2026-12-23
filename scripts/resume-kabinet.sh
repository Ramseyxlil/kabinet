#!/usr/bin/env bash
# Opens a paused Kabinet deployment back up. Undoes the pause in this order:
#   1. App Service plan back to its paid tier (PLAN_SKU, default P0v3), then Always On back on
#   2. Web app started; staging slot recreated from the saved settings
#      (new managed identity: its Azure roles and database user are made again)
#   3. Function App: host override removed (all timers load again), started
#   4. Kill switch released and 5. maintenance mode off, by restoring the app-controls row saved
#      before the pause (one write, so every feature flag is exactly as it was)
#   6. Health and /api/config checked
#
# Needs: az (signed in to the deployment's subscription, as a SQL Entra admin), node, npm, curl.
# Reads the backup made at pause time from $KABINET_PAUSE_DIR (default ~/.kabinet-pause), and the
# deployment's names from deploy.env in that folder. No real value lives in this repo: deploy.env
# stays with whoever runs the deployment. It sets, as shell assignments:
#   RG PLAN WEB FUNC SQL_SERVER (short name) SLOT_DB_USER BASE_URL EXPECTED_SUB
#   and optionally PLAN_SKU (default P0v3), SLOT (default staging), SQL_DATABASE (default kabinet).
#
#   scripts/resume-kabinet.sh              do it
#   scripts/resume-kabinet.sh --dry-run    print every step and change nothing
#   scripts/resume-kabinet.sh --start-slot also start the staging slot (it was stopped before the pause
#                                          and has no code until the next deploy, so it stays stopped by default)
#
# Safe to run again if it stops halfway: every step checks or overwrites, nothing is deleted except the
# temporary SQL firewall rule it adds itself and the stale database user of the deleted slot.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash on Windows: keep /subscriptions/... paths as they are
# With path conversion off, Windows programs (node, az) need C:/... paths, not /c/... or /tmp/...
winpath() { if command -v cygpath >/dev/null 2>&1; then cygpath -m "$1"; else printf '%s' "$1"; fi; }

BACKUP="$(winpath "${KABINET_PAUSE_DIR:-$HOME/.kabinet-pause}")"
[ -s "$BACKUP/deploy.env" ] || { echo "ERROR: missing $BACKUP/deploy.env (the deployment's names, see the top of this script)" >&2; exit 1; }
# shellcheck source=/dev/null
. "$BACKUP/deploy.env"
for v in RG PLAN WEB FUNC SQL_SERVER SLOT_DB_USER BASE_URL EXPECTED_SUB; do
  [ -n "${!v:-}" ] || { echo "ERROR: $v is not set in $BACKUP/deploy.env" >&2; exit 1; }
done
PLAN_SKU="${PLAN_SKU:-P0v3}"
SLOT="${SLOT:-staging}"
SQL_DATABASE="${SQL_DATABASE:-kabinet}"
FW_RULE=temp-resume-kabinet
# The SQL helper reads these.
export SQL_SERVER_HOST="$SQL_SERVER.database.windows.net" SQL_DATABASE
HERE="$(winpath "$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)")"
SQL_HELPER="$(winpath "${KABINET_SQL_HELPER:-$HERE/kabinet-sql.cjs}")" # tests swap in a fake

DRY_RUN=0
START_SLOT=0
for a in "$@"; do
  case "$a" in
    --dry-run) DRY_RUN=1 ;;
    --start-slot) START_SLOT=1 ;;
    *) echo "unknown option: $a" >&2; exit 2 ;;
  esac
done

step() { printf '\n== %s\n' "$*"; }
# Runs a command that changes something; in dry-run mode only prints it.
do_() {
  if [ "$DRY_RUN" = 1 ]; then printf '  [dry-run] %s\n' "$*"; else "$@"; fi
}
die() { echo "ERROR: $*" >&2; exit 1; }
# Reads a value from a JSON file: js <file> <expression on `d`>
js() { node -e 'const d=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));const v=eval(process.argv[2]);process.stdout.write(typeof v==="string"?v:JSON.stringify(v))' "$1" "$2"; }

# ---------------------------------------------------------------- 0. checks before changing anything
step "0. Checks"
for t in az node npm curl; do command -v "$t" >/dev/null || die "$t is not installed"; done
for f in app-controls-before.json slot-appsettings.json slot-config.json slot-resource.json slot-role-assignments.json slot-sql-roles.json web-config-before.json; do
  [ -s "$BACKUP/$f" ] || die "missing backup file $BACKUP/$f"
done
SUB=$(az account show --query id -o tsv) || die "az is not signed in (run: az login)"
[ "$SUB" = "$EXPECTED_SUB" ] || die "az is on subscription $SUB, not the Kabinet one ($EXPECTED_SUB). Run: az account set -s $EXPECTED_SUB"
echo "  subscription ok, backup found in $BACKUP"

# tedious (SQL client) in a temp folder, so the repo needs no new dependency
TMPN="$(winpath "$(mktemp -d)")"
cleanup() {
  if [ -n "${FW_ADDED:-}" ] && [ "$DRY_RUN" = 0 ]; then
    az sql server firewall-rule delete -g "$RG" -s "$SQL_SERVER" -n "$FW_RULE" -o none 2>/dev/null && echo "  temporary SQL firewall rule removed" || echo "  WARNING: remove SQL firewall rule $FW_RULE by hand"
  fi
  rm -rf "$TMPN"
}
trap cleanup EXIT
npm install --prefix "$TMPN" --silent --no-audit --no-fund tedious@18 >/dev/null || die "npm could not install tedious"
export NODE_PATH="$TMPN/node_modules"
node "$SQL_HELPER" plan-restore "$BACKUP/app-controls-before.json" >/dev/null || die "app-controls backup is not valid"
echo "  will restore: $(node "$SQL_HELPER" plan-restore "$BACKUP/app-controls-before.json")"

# ---------------------------------------------------------------- 1. plan back to P0v3
step "1. App Service plan $PLAN -> $PLAN_SKU"
do_ az appservice plan update -g "$RG" -n "$PLAN" --sku "$PLAN_SKU" -o none
ALWAYS_ON=$(js "$BACKUP/web-config-before.json" 'd.alwaysOn')
do_ az webapp config set -g "$RG" -n "$WEB" --always-on "$ALWAYS_ON" -o none
echo "  plan on $PLAN_SKU, Always On $ALWAYS_ON"

# ---------------------------------------------------------------- 2. web app and staging slot
step "2. Web app $WEB started; slot $SLOT recreated"
do_ az webapp start -g "$RG" -n "$WEB"

if [ "$DRY_RUN" = 0 ] && [ "$(az webapp deployment slot list -g "$RG" -n "$WEB" --query "[?name=='$SLOT'] | length(@)" -o tsv)" = 1 ]; then
  echo "  slot $SLOT already exists, settings are re-applied"
else
  do_ az webapp deployment slot create -g "$RG" -n "$WEB" --slot "$SLOT" -o none
fi
# App settings, with the two sticky warm-up settings marked as slot settings (the file carries slotSetting).
do_ az webapp config appsettings set -g "$RG" -n "$WEB" --slot "$SLOT" --settings "@$BACKUP/slot-appsettings.json" -o none
SLOT_SITE_CONFIG=$(js "$BACKUP/slot-config.json" '(({linuxFxVersion,alwaysOn,appCommandLine,minTlsVersion,scmMinTlsVersion,ftpsState,http20Enabled,healthCheckPath,webSocketsEnabled,use32BitWorkerProcess,remoteDebuggingEnabled})=>({linuxFxVersion,alwaysOn,appCommandLine,minTlsVersion,scmMinTlsVersion,ftpsState,http20Enabled,healthCheckPath,webSocketsEnabled,use32BitWorkerProcess,remoteDebuggingEnabled}))(d)')
do_ az webapp config set -g "$RG" -n "$WEB" --slot "$SLOT" --generic-configurations "$SLOT_SITE_CONFIG" -o none
do_ az webapp update -g "$RG" -n "$WEB" --slot "$SLOT" --https-only "$(js "$BACKUP/slot-resource.json" 'd.properties.httpsOnly')" -o none

# New system identity, then the same Azure roles the old one had.
if [ "$DRY_RUN" = 1 ]; then
  SLOT_PID="<new-slot-principal-id>"
  do_ az webapp identity assign -g "$RG" -n "$WEB" --slot "$SLOT"
else
  SLOT_PID=$(az webapp identity assign -g "$RG" -n "$WEB" --slot "$SLOT" --query principalId -o tsv)
fi
echo "  slot identity $SLOT_PID"
ROLES=$(js "$BACKUP/slot-role-assignments.json" 'd.map(r=>r.roleDefinitionId.split("/").pop()+" "+r.scope).join("\n")')
while read -r ROLE_ID SCOPE; do
  [ -n "$ROLE_ID" ] || continue
  # New identities can take a minute to reach Entra; retry a few times.
  ok=0
  for _ in 1 2 3 4 5 6; do
    if do_ az role assignment create --assignee-object-id "$SLOT_PID" --assignee-principal-type ServicePrincipal --role "$ROLE_ID" --scope "$SCOPE" -o none; then ok=1; break; fi
    sleep 15
  done
  [ "$ok" = 1 ] || die "could not grant role $ROLE_ID on $SCOPE"
done <<<"$ROLES"
echo "  $(printf '%s\n' "$ROLES" | grep -c .) Azure roles granted to the new slot identity"

if [ "$START_SLOT" = 1 ]; then
  do_ az webapp start -g "$RG" -n "$WEB" --slot "$SLOT"
  echo "  slot started (it has no code until the next deploy)"
else
  do_ az webapp stop -g "$RG" -n "$WEB" --slot "$SLOT"
  echo "  slot left stopped, as it was before the pause"
fi

# ---------------------------------------------------------------- 3. functions
step "3. Function App $FUNC: all timers back on, started"
do_ az functionapp config appsettings delete -g "$RG" -n "$FUNC" --setting-names AzureFunctionsJobHost__functions__0 -o none
do_ az functionapp start -g "$RG" -n "$FUNC"

# ---------------------------------------------------------------- 4 + 5. database: slot user, kill switch, maintenance
step "4-5. Database: slot user, release kill switch, maintenance off"
if [ "$DRY_RUN" = 1 ]; then
  MYIP="<this-computer-ip>"
else
  # The database refuses an unknown client and names its IP: use that, no outside lookup.
  SQL_TOKEN=$(az account get-access-token --resource https://database.windows.net/ --query accessToken -o tsv)
  export SQL_TOKEN
  MYIP=$(node "$SQL_HELPER" show-controls 2>&1 | grep -o "IP address '[0-9.]*'" | grep -o "[0-9.]*" || true)
fi
if [ -n "$MYIP" ]; then
  do_ az sql server firewall-rule create -g "$RG" -s "$SQL_SERVER" -n "$FW_RULE" --start-ip-address "$MYIP" --end-ip-address "$MYIP" -o none
  FW_ADDED=1
  if [ "$DRY_RUN" = 0 ]; then
    for _ in $(seq 1 20); do node "$SQL_HELPER" show-controls >/dev/null 2>&1 && break; sleep 15; done
  fi
fi
do_ node "$SQL_HELPER" recreate-slot-user "$SLOT_DB_USER" "$BACKUP/slot-sql-roles.json"
do_ node "$SQL_HELPER" restore-controls "$BACKUP/app-controls-before.json"

# ---------------------------------------------------------------- 6. checks
step "6. Checks"
if [ "$DRY_RUN" = 1 ]; then
  echo "  [dry-run] would wait for $BASE_URL/api/config to show maintenance off"
else
  for _ in $(seq 1 20); do
    CFG=$(curl -s -m 60 "$BASE_URL/api/config" || true)
    if grep -q '"maintenance":{"on":false' <<<"$CFG"; then echo "  /api/config: maintenance off"; break; fi
    sleep 15
  done
  grep -q '"maintenance":{"on":false' <<<"${CFG:-}" || echo "  WARNING: /api/config does not show maintenance off yet (the API caches controls for 30 seconds)"
  echo "  health: $(curl -s -o /dev/null -m 60 -w '%{http_code}' "$BASE_URL/api/health")"
  echo "  plan:   $(az appservice plan show -g "$RG" -n "$PLAN" --query sku.name -o tsv)"
  echo "  web:    $(az webapp show -g "$RG" -n "$WEB" --query state -o tsv), slot: $(az webapp show -g "$RG" -n "$WEB" --slot "$SLOT" --query state -o tsv)"
  echo "  func:   $(az resource show -g "$RG" -n "$FUNC" --resource-type Microsoft.Web/sites --query properties.state -o tsv)"
fi

step "Kabinet is open again."
echo "Next deploy to the staging slot puts code back in it. Play notifications sent during the pause are retried by Google for up to 7 days; run the Play check in Mission control if the pause was longer."
