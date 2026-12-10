#!/usr/bin/env bash
# フロントエンドの確認をまとめて行う。単体テスト（キャッシュなし）、型チェック、lint、ビルドの順に実行し、
# lint が自動で書き換えたファイルが無いかを、実行前後の git status で確かめる。
#
# 使い方（リポジトリのルートで実行）:
#   scripts/check-frontend.sh            すべて実行する
#   scripts/check-frontend.sh <テストのファイル...>   単体テストだけ、指定したファイルで実行する
# 終了コード: 0=すべて成功 1=いずれかが失敗 3=lint が作業ツリーを書き換えた 64=使い方の誤り
set -u

root=$(git rev-parse --show-toplevel 2>/dev/null) || { echo "git のリポジトリの中で実行してください" >&2; exit 64; }
# ルートからの相対位置で判定する。パスの文字列を比べると、呼び出し側が渡した表記の
# 大文字小文字が実体と違う場合（/Users/<利用者>/desktop/... など）に一致しない
if [ -n "$(git rev-parse --show-prefix 2>/dev/null)" ]; then
  echo "リポジトリのルートで実行してください: $root" >&2
  exit 64
fi
cd frontend || exit 64

if [ "$#" -gt 0 ]; then
  npx vitest run "$@"
  exit $?
fi

failed=0
run() {
  echo "== $*"
  if ! "$@"; then
    echo "== 失敗: $*" >&2
    failed=1
  fi
}

# 変更中のファイルがさらに書き換えられた場合も分かるよう、状態と差分の中身の両方を比べる
snapshot() {
  git status --porcelain
  git diff | git hash-object --stdin
}
before=$(snapshot)
run npx vitest run
run npm run type-check
run npm run lint
run npm run build-only
after=$(snapshot)

if [ "$before" != "$after" ]; then
  echo "== lint などが作業ツリーを変えました。git diff で意図しない変更が無いか確かめてください" >&2
  diff <(printf '%s\n' "$before") <(printf '%s\n' "$after") >&2
  exit 3
fi
if [ "$failed" -ne 0 ]; then
  exit 1
fi
echo "== すべて成功しました（作業ツリーの変化なし）"
