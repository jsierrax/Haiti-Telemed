#!/usr/bin/env bash
# Deploys Telesphoros on Midnight Preprod, reached through Blockfrost (doc/PREPROD_DEPLOY.md in the
# planning repository, steps 2 and 4): checks everything it needs, starts a proof server if none
# is running, compiles the proving keys if they're missing, deploys the contract, and builds the
# production page for it.
#
#   npm run preprod:deploy -- [options]
#
# Settings come from ~/.telesphoros/preprod.env (copy scripts/preprod.env.example there; or
# TELESPHOROS_ENV=<file>), or from the environment, which wins: BLOCKFROST_PROJECT_ID,
# WALLET_PHRASE_FILE, and HRDF_URL (the same as --hrdf-url).
#
# Options:
#   --check             run the checks only: deploy nothing
#   --hrdf-url URL      HRDF's service (VITE_HRDF_SERVICE), e.g. https://hrdf.example.org.
#                       Without it, the page isn't built (it needs that address). Each run without
#                       --check deploys a new contract
#   --provers LIST      VITE_PROVERS (default device,service)
#   --payers LIST       VITE_PAYERS (default hrdf,researcher,own)
#   --keep-proof-server leave running a proof server this script started (default: stop it)
#
# The wallet comes from WALLET_PHRASE_FILE (see `npm run wallet:new -w backend`), WALLET_PHRASE or
# WALLET_SEED, and must hold tNIGHT from the Preprod faucet. The deployment's output is also
# logged to ~/.telesphoros/deploy-preprod-<time>.log. The administrator's secret is never printed
# or logged: the deploy writes it to its own file, readable only by you.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=scripts/lib/env.sh
. "$ROOT/scripts/lib/env.sh"

PROOF_SERVER_IMAGE=midnightntwrk/proof-server:9.0.2
PROOF_SERVER_NAME=telesphoros-preprod-proof-server
PROOF_SERVER_URL="${MIDNIGHT_PROOF_SERVER_URL:-http://127.0.0.1:6300}"
ENV_FILE="$ROOT/ui/.env.production.local"
KEYS_DIR="$ROOT/contract/src/managed/telesphoros/keys"
STATE_DIR="$HOME/.telesphoros"

check_only=0 keep_proof_server=0 hrdf_url="" provers="device,service" payers="hrdf,researcher,own"
while [ $# -gt 0 ]; do
  case "$1" in
    --check) check_only=1 ;;
    --keep-proof-server) keep_proof_server=1 ;;
    --hrdf-url) hrdf_url="${2:?--hrdf-url needs a URL}"; shift ;;
    --provers) provers="${2:?--provers needs a list}"; shift ;;
    --payers) payers="${2:?--payers needs a list}"; shift ;;
    -h|--help) awk 'NR > 1 && !/^#/ { exit } NR > 1 { sub(/^# ?/, ""); print }' "$0"; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)" >&2; exit 64 ;;
  esac
  shift
done

step() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
fail() { printf '\n   error: %s\n' "$*" >&2; exit 1; }

# --- 1. What's needed -------------------------------------------------------------------------
step "Checking the tools and settings"
load_preprod_env "$ROOT"
if [ -z "$hrdf_url" ]; then hrdf_url="${HRDF_URL:-}"; fi

for tool in node npm docker curl; do
  command -v "$tool" >/dev/null || fail "$tool is not installed"
done
node_major="$(node -p 'process.versions.node.split(".")[0]')"
[ "$node_major" -ge 22 ] || fail "Node.js 22 or later is needed (this is $(node -v))"
docker info >/dev/null 2>&1 || fail "Docker is not running, or you can't use it"
ok "node $(node -v), docker"

token="${BLOCKFROST_PROJECT_ID:-}"
token="${token//[[:space:]]/}"
[ -n "$token" ] || fail "Set BLOCKFROST_PROJECT_ID to your Blockfrost project ID for Midnight Preprod"
[[ "$token" == nightpreprod* ]] ||
  fail "BLOCKFROST_PROJECT_ID is not a Midnight Preprod project ID (those start with \"nightpreprod\")"

if [ -n "${WALLET_PHRASE_FILE:-}" ]; then
  wallet_file="${WALLET_PHRASE_FILE/#\~/$HOME}"
  [ -r "$wallet_file" ] || fail "WALLET_PHRASE_FILE: can't read $wallet_file"
  case "$wallet_file" in "$ROOT"/*) fail "The wallet's phrase file is inside the repository: move it out" ;; esac
  perms="$(stat -c '%a' "$wallet_file" 2>/dev/null || stat -f '%Lp' "$wallet_file")"
  [ "${perms: -2}" = "00" ] || fail "$wallet_file can be read by others (mode $perms): chmod 600 it"
  export WALLET_PHRASE_FILE="$wallet_file"
  ok "wallet phrase from $wallet_file"
elif [ -n "${WALLET_PHRASE:-}" ] || [ -n "${WALLET_SEED:-}" ]; then
  ok "wallet from WALLET_PHRASE or WALLET_SEED"
else
  fail "Set WALLET_PHRASE_FILE to a funded wallet (make one with: npm run wallet:new -w backend)"
fi

# The deploy stores the contract's maintenance key in an encrypted local store; without a password
# it would only fail after the wallet's sync and the DUST registration.
pw="${PRIVATE_STATE_PASSWORD:-}"
classes=0
for re in '[a-z]' '[A-Z]' '[0-9]' '[^a-zA-Z0-9]'; do [[ "$pw" =~ $re ]] && classes=$((classes + 1)); done
[ "${#pw}" -ge 16 ] && [ "$classes" -ge 3 ] ||
  fail "Set PRIVATE_STATE_PASSWORD: at least 16 characters with 3 of upper case, lower case, digit, symbol"
ok "private-state password set"
unset pw classes

if [ -n "$hrdf_url" ]; then
  [[ "$hrdf_url" =~ ^https:// || "$hrdf_url" =~ ^http://(127\.0\.0\.1|localhost)(:|/|$) ]] ||
    fail "--hrdf-url must be HTTPS (or HTTP on this computer)"
fi

# --- 2. Blockfrost ------------------------------------------------------------------------------
step "Reaching Preprod through Blockfrost"

indexer="https://midnight-preprod.blockfrost.io/api/v0?project_id=$token"
status="$(curl -sS -o /tmp/telesphoros-blockfrost.$$ -w '%{http_code}' --max-time 30 \
  -H 'content-type: application/json' --data '{"query":"{ __typename }"}' "$indexer" || echo 000)"
body="$(head -c 300 /tmp/telesphoros-blockfrost.$$ 2>/dev/null || true)"
rm -f /tmp/telesphoros-blockfrost.$$
case "$status" in
  200) ok "Blockfrost's Preprod indexer answers" ;;
  401|402|403) fail "Blockfrost refused the project ID (HTTP $status): $body" ;;
  429) fail "Blockfrost's rate limit is reached for this project (HTTP 429): try again later" ;;
  000) fail "Can't reach midnight-preprod.blockfrost.io: check the network" ;;
  *) fail "Blockfrost answered HTTP $status: $body" ;;
esac

# --- 3. Proof server ----------------------------------------------------------------------------
step "Proof server"

proof_server_up() { curl -fsS --max-time 5 "$PROOF_SERVER_URL/version" >/dev/null 2>&1; }
started_proof_server=0
stop_proof_server() {
  if [ "$started_proof_server" = 1 ] && [ "$keep_proof_server" = 0 ]; then
    docker stop "$PROOF_SERVER_NAME" >/dev/null 2>&1 && echo "Stopped the proof server this script started."
  fi
}
trap stop_proof_server EXIT

if proof_server_up; then
  version="$(curl -fsS --max-time 5 "$PROOF_SERVER_URL/version" || true)"
  [[ "$version" == 9.* ]] || fail "The proof server at $PROOF_SERVER_URL is version '$version'; Preprod needs 9.x ($PROOF_SERVER_IMAGE). Stop it first"
  ok "already running at $PROOF_SERVER_URL, version $version"
elif [ "$check_only" = 1 ]; then
  ok "none running; the deployment would start $PROOF_SERVER_IMAGE"
else
  [ "$PROOF_SERVER_URL" = "http://127.0.0.1:6300" ] ||
    fail "Nothing answers at MIDNIGHT_PROOF_SERVER_URL=$PROOF_SERVER_URL"
  devnet/fetch-params.sh
  docker rm -f "$PROOF_SERVER_NAME" >/dev/null 2>&1 || true
  docker run -d --rm --name "$PROOF_SERVER_NAME" -p 127.0.0.1:6300:6300 \
    -v "$ROOT/devnet/.zk-params:/var/cache/midnight/zk-params" \
    "$PROOF_SERVER_IMAGE" "midnight-proof-server -v" >/dev/null
  started_proof_server=1
  for _ in $(seq 1 60); do proof_server_up && break; sleep 2; done
  proof_server_up || { docker logs --tail 30 "$PROOF_SERVER_NAME" >&2 || true; fail "The proof server didn't start"; }
  ok "started $PROOF_SERVER_IMAGE at $PROOF_SERVER_URL"
fi

# --- 4. Proving keys ----------------------------------------------------------------------------
step "The contract's proving keys"

if [ -d "$KEYS_DIR" ] && [ -n "$(ls -A "$KEYS_DIR")" ]; then
  ok "found in contract/src/managed/telesphoros/keys"
elif [ "$check_only" = 1 ]; then
  ok "missing; the deployment would run npm run compile:zk (about 3.5 minutes)"
else
  npm run compile:zk
  ok "compiled"
fi

if [ "$check_only" = 1 ]; then
  step "Checks passed"
  echo "Run again without --check to deploy. The wallet's funds are checked when it has synced."
  exit 0
fi

# --- 5. Deploy ----------------------------------------------------------------------------------
step "Deploying the contract (a wallet's first sync on Preprod takes about an hour; it then resumes from ~/.telesphoros)"

mkdir -p "$STATE_DIR" && chmod 700 "$STATE_DIR"
log="$STATE_DIR/deploy-preprod-$(date -u +%Y-%m-%dT%H-%M-%SZ).log"
before="$( [ -f "$ENV_FILE" ] && grep -E '^VITE_CONTRACT_ADDRESS=' "$ENV_FILE" || true)"
set +e
MIDNIGHT_NETWORK=preprod BLOCKFROST_PROJECT_ID="$token" MIDNIGHT_PROOF_SERVER_URL="$PROOF_SERVER_URL" \
  npm run deploy -w backend 2>&1 | tee "$log"
deploy_status=${PIPESTATUS[0]}
set -e
chmod 600 "$log"
case "$deploy_status" in
  0) ;;
  2) fail "The wallet isn't funded yet: fund the address above, wait for the faucet's transfer, and run this again" ;;
  *) fail "The deployment failed (exit $deploy_status). Its output is in $log" ;;
esac

address="$(grep -E '^VITE_CONTRACT_ADDRESS=' "$ENV_FILE" | cut -d= -f2)"
[ -n "$address" ] && [ "VITE_CONTRACT_ADDRESS=$address" != "$before" ] ||
  fail "The deployment didn't write a new contract address to $ENV_FILE"
ok "contract $address"

# --- 6. The page --------------------------------------------------------------------------------
set_env() { # set_env NAME VALUE: replace or add NAME=VALUE in the page's settings
  local tmp; tmp="$(mktemp)"
  grep -vE "^$1=" "$ENV_FILE" >"$tmp" || true
  echo "$1=$2" >>"$tmp"
  mv "$tmp" "$ENV_FILE"
}
set_env VITE_PROVERS "$provers"
set_env VITE_PAYERS "$payers"

if [ -n "$hrdf_url" ]; then
  set_env VITE_HRDF_SERVICE "${hrdf_url%/}"
  step "Building the page"
  npm run build:prod -w ui
  ok "the page is in ui/dist-prod/"
  built=1
else
  built=0
fi

# --- Summary ------------------------------------------------------------------------------------
step "Deployed on Preprod"
cat <<EOF
Contract:              $address
Administrator secret:  $STATE_DIR/admin-preprod-$address.txt (keep a copy offline)
Page settings:         $ENV_FILE
Log:                   $log

Next:
  1. Start HRDF's service on its machine, with HRDF's own funded wallet:
       MIDNIGHT_NETWORK=preprod BLOCKFROST_PROJECT_ID=… WALLET_PHRASE_FILE=<HRDF's phrase file> \\
       CONTRACT_ADDRESS=$address HRDF_ORIGINS=https://<the page's address> \\
         npm run hrdf -w backend
EOF
if [ "$built" = 1 ]; then
  echo "  2. Publish ui/dist-prod/ on an HTTPS static host (doc/PREPROD_DEPLOY.md, step 5)."
else
  echo "  2. Once HRDF's service has its HTTPS address, add VITE_HRDF_SERVICE=<it> to $ENV_FILE"
  echo "     and build the page: npm run build:prod -w ui. (Running this script again deploys a new contract.)"
fi
echo "  3. The administrator imports the secret file into the page's #/admin (step 6)."
