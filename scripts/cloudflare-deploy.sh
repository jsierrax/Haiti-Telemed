#!/usr/bin/env bash
# Publishes the production page for the contract `npm run preprod:deploy` deployed, on Cloudflare's
# free plan: the page on Cloudflare Pages, and the circuits' files (zk/) in an R2 bucket, since
# Pages refuses files over 25 MiB and one prover key is 43 MiB.
#
#   npm run preprod:cloudflare -- [--check | --status | --pause [--message TEXT] [--back TEXT] | --restart]
#
# Short forms: npm run preprod:pause, npm run preprod:restart, npm run preprod:status.
#
# Settings come from ~/.telesphoros/preprod.env (see scripts/preprod.env.example) or the
# environment: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN (or a `wrangler login`), HRDF_URL,
# CF_PAGES_PROJECT, CF_R2_BUCKET, and optionally CF_ZK_DOMAIN with CF_ZONE_ID, and CF_PAGE_DOMAIN.
# The contract's address comes from ui/.env.production.local, written by preprod:deploy.
#
# It: creates the bucket and the Pages project if they don't exist; makes the bucket public (on
# CF_ZK_DOMAIN, or else its r2.dev address); builds the page with VITE_ZK_URL pointing there;
# uploads the circuits' files under a folder named after the compiler's manifest, so a page built
# for other keys never loads them; allows only the page's origins to read them (CORS); deploys the
# rest of the page to Pages with security and cache headers; and checks the result.
#
#   --check     check the settings and the Cloudflare login only: create or publish nothing
#   --status    say whether the app is online or offline, and what was last published
#   --pause     (or --offline) pause the whole app: every address of the page shows a notice that the
#               service is offline (in English and French, with HTTP 503), the bucket stops serving
#               the circuits' files (its CORS rules removed, its r2.dev address turned off), and
#               HRDF_OFFLINE_CMD runs if set, e.g. to stop HRDF's service on its machine
#     --message TEXT   a line of your own on the notice, e.g. "Moving to the new contract."
#     --back TEXT      when it should be back, shown as written, e.g. "27 November, 18:00 UTC"
#   --restart   (or --online) restart it all: HRDF's service starts (HRDF_ONLINE_CMD; if the app
#               wasn't paused, HRDF_OFFLINE_CMD runs first, so the service really restarts), the
#               bucket serves the files again, and the page last published is published again as
#               it was, without a new build
#
# Running it again publishes the page again; files already in the bucket aren't uploaded again. It
# also brings the app back online if it was offline. Each publish keeps a copy of the page in
# ~/.telesphoros/cloudflare/<project>/, which --restart publishes again. Blockfrost isn't used
# here: the page never holds the Blockfrost key.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib/env.sh
. "$ROOT/scripts/lib/env.sh"

WRANGLER_VERSION=4.168.0
ENV_FILE="$ROOT/ui/.env.production.local"
MANAGED="$ROOT/contract/src/managed/telesphoros"
DIST="$ROOT/ui/dist-prod"

mode=deploy message="" back=""
set_mode() {
  [ "$mode" = deploy ] || { echo "Choose one of --check, --status, --pause and --restart (see --help)" >&2; exit 64; }
  mode="$1"
}
while [ $# -gt 0 ]; do
  case "$1" in
    --check) set_mode check ;;
    --status) set_mode status ;;
    --pause|--offline) set_mode offline ;;
    --restart|--online) set_mode online ;;
    --message|--back)
      [ $# -ge 2 ] && [ -n "$2" ] || { echo "$1 needs a text (see --help)" >&2; exit 64; }
      if [ "$1" = --message ]; then message="$2"; else back="$2"; fi
      shift ;;
    -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 64 ;;
  esac
  shift
done
if [ -n "$message$back" ] && [ "$mode" != offline ]; then
  echo "--message and --back go with --pause" >&2
  exit 64
fi

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
fail() { printf '\n   error: %s\n' "$*" >&2; exit 1; }
wrangler() { npx --yes "wrangler@$WRANGLER_VERSION" "$@"; }
setting() { grep -E "^$1=" "$ENV_FILE" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
make_state_dir() { mkdir -p "$STATE" && chmod 700 "$HOME/.telesphoros" "$HOME/.telesphoros/cloudflare" "$STATE"; }
tmpdirs=()
trap 'rm -rf "${tmpdirs[@]}"' EXIT
tmpdir() { local d; d="$(mktemp -d)"; tmpdirs+=("$d"); echo "$d"; }
saved() { grep -E "^$1=" "$STATE/published.env" 2>/dev/null | tail -1 | cut -d= -f2- || true; }
set_setting() { # set_setting NAME VALUE: replace or add NAME=VALUE in the page's settings
  local tmp; tmp="$(mktemp)"
  grep -vE "^$1=" "$ENV_FILE" >"$tmp" || true
  echo "$1=$2" >>"$tmp"
  mv "$tmp" "$ENV_FILE"
}

# --- 1. Settings --------------------------------------------------------------------------------
step "Checking the settings"
load_preprod_env "$ROOT"

for tool in node npm curl; do command -v "$tool" >/dev/null || fail "$tool is not installed"; done
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || fail "Node.js 22.12 or later is needed"

project="${CF_PAGES_PROJECT:-telesphoros-preprod}"
bucket="${CF_R2_BUCKET:-telesphoros-preprod-zk}"
[[ "$project" =~ ^[a-z0-9][a-z0-9-]{0,56}[a-z0-9]$ ]] || fail "CF_PAGES_PROJECT: lowercase letters, digits and dashes"
[[ "$bucket" =~ ^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$ ]] || fail "CF_R2_BUCKET: lowercase letters, digits and dashes"
page="https://$project.pages.dev"
# What was last published (for --online) and whether the app is offline: outside the repository.
STATE="$HOME/.telesphoros/cloudflare/$project"
OFFLINE_MARK="$STATE/offline"

if [ -n "${CF_ZK_DOMAIN:-}" ]; then
  [[ "$CF_ZK_DOMAIN" =~ ^[a-z0-9.-]+\.[a-z]{2,}$ ]] || fail "CF_ZK_DOMAIN must be a host name, like zk.example.org"
  [ -n "${CF_ZONE_ID:-}" ] || fail "CF_ZK_DOMAIN needs CF_ZONE_ID, the zone ID of its domain on Cloudflare"
fi

# --- --status: no login needed ----------------------------------------------------------------------
if [ "$mode" = status ]; then
  step "Status of $page"
  code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$page/" || true)"
  if [ -f "$OFFLINE_MARK" ]; then
    echo "   offline: $(head -1 "$OFFLINE_MARK")"
    sed -n '2,$p' "$OFFLINE_MARK" | sed 's/^/   /'
  else
    echo "   online (as far as this machine knows)"
  fi
  case "$code" in
    200) echo "   $page/ answers 200: the app's page" ;;
    503) echo "   $page/ answers 503: the offline notice" ;;
    000) echo "   $page/ doesn't answer" ;;
    *) echo "   $page/ answers $code" ;;
  esac
  if [ -f "$STATE/published.env" ]; then
    echo "   last published $(saved DATE): contract $(saved ADDRESS), commit $(saved COMMIT)"
    echo "   circuits' files at $(saved ZK_URL)"
  else
    echo "   nothing published from this machine yet"
  fi
  exit 0
fi

if [ "$mode" = deploy ] || [ "$mode" = check ]; then
[ -f "$ENV_FILE" ] || fail "No $ENV_FILE: deploy the contract first (npm run preprod:deploy)"
address="$(setting VITE_CONTRACT_ADDRESS)"
network="$(setting VITE_NETWORK_ID)"
[[ "$address" =~ ^[0-9a-f]{64}$ ]] || fail "No contract address in $ENV_FILE: deploy the contract first (npm run preprod:deploy)"
[ "$network" = preprod ] || fail "$ENV_FILE is for '$network', not preprod: deploy the contract with npm run preprod:deploy"
ok "contract $address"

hrdf="${HRDF_URL:-$(setting VITE_HRDF_SERVICE)}"
hrdf="${hrdf%/}"
[[ "$hrdf" =~ ^https:// ]] || fail "Set HRDF_URL to HRDF's service's HTTPS address (it goes into the page as VITE_HRDF_SERVICE)"
ok "HRDF's service at $hrdf"

[ -d "$MANAGED/keys" ] || fail "No proving keys: run npm run compile:zk (or npm run preprod:deploy)"
manifest_hash="$(node -e 'const c=require("node:crypto"),f=require("node:fs");process.stdout.write(c.createHash("sha256").update(f.readFileSync(process.argv[1])).digest("hex").slice(0,16))' "$MANAGED/compiler/contract-manifest.json")"
elif [ "$mode" = online ]; then
  [ -f "$STATE/published.env" ] && [ -f "$STATE/site/index.html" ] ||
    fail "No published page saved in $STATE: run npm run preprod:cloudflare to build and publish it"
  ok "last published $(saved DATE), contract $(saved ADDRESS)"
fi

step "Cloudflare login"
if ! who="$(wrangler whoami 2>&1)" || echo "$who" | grep -qi "not authenticated"; then
  echo "$who" | tail -5 >&2
  fail "Not logged in to Cloudflare: set CLOUDFLARE_API_TOKEN, or run npx wrangler@$WRANGLER_VERSION login"
fi
accounts="$(echo "$who" | grep -oE '\b[0-9a-f]{32}\b' | sort -u)"
if [ -z "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then
  # A login with one account needs no account ID; with several, say which.
  [ "$(echo "$accounts" | grep -c .)" = 1 ] ||
    fail "Set CLOUDFLARE_ACCOUNT_ID: this login has $(echo "$accounts" | grep -c .) accounts (npx wrangler@$WRANGLER_VERSION whoami lists them)"
  CLOUDFLARE_ACCOUNT_ID="$accounts"
elif [ -n "$accounts" ] && ! echo "$accounts" | grep -qx "$CLOUDFLARE_ACCOUNT_ID"; then
  fail "CLOUDFLARE_ACCOUNT_ID isn't one of this login's accounts (npx wrangler@$WRANGLER_VERSION whoami lists them)"
fi
export CLOUDFLARE_ACCOUNT_ID
ok "logged in, account $CLOUDFLARE_ACCOUNT_ID"

if ! r2="$(wrangler r2 bucket list 2>&1)"; then
  echo "$r2" | grep -q 10042 &&
    fail "R2 isn't turned on for this account: dash.cloudflare.com > R2, turn it on once (the free allowance covers this page), then run this again"
  echo "$r2" | grep -E "ERROR|code:" | head -3 >&2
  fail "This login can't use R2: an API token needs Account > Workers R2 Storage > Edit"
fi
ok "R2 is on"

if [ "$mode" = check ]; then
  step "Checks passed"
  echo "Run again without --check to publish the page."
  exit 0
fi

# --- Shared steps -----------------------------------------------------------------------------------
bucket_exists() { wrangler r2 bucket info "$bucket" >/dev/null 2>&1; }
project_exists() { wrangler pages project list 2>/dev/null | grep -qE "(^|[[:space:]│|])$project([[:space:]│|]|$)"; }

# Makes the bucket public (on CF_ZK_DOMAIN, or else its r2.dev address) and sets zk_host.
open_bucket() {
  if [ -n "${CF_ZK_DOMAIN:-}" ]; then
    if wrangler r2 bucket domain list "$bucket" 2>/dev/null | grep -q "$CF_ZK_DOMAIN"; then
      ok "served at https://$CF_ZK_DOMAIN"
    else
      wrangler r2 bucket domain add "$bucket" --domain "$CF_ZK_DOMAIN" --zone-id "$CF_ZONE_ID" --min-tls 1.2 --force
      ok "connected https://$CF_ZK_DOMAIN (its certificate can take a few minutes)"
    fi
    zk_host="https://$CF_ZK_DOMAIN"
  else
    wrangler r2 bucket dev-url enable "$bucket" --force >/dev/null
    zk_host="$(wrangler r2 bucket dev-url get "$bucket" 2>&1 | grep -oE 'https://pub-[a-z0-9]+\.r2\.dev' | head -1)"
    [ -n "$zk_host" ] || fail "Couldn't read the bucket's r2.dev address: wrangler r2 bucket dev-url get $bucket"
    ok "served at $zk_host (r2.dev: rate-limited, for development; set CF_ZK_DOMAIN for real use)"
  fi
}

# Allows only the given origins to read the bucket from a page (CORS).
allow_origins() {
  local cors; cors="$(tmpdir)/cors.json"
  node -e '
    const origins = process.argv.slice(1);
    process.stdout.write(JSON.stringify({ rules: [{ allowed: { origins, methods: ["GET", "HEAD"] }, maxAgeSeconds: 7200 }] }, null, 2));
  ' "$@" >"$cors"
  wrangler r2 bucket cors set "$bucket" --file "$cors" --force >/dev/null
  ok "allowed: $*"
}

# Runs HRDF_ONLINE_CMD or HRDF_OFFLINE_CMD from the settings, if set.
hrdf_command() { # hrdf_command online|offline
  local name="HRDF_${1^^}_CMD"
  local cmd="${!name:-}"
  if [ -z "$cmd" ]; then
    echo "   $name isn't set: $( [ "$1" = offline ] && echo stop || echo start ) HRDF's service on its machine yourself (doc/HOSTING.md)"
    return 0
  fi
  echo "   running $name"
  bash -c "$cmd" || return 1
  ok "HRDF's service: $1"
}

wait_for_page() { # wait_for_page STATUS: until the page's address answers with it
  local code=""
  for _ in $(seq 1 24); do
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$page/" || true)"
    [ "$code" = "$1" ] && return 0
    sleep 5
  done
  echo "   warning: $page/ answers $code, not $1, after two minutes: check it again in a moment" >&2
  return 1
}

mark_online() {
  if [ -f "$OFFLINE_MARK" ]; then
    hrdf_command online || fail "HRDF_ONLINE_CMD failed: start HRDF's service yourself"
    rm -f "$OFFLINE_MARK"
  fi
}

# --- --offline -----------------------------------------------------------------------------------
if [ "$mode" = offline ]; then
  project_exists || fail "No Pages project $project: nothing is published"

  step "Showing the offline notice at $page"
  notice="$(tmpdir)"
  node "$ROOT/scripts/offline-page.mjs" "$notice" ${message:+--message "$message"} ${back:+--back "$back"}
  wrangler pages deploy "$notice" --project-name "$project" --branch main \
    --commit-message "Offline" --commit-dirty=true
  make_state_dir
  { echo "since $(date -u '+%Y-%m-%d %H:%M UTC')"
    [ -n "$back" ] && echo "expected back: $back"
    [ -n "$message" ] && echo "message: $message"
  } >"$OFFLINE_MARK"
  wait_for_page 503 && ok "every address of the page shows the notice (HTTP 503)"

  step "Closing the circuits' files"
  if bucket_exists; then
    wrangler r2 bucket cors delete "$bucket" --force >/dev/null 2>&1 || true
    ok "no page may read them any more (CORS rules removed)"
    if [ -z "${CF_ZK_DOMAIN:-}" ]; then
      wrangler r2 bucket dev-url disable "$bucket" --force >/dev/null
      ok "the bucket's r2.dev address is off"
    else
      echo "   https://$CF_ZK_DOMAIN still answers direct downloads (the files are public build outputs, not secrets)"
    fi
  else
    ok "no bucket $bucket"
  fi

  step "HRDF's service"
  hrdf_command offline || fail "HRDF_OFFLINE_CMD failed: the page and the bucket are offline, but stop HRDF's service yourself"

  step "The app is offline"
  cat <<EOT
Page:     $page shows the offline notice
Restart:  npm run preprod:restart   (publishes the last page again, no build)
Status:   npm run preprod:status
EOT
  exit 0
fi

# --- --online ----------------------------------------------------------------------------------------
if [ "$mode" = online ]; then
  step "Opening the circuits' files (bucket $bucket)"
  bucket_exists || fail "No bucket $bucket: run npm run preprod:cloudflare to publish everything again"
  open_bucket
  zk_url="$(saved ZK_URL)"
  [ "${zk_url%/*}" = "$zk_host" ] ||
    fail "The saved page fetches its files from ${zk_url%/*}, but the bucket is now at $zk_host: run npm run preprod:cloudflare to build and publish the page again"

  step "HRDF's service"
  if [ ! -f "$OFFLINE_MARK" ] && [ -n "${HRDF_OFFLINE_CMD:-}" ] && [ -n "${HRDF_ONLINE_CMD:-}" ]; then
    # Running, not paused: a real restart, stop then start.
    hrdf_command offline || fail "HRDF_OFFLINE_CMD failed: HRDF's service wasn't restarted"
  fi
  hrdf_command online || fail "HRDF_ONLINE_CMD failed: the page stays offline; start HRDF's service, then run npm run preprod:restart again"

  step "Allowing the page to read the circuits' files (CORS)"
  IFS=, read -r -a origins <<<"$(saved ORIGINS)"
  allow_origins "${origins[@]}"

  step "Publishing the page last published again"
  wrangler pages deploy "$STATE/site" --project-name "$project" --branch main \
    --commit-hash "$(saved COMMIT)" --commit-message "Back online: Preprod page for contract $(saved ADDRESS)" --commit-dirty=true
  rm -f "$OFFLINE_MARK"
  wait_for_page 200 && ok "$page serves the app again"

  step "The app is online"
  cat <<EOT
Page:             $page
Circuits' files:  $zk_url
Contract:         $(saved ADDRESS)
EOT
  exit 0
fi

# --- 2. The bucket and its public address --------------------------------------------------------
step "R2 bucket $bucket"
if bucket_exists; then
  ok "exists"
else
  wrangler r2 bucket create "$bucket"
  ok "created"
fi
open_bucket
zk_url="$zk_host/$manifest_hash"

# --- 3. The Pages project -------------------------------------------------------------------------
step "Pages project $project"
if project_exists; then
  ok "exists"
else
  # --force: since wrangler 4.16x this command hands over to Workers and runs app detection, which
  # refuses to run at the root of an npm workspace; --force creates a plain Pages project, as before.
  wrangler pages project create "$project" --production-branch main --force
  ok "created"
fi
origins=("$page")
[ -n "${CF_PAGE_DOMAIN:-}" ] && origins+=("https://${CF_PAGE_DOMAIN#https://}")

# --- 4. Build the page --------------------------------------------------------------------------
step "Building the page"
set_setting VITE_HRDF_SERVICE "$hrdf"
set_setting VITE_ZK_URL "$zk_url"
grep -qE '^VITE_PROVERS=' "$ENV_FILE" || set_setting VITE_PROVERS "device,service"
grep -qE '^VITE_PAYERS=' "$ENV_FILE" || set_setting VITE_PAYERS "hrdf,researcher,own"
npm run build:prod -w ui
[ -f "$DIST/index.html" ] && [ -d "$DIST/zk/keys" ] || fail "The build left no page in $DIST"
ok "built, with its circuits' files at $zk_url"

# --- 5. Upload the circuits' files ----------------------------------------------------------------
step "Uploading the circuits' files ($(du -sh "$DIST/zk" | cut -f1))"
uploaded=0 kept=0
while IFS= read -r -d '' file; do
  rel="${file#"$DIST/zk/"}"
  size="$(wc -c <"$file" | tr -d ' ')"
  remote="$(curl -sfI --max-time 20 "$zk_url/$rel" 2>/dev/null | tr -d '\r' | awk 'tolower($1)=="content-length:"{print $2}' || true)"
  if [ "$remote" = "$size" ]; then kept=$((kept + 1)); continue; fi
  type=application/octet-stream
  [[ "$rel" == *.json ]] && type=application/json
  echo "   $rel"
  wrangler r2 object put "$bucket/$manifest_hash/$rel" --file "$file" --remote \
    --content-type "$type" --cache-control "public, max-age=31536000, immutable" >/dev/null
  uploaded=$((uploaded + 1))
done < <(find "$DIST/zk" -type f -print0 | sort -z)
ok "$uploaded uploaded, $kept already there"

step "Allowing the page to read them (CORS)"
allow_origins "${origins[@]}"

# --- 6. Deploy the page -----------------------------------------------------------------------
step "Deploying the page to Pages"
site="$(tmpdir)"
cp -R "$DIST/." "$site/"
rm -rf "$site/zk"
big="$(find "$site" -type f -size +25M)"
[ -z "$big" ] || fail "Pages refuses files over 25 MiB: $big"

# Security and cache headers (scripts/page-headers.mjs): only the page's own scripts may run.
node "$ROOT/scripts/page-headers.mjs" "$site"

if [ -f "$OFFLINE_MARK" ]; then
  step "The app was offline: bringing HRDF's service back first"
  hrdf_command online || fail "HRDF_ONLINE_CMD failed: the app stays offline; start HRDF's service, then run this again"
fi

commit="$(git -C "$ROOT" rev-parse --short HEAD 2>/dev/null || echo unknown)"
wrangler pages deploy "$site" --project-name "$project" --branch main \
  --commit-hash "$commit" --commit-message "Preprod page for contract $address" --commit-dirty=true
rm -f "$OFFLINE_MARK"
ok "deployed"

# A copy of what was published, for --online: the page (no secrets in it) and where it reads.
make_state_dir
rm -rf "$STATE/site.new" && cp -R "$site" "$STATE/site.new" && rm -rf "$STATE/site" && mv "$STATE/site.new" "$STATE/site"
cat >"$STATE/published.env" <<EOT
DATE=$(date -u '+%Y-%m-%d %H:%M UTC')
ADDRESS=$address
COMMIT=$commit
ZK_URL=$zk_url
ORIGINS=$(IFS=,; echo "${origins[*]}")
HRDF=$hrdf
EOT
ok "kept a copy in $STATE for npm run preprod:restart"

# --- 7. Check ---------------------------------------------------------------------------------
step "Checking the published page"
wait_for_page 200 || true
curl -fsS --max-time 20 "$page/" | grep -q '<div id="root"\|<script' || fail "$page doesn't serve the page yet: try it in a minute"
ok "$page serves the page"
headers="$(curl -sSI --max-time 20 "$page/")"
echo "$headers" | grep -qi '^content-security-policy:' && ok "security headers are on" || echo "   warning: no Content-Security-Policy header on $page/"
cors_check="$(curl -sSI --max-time 30 -H "Origin: $page" "$zk_url/compiler/contract-manifest.json" | tr -d '\r')"
echo "$cors_check" | grep -qi "^access-control-allow-origin: $page" ||
  echo "   warning: the bucket doesn't answer the page's origin by CORS yet (it can take 30 seconds, or the domain's certificate a few minutes): curl -I -H 'Origin: $page' $zk_url/compiler/contract-manifest.json"
echo "$cors_check" | grep -q " 200" && ok "the circuits' files answer at $zk_url"

step "Published on Cloudflare"
cat <<EOT
Page:                  $page
Circuits' files:       $zk_url
Contract:              $address
HRDF's service:        $hrdf

Next:
  1. HRDF's service must allow the page: start it with
       HRDF_ORIGINS=$(IFS=,; echo "${origins[*]}")
  2. Open $page/#/ : it shows "Preprod" and the contract's address.
  3. Set up each party (doc/PREPROD_DEPLOY.md, step 6).

To pause the app later: npm run preprod:pause [-- --message TEXT --back TEXT]; to restart it: npm run preprod:restart
EOT
