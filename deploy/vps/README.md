# Running on the VPS

The app can run on our own server instead of (or alongside) Vercel: one Node process behind nginx,
on the same Supabase database. Measured from a Teletalk connection, the Mumbai VPS answers in about
70 ms, against 130–150 ms for Vercel's Singapore edge forwarding to its Mumbai function.

## One-time: secrets

Create `/etc/dhakadrive-vqa.env` on the server, readable by root only (`chmod 600`):

```
DATABASE_URL=postgresql://...      # Supabase transaction pooler, as on Vercel
R2_ACCOUNT_ID=...                  # the R2 bucket and both tokens, as on Vercel: images and videos
R2_BUCKET=...
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
R2_UPLOAD_ACCESS_KEY_ID=...
R2_UPLOAD_SECRET_ACCESS_KEY=...
CLOUDINARY_CLOUD_NAME=...          # only until every image is moved to R2 (see the main README)
CLOUDINARY_API_KEY=...
CLOUDINARY_API_SECRET=...
HF_TOKEN=...
ENCRYPTION_KEY=...                 # the same value as on Vercel, or saved API keys can't be read
```

## Deploy

From a checkout of `main`, with SSH access to the server:

```
./deploy/vps/deploy.sh daftar-vps vqa.factorite.com
```

It builds here, uploads a new release to `/opt/dhakadrive-vqa/releases/`, switches `current` to it and
restarts the `dhakadrive-vqa` service. The first run also adds the nginx site and an HTTPS certificate
(the domain must already point at the server). It keeps the last three releases.

The build doesn't run migrations. When a release adds one, run `npm run db:migrate` with the
production `DATABASE_URL` first.

## Operate

- Logs: `journalctl -u dhakadrive-vqa -f`
- Restart: `systemctl restart dhakadrive-vqa`
- Roll back: `ln -sfn /opt/dhakadrive-vqa/releases/<previous> /opt/dhakadrive-vqa/current && systemctl restart dhakadrive-vqa`

The service listens on 127.0.0.1:3020 only and is capped at 640 MB, because the server is shared.
