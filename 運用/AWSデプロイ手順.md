# AWSデプロイ手順

公開環境（[技術構成書第2.2節](../技術構成書.md#22-公開環境aws)）をTerraformで作る・変える・消すときの手順。実行のルール（承認が要る操作、読んではいけないファイル）は [CLAUDE.md](../CLAUDE.md) の「AWSへのデプロイ」が正本。

## 現在作成済みのもの

2026年12月7日に`network.tf`のネットワークを作成した（#71）。どれも無料のリソースで、月額は0USD。

| リソース | 内容 |
|---|---|
| VPC | `10.20.0.0/16`。DNSの名前解決を有効にする |
| パブリックサブネット | `10.20.1.0/24`（ap-northeast-1a）。EC2用。IGWへのルートを持つ。パブリックIPv4は自動で付けない |
| プライベートサブネット | `10.20.11.0/24`（1a）と`10.20.12.0/24`（1c）。RDS用。VPC内のルートだけを持つ |
| セキュリティグループ`raisetech-eventcal-ec2` | 受信は80番をCloudFrontのプレフィックスリストからだけ。22番は開けない。送信は全許可 |
| セキュリティグループ`raisetech-eventcal-rds` | 受信は3306番をEC2のセキュリティグループからだけ。送信なし |
| 既定のセキュリティグループ | 規則を空にして使わない |

2026年12月7日に`rds.tf`のDBを作成した（#73）。月額の目安は約21USD（RDS約18USD、ストレージ約2.8USD、Secrets Manager 0.4USD）。

| リソース | 内容 |
|---|---|
| DBサブネットグループ`raisetech-eventcal-db` | プライベートサブネット2つ（1a・1c） |
| パラメータグループ`raisetech-eventcal-mysql97` | `require_secure_transport=1`（TLSなしの接続を拒否する） |
| RDS`raisetech-eventcal-db` | MySQL 9.7.4（自動マイナーアップグレードなし）、`db.t4g.micro`、gp3 20GB、暗号化あり、シングルAZ（1a）、パブリックアクセスなし、DB名`eventcal`、ユーザー`eventcal_admin` |
| Secrets Manager | マスターパスワード。RDSが作成・管理し、Terraformのファイルとstateにはパスワードが入らない |

自動バックアップは使わない（保持期間0日、こうくんの決定）。destroyや作り直しでDBの中身は消え、ポイントインタイム復元もできない。後で保持期間を1日以上に変えると、変更時にDBが一時停止する。削除保護は付けず、destroyで消せる。メンテナンスウィンドウは指定せずAWSに任せる。パラメータグループの名前は変えると作り直しになるため変えない。

NATゲートウェイは費用がかかるため作らない。CloudFrontのプレフィックスリストはセキュリティグループの規則数を約55件分使うため、EC2のグループに443番などを足すときは別のグループに分ける。NATが無いため、EC2はパブリックIPv4を付けないと外へ出られず、Session Manager・パッケージの取得・Secrets Managerが使えない。EC2の段でパブリックIPv4を1つ付ける前提とし、月約3.6USDかかる。セキュリティグループの名前と説明は変えると作り直しになるため変えない。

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

stateはMacのローカルの`infra/terraform/terraform.tfstate`に置く。`.gitignore`で除外し、コミットしない。stateを失うと、Terraformで作ったリソースを手で探して消すことになる。

### stateのバックアップ

`apply`のたびに、終わった後でstateをリポジトリの外へ日時付きでコピーする。同じ日に何度`apply`しても上書きしないよう、名前は年月日と時分にする（例：`terraform.tfstate.20261207-1530`）。RDSのパスワードはSecrets Managerで管理するためstateに入らないが、後の段で秘密が入ることに備え、ファイルを開かない・表示しない・共有しない。

```bash
mkdir -m 700 -p ~/Backups/eventcal-tfstate
```

```bash
cp -n infra/terraform/terraform.tfstate ~/Backups/eventcal-tfstate/terraform.tfstate.20261207-1530
```

```bash
chmod 600 ~/Backups/eventcal-tfstate/terraform.tfstate.20261207-1530
```

日付の部分はその日に合わせて書き換える。Terraformは`apply`の直前の状態を`terraform.tfstate.backup`に残すが、同じフォルダにあるため、Macの故障やフォルダの誤削除には備えにならない。Time Machineの対象にもなるため、Time Machineのバックアップは暗号化しておく。戻すときは、コピーした中で最新のものを`infra/terraform/terraform.tfstate`へコピーしてから`plan`を実行し、「No changes」になることを確かめる。stateの置き場所（backend）を変えるときは、こうくんに確認してから行う（CLAUDE.md）。

## リソース名とタグ

- リソース名は`raisetech-eventcal`を頭に付ける（`locals.tf`の`name_prefix`）。
- 全リソースに`default_tags`で`Project = raisetech-eventcal`、`ManagedBy = terraform`、`Repository = RaiseTech_EventCalendar`を付ける。費用は`Project`タグで区別する。
- `Project`は「コスト配分タグ」として2026年12月7日に有効にした。Cost Explorerでタグごとの費用を見られるようになるまでは、有効にしてから最大24時間ほどかかる。有効にしたのは`Project`だけ。
- 有効になっているかは次のコマンドで確かめ、状態が`Active`なら有効。コンソールでは「Billing and Cost Management」の「コスト配分タグ」で見られる。

```bash
aws ce list-cost-allocation-tags --profile eventcal --tag-keys Project
```

## 費用の通知（AWS Budgets）

アカウントに既にある予算を使い、Terraformでは管理しない。2026年12月6日に`eventcal`で確認した内容は次のとおり。

| 項目 | 値 |
|---|---|
| 予算名 | My Monthly Cost Budget |
| 種類・期間 | コスト・月ごと |
| 上限 | 1USD |
| 対象 | アカウント全体（RaiseTech_TaskManagerの費用も含む） |
| 通知 | 実績が85%を超えたとき、実績が100%を超えたとき、予測が100%を超えたとき |

上限1USDは、RDSやEC2を作ると毎月超える（費用の目安は[技術構成書第2.2節](../技術構成書.md#費用の目安)）。RDSを作る段（#73）で、こうくんの判断により予算は変えずに残し、通知が来てから上限を上げることにした。作成した月の途中から「予測が100%を超えた」通知が出て、数日で実績の85%・100%の通知も出る想定。
