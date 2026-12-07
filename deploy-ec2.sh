#!/usr/bin/env bash
# DOSE -> EC2. Stops at the first failed step. Never touches cipher-backend or the server .env.
set -euo pipefail
cd "$(dirname "$0")"

KEY=${DOSE_SSH_KEY:-/Volumes/MILARCHTECH/vaartabot/vaartabot.pem}   # set DOSE_SSH_KEY to use another key location
HOST=ubuntu@3.111.20.166
REMOTE=/home/ubuntu/dose
SSH=(ssh -i "$KEY" "$HOST")
EXCLUDES=(--exclude=node_modules --exclude=.env --exclude=storage)

echo "== 1/4 Backup (code only, not the database)"
"${SSH[@]}" 'F=~/dose-backup-$(date +%Y%m%d-%H%M%S).tgz && tar czf "$F" --exclude=node_modules --exclude=storage -C /home/ubuntu dose && ls -lh "$F"'

# Compare before copying, to know whether npm install is needed.
LOCAL_PKG=$(shasum -a 256 apps/api/package.json | cut -d' ' -f1)
REMOTE_PKG=$("${SSH[@]}" "sha256sum $REMOTE/apps/api/package.json" | cut -d' ' -f1)

echo "== 2/4 Copy files (no --delete)"
for DIR in apps/api db apps/web/dist; do
  rsync -az "${EXCLUDES[@]}" -e "ssh -i $KEY" "$DIR/" "$HOST:$REMOTE/$DIR/"
  echo "   copied $DIR"
done

echo "== 3/4 Install (if package.json changed) and migrate"
if [ "$LOCAL_PKG" != "$REMOTE_PKG" ]; then
  "${SSH[@]}" "cd $REMOTE/apps/api && npm install --omit=dev"
else
  echo "   package.json unchanged, skipping npm install"
fi
"${SSH[@]}" "cd $REMOTE/apps/api && npm run migrate:platform && npm run migrate:tenants"

echo "== 4/4 Restart dose-api and health check"
"${SSH[@]}" 'pm2 restart dose-api && for i in $(seq 1 15); do curl -sf localhost:8100/api/health && echo && exit 0; sleep 2; done; echo "HEALTH CHECK FAILED"; exit 1'
echo "== Done"
