#!/usr/bin/env bash
# DBを使うテストを含めて、バックエンドのテストを実行する。.env の値は表示しない。
#
# 使い方（リポジトリのルートで実行）:
#   scripts/test-backend.sh [-v] [-run <テスト名>] [パッケージ（既定: ./...）]
#
# - 接続先は、ローカルのComposeのMySQL（コンテナ raisetech-eventcal-mysql が 127.0.0.1:3306 を公開）に限る。
#   .env の EVENTCAL_DB_HOST は未指定か 127.0.0.1、EVENTCAL_DB_PORT は未指定か 3306 と書く。
# - テストには、接続に必要な5つの値（HOST・PORT・NAME・USER・PASSWORD）と PATH・HOME・TMPDIR だけを渡す。
# - 引数はフック（.claude/hooks/guard_bash.py）が検査する。go test の他のフラグは渡せない。
set -euo pipefail
cd "$(dirname "$0")/.."

fail() {
  echo "$1" >&2
  exit 1
}

[ -f .env ] || fail ".env がありません"
docker port raisetech-eventcal-mysql 3306 2>/dev/null | grep -qx '127.0.0.1:3306' ||
  fail "MySQLのコンテナ raisetech-eventcal-mysql が 127.0.0.1:3306 で動いていません（docker compose ps で確かめてください）"
has_package=false
for a in "$@"; do
  case "$a" in ./*) has_package=true ;; esac
done
$has_package || set -- "$@" ./...

# .env はサブシェルで読み、export しない。値の断片が表示されないよう、読み込みの出力は捨てる
(
  . ./.env >/dev/null 2>&1 || fail ".env の読み込みに失敗しました"
  host=${EVENTCAL_DB_HOST:-127.0.0.1}
  port=${EVENTCAL_DB_PORT:-3306}
  [ "$host" = 127.0.0.1 ] || fail "EVENTCAL_DB_HOST が 127.0.0.1 ではないため実行しません"
  [ "$port" = 3306 ] || fail "EVENTCAL_DB_PORT が 3306 ではないため実行しません"
  [ -n "${EVENTCAL_DB_NAME:-}" ] || fail "EVENTCAL_DB_NAME が .env にありません"
  exec env -i PATH="$PATH" HOME="$HOME" TMPDIR="${TMPDIR:-/tmp}" \
    EVENTCAL_DB_HOST="$host" EVENTCAL_DB_PORT="$port" \
    EVENTCAL_DB_NAME="$EVENTCAL_DB_NAME" EVENTCAL_DB_USER="${EVENTCAL_DB_USER:-}" \
    EVENTCAL_DB_PASSWORD="${EVENTCAL_DB_PASSWORD:-}" EVENTCAL_TEST_DB_NAME="$EVENTCAL_DB_NAME" \
    go -C backend test -count=1 "$@"
)
