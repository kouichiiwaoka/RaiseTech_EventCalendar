#!/usr/bin/env bash
# フロントエンドの開発サーバーを 127.0.0.1:5174 で起動する。
#
# 使い方（リポジトリのルートで実行。引数は取らない）:
#   scripts/start-frontend.sh
#
# - 前景で動き続ける。クロは Bash の run_in_background で起動し、止めるときは scripts/stop-local.sh を使う。
# - ポートは vite.config.ts で 127.0.0.1:5174 に固定している（strictPort）。使用中なら使用元を表示して終了する。
set -euo pipefail
cd "$(dirname "$0")/.."

if [ $# -ne 0 ]; then
  echo "引数は取りません" >&2
  exit 1
fi
if lsof -nP -iTCP:5174 -sTCP:LISTEN >/dev/null 2>&1; then
  lsof -nP -iTCP:5174 -sTCP:LISTEN >&2
  echo "5174番が使用中のため起動しません（使用元は上の一覧。止めるかどうかはこうくんが判断する）" >&2
  exit 1
fi
exec npm --prefix frontend run dev
