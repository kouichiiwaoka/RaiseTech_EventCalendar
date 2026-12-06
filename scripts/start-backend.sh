#!/usr/bin/env bash
# MySQLのコンテナ（必要ならDocker Desktopも）を起動してから、バックエンドを起動する。.env の値は表示しない。
#
# 使い方（リポジトリのルートで実行。引数は取らない）:
#   scripts/start-backend.sh
#
# - 前景で動き続ける。クロは Bash の run_in_background で起動し、止めるときは scripts/stop-local.sh を使う。
# - 接続先は、ローカルのComposeのMySQL（127.0.0.1:3306）に限る。.env の EVENTCAL_DB_HOST は未指定か 127.0.0.1、
#   EVENTCAL_DB_PORT は未指定か 3306 と書く。待ち受けは .env によらず 127.0.0.1:8081 に固定する。
# - バックエンドには、接続に必要な5つの値と待ち受けアドレス、PATH・HOME・TMPDIR だけを渡す。
# - 起動時にマイグレーションの適用と、30日を過ぎたゴミ箱の予定の完全削除が行われる（backend/README.md）。
set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
  echo "$1" >&2
  exit 1
}

[ $# -eq 0 ] || fail "引数は取りません"
[ -f .env ] || fail ".env がありません"
if lsof -nP -iTCP:8081 -sTCP:LISTEN >/dev/null 2>&1; then
  lsof -nP -iTCP:8081 -sTCP:LISTEN >&2
  fail "8081番が使用中のため起動しません（使用元は上の一覧。止めるかどうかはこうくんが判断する）"
fi

if ! docker info >/dev/null 2>&1; then
  echo "Docker Desktop を起動します"
  # 直前に終了した直後は open が効かないことがあるため、30秒ごとに開き直す
  for i in $(seq 0 59); do
    if [ $((i % 15)) -eq 0 ]; then
      open -a Docker || fail "Docker Desktop を開けませんでした（Docker.app が入っているか確かめてください）"
    fi
    docker info >/dev/null 2>&1 && break
    sleep 2
  done
  docker info >/dev/null 2>&1 || fail "Docker Desktop が120秒以内に起動しませんでした"
fi

# Compose が .env を読んでコンテナを作る。値は出力に出ない
docker compose up -d mysql
for _ in $(seq 1 60); do
  [ "$(docker inspect -f '{{.State.Health.Status}}' raisetech-eventcal-mysql 2>/dev/null)" = healthy ] && break
  sleep 2
done
[ "$(docker inspect -f '{{.State.Health.Status}}' raisetech-eventcal-mysql 2>/dev/null)" = healthy ] ||
  fail "MySQLのコンテナ raisetech-eventcal-mysql が120秒以内に healthy になりませんでした（docker compose ps で確かめてください）"
docker port raisetech-eventcal-mysql 3306 2>/dev/null | grep -qx '127.0.0.1:3306' ||
  fail "MySQLのコンテナが 127.0.0.1:3306 を公開していません"
echo "MySQL が healthy です。バックエンドを起動します（127.0.0.1:8081）"

# .env はサブシェルで読み、export しない。値の断片が表示されないよう、読み込みの出力は捨てる
(
  . ./.env >/dev/null 2>&1 || fail ".env の読み込みに失敗しました"
  host=${EVENTCAL_DB_HOST:-127.0.0.1}
  port=${EVENTCAL_DB_PORT:-3306}
  [ "$host" = 127.0.0.1 ] || fail "EVENTCAL_DB_HOST が 127.0.0.1 ではないため起動しません"
  [ "$port" = 3306 ] || fail "EVENTCAL_DB_PORT が 3306 ではないため起動しません"
  [ -n "${EVENTCAL_DB_NAME:-}" ] || fail "EVENTCAL_DB_NAME が .env にありません"
  exec env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
    EVENTCAL_DB_HOST="$host" EVENTCAL_DB_PORT="$port" \
    EVENTCAL_DB_NAME="$EVENTCAL_DB_NAME" EVENTCAL_DB_USER="${EVENTCAL_DB_USER:-}" \
    EVENTCAL_DB_PASSWORD="${EVENTCAL_DB_PASSWORD:-}" EVENTCAL_API_ADDR=127.0.0.1:8081 \
    go -C backend run ./cmd/api
)
