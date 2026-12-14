#!/usr/bin/env bash
# Run as root on HRDF's VM by scripts/hrdf-gcloud.sh, with what it sent in /tmp: app.tar.gz,
# hrdf.env, hrdf-phrase.txt, Caddyfile and, if saved, wallet-state-preprod-<id>.json. Safe to run again.
set -euo pipefail

NODE_VERSION=22.22.2
PROOF_SERVER_IMAGE=midnightntwrk/proof-server:9.0.2
APP=/opt/telesphoros
STATE=/var/lib/telesphoros-hrdf
say() { printf '   %s\n' "$*"; }

# 1 GB of memory: swap lets npm install and a wallet catching up get through their peaks.
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile
  chmod 600 /swapfile
  mkswap /swapfile >/dev/null
  swapon /swapfile
  grep -q /swapfile /etc/fstab || echo '/swapfile none swap sw 0 0' >>/etc/fstab
  say "2 GB of swap on"
fi

export DEBIAN_FRONTEND=noninteractive
if ! command -v docker >/dev/null || ! command -v caddy >/dev/null; then
  apt-get update -qq
  apt-get install -y -qq docker.io caddy curl ca-certificates xz-utils >/dev/null
  say "Docker and Caddy installed"
fi

# Node.js from nodejs.org, checked against its published checksums.
if [ "$(/usr/local/bin/node --version 2>/dev/null)" != "v$NODE_VERSION" ]; then
  tmp="$(mktemp -d)"
  name="node-v$NODE_VERSION-linux-x64.tar.xz"
  curl -fsSL -o "$tmp/$name" "https://nodejs.org/dist/v$NODE_VERSION/$name"
  curl -fsSL -o "$tmp/SHASUMS256.txt" "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt"
  (cd "$tmp" && grep " $name\$" SHASUMS256.txt | sha256sum -c --quiet)
  tar -xJf "$tmp/$name" -C /usr/local --strip-components=1
  rm -rf "$tmp"
  say "Node.js $NODE_VERSION installed"
fi

id hrdf >/dev/null 2>&1 || useradd --system --home "$STATE" --shell /usr/sbin/nologin hrdf
install -d -m 700 -o hrdf -g hrdf "$STATE"
install -d -m 750 -o root -g hrdf /etc/telesphoros
install -m 640 -o root -g hrdf /tmp/hrdf.env /etc/telesphoros/hrdf.env
install -m 640 -o root -g hrdf /tmp/hrdf-phrase.txt /etc/telesphoros/hrdf-phrase.txt
rm -f /tmp/hrdf.env /tmp/hrdf-phrase.txt
# HRDF's wallet state saved on the sending machine, under the name the backend gives it (a hash
# of the seed). A newer state already on the VM is kept.
for f in /tmp/wallet-state-preprod-*.json; do
  [ -s "$f" ] || continue
  dest="$STATE/$(basename "$f")"
  if [ ! -s "$dest" ] || [ "$f" -nt "$dest" ]; then
    install -m 600 -o hrdf -g hrdf "$f" "$dest"
    say "HRDF's wallet state installed"
  fi
  rm -f "$f"
done

# The code: only the backend and what its install needs.
systemctl stop telesphoros-hrdf 2>/dev/null || true
rm -rf "$APP.new"
mkdir -p "$APP.new"
tar -xzf /tmp/app.tar.gz -C "$APP.new"
rm -f /tmp/app.tar.gz
if [ -d "$APP/node_modules" ] && cmp -s "$APP/package-lock.json" "$APP.new/package-lock.json"; then
  mv "$APP/node_modules" "$APP.new/node_modules"
fi
rm -rf "$APP"
mv "$APP.new" "$APP"
if [ ! -d "$APP/node_modules" ]; then
  (cd "$APP" && npm ci --workspace backend --no-audit --no-fund --loglevel=error)
  say "dependencies installed"
fi
chown -R root:root "$APP"

# The proof server's parameters, fetched on the host (the container can fail to reach them).
(cd "$APP/devnet" && bash fetch-params.sh >/dev/null)
install -d -m 755 /var/cache/midnight
rm -rf /var/cache/midnight/zk-params
cp -r "$APP/devnet/.zk-params" /var/cache/midnight/zk-params

cat >/etc/systemd/system/telesphoros-proof-server.service <<EOF
[Unit]
Description=Midnight proof server for HRDF's service
After=docker.service
Requires=docker.service

[Service]
ExecStartPre=-/usr/bin/docker rm -f telesphoros-proof-server
ExecStart=/usr/bin/docker run --rm --name telesphoros-proof-server -p 127.0.0.1:6300:6300 \\
  -v /var/cache/midnight/zk-params:/var/cache/midnight/zk-params:ro \\
  $PROOF_SERVER_IMAGE "midnight-proof-server -v"
ExecStop=/usr/bin/docker stop telesphoros-proof-server
Restart=always
RestartSec=5

[Install]
WantedBy=multi-user.target
EOF

cat >/etc/systemd/system/telesphoros-hrdf.service <<EOF
[Unit]
Description=Telesphoros: HRDF's service (pays patients' fees on Preprod)
After=network-online.target telesphoros-proof-server.service
Wants=network-online.target telesphoros-proof-server.service

[Service]
User=hrdf
Group=hrdf
WorkingDirectory=$APP/backend
EnvironmentFile=/etc/telesphoros/hrdf.env
ExecStart=/usr/local/bin/npx tsx src/hrdf/main.ts
Restart=always
RestartSec=10
# The wallet's sync is long on a first start.
TimeoutStartSec=0
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=$STATE
PrivateTmp=true

[Install]
WantedBy=multi-user.target
EOF

install -m 644 /tmp/Caddyfile /etc/caddy/Caddyfile
rm -f /tmp/Caddyfile

systemctl daemon-reload
systemctl enable --now docker >/dev/null 2>&1
systemctl enable telesphoros-proof-server telesphoros-hrdf >/dev/null 2>&1
systemctl restart telesphoros-proof-server
systemctl restart telesphoros-hrdf
systemctl enable caddy >/dev/null 2>&1
systemctl reload caddy 2>/dev/null || systemctl restart caddy
say "services started"
rm -f /tmp/setup.sh
