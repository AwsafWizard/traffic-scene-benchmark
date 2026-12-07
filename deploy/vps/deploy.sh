#!/usr/bin/env bash
# Builds the app here and deploys it to the VPS: ./deploy/vps/deploy.sh <ssh-host> <domain>
# The first run also sets up the service user, systemd unit and nginx site. Secrets live
# only on the server in /etc/dhakadrive-vqa.env (see README.md). Migrations: run
# `npm run db:migrate` with the production DATABASE_URL before deploying a release that adds one.
set -euo pipefail
HOST="${1:?ssh host, e.g. daftar-vps}"
DOMAIN="${2:?domain, e.g. vqa.daftar-e.com}"
cd "$(dirname "$0")/../.."

# Build the self-contained server (DATABASE_URL is only needed to import modules, never used).
DATABASE_URL=postgres://build:build@127.0.0.1:1/build NEXT_OUTPUT=standalone npx next build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public
mkdir -p .next/standalone/.next/cache

RELEASE="$(date +%Y%m%d-%H%M%S)"
tar -C .next/standalone -czf - . | ssh "$HOST" "mkdir -p /opt/dhakadrive-vqa/releases/$RELEASE && tar -C /opt/dhakadrive-vqa/releases/$RELEASE -xzf -"
scp -q deploy/vps/dhakadrive-vqa.service "$HOST":/etc/systemd/system/dhakadrive-vqa.service
sed "s/__DOMAIN__/$DOMAIN/g" deploy/vps/nginx.conf | ssh "$HOST" "cat > /tmp/dhakadrive-vqa.nginx"

ssh "$HOST" RELEASE="$RELEASE" DOMAIN="$DOMAIN" bash -s <<'REMOTE'
set -euo pipefail
id dhakadrive >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin dhakadrive
chown -R root:root /opt/dhakadrive-vqa/releases/$RELEASE
chown -R dhakadrive:dhakadrive /opt/dhakadrive-vqa/releases/$RELEASE/.next/cache
test -f /etc/dhakadrive-vqa.env || { echo "Missing /etc/dhakadrive-vqa.env (see deploy/vps/README.md)"; exit 1; }
# Atomic switch, then restart; the previous release stays for rollback.
ln -sfn /opt/dhakadrive-vqa/releases/$RELEASE /opt/dhakadrive-vqa/current.new
mv -T /opt/dhakadrive-vqa/current.new /opt/dhakadrive-vqa/current
systemctl daemon-reload
systemctl enable --now dhakadrive-vqa >/dev/null
systemctl restart dhakadrive-vqa
for i in $(seq 1 30); do curl -sf -o /dev/null http://127.0.0.1:3020/login && break; sleep 1; done
curl -sf -o /dev/null http://127.0.0.1:3020/login || { journalctl -u dhakadrive-vqa -n 30 --no-pager; exit 1; }
if [ ! -f /etc/nginx/sites-available/$DOMAIN ]; then
  mv /tmp/dhakadrive-vqa.nginx /etc/nginx/sites-available/$DOMAIN
  ln -sfn /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
  nginx -t && systemctl reload nginx
  certbot --nginx -d $DOMAIN --non-interactive --agree-tos --redirect --register-unsafely-without-email || echo "HTTPS not set up yet: point $DOMAIN at this server, then run: certbot --nginx -d $DOMAIN"
fi
# Keep the last 3 releases.
ls -1dt /opt/dhakadrive-vqa/releases/* | tail -n +4 | xargs -r rm -rf
echo "Deployed release $RELEASE"
REMOTE
