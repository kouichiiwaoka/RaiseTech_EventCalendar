#!/bin/bash
# 画面（Vue）をビルドし、nginxの設定（infra/nginx/nginx.conf）と一緒にS3経由で公開環境のEC2へ配置する。
# 使い方：リポジトリのルートで scripts/deploy-frontend.sh
# AWSプロファイル eventcal を使う。EC2とバケットはTerraformが付けた名前から探す（terraform output は使わない）。
# EC2の中の処理は infra/nginx/install-on-ec2.sh。設定の検査と、反映した後の画面とAPIの応答の確認まで行い、
# 失敗したら前の設定・前のヘッダーの値・前の版に戻して終了コード1で終わる（初回はnginxを止めて終わる）。
# 秘密のヘッダーの値はEC2がSSMパラメータから読む。このスクリプトとsend-commandには値を書かない。
set -euo pipefail

PROFILE=eventcal
REGION=ap-northeast-1
PREFIX=raisetech-eventcal
PARAM="/$PREFIX/origin-header"

cd "$(dirname "$0")/.."

account="$(aws sts get-caller-identity --profile "$PROFILE" --query Account --output text)"
bucket="$PREFIX-artifacts-$account"
instance="$(aws ec2 describe-instances --profile "$PROFILE" --region "$REGION" \
  --filters "Name=tag:Name,Values=$PREFIX-api" "Name=instance-state-name,Values=running" \
  --query 'Reservations[].Instances[].InstanceId' --output text)"
if [ -z "$instance" ] || [ "$(wc -w <<<"$instance")" -ne 1 ]; then
  echo "動いているEC2（$PREFIX-api）が1台に定まりません: '$instance'" >&2
  exit 1
fi

# 作業用の一時フォルダ（リポジトリの外）。毎回上書きし、削除はしない
workdir="${TMPDIR:-/tmp}/eventcal-deploy-frontend"
mkdir -p "$workdir"

echo "画面をビルドします"
(cd frontend && npm run build)
# --no-xattrs：macOSの拡張属性を入れない（EC2側のtarが警告を出すため）
COPYFILE_DISABLE=1 tar -czf "$workdir/site.tar.gz" --no-xattrs -C frontend/dist .

echo "S3へ置きます: s3://$bucket/frontend/"
for pair in "$workdir/site.tar.gz:site.tar.gz" "infra/nginx/nginx.conf:nginx.conf" "infra/nginx/install-on-ec2.sh:install-on-ec2.sh"; do
  aws s3 cp --profile "$PROFILE" --region "$REGION" --only-show-errors "${pair%%:*}" "s3://$bucket/frontend/${pair##*:}"
done

cat > "$workdir/remote.json" <<EOF
{"commands":[
"set -euo pipefail",
"aws s3 cp --only-show-errors --region $REGION s3://$bucket/frontend/install-on-ec2.sh /root/eventcal-install-on-ec2.sh",
"bash /root/eventcal-install-on-ec2.sh $bucket $PARAM $REGION"
]}
EOF

echo "EC2（${instance}）で配置します"
command_id="$(aws ssm send-command --profile "$PROFILE" --region "$REGION" \
  --instance-ids "$instance" --document-name AWS-RunShellScript \
  --comment "deploy eventcal frontend" --parameters "file://$workdir/remote.json" \
  --timeout-seconds 300 --query Command.CommandId --output text)"

# EC2側は、作った直後だけ初期設定の完了を最長4分待つ。終わりの状態になるまで最長10分待つ
status=Pending
for _ in $(seq 1 120); do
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

case "$status" in
  Success) ;;
  Pending|InProgress|Delayed)
    echo "状態が確定しませんでした（${status}）。EC2の中ではまだ動いている可能性があります。次で確かめてください：" >&2
    echo "  aws ssm get-command-invocation --profile $PROFILE --region $REGION --command-id $command_id --instance-id $instance" >&2
    exit 1
    ;;
  *)
    echo "配置に失敗しました（${status}）" >&2
    exit 1
    ;;
esac
echo "配置しました"
