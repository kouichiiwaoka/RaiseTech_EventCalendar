#!/bin/bash
# 公開環境のEC2の中で、決まった確認だけをsend-commandで実行して結果を表示する。読み取りと応答の確認だけで、何も変更しない。
# 使い方：リポジトリのルートで scripts/check-ec2.sh <項目名>
#   status      nginxの設定の検査（nginx -t）と、nginx・eventcal-apiの稼働状態
#   health      127.0.0.1の/api/healthの応答
#   header      プライベートIP宛に、ヘッダーなし・誤った値・正しい値で/index.htmlと/api/healthを取得する（403・403・200が期待値）
#   cloudfront  EC2からCloudFront経由で/と/api/healthを取得する（EC2のアドレスは許可一覧に無いので403が期待値）
# 項目名以外の引数は受け付けない。EC2で実行する中身はこのファイルに固定してあり、send-commandを直接打つ必要をなくすためのもの。
# 秘密のヘッダーの値は、配置のときにEC2の中に作られた /root/eventcal-deploy/curl-header.conf から読み、表示しない。
set -euo pipefail

PROFILE=eventcal
REGION=ap-northeast-1
PREFIX=raisetech-eventcal

usage() {
  echo "使い方: scripts/check-ec2.sh status|health|header|cloudfront" >&2
  exit 64
}

[ "$#" -eq 1 ] || usage
item="$1"

cd "$(dirname "$0")/.."

instance="$(aws ec2 describe-instances --profile "$PROFILE" --region "$REGION" \
  --filters "Name=tag:Name,Values=$PREFIX-api" "Name=instance-state-name,Values=running" \
  --query 'Reservations[].Instances[].InstanceId' --output text)"
if [ -z "$instance" ] || [ "$(wc -w <<<"$instance")" -ne 1 ]; then
  echo "動いているEC2（$PREFIX-api）が1台に定まりません: '${instance}'" >&2
  exit 1
fi

# EC2の中で実行する行。単一引用符の中は、Mac側では展開せずそのままEC2へ渡す
# EC2から使うIMDSの取得（プライベートIPを知るため）
IMDS='t=$(curl -fsS --max-time 5 -X PUT http://169.254.169.254/latest/api/token -H "X-aws-ec2-metadata-token-ttl-seconds: 60"); ip=$(curl -fsS --max-time 5 -H "X-aws-ec2-metadata-token: $t" http://169.254.169.254/latest/meta-data/local-ipv4)'
CODE='code() { curl -s -o /dev/null -w "%{http_code}" --max-time 10 "$@"; }'

case "$item" in
  status)
    commands=(
      'nginx -t 2>&1 | grep -v origin-header.conf || true'
      'echo "nginx: $(systemctl is-active nginx || true)"'
      'echo "eventcal-api: $(systemctl is-active eventcal-api || true)"'
    )
    ;;
  health)
    commands=(
      'curl -s --max-time 10 http://127.0.0.1/api/health; echo'
    )
    ;;
  header)
    commands=(
      "$IMDS"
      "$CODE"
      'for p in /index.html /api/health; do echo "$p ヘッダーなし: $(code http://$ip$p)"; echo "$p 誤った値: $(code -H "X-Eventcal-Origin: wrong-value" http://$ip$p)"; echo "$p 正しい値: $(code -K /root/eventcal-deploy/curl-header.conf http://$ip$p)"; done'
    )
    ;;
  cloudfront)
    domain="$(aws cloudfront list-distributions --profile "$PROFILE" \
      --query "DistributionList.Items[?Comment=='$PREFIX public environment'].DomainName" --output text)"
    if [ -z "$domain" ] || [ "$(wc -w <<<"$domain")" -ne 1 ]; then
      echo "CloudFrontのディストリビューションが1つに定まりません: '${domain}'" >&2
      exit 1
    fi
    commands=(
      "$CODE"
      "d=${domain}"
      'for p in / /api/health; do echo "https://$d$p: $(code https://$d$p)"; done'
    )
    ;;
  *)
    usage
    ;;
esac

workdir="${TMPDIR:-/tmp}/eventcal-check-ec2"
mkdir -p "$workdir"
# JSONの引用符・バックスラッシュの扱いはjqに任せる
jq -n '{commands: $ARGS.positional}' --args "set -uo pipefail" "${commands[@]}" > "$workdir/remote.json"

echo "EC2（${instance}）で確認します: ${item}"
command_id="$(aws ssm send-command --profile "$PROFILE" --region "$REGION" \
  --instance-ids "$instance" --document-name AWS-RunShellScript \
  --comment "check eventcal ${item}" --parameters "file://$workdir/remote.json" \
  --timeout-seconds 60 --query Command.CommandId --output text)"

status=Pending
for _ in $(seq 1 24); do
  sleep 5
  status="$(aws ssm get-command-invocation --profile "$PROFILE" --region "$REGION" \
    --command-id "$command_id" --instance-id "$instance" --query Status --output text 2>/dev/null || echo Pending)"
  case "$status" in
    Pending|InProgress|Delayed) ;;
    *) break ;;
  esac
done
aws ssm get-command-invocation --profile "$PROFILE" --region "$REGION" \
  --command-id "$command_id" --instance-id "$instance" \
  --query '[StandardOutputContent,StandardErrorContent]' --output text || true

if [ "$status" != Success ]; then
  echo "確認のコマンドが成功で終わりませんでした（${status}）" >&2
  exit 1
fi
