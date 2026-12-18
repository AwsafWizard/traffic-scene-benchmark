#!/usr/bin/env bash
# Builds the app here and deploys it to the VPS:  ./deploy/vps/deploy.sh <ssh-host> <domain>
# Safe to re-run. The first run also sets up the service user, systemd units, nginx site and
# HTTPS (a self-signed certificate at once; Let's Encrypt as soon as the domain points here).
# Secrets live only on the server, in /etc/dhakadrive-vqa.env (see README.md). Migrations:
# run `npm run db:migrate` with the production DATABASE_URL before deploying a release that adds one.
set -euo pipefail
HOST="${1:?ssh host, e.g. daftar-vps}"
DOMAIN="${2:?domain, e.g. vqa.factorite.com}"
cd "$(dirname "$0")/../.."

# Build the self-contained server (DATABASE_URL is only needed to import modules, never used).
rm -rf .next/standalone
# The CSP is fixed at build time, so it needs the server's R2 account ID (not a secret) to allow R2 images and videos.
R2_ACCOUNT_ID="$(ssh "$HOST" "sed -n 's/^R2_ACCOUNT_ID=//p' /etc/dhakadrive-vqa.env 2>/dev/null" || true)"
DATABASE_URL=postgres://build:build@127.0.0.1:1/build NEXT_OUTPUT=standalone R2_ACCOUNT_ID="$R2_ACCOUNT_ID" npx next build
cp -r .next/static .next/standalone/.next/static
cp -r public .next/standalone/public
mkdir -p .next/standalone/.next/cache

RELEASE="$(date +%Y%m%d-%H%M%S)"
tar -C .next/standalone -czf - . | ssh "$HOST" "mkdir -p /opt/dhakadrive-vqa/releases/$RELEASE && tar -C /opt/dhakadrive-vqa/releases/$RELEASE -xzf -"
tar -C deploy/vps -czf - . | ssh "$HOST" "rm -rf /tmp/dhakadrive-vqa-deploy && mkdir -p /tmp/dhakadrive-vqa-deploy && tar -C /tmp/dhakadrive-vqa-deploy -xzf -"

ssh "$HOST" RELEASE="$RELEASE" DOMAIN="$DOMAIN" bash -s <<'REMOTE'
set -euo pipefail
SRC=/tmp/dhakadrive-vqa-deploy
id dhakadrive >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin dhakadrive
chown -R root:root /opt/dhakadrive-vqa/releases/$RELEASE
chown -R dhakadrive:dhakadrive /opt/dhakadrive-vqa/releases/$RELEASE/.next/cache

# Atomic switch to the new release; the previous ones stay for rollback.
ln -sfn /opt/dhakadrive-vqa/releases/$RELEASE /opt/dhakadrive-vqa/current.new
mv -T /opt/dhakadrive-vqa/current.new /opt/dhakadrive-vqa/current

# systemd: the app, a watcher that starts it when the secrets file appears or changes,
# and the timer that gets the HTTPS certificate.
install -m 644 $SRC/dhakadrive-vqa.service $SRC/dhakadrive-vqa-env.path $SRC/dhakadrive-vqa-env-restart.service \
  $SRC/dhakadrive-vqa-cert.service $SRC/dhakadrive-vqa-cert.timer /etc/systemd/system/
install -m 755 $SRC/cert.sh /usr/local/bin/dhakadrive-vqa-cert
echo "DOMAIN=$DOMAIN" > /etc/dhakadrive-vqa.domain
systemctl daemon-reload
systemctl enable --now dhakadrive-vqa-env.path >/dev/null
systemctl enable dhakadrive-vqa >/dev/null
if [ -f /etc/dhakadrive-vqa.env ]; then
  systemctl restart dhakadrive-vqa
  for i in $(seq 1 30); do curl -sf -o /dev/null http://127.0.0.1:3020/login && break; sleep 1; done
  curl -sf -o /dev/null http://127.0.0.1:3020/login && echo "App is running" || { journalctl -u dhakadrive-vqa -n 30 --no-pager; exit 1; }
else
  echo "Waiting for /etc/dhakadrive-vqa.env: the app starts by itself once it exists (see README.md)"
fi

# HTTPS: a self-signed certificate until Let's Encrypt's is linked in.
mkdir -p /etc/dhakadrive-vqa-tls /var/www/letsencrypt
if [ ! -e /etc/dhakadrive-vqa-tls/fullchain.pem ]; then
  openssl req -x509 -newkey rsa:2048 -nodes -days 90 -subj "/CN=$DOMAIN" \
    -keyout /etc/dhakadrive-vqa-tls/privkey.pem -out /etc/dhakadrive-vqa-tls/fullchain.pem 2>/dev/null
  chmod 600 /etc/dhakadrive-vqa-tls/privkey.pem
fi
sed "s/__DOMAIN__/$DOMAIN/g" $SRC/nginx.conf > /etc/nginx/sites-available/$DOMAIN
ln -sfn /etc/nginx/sites-available/$DOMAIN /etc/nginx/sites-enabled/$DOMAIN
nginx -t && systemctl reload nginx
if [ -d /etc/letsencrypt/live/$DOMAIN ]; then
  /usr/local/bin/dhakadrive-vqa-cert $DOMAIN
else
  systemctl enable --now dhakadrive-vqa-cert.timer >/dev/null
  echo "HTTPS: the certificate timer will fetch Let's Encrypt's once $DOMAIN points here"
fi

ls -1dt /opt/dhakadrive-vqa/releases/* | tail -n +4 | xargs -r rm -rf   # keep the last 3
rm -rf $SRC
echo "Deployed release $RELEASE"
REMOTE
