#!/bin/bash
# EC2の中で動く。scripts/deploy-frontend.sh がS3経由で置き、send-commandでrootとして実行する。
# 画面のファイルを版ごとのフォルダに展開し、nginxの設定と秘密のヘッダーのmapを置いて反映する。
# user_dataはnginxを起動しないため、初回はここで初めて起動し、確認が通ってから自動起動を登録する。
# 置き換える前に新しい設定を nginx -t で検査し、反映した後は自分のプライベートIP宛に確かめる
# （127.0.0.1 は geo の例外で通るため、ヘッダーの一致を確かめられない）。
# 反映の後に失敗したら、前の設定・前のヘッダーの値・前の版へ戻し、nginxが動いていることを確かめて
# 終了コード1で終わる。初回は戻す先がパッケージの既定の設定（ヘッダーを確かめない）のため、nginxを止めて終わる。
# 使い方：install-on-ec2.sh <バケット名> <SSMパラメータ名> <リージョン>
# 秘密の値は標準出力・標準エラーとコマンド行に出さない（send-commandの実行履歴とpsに残るため）。
# set -x は使わない。
set -euo pipefail

bucket="$1"
param="$2"
region="$3"

site_base=/usr/share/nginx/eventcal
conf_dir=/etc/nginx/eventcal
release="$site_base/releases/$(date +%Y%m%d%H%M%S)"

# 作業用のフォルダは決まった場所にして毎回上書きする。mktemp -d で作ると、
# 秘密のヘッダーを含むファイルがフォルダごとに増え続けるため
workdir=/root/eventcal-deploy

# 同時に2つ動くと、控えた設定や current を取り合うため、後から来たほうをやめる
exec 9> /run/eventcal-deploy-frontend.lock
if ! flock -n 9; then
  echo "別の配置が動いています。終わってからやり直してください" >&2
  exit 1
fi

# EC2を作った直後は、user_data（nginxの導入など）が終わる前にここへ来ることがあるため待つ（最長4分）
init_rc=0
timeout 240 cloud-init status --wait > /dev/null || init_rc=$?
if [ "$init_rc" = 124 ]; then
  echo "EC2の初期設定（cloud-init）が終わりません。時間をおいてやり直してください" >&2
  exit 1
elif [ "$init_rc" != 0 ]; then
  echo "EC2の初期設定（cloud-init）に問題が出ています。cloud-init status --long で確かめてください。配置は続けます" >&2
fi

install -d -m 0700 "$workdir"
install -d -m 0755 "$site_base/releases"
install -d -m 0700 "$conf_dir"
install -d -m 0755 "$release"

# 自分のプライベートIP。反映後の確認に使う（IMDSv2のためトークンを取る）
imds_token="$(curl -fsS --max-time 5 -X PUT http://169.254.169.254/latest/api/token \
  -H 'X-aws-ec2-metadata-token-ttl-seconds: 300')"
private_ip="$(curl -fsS --max-time 5 -H "X-aws-ec2-metadata-token: $imds_token" \
  http://169.254.169.254/latest/meta-data/local-ipv4)"

# ---- 取得と中身の確認 ----

aws s3 cp --only-show-errors --region "$region" "s3://$bucket/frontend/site.tar.gz" "$workdir/site.tar.gz"
aws s3 cp --only-show-errors --region "$region" "s3://$bucket/frontend/nginx.conf" "$workdir/nginx.conf"
# --no-same-owner：Macの利用者のIDが所有者にならないようにする
tar -xzf "$workdir/site.tar.gz" --no-same-owner -C "$release"
chmod -R a+rX "$release"

# 取得や展開が途中で切れた版を載せないよう、画面の入口があることを確かめる
if [ ! -f "$release/index.html" ]; then
  echo "画面のファイルに index.html がありません。配置をやめます" >&2
  exit 1
fi

# ---- 秘密のヘッダーの設定と、確認に使うcurlの設定を作る ----

# 値は変数にだけ置き、ファイルへ書いたら消す。curlへはファイルで渡し、コマンド行に出さない
umask 077
value="$(aws ssm get-parameter --region "$region" --name "$param" --with-decryption \
  --query Parameter.Value --output text)"
if ! [[ "$value" =~ ^[A-Za-z0-9]{32,}$ ]]; then
  echo "秘密のヘッダーの値が想定の形式ではありません（値は表示しません）" >&2
  exit 1
fi
printf 'map $http_x_eventcal_origin $eventcal_header_ok {\n    default 0;\n    "%s" 1;\n}\n' "$value" \
  > "$workdir/origin-header.conf"
printf 'header = "X-Eventcal-Origin: %s"\n' "$value" > "$workdir/curl-header.conf"
unset value
# 検査のときだけ、include の先を作業用のファイルに向けた設定を使う（本番の場所はまだ変えない）
sed "s|include $conf_dir/origin-header.conf;|include $workdir/origin-header.conf;|" \
  "$workdir/nginx.conf" > "$workdir/nginx-check.conf"
umask 022

# ---- 置き換える前に、新しい設定とヘッダーの値で確かめる ----

# nginx -t は設定の行を引用することがあるため、秘密のファイルに触れる行は落として出す
if ! nginx -t -q -c "$workdir/nginx-check.conf" 2> "$workdir/nginx-test.err"; then
  grep -v "origin-header.conf" "$workdir/nginx-test.err" >&2 || true
  echo "新しいnginxの設定が通りません。配置をやめます" >&2
  exit 1
fi

# ---- 今の状態を控える（初回は無いものもある） ----

prev_release="$(readlink "$site_base/current" || true)"
if [ -f /etc/nginx/nginx.conf ]; then
  cp -p /etc/nginx/nginx.conf "$workdir/nginx.conf.prev"
fi
if [ -f "$conf_dir/origin-header.conf" ]; then
  cp -p "$conf_dir/origin-header.conf" "$workdir/origin-header.conf.prev"
fi
# 今の設定が秘密のヘッダーを確かめていなければ、戻す先にできない（初回の配置）
first_deploy=1
if grep -Eq "^[[:space:]]*include[[:space:]]+$conf_dir/origin-header\.conf;" /etc/nginx/nginx.conf; then
  first_deploy=0
fi

# ---- 確認の方法 ----

# 応答のコードを出す。接続できないときは000。curlの失敗をそのまま返すと、関数の中では trap ERR が
# 働かず、巻き戻さずにスクリプトが終わるため、失敗にせずコードの比較で判定する
http_code() {
  curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$@" || true
}

# 反映の後：ヘッダー無しは403、正しい値なら200。プライベートIP宛にして geo の例外を通らないようにする
check_deployed() {
  local code
  code="$(http_code "http://$private_ip/index.html")"
  if [ "$code" != "403" ]; then
    echo "ヘッダーが無い通信が403になりません（$code）" >&2
    return 1
  fi
  code="$(http_code -K "$workdir/curl-header.conf" "http://$private_ip/index.html")"
  if [ "$code" = "403" ]; then
    echo "正しいヘッダーでも403です。CloudFrontが送る値とずれている可能性があります" >&2
    return 1
  fi
  if [ "$code" != "200" ]; then
    echo "正しいヘッダーで画面が返りません（$code）。設定か画面のファイルを確かめてください" >&2
    return 1
  fi
  return 0
}

# 巻き戻した後：前のヘッダーの値は分からないため、ヘッダー無しが403になることと、例外の127.0.0.1に
# 画面が返ることを確かめる。バックエンドを配置する前でも判定できるよう、APIは使わない
check_rolled_back() {
  [ "$(http_code "http://$private_ip/index.html")" = "403" ] &&
    [ "$(http_code http://127.0.0.1/index.html)" = "200" ]
}

# ---- 失敗したら前の状態へ戻す ----

# 初回：既定の設定のままnginxが動くとヘッダーを確かめずに公開されるため、止めてから設定を戻す。
# 止められなかったときは、ヘッダーを確かめる新しい設定を残す
stop_first_deploy() {
  echo "初回の配置に失敗しました。nginxを止めます" >&2
  systemctl disable --now nginx
  if systemctl is-active --quiet nginx || systemctl is-enabled --quiet nginx; then
    echo "FIRST_DEPLOY_STOP_FAILED: nginxを止められませんでした。手で確かめてください" >&2
    return
  fi
  if [ -f "$workdir/nginx.conf.prev" ]; then
    install -m 0644 -o root -g root "$workdir/nginx.conf.prev" /etc/nginx/nginx.conf
  fi
  echo "FIRST_DEPLOY_STOPPED: nginxは止まっています。原因を直して配置し直してください" >&2
}

rollback() {
  trap - ERR
  set +e
  if [ "$first_deploy" = 1 ]; then
    stop_first_deploy
    exit 1
  fi
  echo "配置に失敗しました。前の設定と版に戻します" >&2
  if [ -f "$workdir/nginx.conf.prev" ]; then
    install -m 0644 -o root -g root "$workdir/nginx.conf.prev" /etc/nginx/nginx.conf
  fi
  if [ -f "$workdir/origin-header.conf.prev" ]; then
    install -m 0600 -o root -g root "$workdir/origin-header.conf.prev" "$conf_dir/origin-header.conf"
  fi
  if [ -n "$prev_release" ]; then
    ln -sfn "$prev_release" "$site_base/current.new"
    mv -Tf "$site_base/current.new" "$site_base/current"
  fi
  # 戻した設定が通らないまま応答だけを見ると、新しい設定で動くnginxを見て成功と誤るため、ここで終わる
  if ! nginx -t -q; then
    echo "ROLLBACK_FAILED: 戻した設定がnginxの検査を通りません。手で確かめてください" >&2
    exit 1
  fi
  # reload が失敗したときは、動いているnginxが新しい設定のままになるため restart も試す
  systemctl reload-or-restart nginx || systemctl restart nginx
  if ! check_rolled_back; then
    systemctl restart nginx
    sleep 2
  fi
  if check_rolled_back; then
    echo "ROLLBACK_OK: ${prev_release:-（前の版なし）}" >&2
  else
    echo "ROLLBACK_FAILED: nginxが前の設定で動いていません。手で確かめてください" >&2
  fi
  exit 1
}
trap rollback ERR

# ---- 置き換えて反映する ----

# current は root の解決に使われ、差し替えた時点で見えるため、検査を通してから入れ替える
install -m 0600 -o root -g root "$workdir/origin-header.conf" "$conf_dir/origin-header.conf"
install -m 0644 -o root -g root "$workdir/nginx.conf" /etc/nginx/nginx.conf
ln -sfn "$release" "$site_base/current.new"
mv -Tf "$site_base/current.new" "$site_base/current"
# 初回は止まっているため起動になり、2回目からは reload になる
systemctl reload-or-restart nginx

# ---- 反映の後に応答を確かめる（失敗したら上の rollback が動く） ----

# reload は新しいワーカーに切り替わるまで少しかかる
sleep 2
check_deployed
# ヘッダーの確認が働くと分かってから、EC2の再起動でも起動するようにする
systemctl enable --quiet nginx

# APIが落ちていても画面の配置は戻さない（原因が別のため）。状態だけ知らせる
api_code="$(http_code -K "$workdir/curl-header.conf" "http://$private_ip/api/health")"
if [ "$api_code" != "200" ]; then
  echo "DEPLOY_OK_API_DOWN: APIが応答しません（$api_code）。画面の配置は確定しています" >&2
fi

echo "DEPLOY_OK: $release"
