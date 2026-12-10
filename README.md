# イベントカレンダー

個人の予定を管理するカレンダーアプリです。画面から予定を操作できるほか、付属のMCPサーバーを登録すると、Claude Codeに日本語で頼んで予定を追加・変更・削除できます。

## デモ

予定はすべて架空のものです。

### 画面から操作する

月表示から予定を追加し、編集、週・日表示への切り替え、削除、ゴミ箱からの復元までを行います。

![画面で予定を追加・編集・削除・復元するデモ](images/demo-ui.gif)

### Claude Codeから操作する

右のClaude Codeに、12月18日15時からの打ち合わせの追加と、16時への変更を頼みます。どちらも左のカレンダーに反映されます。カレンダーは30秒ごとに更新されるため、待ち時間は省いています。

![Claude Codeに頼んで予定を追加・変更するデモ](images/demo-mcp.gif)

## できること

- 月・週・日表示で予定を見る
- 予定の追加・編集・削除。終日、日をまたぐ予定、繰り返し（毎日・毎週・毎月・毎年）に対応し、繰り返しは「この予定のみ」か「すべての予定」を選んで変えられる
- 削除した予定をゴミ箱から30日以内に元に戻す
- 色付きのカテゴリで予定を分ける
- Claude CodeからMCPで予定を参照・検索・追加・編集・削除・復元する

画面の詳しい動きは[frontend/README.md](frontend/README.md)、APIとMCPサーバーは[backend/README.md](backend/README.md)にあります。

## 使っている技術

| 場所 | 技術とバージョン |
|---|---|
| 画面 | Vue 3.5.47、TypeScript 6.0.3、Vite 8.4.1 |
| APIとMCPサーバー | Go 1.27.4、MCP公式Go SDK 1.9.0 |
| データベース | MySQL 9.7.4 |
| 公開環境 | AWS（CloudFront、EC2、RDS）、Terraform 1.17（1.17.2以降）、Terraform用のAWSプロバイダ6.75.0 |

選んだ理由と、テストなどに使う道具のバージョンは[技術構成書](技術構成書.md)にあります。

## 工夫したところ

アプリを作るだけでなく、作業の進め方と記録の残し方にも力を入れました。

### 計画からテストまでをスキルでつなぐ

Claude Codeのスキルを作り、Issue単位で計画、実装、テスト、仕上げのレビューまでを続けて進められるようにしました。

| 段階 | スキル | 行うこと |
|---|---|---|
| 計画と実装 | [plan-and-make](.claude/skills/plan-and-make/SKILL.md) | 仕様と今の実装を照らし合わせて計画を作り、別のAI（サブエージェント）のレビューを受けてから実装する |
| テスト | [plan-and-run-tests](.claude/skills/plan-and-run-tests/SKILL.md) | 計画で決めたテスト項目を実行する。大事な項目は、わざと実装を壊してテストが失敗することも確かめる |
| 仕上げ | [review-feature-quality](.claude/skills/review-feature-quality/SKILL.md) | 完成した差分のレビューを受け、文書に反映する |

`plan-and-make`を呼び出すと、残りの2つまで順に進みます。各段階の結果はIssueに残します。

### 親子のIssueで後から追えるようにする

バックエンド、フロントエンド、AWSの作業を分け、機能ごとにIssueを作りました。作業の数が多い[画面の構築](https://github.com/kouichiiwaoka/RaiseTech_EventCalendar/issues/21)と[AWSの環境構築](https://github.com/kouichiiwaoka/RaiseTech_EventCalendar/issues/68)は、親Issueに作業の順番をチェックリストで書き、子Issueを1つずつ進めています。親Issueを開けば、どこまで終わり、次に何をするかが分かります。なぜそう作ったかは、子Issueに残した計画とレビューの記録からたどれます。

### 残った課題を次のIssueへ引き継ぐ

Issueに「引き継ぎ」欄を設け、作業中に見つかった課題や確かめられなかったことを次のIssueへ移しています。次のIssueがまだ無いときは親Issueに書いておき、Issueを作るときに移します。例えば、画面とCloudFrontの作業で残った確認は、[本番公開前の確認](https://github.com/kouichiiwaoka/RaiseTech_EventCalendar/issues/82)のIssueに集め、1件ずつ確かめるか、対応しない理由を書いて終えました。

詳しいルールは[Git運用](運用/Git運用.md)にあります。

## AWSで動かす

アプリはAWSの東京リージョンで動きます。ブラウザとMCPサーバーはどちらもCloudFrontのURLへHTTPSで接続し、CloudFrontは許可したIPアドレスからの通信だけをEC2へ渡します。EC2ではnginxが画面のファイルを返し、`/api`への通信をGoのバックエンドへ転送します。予定はRDSのMySQLに保存します。構成図は[技術構成書](技術構成書.md#22-公開環境aws)にあります。

AWSのリソースはTerraformで作り、バックエンドと画面はスクリプトでEC2へ配置します。費用は月に約33USD（RDS約21USD、EC2約12.4USD）が目安で、使わない期間は環境ごと消して費用を抑えます。

以下のコマンドは、リポジトリのルートで実行します。各手順の詳細と失敗したときの動きは[AWSデプロイ手順](運用/AWSデプロイ手順.md)にあります。

### 必要なもの

- AWSアカウントと、`aws login`が使える版のAWS CLI
- Terraform 1.17（1.17.2以降）
- Go 1.27（バックエンドとMCPサーバーのビルドに使う）
- Node.js（22.18以降の22系、または24.12以降）とnpm（画面のビルドに使う）

配置のスクリプトはmacOSで使う前提です。

### 初回の準備

1. AWSにサインインし、使うアカウントにつながっていることを確かめます。
   ```sh
    aws login --profile eventcal
    aws sts get-caller-identity --profile eventcal
   ```
2. `infra/terraform/terraform.tfvars.example`を同じフォルダの`terraform.tfvars`へコピーし、アカウントIDと、接続を許可するIPv4アドレスを書きます。
3. `infra/terraform/backend.hcl.example`を同じフォルダの`backend.hcl`へコピーし、バケット名のアカウントIDを書き換えます。
4. Terraformのstateを置くS3バケットを作ります。バケットが既にあれば不要です。
   ```sh
    terraform -chdir=infra/bootstrap init
    terraform -chdir=infra/bootstrap apply -var-file=../terraform/terraform.tfvars
   ```
5. Terraformを初期化し、画面の依存パッケージを入れます。
   ```sh
    terraform -chdir=infra/terraform init -backend-config=backend.hcl
    npm --prefix frontend install
   ```

`terraform.tfvars`と`backend.hcl`はコミットしません。

### 公開する

変更内容を確かめてから、AWSのリソースを作ります。`apply`を実行すると料金がかかり始めます。

```sh
terraform -chdir=infra/terraform plan
terraform -chdir=infra/terraform apply
```

続けて、バックエンドと画面を配置します。テーブルはバックエンドの起動時に作られます。

```sh
scripts/deploy-backend.sh
scripts/deploy-frontend.sh
```

公開環境の名前を次のコマンドで調べ、ブラウザで`https://<表示された名前>/`を開きます。名前は環境を作り直すと変わります。

```sh
terraform -chdir=infra/terraform output cloudfront_domain_name
```

### 更新する

| 変えたもの | 実行すること |
|---|---|
| バックエンド | `scripts/deploy-backend.sh` |
| 画面、nginxの設定 | `scripts/deploy-frontend.sh` |
| 接続を許可するIPアドレス | `terraform.tfvars`の`allowed_viewer_ips`を書き換えて`terraform -chdir=infra/terraform apply` |
| AWSの構成 | `terraform -chdir=infra/terraform plan`で確かめてから`apply`。EC2を作り直した場合は、配置のスクリプトを2つとも実行する |

### 動いているか確かめる

```sh
scripts/check-ec2.sh status   # nginxとバックエンドの稼働状態
scripts/check-ec2.sh health   # APIとDBの接続状態
```

ブラウザに403と表示されるときは、自分のIPアドレスが許可したものから変わっていないかを確かめます。

### 環境を消す

`destroy`を実行すると、登録した予定とカテゴリもすべて消えます。DBの自動バックアップは取っていないため、元に戻せません。stateを置くS3バケットは残ります。

```sh
terraform -chdir=infra/terraform destroy
```

## Claude Codeから使う

MCPサーバーは自分のPCで動き、公開環境のAPIに接続します。リポジトリのルートでビルドし、`xxxx.cloudfront.net`を公開環境の名前に置き換えて登録します。

```sh
go -C backend build -o bin/eventcal-mcp ./cmd/mcp
claude mcp add eventcal -e EVENTCAL_API_BASE_URL=https://xxxx.cloudfront.net -- "$PWD/backend/bin/eventcal-mcp"
```

既に登録してある場合や、環境を作り直して名前が変わった場合は、`claude mcp remove eventcal`を実行してから登録し直します。

登録後は「来週の予定を教えて」「12月18日の15時から1時間、打ち合わせを入れて」のように頼めます。画面には、開いたままでも30秒以内に反映されます。

## 利用上の制限

- 利用者は1人の前提です。ログインは無く、つながる人は全員が同じ予定を見て変更できます。
- 公開環境は、許可したIPアドレスからしか開けません。
- 日時は日本時間だけを扱います。
- 予定の通知、ほかの人との共有、外部カレンダーとの連携はありません。
- キーワード検索はAPIとMCPだけで使えます。画面に検索欄はありません。

画面ごとの細かい制限は[frontend/README.md](frontend/README.md)にあります。

## 文書

| 知りたいこと | 文書 |
|---|---|
| 何を作るか、何を作らないか | [要件定義書](要件定義書.md)、[受入条件](受入条件.md) |
| 機能と入力のルール、MCPツール | [機能仕様書](機能仕様書.md) |
| 画面の配置と操作 | [画面設計書](画面設計書.md) |
| テーブルの構造 | [データベース設計書](データベース設計書.md) |
| 技術の選定理由と構成 | [技術構成書](技術構成書.md) |
| AWSへの公開手順の詳細 | [AWSデプロイ手順](運用/AWSデプロイ手順.md) |
| アプリ全体の仕組みの解説 | [アプリ全体の仕組み](学習メモ/アプリ全体の仕組み.md) |
| 開発の進め方 | [Git運用](運用/Git運用.md)、[テスト運用ルール](運用/テスト運用ルール.md) |
