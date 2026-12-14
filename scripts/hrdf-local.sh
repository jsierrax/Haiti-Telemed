#!/usr/bin/env bash
# Runs HRDF's service for the Preprod page on this machine, published at HRDF_URL through a
# Cloudflare Tunnel: no open port, no server to rent, and Cloudflare provides the HTTPS. Three
# systemd user services, restarted if they stop:
#   telesphoros-hrdf-proof    the proof server (Docker), for the DUST spend in each fee and for
#                             patients who leave proving to HRDF
#   telesphoros-hrdf          HRDF's service (npm run hrdf)
#   telesphoros-hrdf-tunnel   cloudflared, from HRDF_URL's host to the service
# The service is only reachable while this machine is on and online.
#
#   npm run preprod:hrdf-local -- [--check | --status | --logs | --stop | --start]
#
# Once, before the first run: cloudflared tunnel login (pick the zone of HRDF_URL's host). On
# NixOS, cloudflared comes from nixpkgs (the script builds it if it's missing).
#
# Settings come from ~/.telesphoros/preprod.env (see scripts/preprod.env.example) or the
# environment: HRDF_URL, HRDF_WALLET_PHRASE_FILE (HRDF's own funded wallet), BLOCKFROST_PROJECT_ID,
# and optionally HRDF_ORIGINS (default: the Pages address and CF_PAGE_DOMAIN), HRDF_DAILY_LIMIT
# (default 200) and HRDF_TUNNEL (the tunnel's name, default telesphoros-hrdf). The contract's
# address comes from ui/.env.production.local, written by preprod:deploy.
#
# The service's settings, with the Blockfrost key, are written to ~/.telesphoros/hrdf.env,
# readable only by you. Its access log is off; its own log is in the user journal.
#
#   --check    check the settings and the Cloudflare tunnel login only: create or start nothing
#   --status   the services' state and the service's /v1/status, here and at HRDF_URL
#   --logs     the service's last log lines
#   --stop     stop the three services (HRDF pays nothing, signs nothing)
#   --start    start them again
#
# For preprod:pause and preprod:restart, in preprod.env:
#   HRDF_OFFLINE_CMD=npm run preprod:hrdf-local -- --stop
#   HRDF_ONLINE_CMD=npm run preprod:hrdf-local -- --start
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=lib/env.sh
. scripts/lib/env.sh

bold() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
fail() { printf '\n   error: %s\n' "$*" >&2; exit 1; }

UNITS=(telesphoros-hrdf-proof telesphoros-hrdf telesphoros-hrdf-tunnel)
PROOF_SERVER_IMAGE=midnightntwrk/proof-server:9.0.2
PROOF_PORT=6310
PORT=8790
STATE_DIR="$HOME/.telesphoros"
UNIT_DIR="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"

mode=setup
case "${1:-}" in
  "") ;;
  --check) mode=check ;;
  --status) mode=status ;;
  --logs) mode=logs ;;
  --stop) mode=stop ;;
  --start) mode=start ;;
  *) fail "unknown option $1 (--check, --status, --logs, --stop or --start)" ;;
esac

case "$mode" in
  stop) systemctl --user stop "${UNITS[@]}"; ok "HRDF's service stopped"; exit 0 ;;
  start) systemctl --user start "${UNITS[@]}"; ok "HRDF's service started"; exit 0 ;;
  logs)
    journalctl --user -u telesphoros-hrdf -n 60 --no-pager -o cat |
      sed -E 's/(project_id=)[A-Za-z0-9]+/\1…/g'
    exit 0 ;;
esac

load_preprod_env "$ROOT" >/dev/null
[[ "${HRDF_URL:-}" =~ ^https://([a-z0-9.-]+)/?$ ]] || fail "Set HRDF_URL to https://<the service's host>"
domain="${BASH_REMATCH[1]}"

if [ "$mode" = status ]; then
  systemctl --user is-active "${UNITS[@]}" | paste -d' ' <(printf '%s\n' "${UNITS[@]}") - || true
  printf 'here:     '; curl -s --max-time 5 "http://127.0.0.1:$PORT/v1/status" || printf 'no answer'; echo
  printf 'public:   '; curl -s --max-time 10 "$HRDF_URL/v1/status" || printf 'no answer'; echo
  exit 0
fi

bold "Checking the settings"
phrase_file="${HRDF_WALLET_PHRASE_FILE:-}"
phrase_file="${phrase_file/#\~/$HOME}"
[ -n "$phrase_file" ] || fail "Set HRDF_WALLET_PHRASE_FILE to HRDF's wallet phrase file"
[ -s "$phrase_file" ] || fail "HRDF_WALLET_PHRASE_FILE: no file at $phrase_file"
[ "$(realpath "$phrase_file")" != "$(realpath "${WALLET_PHRASE_FILE:-/nonexistent}" 2>/dev/null)" ] ||
  fail "HRDF_WALLET_PHRASE_FILE is the deployer's wallet: HRDF needs its own"
[ -n "${BLOCKFROST_PROJECT_ID:-}" ] || fail "Set BLOCKFROST_PROJECT_ID"
contract="$(sed -nE 's/^VITE_CONTRACT_ADDRESS=([0-9a-f]{64}).*/\1/p' ui/.env.production.local 2>/dev/null | tail -1)"
[ -n "$contract" ] || fail "No contract address in ui/.env.production.local: run npm run preprod:deploy first"
origins="${HRDF_ORIGINS:-https://${CF_PAGES_PROJECT:-telesphoros-preprod}.pages.dev${CF_PAGE_DOMAIN:+,https://$CF_PAGE_DOMAIN}}"
limit="${HRDF_DAILY_LIMIT:-200}"
[[ "$limit" =~ ^[0-9]+$ ]] || fail "HRDF_DAILY_LIMIT: a number"
tunnel="${HRDF_TUNNEL:-telesphoros-hrdf}"
node="$(command -v node)" || fail "Node.js is missing"
docker="$(command -v docker)" || fail "Docker is missing"
[ -d backend/node_modules ] || [ -d node_modules/tsx ] || fail "Run npm install first"
ok "service at $HRDF_URL for contract $contract"
ok "page origins: $origins"

cloudflared="$(command -v cloudflared || true)"
[ -n "$cloudflared" ] || [ ! -x "$STATE_DIR/cloudflared/bin/cloudflared" ] ||
  cloudflared="$(readlink -f "$STATE_DIR/cloudflared")/bin/cloudflared"
if [ -z "$cloudflared" ]; then
  # A GC root under ~/.telesphoros keeps the store path, so the unit's path stays valid.
  command -v nix >/dev/null || fail "cloudflared is missing: install it (developers.cloudflare.com/cloudflare-one)"
  nix build nixpkgs#cloudflared --out-link "$STATE_DIR/cloudflared" >/dev/null
  cloudflared="$(readlink -f "$STATE_DIR/cloudflared")/bin/cloudflared"
fi
ok "cloudflared $("$cloudflared" --version 2>/dev/null | awk '{print $3}')"
[ -s "$HOME/.cloudflared/cert.pem" ] ||
  fail "Log in to Cloudflare for tunnels first: $cloudflared tunnel login (pick the zone of $domain)"
ok "logged in to Cloudflare for tunnels"
[ "$mode" = check ] && exit 0

bold "The tunnel"
id="$("$cloudflared" tunnel list --name "$tunnel" --output json 2>/dev/null |
  node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const t=JSON.parse(s||"null")??[];console.log(t[0]?.id??"")})')"
if [ -z "$id" ]; then
  "$cloudflared" tunnel create "$tunnel" >/dev/null
  id="$("$cloudflared" tunnel list --name "$tunnel" --output json |
    node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].id))')"
  ok "tunnel $tunnel created"
fi
creds="$HOME/.cloudflared/$id.json"
[ -s "$creds" ] || fail "The tunnel's credentials aren't in $creds: delete the tunnel ($cloudflared tunnel delete $tunnel) and run this again"
# Points the host at the tunnel (a proxied CNAME); --overwrite-dns replaces a record already there.
"$cloudflared" tunnel route dns --overwrite-dns "$tunnel" "$domain" >/dev/null 2>&1 ||
  fail "Couldn't point $domain at the tunnel: is the login for $domain's zone?"
ok "$domain -> tunnel $tunnel ($id)"
umask 077
cat >"$STATE_DIR/hrdf-tunnel.yml" <<EOF
tunnel: $id
credentials-file: $creds
ingress:
  - hostname: $domain
    service: http://127.0.0.1:$PORT
  - service: http_status:404
EOF

bold "The services"
{
  echo "MIDNIGHT_NETWORK=preprod"
  echo "BLOCKFROST_PROJECT_ID=$BLOCKFROST_PROJECT_ID"
  echo "WALLET_PHRASE_FILE=$phrase_file"
  echo "CONTRACT_ADDRESS=$contract"
  echo "HRDF_ORIGINS=$origins"
  echo "HRDF_PORT=$PORT"
  echo "HRDF_DAILY_LIMIT=$limit"
  echo "HRDF_LIMIT_FILE=$STATE_DIR/hrdf-limit-$contract.json"
  echo "MIDNIGHT_PROOF_SERVER_URL=http://127.0.0.1:$PROOF_PORT"
} >"$STATE_DIR/hrdf.env"
ok "settings in $STATE_DIR/hrdf.env (readable only by you)"

devnet/fetch-params.sh >/dev/null
mkdir -p "$UNIT_DIR"
umask 022
cat >"$UNIT_DIR/telesphoros-hrdf-proof.service" <<EOF
[Unit]
Description=Telesphoros: proof server for HRDF's service

[Service]
ExecStartPre=-$docker rm -f telesphoros-hrdf-proof
ExecStart=$docker run --rm --name telesphoros-hrdf-proof -p 127.0.0.1:$PROOF_PORT:6300 -v "$ROOT/devnet/.zk-params:/var/cache/midnight/zk-params:ro" $PROOF_SERVER_IMAGE "midnight-proof-server -v"
ExecStop=$docker stop telesphoros-hrdf-proof
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
cat >"$UNIT_DIR/telesphoros-hrdf.service" <<EOF
[Unit]
Description=Telesphoros: HRDF's service (pays patients' fees on Preprod)
After=telesphoros-hrdf-proof.service
Wants=telesphoros-hrdf-proof.service

[Service]
WorkingDirectory=$ROOT/backend
EnvironmentFile=$STATE_DIR/hrdf.env
Environment=PATH=$(dirname "$node"):/usr/bin:/bin
# Quoted: systemd splits unquoted arguments at spaces, and the repository's path may have some.
ExecStart="$node" "$ROOT/node_modules/tsx/dist/cli.mjs" src/hrdf/main.ts
Restart=always
RestartSec=10
TimeoutStopSec=60

[Install]
WantedBy=default.target
EOF
cat >"$UNIT_DIR/telesphoros-hrdf-tunnel.service" <<EOF
[Unit]
Description=Telesphoros: Cloudflare Tunnel to HRDF's service
After=telesphoros-hrdf.service network-online.target

[Service]
ExecStart="$cloudflared" tunnel --no-autoupdate --config "$STATE_DIR/hrdf-tunnel.yml" run
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
EOF
systemctl --user daemon-reload
systemctl --user enable "${UNITS[@]}" >/dev/null 2>&1
systemctl --user restart "${UNITS[@]}"
ok "services started"
if [ "$(loginctl show-user "$USER" -p Linger --value 2>/dev/null)" != yes ]; then
  echo "   note: they stop when you log out; to keep them running: loginctl enable-linger $USER"
fi

bold "Checking"
answered=""
for _ in $(seq 1 24); do
  curl -fsS --max-time 5 "http://127.0.0.1:$PORT/v1/status" >/dev/null 2>&1 && { answered=1; break; }
  sleep 5
done
if [ -n "$answered" ]; then
  ok "the service answers here"
  if curl -fsS --max-time 15 "$HRDF_URL/v1/status" >/dev/null 2>&1; then
    ok "$HRDF_URL/v1/status answers"
  else
    echo "   $HRDF_URL doesn't answer yet: DNS can take a minute (npm run preprod:hrdf-local -- --status)"
  fi
else
  echo "   not ready yet: the wallet is syncing or waiting for DUST (npm run preprod:hrdf-local -- --logs)"
fi

bold "HRDF's service"
cat <<EOF
Service:   $HRDF_URL, for contract $contract (through tunnel $tunnel)
Origins:   $origins
Log:       npm run preprod:hrdf-local -- --logs

For preprod:pause and preprod:restart, in preprod.env:
  HRDF_OFFLINE_CMD=npm run preprod:hrdf-local -- --stop
  HRDF_ONLINE_CMD=npm run preprod:hrdf-local -- --start
EOF
