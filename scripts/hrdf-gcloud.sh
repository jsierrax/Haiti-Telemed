#!/usr/bin/env bash
# Runs HRDF's service for the Preprod page on a Google Cloud e2-micro VM (always free, in us-east1,
# us-west1 or us-central1): the VM, its fixed address and firewall, Node.js, a proof server (for the
# DUST spend in every fee HRDF pays), the service under systemd, and Caddy for HTTPS.
#
#   npm run preprod:hrdf -- [--check | --status | --logs]
#
# Settings come from ~/.telesphoros/preprod.env (see scripts/preprod.env.example) or the
# environment:
#   GCP_PROJECT              the Google Cloud project (billing must be on, even for the free VM)
#   GCP_ZONE                 default us-east1-b (South Carolina, the free region nearest Haiti)
#   HRDF_VM                  the VM's name, default telesphoros-hrdf
#   HRDF_WALLET_PHRASE_FILE  HRDF's funded wallet (npm run wallet:new -w backend -- --name hrdf)
#   HRDF_URL                 https://<the service's host>, e.g. https://telesphoros-hrdf.nocturnally.dev
#   BLOCKFROST_PROJECT_ID    copied to the VM, readable only by the service's user
#   HRDF_ORIGINS             default: the Pages address and CF_PAGE_DOMAIN
#   HRDF_DAILY_LIMIT         default 200
# The contract's address comes from ui/.env.production.local, written by preprod:deploy.
#
# The service's host needs a DNS record pointing at the VM's address (printed at the end), not
# proxied by Cloudflare, so Caddy can get its certificate.
#
# Only the backend's code is sent (git archive of HEAD), not the page. A wallet state saved on this
# machine is sent too, so the VM resumes HRDF's wallet sync instead of replaying Preprod's history
# with 1 GB of memory.
#
#   --check    check the settings and the Google Cloud login only: create or send nothing
#   --status   the VM, its address, the services' state and the service's /v1/status
#   --logs     the service's last log lines
#
# Running it again updates the code and settings on the same VM and restarts the service.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"
# shellcheck source=lib/env.sh
. scripts/lib/env.sh

bold() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
ok() { printf '   ok: %s\n' "$*"; }
fail() { printf '\n   error: %s\n' "$*" >&2; exit 1; }

mode=setup
case "${1:-}" in
  "") ;;
  --check) mode=check ;;
  --status) mode=status ;;
  --logs) mode=logs ;;
  *) fail "unknown option $1 (--check, --status or --logs)" ;;
esac

bold "Checking the settings"
load_preprod_env "$ROOT"
project="${GCP_PROJECT:-}"
zone="${GCP_ZONE:-us-east1-b}"
region="${zone%-*}"
vm="${HRDF_VM:-telesphoros-hrdf}"
[ -n "$project" ] || fail "Set GCP_PROJECT to the Google Cloud project"
case "$region" in
  us-east1|us-west1|us-central1) ;;
  *) fail "GCP_ZONE=$zone: the free e2-micro is only in us-east1, us-west1 and us-central1" ;;
esac
[[ "$vm" =~ ^[a-z][a-z0-9-]{0,61}[a-z0-9]$ ]] || fail "HRDF_VM: lowercase letters, digits and dashes"
command -v gcloud >/dev/null || fail "gcloud is missing: install the Google Cloud CLI (on NixOS: nix shell nixpkgs#google-cloud-sdk)"
gc() { gcloud --project "$project" --quiet "$@"; }
remote() { gc compute ssh "$vm" --zone "$zone" --command "$1"; }

if [ "$mode" = status ] || [ "$mode" = logs ]; then
  if [ "$mode" = logs ]; then
    remote "sudo journalctl -u telesphoros-hrdf -n 60 --no-pager | sed -E 's/(project_id=)[A-Za-z0-9]+/\\1…/g'"
    exit 0
  fi
  gc compute instances describe "$vm" --zone "$zone" \
    --format="value(status,networkInterfaces[0].accessConfigs[0].natIP)" || fail "No VM $vm in $zone"
  remote "systemctl is-active telesphoros-proof-server telesphoros-hrdf caddy; curl -s --max-time 5 http://127.0.0.1:8790/v1/status; echo"
  [ -n "${HRDF_URL:-}" ] && curl -s --max-time 10 "$HRDF_URL/v1/status" && echo
  exit 0
fi

phrase_file="${HRDF_WALLET_PHRASE_FILE:-}"
phrase_file="${phrase_file/#\~/$HOME}"
[ -n "$phrase_file" ] || fail "Set HRDF_WALLET_PHRASE_FILE to HRDF's wallet phrase file"
[ -s "$phrase_file" ] || fail "HRDF_WALLET_PHRASE_FILE: no file at $phrase_file"
[ "$(realpath "$phrase_file")" != "$(realpath "${WALLET_PHRASE_FILE:-/nonexistent}" 2>/dev/null)" ] ||
  fail "HRDF_WALLET_PHRASE_FILE is the deployer's wallet: HRDF needs its own"
[ -n "${BLOCKFROST_PROJECT_ID:-}" ] || fail "Set BLOCKFROST_PROJECT_ID"
[[ "${HRDF_URL:-}" =~ ^https://([a-z0-9.-]+)/?$ ]] || fail "Set HRDF_URL to https://<the service's host>"
domain="${BASH_REMATCH[1]}"
contract="$(sed -nE 's/^VITE_CONTRACT_ADDRESS=([0-9a-f]{64}).*/\1/p' ui/.env.production.local 2>/dev/null | tail -1)"
[ -n "$contract" ] || fail "No contract address in ui/.env.production.local: run npm run preprod:deploy first"
origins="${HRDF_ORIGINS:-https://${CF_PAGES_PROJECT:-telesphoros-preprod}.pages.dev${CF_PAGE_DOMAIN:+,https://$CF_PAGE_DOMAIN}}"
limit="${HRDF_DAILY_LIMIT:-200}"
[[ "$limit" =~ ^[0-9]+$ ]] || fail "HRDF_DAILY_LIMIT: a number"
ok "VM $vm in $zone, project $project"
ok "service at $HRDF_URL for contract $contract"
ok "page origins: $origins"

account="$(gcloud auth list --filter=status:ACTIVE --format='value(account)' 2>/dev/null | head -1)"
[ -n "$account" ] || fail "Not logged in to Google Cloud: run gcloud auth login"
gc projects describe "$project" --format='value(projectId)' >/dev/null ||
  fail "Can't open project $project with this login"
ok "logged in to Google Cloud"
[ "$mode" = check ] && exit 0

bold "The VM"
gc services enable compute.googleapis.com >/dev/null
if ! gc compute addresses describe "$vm" --region "$region" >/dev/null 2>&1; then
  gc compute addresses create "$vm" --region "$region" >/dev/null
  ok "fixed address reserved"
fi
ip="$(gc compute addresses describe "$vm" --region "$region" --format='value(address)')"
if ! gc compute firewall-rules describe "$vm-https" >/dev/null 2>&1; then
  gc compute firewall-rules create "$vm-https" --network default --direction INGRESS \
    --allow tcp:80,tcp:443 --target-tags "$vm" --source-ranges 0.0.0.0/0 >/dev/null
  ok "firewall opened for HTTP and HTTPS (HTTP only for the certificate and the redirect)"
fi
if ! gc compute instances describe "$vm" --zone "$zone" >/dev/null 2>&1; then
  # e2-micro and a 30 GB standard disk are what the free tier covers (a balanced disk isn't free).
  gc compute instances create "$vm" --zone "$zone" --machine-type e2-micro \
    --image-family debian-12 --image-project debian-cloud \
    --boot-disk-type pd-standard --boot-disk-size 30GB \
    --address "$ip" --tags "$vm" >/dev/null
  ok "VM created"
  for _ in $(seq 1 30); do remote true >/dev/null 2>&1 && break; sleep 5; done
fi
ok "VM $vm at $ip"

bold "Sending the code and settings"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
chmod 700 "$work"
git archive --format=tar.gz -o "$work/app.tar.gz" HEAD \
  package.json package-lock.json backend contract/package.json ui/package.json devnet/fetch-params.sh
umask 077
{
  echo "MIDNIGHT_NETWORK=preprod"
  echo "BLOCKFROST_PROJECT_ID=$BLOCKFROST_PROJECT_ID"
  echo "WALLET_PHRASE_FILE=/etc/telesphoros/hrdf-phrase.txt"
  echo "WALLET_STATE_DIR=/var/lib/telesphoros-hrdf"
  echo "CONTRACT_ADDRESS=$contract"
  echo "HRDF_ORIGINS=$origins"
  echo "HRDF_DAILY_LIMIT=$limit"
  echo "HRDF_LIMIT_FILE=/var/lib/telesphoros-hrdf/limit.json"
  echo "MIDNIGHT_PROOF_SERVER_URL=http://127.0.0.1:6300"
  echo "NODE_OPTIONS=--max-old-space-size=768"
} >"$work/hrdf.env"
cp "$phrase_file" "$work/hrdf-phrase.txt"
state="$(cd backend && WALLET_PHRASE_FILE="$phrase_file" MIDNIGHT_NETWORK=preprod npx tsx -e '
  import("./src/midnight/network.js").then(async ({ walletSeed }) => {
    const { walletStateFile } = await import("./src/midnight/wallet-state.js");
    console.log(walletStateFile(walletSeed(), "preprod"));
  });' 2>/dev/null | tail -1)"
if [ -s "$state" ]; then
  cp "$state" "$work/$(basename "$state")"
  ok "sending HRDF's saved wallet state (saved $(date -r "$state" '+%Y-%m-%d %H:%M'))"
else
  echo "   no saved wallet state for HRDF here: the VM syncs from the start (an hour or more)"
fi
cat >"$work/Caddyfile" <<EOF
$domain {
	reverse_proxy 127.0.0.1:8790
}
EOF
cp scripts/hrdf-vm-setup.sh "$work/setup.sh"
gc compute scp --zone "$zone" "$work"/* "$vm:/tmp/" >/dev/null
ok "sent"

bold "Installing on the VM"
remote "sudo bash /tmp/setup.sh"

bold "Checking"
for _ in $(seq 1 12); do
  remote "systemctl is-active --quiet telesphoros-hrdf" && break
  sleep 5
done
remote "systemctl is-active telesphoros-proof-server telesphoros-hrdf caddy" || true
resolved="$(getent hosts "$domain" | awk '{print $1}' | head -1)"
if [ "$resolved" = "$ip" ]; then
  if curl -fsS --max-time 15 "$HRDF_URL/v1/status" >/dev/null 2>&1; then
    ok "$HRDF_URL/v1/status answers"
  else
    echo "   $HRDF_URL doesn't answer yet: the wallet may still be syncing (npm run preprod:hrdf -- --logs)"
  fi
else
  echo "   $domain doesn't point at $ip yet"
fi

bold "HRDF's service"
cat <<EOF
VM:        $vm ($zone, project $project) at $ip
Service:   $HRDF_URL, for contract $contract
Origins:   $origins

Next:
  1. DNS: an A record $domain -> $ip, DNS only (grey cloud), so Caddy gets its certificate.
  2. Follow the wallet's sync: npm run preprod:hrdf -- --logs
  3. To let preprod:pause and preprod:restart stop and start it, in preprod.env:
       HRDF_OFFLINE_CMD=gcloud --project $project compute ssh $vm --zone $zone --command 'sudo systemctl stop telesphoros-hrdf'
       HRDF_ONLINE_CMD=gcloud --project $project compute ssh $vm --zone $zone --command 'sudo systemctl start telesphoros-hrdf'
EOF
