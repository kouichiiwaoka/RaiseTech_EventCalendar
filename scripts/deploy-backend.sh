#!/bin/bash
# バックエンドをLinux（arm64）向けにビルドし、S3経由で公開環境のEC2へ配置して再起動する。
# 使い方：リポジトリのルートで scripts/deploy-backend.sh
# AWSプロファイル eventcal を使う。EC2とバケットはTerraformが付けた名前から探す（terraform output は使わない）。
# 配置後に /api/health が成功しなければ、前の実行ファイルへ戻して終了コード1で終わる。
# 確認はnginxを通さず8081番へ直接行う（画面を配置するまでnginxは動かないため）。
set -euo pipefail

PROFILE=eventcal
REGION=ap-northeast-1
PREFIX=raisetech-eventcal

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
workdir="${TMPDIR:-/tmp}/eventcal-deploy"
mkdir -p "$workdir"

echo "ビルドします（linux/arm64）"
(cd backend && CGO_ENABLED=0 GOOS=linux GOARCH=arm64 go build -trimpath -o "$workdir/eventcal-api" ./cmd/api)

key="backend/eventcal-api"
echo "S3へ置きます: s3://$bucket/$key"
aws s3 cp --profile "$PROFILE" --region "$REGION" --only-show-errors "$workdir/eventcal-api" "s3://$bucket/$key"

# EC2で実行する手順。秘密の値は含めない（SSMの実行履歴に残るため）
cat > "$workdir/remote.json" <<EOF
{"commands":[
"set -euo pipefail",
"init_rc=0; timeout 240 cloud-init status --wait > /dev/null || init_rc=\$?",
"if [ \$init_rc = 124 ]; then echo 'EC2の初期設定（cloud-init）が終わりません。時間をおいてやり直してください' >&2; exit 1; fi",
"if [ \$init_rc != 0 ]; then echo 'EC2の初期設定（cloud-init）に問題が出ています。配置は続けます' >&2; fi",
"cd /opt/eventcal",
"aws s3 cp --only-show-errors --region $REGION s3://$bucket/$key eventcal-api.new",
"chmod 0755 eventcal-api.new",
"if [ -f eventcal-api ]; then cp -p eventcal-api eventcal-api.prev; fi",
"mv -f eventcal-api.new eventcal-api",
"systemctl reset-failed eventcal-api || true",
"healthy() { for i in \$(seq 1 30); do if curl -fsS --max-time 5 http://127.0.0.1:8081/api/health; then echo; return 0; fi; sleep 2; done; return 1; }",
"systemctl restart eventcal-api || true",
"if healthy; then echo DEPLOY_OK; exit 0; fi",
"echo 'ヘルスチェックに失敗しました' >&2",
"journalctl -u eventcal-api -n 30 --no-pager >&2 || true",
"if [ ! -f eventcal-api.prev ]; then echo '戻す先がありません。サービスを止めます' >&2; systemctl stop eventcal-api || true; mv -f eventcal-api eventcal-api.failed; exit 1; fi",
"echo '前の実行ファイルへ戻します（DBのマイグレーションは戻りません）' >&2",
"mv -f eventcal-api.prev eventcal-api",
"systemctl reset-failed eventcal-api || true",
"systemctl restart eventcal-api || true",
"if healthy; then echo 'ROLLBACK_OK: 前の版で動いています' >&2; else echo 'ROLLBACK_FAILED: 前の版も応答しません' >&2; fi",
"exit 1"
]}
EOF

echo "EC2（${instance}）で配置と再起動をします"
command_id="$(aws ssm send-command --profile "$PROFILE" --region "$REGION" \
  --instance-ids "$instance" --document-name AWS-RunShellScript \
  --comment "deploy eventcal backend" --parameters "file://$workdir/remote.json" \
  --timeout-seconds 600 --query Command.CommandId --output text)"

# EC2側は初期設定の待ち（作った直後だけ、最長4分）・取得・再起動・ヘルス確認（接続拒否が続くと約60秒）・
# 戻しで数分かかる。終わりの状態になるまで最長10分待つ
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
