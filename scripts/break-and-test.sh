#!/usr/bin/env bash
# 実装を一時的に壊してテストが失敗することを確かめ、必ず元に戻す。
#
# 使い方（リポジトリのルートで実行）:
#   scripts/break-and-test.sh <対象ファイル> <壊した内容のファイル> <作業ディレクトリ> -- <テストのコマンド...>
# 例:
#   scripts/break-and-test.sh frontend/src/lib/eventForm.ts /path/to/broken-eventForm.ts frontend -- npm run test
#
# 手順: 対象を控える → 壊した内容で置き換える → テストを実行 → 控えから戻す（失敗・中断でも戻す）
#       → 控えと一致し、作業ツリー全体の git diff が実行前と同じかを確かめる。
# 終了コード: 0=壊すと失敗した（期待どおり） 2=壊しても成功した（テストが弱い）
#             3=元に戻せていない 130=中断した 64=使い方の誤り
set -u

if [ "$#" -lt 5 ] || [ "$4" != "--" ]; then
  echo "使い方: $0 <対象ファイル> <壊した内容のファイル> <作業ディレクトリ> -- <テストのコマンド...>" >&2
  exit 64
fi

target=$1
broken=$2
workdir=$3
shift 4

for f in "$target" "$broken"; do
  if [ ! -f "$f" ]; then
    echo "ファイルがありません: $f" >&2
    exit 64
  fi
done
if [ ! -d "$workdir" ]; then
  echo "作業ディレクトリがありません: $workdir" >&2
  exit 64
fi

backup_dir=$(mktemp -d "${TMPDIR:-/tmp}/break-and-test.XXXXXX") || { echo "控えの場所を作れません" >&2; exit 1; }
backup="$backup_dir/original"
cp -p "$target" "$backup" || { echo "控えを作れません" >&2; exit 1; }
git diff > "$backup_dir/diff-before"
git status --porcelain > "$backup_dir/status-before"
echo "== 控え: ${backup}（戻せなかった場合はここから戻す）"

restored=0
restore() {
  if [ "$restored" -eq 0 ]; then
    if cp -p "$backup" "$target"; then
      restored=1
    else
      echo "== 元に戻せませんでした。控え: $backup" >&2
    fi
  fi
}
trap restore EXIT
trap 'restore; echo "== 中断しました" >&2; exit 130' INT TERM HUP

if ! cp "$broken" "$target"; then
  echo "壊した内容で置き換えられません" >&2
  exit 1
fi
echo "== 壊した内容で実行: $*（${workdir}）"
(cd "$workdir" && "$@")
test_status=$?

restore
git diff > "$backup_dir/diff-after"
git status --porcelain > "$backup_dir/status-after"

if [ "$restored" -ne 1 ] || ! cmp -s "$backup" "$target" \
  || ! cmp -s "$backup_dir/diff-before" "$backup_dir/diff-after" \
  || ! cmp -s "$backup_dir/status-before" "$backup_dir/status-after"; then
  echo "== 元に戻せていない、またはテストが他のファイルを変えました。控え: $backup_dir" >&2
  exit 3
fi
echo "== 元に戻しました（控えと一致、作業ツリーの git diff・git status も実行前と同じ）"

if [ "$test_status" -eq 0 ]; then
  echo "== 壊してもテストが成功しました。テストが実装の動きを確かめていません" >&2
  exit 2
fi
echo "== 壊すとテストが失敗しました（終了コード ${test_status}）。戻した状態でテストを実行し、成功を確かめてください"
exit 0
