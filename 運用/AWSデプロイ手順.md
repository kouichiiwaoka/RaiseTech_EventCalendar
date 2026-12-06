# AWSデプロイ手順

公開環境（[技術構成書第2.2節](../技術構成書.md#22-公開環境aws)）をTerraformで作る・変える・消すときの手順。実行のルール（承認が要る操作、読んではいけないファイル）は [CLAUDE.md](../CLAUDE.md) の「AWSへのデプロイ」が正本。

## 現在作成済みのもの

`infra/terraform/`にはプロバイダの設定だけがあり、AWS上のリソースはまだ作らない。`plan`は「No changes」になる。

## 準備

### AWSプロファイル

接続にはプロファイル`eventcal`だけを使う。RaiseTech_TaskManagerの`taskmanager`は同じアカウントを指すが使わない。`eventcal`は、AWSコンソールのサインインで認証する`aws login`で作る。

```bash
aws login --profile eventcal
```

認証の期限が切れたら同じコマンドで入り直す。

### 接続先の確認

Terraformを動かす前に、想定したアカウントに接続していることを確かめる。結果のアカウントIDは`terraform.tfvars`の値と同じになる。報告やIssueにはアカウントIDを書かない。

```bash
aws sts get-caller-identity --profile eventcal
```

`providers.tf`の`allowed_account_ids`で、`terraform.tfvars`の`aws_account_id`と違うアカウントに接続した場合は`plan`の時点で止まる。

### 変数ファイル

`infra/terraform/terraform.tfvars.example`を`terraform.tfvars`へコピーし、`aws_account_id`に12桁のアカウントIDを書く。アカウントIDはルートユーザーとIAMユーザーで共通の値。`terraform.tfvars`はコミットしない（`.gitignore`で除外済み）。秘密の値は書かない。

## 実行

作業ディレクトリはリポジトリのルートとし、`-chdir`で`infra/terraform`を指定する。

| 操作 | コマンド |
|---|---|
| 初期化 | `terraform -chdir=infra/terraform init` |
| 書式の確認 | `terraform -chdir=infra/terraform fmt -check -recursive` |
| 構文の確認 | `terraform -chdir=infra/terraform validate` |
| 変更内容の確認 | `terraform -chdir=infra/terraform plan` |
| 反映 | `terraform -chdir=infra/terraform apply` |

`plan`には`-out`を付けない。計画ファイルには秘密の値が平文で入ることがある。`apply`の前に、作成・変更・削除されるもの、置き換えの有無、月額の目安を報告する（CLAUDE.md）。

## stateの置き場所

stateはMacのローカルの`infra/terraform/terraform.tfstate`に置く。`.gitignore`で除外し、コミットしない。stateを失うと、Terraformで作ったリソースを手で探して消すことになる。費用のかかるリソースを作る前に、バックアップの方法をこの文書に書く。stateの置き場所（backend）を変えるときは、こうくんに確認してから行う（CLAUDE.md）。

## リソース名とタグ

- リソース名は`raisetech-eventcal`を頭に付ける（`locals.tf`の`name_prefix`）。
- 全リソースに`default_tags`で`Project = raisetech-eventcal`、`ManagedBy = terraform`、`Repository = RaiseTech_EventCalendar`を付ける。費用は`Project`タグで区別する。
- Cost Explorerでタグごとの費用を見るには、Billingのコンソールで`Project`を「コスト配分タグ」として有効にする。タグ付きのリソースができるまでは選べない。

## 費用の通知（AWS Budgets）

アカウントに既にある予算を使い、Terraformでは管理しない。2026年12月6日に`eventcal`で確認した内容は次のとおり。

| 項目 | 値 |
|---|---|
| 予算名 | My Monthly Cost Budget |
| 種類・期間 | コスト・月ごと |
| 上限 | 1USD |
| 対象 | アカウント全体（RaiseTech_TaskManagerの費用も含む） |
| 通知 | 実績が85%を超えたとき、実績が100%を超えたとき、予測が100%を超えたとき |

上限1USDは、RDSやEC2を作ると毎月超える（費用の目安は[技術構成書第2.2節](../技術構成書.md#費用の目安)）。費用のかかるリソースを作る前に、上限を見直すかタグで絞った予算を足すかを決める。
