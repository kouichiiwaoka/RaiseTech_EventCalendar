---
name: check-terraform-quality
description: event_calendar（RaiseTech_EventCalendar）のinfra/terraform/・infra/bootstrap/を変更したとき、またはTerraformのコードの点検を頼まれたときに、書式・文法・差分・Lint・セキュリティ・運用面を同じ基準で確かめ、環境があるときは公開環境の実機確認まで行う。他プロジェクトやアプリ本体だけの変更には適用しない。
---

# Terraformの品質を確かめる

リポジトリルートの [CLAUDE.md](../../../CLAUDE.md)（「AWSへのデプロイ」）と [AWSデプロイ手順](../../../運用/AWSデプロイ手順.md) を先に読む。構成・費用・配置の手順の正本は手順書で、本書は点検の順序と合否の基準だけを決める。`apply`と`destroy`は本書の範囲外で、CLAUDE.mdに従う。

シェルスクリプト（`scripts/`、`infra/nginx/install-on-ec2.sh`、`user_data.sh.tftpl`の中身）とアプリの動作は、静的な点検では確かめられない。実機確認の結果で判断する。

## 秘密の扱い

- `*.tfstate`・`*.tfvars`・計画ファイルを開かない。`terraform show`、`output -raw`・`-json`、`state pull`、`console`を使わない。`plan`に`-out`を付けない。
- tflintは`terraform.tfvars`を自動で読む。Trivyは読まず、「変数の値が見つからない」という警告を出すが、検査は進む。Trivyの結果はリポジトリの外のファイルに保存し、ID・重要度・ファイルと行・題名だけを取り出す。ツールの出力全文をIssue・PRに貼らない。
- アカウントID、許可しているIP、EC2のアドレス、CloudFrontの名前をIssue・PRに書かない。

## 静的な点検

リポジトリのルートで実行する。失敗した段があっても、読み取りだけの残りの段は続け、結果をまとめて報告する。

| No | 内容 | コマンド | 合格の基準 |
|---|---|---|---|
| 1 | 書式 | `terraform fmt -check -recursive infra` | 出力なし。`terraform.tfvars`だけなら合格とみなす |
| 2 | 文法 | `terraform -chdir=infra/terraform validate`、`terraform -chdir=infra/bootstrap validate` | どちらも`Success!` |
| 3 | 差分 | `aws sts get-caller-identity --profile eventcal`で接続先を確かめてから`terraform -chdir=infra/terraform plan`、`terraform -chdir=infra/bootstrap plan -var-file=../terraform/terraform.tfvars` | エラーなし。コードを変えていなければ`No changes`。変えた場合は、作成・変更・削除・置き換えの件数と対象が変更の意図と一致する |
| 4 | Lint | `tflint --format compact --chdir=infra/terraform`、`tflint --format compact --chdir=infra/bootstrap --config=../terraform/.tflint.hcl` | 指摘0件、または全件の採否を記録済み |
| 5 | セキュリティ | `trivy config --skip-check-update --skip-dirs "**/.terraform" --format json --output <リポジトリの外>/trivy.json infra` | CRITICAL・HIGHは1件ずつ、MEDIUM以下は一覧にして、全件の採否を記録済み |
| 6 | 運用チェックリスト | 下の表 | 全項目に結果を記録済み |

- 3の`infra/bootstrap`では、`allowed_viewer_ips`が宣言されていないという警告が出る。`terraform.tfvars`を共用しているためで、問題ない。
- tflintは指摘が無いと何も表示しない。終了コード0を合格とする。
- `destroy`済みのときは、3の`infra/terraform`は全件が作成になる。変更・削除・置き換えが0件なら合格とする。
- 削除や置き換えが出たら、消えるデータ（DBの中身、EC2の中のファイルなど）を書く。意図していなければ不合格とする。
- `terraform init`が済んでいない、またはtflintのプラグインやTrivyの検査定義が無いときは、ダウンロードが要る。取得元と内容をこうくんに伝え、了承を得てから`terraform init`・`tflint --init`を実行するか、Trivyの`--skip-check-update`を外す。

Trivyの結果は次で取り出す。

```bash
jq -r '.Results[]? | .Target as $t | .Misconfigurations[]? | [.Severity, .ID, $t, .CauseMetadata.StartLine, .Title] | @tsv' <リポジトリの外>/trivy.json
```

### 運用チェックリスト

| 項目 | 確かめること |
|---|---|
| 秘密 | `.tf`・テンプレート・コメント・`output`に、パスワード・鍵・アカウントID・個人のIPアドレスが無い。`user_data`に秘密を渡していない |
| Git管理外 | `git check-ignore`で`terraform.tfvars`・`backend.hcl`・`terraform.tfstate`・`tfplan`・`.terraform`が除外されている。`git ls-files infra`に出ない |
| 計画ファイル | `tfplan`・`*.tfplan`が残っていない。残っていれば報告する |
| 公開範囲 | EC2の受信はCloudFrontのプレフィックスリストからの80番だけ、RDSの受信はEC2のセキュリティグループからの3306番だけ。22番とキーペアが無い。CloudFrontのすべての動作にIPの制限の関数が付いている |
| 作り直し | 変えると作り直しや停止になる属性（セキュリティグループの名前・説明、RDSの`identifier`、パラメータグループの名前など）を変えていない。`lifecycle`が意図どおり |
| データの保全 | RDSの`backup_retention_period`・`skip_final_snapshot`・`deletion_protection`が手順書と一致する |
| タグ | `default_tags`に`Project`・`ManagedBy`・`Repository`がある |
| 文書との整合 | `.tf`のコメント、変数の説明、手順書の構成・費用が実際のコードと合っている |

## 指摘の採否

1件ずつ「直す」「受け入れる」「保留」に分け、理由を書く。リソースの設定を変える場合と抑制のコメントを書く場合は、先にこうくんに相談する。古くなったコメントの修正は相談せずに行い、報告する。

- 直したら、1から5をやり直す。
- 恒久的に受け入れるものは、該当箇所のすぐ上に理由と`# trivy:ignore:<ID>`または`# tflint-ignore: <ルール名>`を書く。1回限りの判断はIssueに残す。

## 実機確認

`terraform -chdir=infra/terraform state list`でリソースがあるときに行う。`destroy`済みなら「未実施（環境なし）」とし、確認のためだけに`apply`しない。

| 項目 | 確認方法と期待する結果 |
|---|---|
| サービス | `scripts/check-ec2.sh status`でnginxの検査が成功し、nginxと`eventcal-api`が`active` |
| APIとDB | `scripts/check-ec2.sh health`で`db`と`status`が`ok` |
| 秘密のヘッダー | `scripts/check-ec2.sh header`で、なし・誤った値・正しい値が403・403・200 |
| 許可していないIP | `scripts/check-ec2.sh cloudfront`で403 |
| 許可したIP | 利用者のPCからCloudFrontの`/`と`/api/health`が200 |
| 直接の接続 | 利用者のPCからEC2の80番・22番とRDSの3306番へ接続できない |

## 報告

Issueと作業報告に、対象（ブランチ、未コミットの変更の有無、ツールの版）、段ごとの結果、指摘と採否、未確認の項目と理由を残す。
