#!/bin/bash
set -e
file="$0"
if [[ -L "$file" ]]; then file="$(readlink "$file")"; fi
cd "$(dirname "$file")"
export PATH="/opt/homebrew/opt/postgresql@17/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
export NEXT_TELEMETRY_DISABLED=1
for bin in node npm initdb pg_ctl createdb psql; do
  command -v "$bin" >/dev/null || { echo "找不到 $bin，请安装 Node.js 24 和 PostgreSQL 17"; exit 1; }
done
if [[ ! -x node_modules/.bin/next ]]; then npm ci; fi
base="$HOME/Library/Application Support/TravelDeskDemo"
mkdir -p "$base"
chmod 700 "$base"
data="$base/pg17"
if [[ ! -f "$data/PG_VERSION" ]]; then
  initdb -D "$data" --locale=C --encoding=UTF8 --auth-local=trust --auth-host=reject
fi
cleanup() {
  if [[ "${started:-}" == yes ]]; then
    pg_ctl -D "$data" -m fast -w stop
  fi
}
trap cleanup EXIT
if ! pg_ctl -D "$data" status >/dev/null; then
  pg_ctl -D "$data" -l "$base/postgres.log" -o "-h '' -k '$base'" -w start
  started=yes
fi
export PGHOST="$base" PGPORT=5432 PGUSER="$(id -un)"
if [[ "$(psql -XAt -d postgres -c "SELECT 1 FROM pg_database WHERE datname='travel_desk'")" != 1 ]]; then
  createdb travel_desk
fi
export DATABASE_URL="postgresql://localhost:5432/travel_desk?host=$(node -p 'encodeURIComponent(process.env.PGHOST)')"
npm run db:init -- --seed
port=$(node -e 'const net=require("net");function check(p){const s=net.createServer();s.on("error",e=>{if(e.code==="EADDRINUSE"&&p<3099)check(p+1);else throw e});s.listen(p,"127.0.0.1",()=>{console.log(p);s.close()})}check(3000)')
url="http://127.0.0.1:$port"
echo "服务启动后将自动打开 $url ，使用期间请保持此窗口开启。"
(
  for i in {1..60}; do
    if curl --noproxy '*' -fs --max-time 3 "$url/api/orders" >/dev/null; then
      open "$url"
      exit
    fi
    sleep 1
  done
) &
node node_modules/next/dist/bin/next dev --webpack --hostname 127.0.0.1 --port "$port"
