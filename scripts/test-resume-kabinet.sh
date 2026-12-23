#!/usr/bin/env bash
# Tests scripts/resume-kabinet.sh without touching Azure: fake az, curl, sleep and SQL helper record
# every call, then the order and arguments are checked. Also checks that --dry-run changes nothing.
#
#   scripts/test-resume-kabinet.sh                 fixtures made here
#   scripts/test-resume-kabinet.sh <backup-dir>    the same checks on a copy of a real pause backup
set -euo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
TU="$(mktemp -d)" # for PATH: a C:/... entry would be split at the colon
T="$TU"
command -v cygpath >/dev/null 2>&1 && T="$(cygpath -m "$TU")" # node needs C:/... paths on Windows
trap 'rm -rf "$TU"' EXIT
mkdir -p "$T/bin" "$T/backup"
LOG="$T/calls.log"
: >"$LOG"
FAIL=0
pass() { echo "  ok   $*"; }
fail() { echo "  FAIL $*"; FAIL=1; }

# ---------------------------------------------------------------- backup: copy of a real one, or fixtures
if [ -n "${1:-}" ]; then
  cp "$1"/*.json "$T/backup/"
else
  cat >"$T/backup/app-controls-before.json" <<'EOF'
[{"key":"app-controls","value":"{\"maintenance\":{\"on\":false,\"message\":{\"en\":\"x\",\"pcm\":\"y\"},\"until\":null},\"features\":{\"snaps\":{\"on\":true},\"refill\":{\"on\":true}}}"}]
EOF
  echo '[{"name":"NODE_ENV","value":"production","slotSetting":false},{"name":"WEBSITE_SWAP_WARMUP_PING_PATH","value":"/api/health","slotSetting":true}]' >"$T/backup/slot-appsettings.json"
  echo '{"linuxFxVersion":"NODE|24-lts","alwaysOn":true,"appCommandLine":"node server.js","minTlsVersion":"1.2","scmMinTlsVersion":"1.2","ftpsState":"Disabled","http20Enabled":true,"healthCheckPath":"/api/health","webSocketsEnabled":false,"use32BitWorkerProcess":true,"remoteDebuggingEnabled":false}' >"$T/backup/slot-config.json"
  echo '{"properties":{"httpsOnly":true}}' >"$T/backup/slot-resource.json"
  echo '[{"roleDefinitionId":"/subscriptions/s/providers/Microsoft.Authorization/roleDefinitions/role-a","scope":"/subscriptions/s/resourceGroups/rg/providers/X/a"},{"roleDefinitionId":"/subscriptions/s/providers/Microsoft.Authorization/roleDefinitions/role-b","scope":"/subscriptions/s/resourceGroups/rg/providers/X/b"}]' >"$T/backup/slot-role-assignments.json"
  echo '[{"role_name":"db_datareader"}]' >"$T/backup/slot-sql-roles.json"
  echo '{"alwaysOn":true}' >"$T/backup/web-config-before.json"
fi
# Fake deployment names, always (also with a real backup), so this test never names real resources.
cat >"$T/backup/deploy.env" <<'EOF'
RG=rg-test
PLAN=plan-test
WEB=web-test
FUNC=func-test
SQL_SERVER=sql-test
SLOT_DB_USER=web-test-staging
BASE_URL=https://web-test.example.org
EXPECTED_SUB=00000000-0000-0000-0000-000000000001
EOF
ROLE_COUNT=$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1])).length)' "$T/backup/slot-role-assignments.json")

# ---------------------------------------------------------------- fakes
cat >"$T/bin/az" <<EOF
#!/usr/bin/env bash
echo "az \$*" >>"$LOG"
case "\$*" in
  "account show --query id -o tsv") echo 00000000-0000-0000-0000-000000000001 ;;
  *"deployment slot list"*) echo 0 ;;
  *"identity assign"*) echo new-slot-pid ;;
  *"get-access-token"*) echo fake-token ;;
  *"plan show"*) echo P0v3 ;;
  *"--query state"*|*"properties.state"*) echo Running ;;
esac
EOF
cat >"$T/bin/curl" <<EOF
#!/usr/bin/env bash
echo "curl \$*" >>"$LOG"
case "\$*" in *api/config*) echo '{"controls":{"maintenance":{"on":false}}}' ;; *) printf 200 ;; esac
EOF
printf '#!/usr/bin/env bash\nexit 0\n' >"$T/bin/sleep"
# shellcheck disable=SC2016 # $3 is for the fake script, not this one
printf '#!/usr/bin/env bash\nmkdir -p "${3:-.}/node_modules"\n' >"$T/bin/npm" # resume calls: npm install --prefix <dir> ...
cat >"$T/sql.cjs" <<EOF
const fs = require("fs");
const [cmd, ...rest] = process.argv.slice(2);
fs.appendFileSync("$LOG", "sql " + [cmd, ...rest].join(" ") + "\n");
if (cmd === "plan-restore") { const r = JSON.parse(fs.readFileSync(rest[0], "utf8")); JSON.parse(r[0].value); console.log("maintenance=off"); }
if (cmd === "show-controls") {
  const seen = "$T/seen-ip";
  if (!fs.existsSync(seen)) { fs.writeFileSync(seen, "1"); console.error("ERROR: Client with IP address '203.0.113.7' is not allowed to access the server."); process.exit(1); }
  console.log("maintenance=on");
}
EOF
chmod +x "$T/bin/"*
export PATH="$TU/bin:$PATH" KABINET_PAUSE_DIR="$T/backup" KABINET_SQL_HELPER="$T/sql.cjs"
# Never let the real az or curl run from this test.
for t in az curl sleep npm; do
  case "$(command -v "$t")" in "$TU/bin/$t") ;; *) echo "ABORT: $t resolves to $(command -v "$t"), not the fake" >&2; exit 1 ;; esac
done

# Line number of the first log line matching a pattern (0 if none).
at() { grep -n -- "$1" "$LOG" | head -1 | cut -d: -f1 || true; }
before() { # before <name> <patternA> <patternB>
  local a b; a=$(at "$2"); b=$(at "$3")
  if [ -n "$a" ] && [ -n "$b" ] && [ "$a" -lt "$b" ]; then pass "$1"; else fail "$1 (line ${a:-none} vs ${b:-none})"; fi
}
has() { if grep -q -- "$2" "$LOG"; then pass "$1"; else fail "$1"; fi; }

# ---------------------------------------------------------------- 1. dry run changes nothing
echo "dry run"
bash "$HERE/resume-kabinet.sh" --dry-run >"$T/dry.out"
MUT=$(grep -E '^az ' "$LOG" | grep -v -E 'account show|account get-access-token' || true)
if [ -z "$MUT" ]; then pass "no az call other than account show"; else fail "dry run called: $MUT"; fi
if grep -q -E '^sql (restore-controls|recreate-slot-user)' "$LOG"; then fail "dry run wrote to the database"; else pass "no database write"; fi
if grep -q "\[dry-run\] az appservice plan update -g rg-test -n plan-test --sku P0v3" "$T/dry.out"; then pass "dry run prints the plan step"; else fail "dry run output"; fi

# ---------------------------------------------------------------- 2. real run, in the order asked for
echo "full run"
: >"$LOG"
bash "$HERE/resume-kabinet.sh" >"$T/run.out" 2>&1 || { cat "$T/run.out"; fail "script exited non-zero"; }
before "plan to P0v3 first"                  "appservice plan update .* --sku P0v3" "webapp start -g rg-test -n web-test$"
before "Always On back after the plan"       "appservice plan update" "webapp config set -g rg-test -n web-test --always-on true"
before "web app started before the slot"     "webapp start -g rg-test -n web-test$" "deployment slot create .*--slot staging"
before "slot made before its settings"       "deployment slot create" "appsettings set .*--slot staging --settings @"
before "slot settings before identity"       "appsettings set .*--slot staging" "identity assign .*--slot staging"
before "identity before roles"               "identity assign" "role assignment create --assignee-object-id new-slot-pid"
before "slot done before functions"          "webapp stop .*--slot staging" "functionapp config appsettings delete"
before "timer override removed before start" "functionapp config appsettings delete .*AzureFunctionsJobHost__functions__0" "functionapp start -g rg-test -n func-test"
before "functions before the database"       "functionapp start" "firewall-rule create"
before "firewall rule before database writes" "firewall-rule create .*203.0.113.7" "^sql recreate-slot-user web-test-staging"
before "slot user before controls"           "^sql recreate-slot-user" "^sql restore-controls"
before "controls restored before checks"     "^sql restore-controls" "^curl .*api/config"
before "firewall rule removed at the end"    "^curl .*api/config" "firewall-rule delete .*temp-resume-kabinet"
has "settings applied with slot-sticky file" "appsettings set .*--settings @.*/slot-appsettings.json"
has "site config re-applied"                 'generic-configurations {"linuxFxVersion":"NODE|24-lts"'
has "https only re-applied"                  "webapp update .*--slot staging --https-only true"
has "slot left stopped by default"           "webapp stop -g rg-test -n web-test --slot staging"
N=$(grep -c "role assignment create --assignee-object-id new-slot-pid" "$LOG" || true)
if [ "$N" = "$ROLE_COUNT" ]; then pass "all $ROLE_COUNT roles granted again"; else fail "roles granted $N of $ROLE_COUNT"; fi
DEL=$(grep -E '^az .*(delete|remove)' "$LOG" | grep -v -E 'functionapp config appsettings delete .*AzureFunctionsJobHost__functions__0|firewall-rule delete .*-n temp-resume-kabinet' || true)
if [ -z "$DEL" ]; then pass "nothing else deleted"; else fail "unexpected delete: $DEL"; fi
if grep -q -E '^az .*(webapp delete|functionapp delete|group delete|sql db delete|keyvault delete|slot delete)' "$LOG"; then fail "a resource delete was called"; else pass "no resource delete"; fi

# ---------------------------------------------------------------- 3. --start-slot
echo "--start-slot"
: >"$LOG"; rm -f "$T/seen-ip"
bash "$HERE/resume-kabinet.sh" --start-slot >/dev/null 2>&1 || fail "--start-slot run exited non-zero"
has "slot started" "webapp start -g rg-test -n web-test --slot staging"

# ---------------------------------------------------------------- 4. refuses a wrong subscription
echo "wrong subscription"
sed -i 's/echo 00000000-0000-0000-0000-000000000001/echo some-other-sub/' "$T/bin/az"
: >"$LOG"
if bash "$HERE/resume-kabinet.sh" >/dev/null 2>&1; then fail "ran on the wrong subscription"; else pass "stops on the wrong subscription"; fi
if grep -q "plan update" "$LOG"; then fail "changed something first"; else pass "changed nothing"; fi

if [ "$FAIL" = 0 ]; then echo "ALL PASSED"; else echo "FAILED"; exit 1; fi
