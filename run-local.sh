#!/usr/bin/env bash
# One command to run DOSE locally with demo data. Needs: Docker, Node 20+.
set -e
cd "$(dirname "$0")"
echo "1/5 Starting MySQL (Docker)..."
docker compose up -d
echo "    waiting for MySQL..."
until docker compose exec -T mysql mysqladmin ping -prootdev --silent >/dev/null 2>&1; do sleep 2; done
sleep 5
cd apps/api
if [ ! -f .env ]; then
  cp env.local.example .env
  sed -i.bak "s/^MASTER_KEY=.*/MASTER_KEY=$(openssl rand -hex 32)/; s/^JWT_SECRET=.*/JWT_SECRET=$(openssl rand -hex 48)/" .env && rm -f .env.bak
  echo "APP_URL=http://localhost:8100" >> .env
fi
echo "2/5 Installing API packages..."; npm install --no-audit --no-fund >/dev/null
echo "3/5 Building the web app..."; (cd ../web && npm install --no-audit --no-fund >/dev/null && npm run build >/dev/null)
echo "4/5 Preparing the database..."; npm run migrate:platform >/dev/null && npm run migrate:tenants >/dev/null
echo "5/5 Starting the app on http://localhost:8100 ..."
node src/server.js &
API=$!
trap "kill $API 2>/dev/null" EXIT
until curl -sf http://localhost:8100/api/health >/dev/null; do sleep 1; done
node scripts/seed-demo.mjs http://localhost:8100
echo; echo "Open http://localhost:8100  (Ctrl+C to stop; run again any time, data is kept)"
wait $API
