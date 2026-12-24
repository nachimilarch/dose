#!/usr/bin/env bash
# DOSE -> EC2, always from a commit on GitHub, never from a working folder.
#   ./deploy-ec2.sh            deploys main
#   ./deploy-ec2.sh <ref>      deploys a branch, tag or commit that is pushed to GitHub
# Stops at the first failed step. Never touches the other apps on the server or the server .env.
# Only one deploy can run at a time (a lock on the server); a second one stops at step 0.
set -euo pipefail

REF=${1:-main}
KEY=${DOSE_SSH_KEY:-/Volumes/MILARCHTECH/vaartabot/vaartabot.pem}   # set DOSE_SSH_KEY to use another key location
HOST=ubuntu@3.111.20.166
REMOTE=/home/ubuntu/dose
REPO=https://github.com/nachimilarch/dose.git
LOCK=/home/ubuntu/.dose-deploy.lock
SSH=(ssh -i "$KEY" "$HOST")
# DOSE needs Node 22+. The server's default Node belongs to the other apps, so DOSE uses this one for npm, migrations and pm2.
NODE_DIR=${DOSE_NODE_DIR:-/opt/node22/bin}
EXCLUDES=(--exclude=node_modules --exclude=.env --exclude='.env.bak*' --exclude=storage)

# The web build needs ~300 MB; set DOSE_DEPLOY_TMP to a folder on a disk with room.
WORK=$(mktemp -d "${DOSE_DEPLOY_TMP:-${TMPDIR:-/tmp}}/dose-deploy.XXXXXX")
LOCKED=0
cleanup() {
  [ "$LOCKED" = 1 ] && "${SSH[@]}" "rm -rf $LOCK" || true
  rm -rf "$WORK"
}
trap cleanup EXIT

echo "== 0/7 Lock the server (one deploy at a time)"
if ! "${SSH[@]}" "mkdir $LOCK 2>/dev/null && echo \"$(whoami)@$(hostname) $(date -u +%FT%TZ) $REF\" > $LOCK/owner"; then
  echo "Another deploy holds the lock: $("${SSH[@]}" "cat $LOCK/owner 2>/dev/null")"
  echo "If it is stale, remove it with: ssh $HOST rm -rf $LOCK"
  exit 1
fi
LOCKED=1

NODE_V=$("${SSH[@]}" "$NODE_DIR/node -p process.versions.node" || true)
PM2_V=$("${SSH[@]}" "pm2 jlist 2>/dev/null | $NODE_DIR/node -e 'let s=\"\";process.stdin.on(\"data\",d=>s+=d).on(\"end\",()=>console.log(JSON.parse(s.slice(s.indexOf(\"[\"))).find(p=>p.name===\"dose-api\")?.pm2_env.exec_interpreter??\"\"))'" || true)
if [ "${NODE_V%%.*}" -lt 22 ] 2>/dev/null || [ -z "$NODE_V" ]; then echo "Needs Node 22 or newer at $NODE_DIR on the server (found: ${NODE_V:-none})"; exit 1; fi
if [ "$PM2_V" != "$NODE_DIR/node" ]; then echo "pm2 runs dose-api with '$PM2_V', not $NODE_DIR/node. See docs/OPERATIONS.md, Node version."; exit 1; fi
echo "   Node $NODE_V"

echo "== 1/7 Fresh copy of $REF from GitHub"
git clone -q "$REPO" "$WORK/src"
cd "$WORK/src"
git checkout -q "$REF"
COMMIT=$(git rev-parse HEAD)
echo "   $COMMIT $(git log -1 --format=%s)"

echo "== 2/7 Build the web app"
(cd apps/web && npm ci --no-audit --no-fund && npm run build)

echo "== 3/7 Back up the databases and the code on the server"
"${SSH[@]}" "set -euo pipefail; S=\$(date +%Y%m%d-%H%M%S)
  F=~/dose-db-\$S-pre-${COMMIT:0:7}.sql.gz
  sudo mysqldump --single-transaction --databases cipher_platform \$(sudo mysql -N -e \"SHOW DATABASES LIKE 'cipher_t_%'\") | gzip > \"\$F\"
  zcat \"\$F\" | tail -1 | grep -q 'Dump completed' && ls -lh \"\$F\"
  tar czf ~/dose-backup-\$S.tgz --exclude=node_modules --exclude=storage -C /home/ubuntu dose && ls -lh ~/dose-backup-\$S.tgz"

# Compare before copying, to know whether npm install is needed.
LOCAL_PKG=$(shasum -a 256 apps/api/package.json | cut -d' ' -f1)
REMOTE_PKG=$("${SSH[@]}" "sha256sum $REMOTE/apps/api/package.json" | cut -d' ' -f1)

echo "== 4/7 Copy files"
# api and db: no --delete, so the server .env, storage and node_modules stay.
for DIR in apps/api db; do
  rsync -az "${EXCLUDES[@]}" -e "ssh -i $KEY" "$DIR/" "$HOST:$REMOTE/$DIR/"
  echo "   copied $DIR"
done
# web build: --delete, so old hashed bundles do not pile up.
rsync -az --delete -e "ssh -i $KEY" apps/web/dist/ "$HOST:$REMOTE/apps/web/dist/"
echo "   copied apps/web/dist"

echo "== 5/7 Install (if package.json changed) and migrate"
if [ "$LOCAL_PKG" != "$REMOTE_PKG" ]; then
  "${SSH[@]}" "export PATH=$NODE_DIR:\$PATH; cd $REMOTE/apps/api && npm install --omit=dev"
else
  echo "   package.json unchanged, skipping npm install"
fi
"${SSH[@]}" "export PATH=$NODE_DIR:\$PATH; cd $REMOTE/apps/api && npm run migrate:platform && npm run migrate:tenants"

echo "== 6/7 Restart dose-api and health check"
"${SSH[@]}" 'pm2 restart dose-api && for i in $(seq 1 15); do curl -sf localhost:8100/api/health && echo && exit 0; sleep 2; done; echo "HEALTH CHECK FAILED"; exit 1'

echo "== 7/7 Check the server serves this build"
WANT=$(shasum -a 1 apps/web/dist/index.html | cut -d' ' -f1)
# An app route gets the SPA shell; "/" may be a prerendered page (apps/api/src/web.js).
GOT=$("${SSH[@]}" "curl -sf localhost:8100/day | sha1sum" | cut -d' ' -f1)
if [ "$WANT" != "$GOT" ]; then echo "SERVED PAGE IS NOT THIS BUILD"; exit 1; fi
"${SSH[@]}" "echo $COMMIT > $REMOTE/DEPLOYED_COMMIT"
echo "== Done: $COMMIT is live"
