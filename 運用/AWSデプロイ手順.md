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

2026年12月7日に`ec2.tf`のEC2と関連する物を作成した（#75）。月額の目安は約12.4USD（EC2約7.9USD、パブリックIPv4約3.65USD、EBS 8GB約0.8USD、S3はほぼ0）。

| リソース | 内容 |
|---|---|
| EC2`raisetech-eventcal-api` | Amazon Linux 2023（arm64）、`t4g.micro`、パブリックサブネット（1a）、パブリックIPv4を1つ（停止・起動で値が変わる）、キーペアなし、IMDSv2だけ、ルートボリュームはgp3で暗号化あり |
| IAMロール`raisetech-eventcal-ec2` | Session Manager（`AmazonSSMManagedInstanceCore`）、RDSのシークレット1件の読み取り、S3バケットの`backend/`の下の取得 |
| S3バケット`raisetech-eventcal-artifacts-<アカウントID>` | バックエンドの実行ファイルの受け渡し用。非公開。destroyで中身ごと消える |
| シークレットのローテーション設定 | RDSのシークレットの自動ローテーションの間隔を上限の1000日にする |

EC2の中の構成は次のとおり。初回起動時のuser_data（`infra/terraform/templates/user_data.sh.tftpl`）で作る。

| 物 | 内容 |
|---|---|
| nginx | 80番で受け、`/api/`を127.0.0.1:8081へ転送する。それ以外は404（画面の配置は次の段） |
| systemdの`eventcal-api` | 専用ユーザー`eventcal`で`/opt/eventcal/start.sh`を動かす。再起動時も自動で起動し、失敗したら5秒後に再起動する |
| `/opt/eventcal/start.sh` | Secrets Managerからユーザー名とパスワードを読み、環境変数にだけ置いて実行ファイルへ置き換わる。パスワードはファイル・ログに残さない |
| `/etc/eventcal/eventcal.env` | 秘密を含まない設定（DBの接続先、シークレットのARN、CA証明書のパス） |
| `/etc/eventcal/rds-ca.pem` | RDSのCA証明書（東京リージョンの束）。バックエンドはこれで証明書を確かめ、TLSでRDSへ接続する |

user_dataは初回起動時に1回だけ動く。`lifecycle`でAMIとuser_dataの変更を無視するため、変えても既存のEC2には反映されない。user_dataを変えた場合は、同じ変更をSession Managerで手で反映するか、EC2を作り直す。user_dataはEC2の中やAWSのAPIから読めるため、秘密の値を入れない。

バックエンドは起動時に1回だけパスワードを読む。ローテーションの間隔は1000日にしたが、ローテーションや手動でのパスワード変更の後は、`sudo systemctl restart eventcal-api`で読み直すまで新しいDB接続が失敗する。DBにはマスターユーザー`eventcal_admin`で接続している。

NATゲートウェイは費用がかかるため作らない。CloudFrontのプレフィックスリストはセキュリティグループの規則数を約55件分使うため、EC2のグループに443番などを足すときは別のグループに分ける。NATが無いため、EC2はパブリックIPv4を付けないと外へ出られず、Session Manager・パッケージの取得・Secrets Managerが使えない。EC2にはパブリックIPv4を1つ付けている（月約3.6USD）。OSの中ではsshdが22番を待ち受けているが、セキュリティグループで閉じ、キーペアも付けないため接続できない。セキュリティグループの名前と説明は変えると作り直しになるため変えない。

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

`infra/terraform/backend.hcl.example`を`backend.hcl`へコピーし、stateのバケット名のアカウントIDを書き換える。`backend.hcl`もコミットしない。

## 実行

作業ディレクトリはリポジトリのルートとし、`-chdir`で`infra/terraform`を指定する。

| 操作 | コマンド |
|---|---|
| 初期化 | `terraform -chdir=infra/terraform init -backend-config=backend.hcl` |
| 書式の確認 | `terraform -chdir=infra/terraform fmt -check -recursive` |
| 構文の確認 | `terraform -chdir=infra/terraform validate` |
| 変更内容の確認 | `terraform -chdir=infra/terraform plan` |
| 反映 | `terraform -chdir=infra/terraform apply` |

`plan`には`-out`を付けない。計画ファイルには秘密の値が平文で入ることがある。`apply`の前に、作成・変更・削除されるもの、置き換えの有無、月額の目安を報告する（CLAUDE.md）。

## バックエンドの配置

EC2を作った後と、バックエンドを変えた後に、リポジトリのルートで実行する。

```bash
scripts/deploy-backend.sh
```

Linux（arm64）向けにビルドしてS3へ置き、Session Managerの`send-command`でEC2に取得・再起動させる。再起動後に`/api/health`が成功しなければ、前の実行ファイルへ戻し、前の版が応答するかを確かめて失敗で終わる（出力の`ROLLBACK_OK`か`ROLLBACK_FAILED`で分かる）。戻す先が無いとき（初回）は、サービスを止めて失敗で終わる。EC2側の処理は最長10分待つ。

起動時にgooseが未適用のマイグレーションを適用する。実行ファイルを前の版へ戻してもDBのテーブルは戻らないため、テーブルを変えるマイグレーションを含む版で失敗した場合、前の版でも動かないことがある。`send-command`の内容と出力はAWS側の実行履歴に残るため、秘密の値をコマンドに書かない。

## EC2の中の確認

22番は開けないため、Session Managerで入る。Macに[Session Managerプラグイン](https://docs.aws.amazon.com/systems-manager/latest/userguide/session-manager-working-with-install-plugin.html)が必要。

```bash
aws ssm start-session --profile eventcal --region ap-northeast-1 --target <インスタンスID>
```

インスタンスIDは`terraform -chdir=infra/terraform output ec2_instance_id`で分かる。中では次を使う。

| 確認すること | コマンド |
|---|---|
| APIの状態 | `curl http://127.0.0.1/api/health` |
| サービスの状態とログ | `systemctl status eventcal-api`、`journalctl -u eventcal-api` |
| 初回起動時の設定の結果 | `cloud-init status --long`、`/var/log/cloud-init-output.log` |

## stateの置き場所

`infra/terraform`のstateは、S3バケット`raisetech-eventcal-tfstate-<アカウントID>`の`infra/terraform.tfstate`に置く（2026年12月7日にローカルから移した）。stateを失うと、Terraformで作ったリソースを手で探して消すことになる。同時に2つの`apply`が走らないよう、S3のロックファイル（`use_lockfile`）で排他する。

バケットは`infra/bootstrap/`の別の構成で作る。`infra/terraform`で管理すると、`destroy`でstateの置き場所ごと消えるためである。`infra/terraform`を`destroy`しても、このバケットは残す（`prevent_destroy`）。料金は月0.01USD未満。`infra/bootstrap`のstateはローカルの`infra/bootstrap/terraform.tfstate`（コミットしない）で、中身はバケットの設定だけのため、失っても`terraform import`で取り込み直せる。

```bash
terraform -chdir=infra/bootstrap init
```

```bash
terraform -chdir=infra/bootstrap plan -var-file=../terraform/terraform.tfvars
```

### stateのバックアップ

手でのコピーはしない。バケットのバージョニングで`apply`のたびに前のstateが版として残り、90日後に消える。暗号化され、公開はブロックしている。stateにはRDSのパスワードは入らない（Secrets Managerで管理する）が、後の段で秘密が入ることに備え、ファイルを開かない・表示しない・共有しない。

誤った変更から戻すときは、AWSコンソールのS3でバケットの「バージョンを表示」から前の版を選び、こうくんが戻す。戻した後に`plan`を実行し、意図した状態になることを確かめる。stateの置き場所（backend）を変えるときは、こうくんに確認してから行う（CLAUDE.md）。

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
