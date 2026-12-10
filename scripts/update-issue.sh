#!/usr/bin/env bash
# Issueの更新をまとめて行う。本文は標準入力で gh に渡す。
#
# 使い方（リポジトリのルートで実行）:
#   scripts/update-issue.sh check    <Issue番号> <項目の文言> [見出し（既定: 進み具合）]
#       見出し「## <見出し>」の範囲で、「- [ ] <文言>」と完全一致する行にチェックを付ける
#   scripts/update-issue.sh add-item <Issue番号> <項目の文言> [見出し（既定: 作業の順番）]
#       見出し「## <見出し>」の範囲の最後のチェックリスト項目の次に「- [ ] <文言>」を追記する
#   scripts/update-issue.sh comment  <Issue番号> <本文のファイル | ->
#       コメントを追加する（- は標準入力）
#   scripts/update-issue.sh comment-check <Issue番号> <本文のファイル> <項目の文言> [見出し（既定: 進み具合）]
#       項目が見つかることを確かめてから、コメントを追加し、その項目にチェックを付ける
set -euo pipefail

usage() {
  sed -n '2,12p' "$0" >&2
  exit 64
}

[ "$#" -ge 3 ] && [ "$#" -le 5 ] || usage
action=$1
issue=$2
text=$3
case "$issue" in
  ''|*[!0-9]*) echo "Issue番号は数字で指定します: $issue" >&2; exit 64 ;;
esac
case "$text" in
  *$'\n'*|*$'\r'*) echo "文言に改行は使えません" >&2; exit 64 ;;
esac

# 本文を読み、見出しの範囲で処理した結果を out に入れる。
# mode=check: 完全一致する未チェック項目にチェックを付ける / mode=add: 範囲の最後の項目の次に追記する
edit_body() {
  local mode=$1 heading=$2
  local body line in_section=0 found=0 last=-1 i=0 j
  local lines=()
  body=$(gh issue view "$issue" --json body --jq .body)
  while IFS= read -r line || [ -n "$line" ]; do
    line=${line%$'\r'}
    if [[ "$line" == "## "* ]]; then
      if [ "$line" == "## $heading" ]; then in_section=1; else in_section=0; fi
    fi
    if [ "$in_section" -eq 1 ]; then
      if [ "$mode" = check ] && [ "$found" -eq 0 ] && [ "$line" == "- [ ] $text" ]; then
        line="- [x] $text"
        found=1
      fi
      if [[ "$line" == "- ["[\ x]"] "* ]]; then
        last=$i
      fi
    fi
    lines+=("$line")
    i=$((i + 1))
  done <<< "$body"

  if [ "$mode" = check ] && [ "$found" -eq 0 ]; then
    echo "「## ${heading}」に未チェックの項目が見つかりません: - [ ] $text" >&2
    exit 1
  fi
  if [ "$mode" = add ] && [ "$last" -lt 0 ]; then
    echo "「## ${heading}」にチェックリストがありません" >&2
    exit 1
  fi
  out=""
  for j in "${!lines[@]}"; do
    out+="${lines[$j]}"$'\n'
    if [ "$mode" = add ] && [ "$j" -eq "$last" ]; then
      out+="- [ ] $text"$'\n'
    fi
  done
}

case "$action" in
  comment-check)
    [ "$#" -ge 4 ] || usage
    file=$text
    if [ ! -f "$file" ]; then
      echo "ファイルがありません: $file" >&2
      exit 64
    fi
    text=$4
    case "$text" in
      *$'\n'*|*$'\r'*) echo "文言に改行は使えません" >&2; exit 64 ;;
    esac
    # 先に項目を探す（見つからなければコメントも送らない）
    edit_body check "${5:-進み具合}"
    gh issue comment "$issue" --body-file "$file"
    printf '%s' "$out" | gh issue edit "$issue" --body-file -
    echo "#$issue の「${text}」にチェックを付けました"
    ;;
  check)
    [ "$#" -le 4 ] || usage
    edit_body check "${4:-進み具合}"
    printf '%s' "$out" | gh issue edit "$issue" --body-file -
    echo "#$issue の「${text}」にチェックを付けました"
    ;;
  add-item)
    [ "$#" -le 4 ] || usage
    edit_body add "${4:-作業の順番}"
    printf '%s' "$out" | gh issue edit "$issue" --body-file -
    echo "#$issue に「${text}」を追記しました"
    ;;
  comment)
    [ "$#" -eq 3 ] || usage
    if [ "$text" != "-" ] && [ ! -f "$text" ]; then
      echo "ファイルがありません: $text" >&2
      exit 64
    fi
    gh issue comment "$issue" --body-file "$text"
    ;;
  *)
    usage
    ;;
esac
