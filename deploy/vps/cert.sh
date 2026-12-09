#!/usr/bin/env bash
# Run by dhakadrive-vqa-cert.timer every 5 minutes until it succeeds: once the domain reaches
# this server, gets a Let's Encrypt certificate, links it in place of the self-signed one,
# reloads nginx and switches the timer off. Renewals then run through certbot's own timer.
set -euo pipefail
DOMAIN="${1:?domain}"
WEBROOT=/var/www/letsencrypt
TLS=/etc/dhakadrive-vqa-tls

if [ ! -d "/etc/letsencrypt/live/$DOMAIN" ]; then
  # Check first that the domain really reaches us, so failed attempts can't hit Let's Encrypt's
  # rate limit (5 failures an hour) while DNS is still pointing elsewhere.
  mkdir -p "$WEBROOT/.well-known/acme-challenge"
  probe="$(head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n')"
  echo "$probe" > "$WEBROOT/.well-known/acme-challenge/probe"
  got="$(curl -sL --max-time 15 "http://$DOMAIN/.well-known/acme-challenge/probe" || true)"
  rm -f "$WEBROOT/.well-known/acme-challenge/probe"
  if [ "$got" != "$probe" ]; then echo "$DOMAIN doesn't reach this server yet; will try again"; exit 0; fi
  certbot certonly --webroot -w "$WEBROOT" -d "$DOMAIN" --non-interactive --agree-tos \
    --register-unsafely-without-email --deploy-hook "systemctl reload nginx"
fi
ln -sfn "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" "$TLS/fullchain.pem"
ln -sfn "/etc/letsencrypt/live/$DOMAIN/privkey.pem" "$TLS/privkey.pem"
nginx -t && systemctl reload nginx
systemctl disable --now dhakadrive-vqa-cert.timer
echo "HTTPS certificate for $DOMAIN is in place"
