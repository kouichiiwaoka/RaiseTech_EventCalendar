# AWS構成の確認ガイド — Terraformで作った物をAWSコンソールで確かめる

更新日：2026年12月10日

この資料は、インフラを学び始めた人向けに、TerraformでAWSに作った物を説明します。あわせて、AWSコンソール（ブラウザの管理画面）のどこを見れば「何ができて、何ができないか」を確かめられるかをまとめます。構成の正本は[技術構成書第2.2節](../技術構成書.md#22-公開環境aws)、認証の設定・コマンドの手順・費用は[AWSデプロイ手順](../運用/AWSデプロイ手順.md)、アプリ側の仕組みは[アプリ全体の仕組み](アプリ全体の仕組み.md)を参照してください。

Terraformのファイルは[infra/terraform/](../infra/terraform/)にあります。コンソールでは、右上のリージョンを「アジアパシフィック（東京）」（ap-northeast-1）にしてから見ます。リージョンが違うと何も表示されません。メニュー名は画面の改修で変わることがあるため、見つからないときは上部の検索欄にサービス名（VPC、EC2、RDSなど）を入れます。

> コンソールは「見る」ためだけに使います。作成・変更・削除はTerraformで行います。コンソールで設定を変えると、Terraformのファイルと実物がずれ、次の`terraform apply`で元に戻されたり、思わぬ変更が起きたりします。

公開環境は、ネットワーク（第3章）、RDS（第4章）、EC2（第5章）、CloudFrontとアクセス制限（第6章）でできています。2026年12月10日の時点では`destroy`で消してあり、コンソールを見ても表示されません。この資料の確認は、[AWSデプロイ手順](../運用/AWSデプロイ手順.md)で作り直した後に行います。

## 1. 全体の図

![AWS構成図（公開環境）](図/AWS構成図.svg)

図の元データは[AWS構成図.drawio](図/AWS構成図.drawio)です。draw.ioで編集したら、同じ内容を`AWS構成図.svg`に書き出し直します。下は同じ構成を文字で表したものです。

```text
利用者のPC（ブラウザ・MCPサーバー）
   │ HTTPS
   ▼
CloudFront xxxx.cloudfront.net … 許可したIP以外は403（CloudFront Functions）
   │ HTTP 80 ＋ 秘密のヘッダー … CloudFrontからの通信だけ通す
   ▼
インターネットゲートウェイ（VPCの出入口）
   │
VPC 10.20.0.0/16（このプロジェクト専用のネットワーク）
 ├─ パブリックサブネット 10.20.1.0/24（1a）… インターネットへの経路あり
 │    └─ EC2（ec2のSG、EIP）… nginxが画面を返し、/api/ をバックエンドへ渡す。
 │          │                    秘密のヘッダーが無い通信は403。22番は開けず、Session Managerで入る
 │          │  3306番（MySQL）
 │          ▼  ※「ec2のSGが付いたサーバーから」だけ許可
 └─ プライベートサブネット 10.20.11.0/24（1a）・10.20.12.0/24（1c）… インターネットへの経路なし
      └─ RDS for MySQL（rdsのSG）… 1aに作成済み
```

ポイントは次の3つです。

- EC2は外から届く場所（パブリック）、RDSは外から届かない場所（プライベート）に置きます。
- 通信を許可するかどうかは、セキュリティグループ（SG）という許可リストで決めます。
- 入口はCloudFrontだけです。IPの制限（CloudFront Functions）、SGのプレフィックスリスト、nginxの秘密のヘッダーの3つで、他の経路をふさいでいます。

## 2. 用語（この資料で使うもの）

| 用語 | 意味 |
|---|---|
| VPC | AWSの中に作る、自分専用のネットワーク |
| CIDR | `10.20.0.0/16`のような、IPアドレスの範囲の書き方。`/16`は約6万5千個、`/24`は256個 |
| サブネット | VPCをさらに区切った範囲。1つのAZ（データセンターの区画）に属する |
| パブリック / プライベートサブネット | インターネットゲートウェイへの経路（ルート）があるかどうかの違い。名前ではなくルートテーブルで決まる |
| インターネットゲートウェイ（IGW） | VPCとインターネットをつなぐ出入口 |
| ルートテーブル | 「この宛先へはここを通る」という道案内の表 |
| NATゲートウェイ | プライベートサブネットから外へ出るための出口。月数千円かかるため使わない |
| セキュリティグループ（SG） | サーバーやDBに付ける通信の許可リスト。書いていない通信はすべて拒否される。行きを許可すれば、その返事は自動で通る |
| プレフィックスリスト | IPアドレスの範囲をまとめた一覧。CloudFrontの送信元の一覧はAWSが管理し、自動で更新される |
| タグ | リソースに付ける名札。`Project = raisetech-eventcal`で、前の課題（TaskManager）と費用を分ける |
| CloudFront | AWSの配信の仕組み。世界中の拠点で受けて、後ろのサーバー（オリジン）へ渡す。HTTPSの証明書が最初から付く |
| ディストリビューション | CloudFrontの設定のまとまり。`xxxx.cloudfront.net`の名前が1つ割り当てられる |
| 動作（ビヘイビア） | パスごとの扱いの設定。このプロジェクトは`/api/*`と、それ以外（画面）の2つ |
| CloudFront Functions | CloudFrontの入口で動く小さなJavaScript。ここで接続元のIPを見て、許可外なら403を返す |
| オリジン | CloudFrontが中身を取りに行く先。このプロジェクトではEC2 |
| EIP（Elastic IP） | 固定のパブリックIPv4アドレス。EC2を停止・起動してもアドレスが変わらない |
| SSMパラメータストア | 設定値の置き場。`SecureString`にすると暗号化して保存され、EC2はIAMロールの権限で読む |

## 3. ネットワーク（#71）

### 3-1. Terraformで作った物

すべて[network.tf](../infra/terraform/network.tf)にあります。置いておくだけでは料金はかかりません。

| 作った物 | 名前（コンソールのName） | 設定の要点 |
|---|---|---|
| VPC | `raisetech-eventcal-vpc` | 10.20.0.0/16。DNSの名前解決とホスト名を有効にする（Session ManagerとRDSの接続先の名前に使う） |
| インターネットゲートウェイ | `raisetech-eventcal-igw` | VPCに取り付ける |
| パブリックサブネット | `raisetech-eventcal-public-a` | 10.20.1.0/24、1a。パブリックIPv4は自動で付けない（有料のため。必要なEC2にだけEIPを付ける） |
| プライベートサブネット2つ | `raisetech-eventcal-private-a` / `-private-c` | 10.20.11.0/24（1a）と10.20.12.0/24（1c）。RDSは2つ以上のAZのサブネットを求めるため2つ |
| ルートテーブル（パブリック） | `raisetech-eventcal-public-rt` | 0.0.0.0/0（すべての宛先）→ IGW。パブリックサブネットに関連付け |
| ルートテーブル（プライベート） | `raisetech-eventcal-private-rt` | VPCの中（local）だけ。プライベートサブネット2つに関連付け |
| EC2用SG | `raisetech-eventcal-ec2` | 受信: TCP 80をCloudFrontのプレフィックスリストからだけ。送信: すべて許可 |
| RDS用SG | `raisetech-eventcal-rds` | 受信: TCP 3306、ソースはEC2用SG。送信ルールなし |
| 既定のSG | `raisetech-eventcal-default-unused` | VPCを作ると自動でできるSG。ルールを空にして、うっかり使っても何も通らないようにする |

ap-northeast-1bは新しいリソースを作れないAZのため使いません。

### 3-2. AWSコンソールで確認する場所

| 見る場所 | 確認すること | 分かること |
|---|---|---|
| VPC → お使いのVPC | `raisetech-eventcal-vpc`のIPv4 CIDRが10.20.0.0/16。「タグ」タブに`Project`・`ManagedBy`・`Repository` | 専用ネットワークができていて、Terraformで作った物と分かる |
| VPC → サブネット | `public-a`（1a）、`private-a`（1a）、`private-c`（1c）があり、3つとも「パブリックIPv4アドレスを自動割り当て」が「いいえ」 | サブネットの場所。どこにもパブリックIPは自動で付かない |
| VPC → ルートテーブル → `public-rt` →「ルート」タブ | `0.0.0.0/0`のターゲットが`igw-...`。「サブネットの関連付け」に`public-a` | このサブネットはインターネットと行き来できる（パブリック） |
| VPC → ルートテーブル → `private-rt` →「ルート」タブ | ルートは`10.20.0.0/16 → local`の1行だけ。「サブネットの関連付け」に`private-a`・`private-c` | インターネットへの経路がない（プライベート） |
| VPC → インターネットゲートウェイ | `raisetech-eventcal-igw`の状態が「Attached」 | VPCに出入口が付いている |
| VPC → セキュリティグループ → `raisetech-eventcal-ec2` →「インバウンドルール」 | TCP 80・ソースが`pl-...`（`com.amazonaws.global.cloudfront.origin-facing`）の1行だけ | CloudFront以外からは80番に届かない。22番（SSH）の行がない |
| 同じSGの「アウトバウンドルール」 | すべてのトラフィック・`0.0.0.0/0` | EC2から外（Session Manager、パッケージの取得など）へ出られる |
| VPC → セキュリティグループ → `raisetech-eventcal-rds` →「インバウンドルール」 | MySQL/Aurora・TCP 3306・ソースが`sg-...`（ec2のSG）の1行だけ。`0.0.0.0/0`やIPアドレスの行がない | ec2のSGが付いたサーバー以外からはDBに接続できない |
| 同じSGの「アウトバウンドルール」 | ルールがない | DBから外へ出ていく通信を作らない。返事はSGの仕組みで自動的に通る |
| VPC → セキュリティグループ → `raisetech-eventcal-default-unused` | インバウンド・アウトバウンドとも空 | 既定のSGを付けても何も通らない |
| VPC → マネージドプレフィックスリスト → `com.amazonaws.global.cloudfront.origin-facing` | 「エントリ」タブにIPアドレスの範囲が並ぶ | CloudFrontの送信元の一覧をAWSが管理している |
| Billing and Cost Management → コスト配分タグ | `Project`の状態が「アクティブ」 | Cost Explorerで、このプロジェクトの費用だけを見られる |

### 3-3. できること・できないこと

下はSGとルートの設定から決まる結果です。どの行も実際に確かめました（CloudFrontを通る行は#78で確認）。

| 操作 | 結果 | 理由（コンソールのどこで分かるか） |
|---|---|---|
| CloudFrontからEC2の80番へ届く | できる | ec2のSGの受信ルールのソースがCloudFrontのプレフィックスリスト |
| 自分のPCから直接EC2の80番を開く | できない（応答なし） | 受信ルールのソースにPCのIPがない。CloudFrontを通す |
| SSH（22番）で接続する | できない | ec2のSGに22番の行がない。Session Managerで入る |
| EC2からインターネットへ出る | できる（パブリックIPv4を付けている） | public-rtに0.0.0.0/0 → IGW、送信が全許可。NATが無いため、パブリックIPv4が無いと出られない |
| EC2からRDSの3306番へ接続する | できる | rdsのSGの受信ルールのソースがec2のSG |
| PC（インターネット側）からRDSへ接続する | できない | private-rtにIGWへの経路がない。rdsのSGにIPアドレスの行がない |
| RDSからインターネットへ出る | できない | rdsのSGに送信ルールがなく、ルートにも経路がない |

## 4. DB（RDS for MySQL、#73）

### 4-1. Terraformで作った物

すべて[rds.tf](../infra/terraform/rds.tf)にあります。置いておくだけで月約21USDかかります。

| 作った物 | 名前 | 設定の要点 |
|---|---|---|
| DBサブネットグループ | `raisetech-eventcal-db` | プライベートサブネット2つ（1a・1c）。RDSを置ける場所の一覧 |
| パラメータグループ | `raisetech-eventcal-mysql97` | MySQLの設定。`require_secure_transport=1`でTLSなしの接続を拒否する |
| DBインスタンス | `raisetech-eventcal-db` | MySQL 9.7.4、`db.t4g.micro`、gp3 20GB、暗号化あり、1aのシングルAZ、パブリックアクセスなし、自動バックアップなし |
| シークレット | `rds!db-...`（RDSが名前を付ける） | マスターパスワード。RDSが作り、Secrets Managerで管理する |

### 4-2. AWSコンソールで確認する場所

| 見る場所 | 確認すること | 分かること |
|---|---|---|
| RDS → データベース → `raisetech-eventcal-db` →「接続とセキュリティ」 | パブリックアクセス可能が「いいえ」、VPCセキュリティグループが`raisetech-eventcal-rds`だけ、サブネットが`private-a`・`private-c` | インターネットから届かない場所にあり、EC2のSGからしか入れない |
| 同じ画面の「設定」 | エンジンバージョン9.7.4、ストレージの暗号化が「有効」、マスター認証情報がSecrets Managerで管理 | 版がローカルとそろい、パスワードは画面にもTerraformにも出ない |
| 同じ画面の「メンテナンスとバックアップ」 | 自動バックアップが無効、マイナーバージョン自動アップグレードが「いいえ」 | 消すと戻せない。版は勝手に上がらない |
| RDS → パラメータグループ → `raisetech-eventcal-mysql97` | `require_secure_transport`が1 | TLSなしの接続を拒否する |
| Secrets Manager → シークレット | `rds!db-...`がある。値は開かない | パスワードの置き場所 |

TLSなしでEC2から接続すると「Connections using insecure transport are prohibited」で拒否されます。

## 5. EC2（#75）

### 5-1. Terraformで作った物

すべて[ec2.tf](../infra/terraform/ec2.tf)にあります。置いておくだけで月約12.4USDかかります。

| 作った物 | 名前 | 設定の要点 |
|---|---|---|
| EC2 | `raisetech-eventcal-api` | Amazon Linux 2023（arm64）、`t4g.micro`、public-a。EIPを1つ付ける（NATが無く、外へ出る経路がこれだけのため。CloudFrontのオリジン名を固定する役割もある）。キーペアなし |
| IAMロール | `raisetech-eventcal-ec2` | EC2が使う権限。Session Managerでの接続、DBのシークレット1件の読み取り、S3から実行ファイルと画面のファイルの取得、秘密のヘッダーのSSMパラメータ1件の読み取りだけを許す |
| S3バケット | `raisetech-eventcal-artifacts-...` | Macでビルドした実行ファイルと画面のファイルをEC2へ渡す置き場。非公開 |

EC2の中では、nginxが80番で受けて、画面のファイルを返し、`/api/`をバックエンド（127.0.0.1:8081）へ渡します。バックエンドは起動するたびにSecrets Managerからパスワードを読み、TLSでRDSへ接続し、gooseでテーブルを作ります。パスワードはファイルに書かず、プロセスの中にだけ持ちます。

### 5-2. AWSコンソールで確認する場所

| 見る場所 | 確認すること | 分かること |
|---|---|---|
| EC2 → インスタンス → `raisetech-eventcal-api` →「詳細」 | キーペア名が空、IAMロールが`raisetech-eventcal-ec2`、IMDSv2が「必須」 | SSHの鍵が無く、権限はロールで渡している |
| 同じ画面の「セキュリティ」 | セキュリティグループが`raisetech-eventcal-ec2`だけ | 受信は80番（CloudFrontから）だけ |
| Systems Manager → フリートマネージャー | `raisetech-eventcal-api`が「オンライン」 | Session Managerで入れる |
| IAM → ロール → `raisetech-eventcal-ec2` | 許可ポリシーが`AmazonSSMManagedInstanceCore`と`raisetech-eventcal-ec2-app`の2つ | EC2ができることの範囲 |
| Secrets Manager → `rds!db-...` →「ローテーション」 | 間隔が1000日 | パスワードはめったに変わらない。変わった後はバックエンドの再起動が要る |
| S3 → `raisetech-eventcal-artifacts-...` →「アクセス許可」 | パブリックアクセスをすべてブロックが「オン」 | 実行ファイルは外から取れない |

## 6. CloudFrontとアクセス制限（#78）

### 6-1. Terraformで作った物

CloudFrontは[cloudfront.tf](../infra/terraform/cloudfront.tf)、EIPは[ec2.tf](../infra/terraform/ec2.tf)にあります。CloudFrontは個人利用の量なら無料利用枠に収まる見込みで、EIPは月約3.65USDです（EC2に自動で付いていたパブリックIPv4が解放されるため、合計は増えません）。

| 作った物 | 名前 | 設定の要点 |
|---|---|---|
| ディストリビューション | コメントが`raisetech-eventcal public environment` | `xxxx.cloudfront.net`の名前とAWS管理の証明書。HTTPは301でHTTPSへ転送。IPv6では受けない。価格クラスは日本を含む`PriceClass_200` |
| 既定の動作 | — | 画面のファイル。`Managed-CachingOptimized`でキャッシュする |
| `/api/*`の動作 | — | `Managed-CachingDisabled`でキャッシュしない。`Managed-AllViewerExceptHostHeader`で本文・クエリ・ヘッダー（Hostを除く）をそのまま渡し、POST・PUT・DELETEも許す |
| 関数 | `raisetech-eventcal-viewer-ip` | 接続元のIPv4が許可一覧に無ければ403。2つの動作の両方に付ける |
| 秘密のヘッダー | `/raisetech-eventcal/origin-header`（SSMパラメータ） | Terraformが48文字の英数字を生成し、CloudFrontがEC2への通信に付ける。nginxはこの値が無い通信を403にする |
| EIP | `raisetech-eventcal-api` | EC2のアドレスを固定する。CloudFrontのオリジンはこのDNS名 |

### 6-2. 3つの関門

中身が返るまでに3つの関門があり、どれか1つでも通らなければ403か無応答になります。

| 関門 | 止める相手 | 仕組み |
|---|---|---|
| 1. CloudFront Functions | 許可していないIPからの接続 | 入口でIPを見て403を返す。許可するIPは`terraform.tfvars`の変数 |
| 2. セキュリティグループ | CloudFrontを通らない直接の接続 | 80番をCloudFrontのプレフィックスリストからだけ開ける。届かないので応答もない |
| 3. nginxの秘密のヘッダー | 他人が作ったCloudFrontからの接続 | 決まった値のヘッダーが無い通信を403にする。EC2の中の`127.0.0.1`だけは例外（自分のヘルス確認のため） |

関門2と3を分けている理由は、CloudFrontの送信元のアドレスの範囲はAWSの利用者なら誰でも使えるため、SGだけでは範囲の中からの通信を区別できない点です。そこで、自分のCloudFrontだけが知っている値をヘッダーに付けて区別します。

### 6-3. AWSコンソールで確認する場所

| 見る場所 | 確認すること | 分かること |
|---|---|---|
| CloudFront → ディストリビューション → 「全般」 | ディストリビューションドメイン名が`xxxx.cloudfront.net`、SSL証明書が既定のCloudFrontの証明書 | 証明書を自分で用意しなくてもHTTPSが使える |
| 同じ画面の「オリジン」 | オリジンドメインが`ec2-<アドレス>.ap-northeast-1.compute.amazonaws.com`、プロトコルがHTTPのみ、カスタムヘッダーが1件 | EC2へはHTTPで渡し、秘密のヘッダーを付けている |
| 同じ画面の「動作」 | 2行（`/api/*`と既定）。どちらもビューワーリクエストに`raisetech-eventcal-viewer-ip`が関連付けられている | どのパスでもIPの確認が働く |
| `/api/*`の動作を開く | キャッシュポリシーが`CachingDisabled`、オリジンリクエストポリシーが`AllViewerExceptHostHeader`、許可するメソッドにPOST・DELETEが含まれる | APIはキャッシュされず、追加・削除も通る |
| CloudFront → 関数 → `raisetech-eventcal-viewer-ip` | ステージがライブ。コードに許可IPの一覧が入っている（この画面にIPが出るため、画面の共有に注意） | 配信されている版を確認できる |
| EC2 → Elastic IP | `raisetech-eventcal-api`がインスタンスに関連付け済み | 停止・起動でアドレスが変わらない |
| Systems Manager → パラメータストア → `/raisetech-eventcal/origin-header` | 型が`SecureString`。値は開かない | 秘密のヘッダーの置き場所 |

### 6-4. できること・できないこと

どの行も#78で実際に確かめました。

| 操作 | 結果 | 確かめ方 |
|---|---|---|
| 許可したIPのブラウザで`https://xxxx.cloudfront.net/`を開く | できる | 画面が表示され、予定の追加・編集・削除ができる |
| 許可していないIPから開く | できない（403） | EC2の中から同じURLへ接続すると403になる（EC2のアドレスは許可一覧に無い） |
| HTTPで開く | HTTPSへ転送される（301） | `curl -I http://xxxx.cloudfront.net/` |
| 自分のPCからEC2のアドレスへ直接つなぐ | できない（応答なし） | `curl --max-time 5 http://<EIPのアドレス>/api/health`がタイムアウトする |
| 秘密のヘッダーが無い通信、値が違う通信 | できない（403） | EC2の中からプライベートIP宛に接続すると403 |
| APIの応答がキャッシュされる | されない | 予定を追加した直後の一覧に反映され、`age`ヘッダーが付かない |
| 画面のファイルがキャッシュされる | される（`/assets/`は1年、`index.html`とfaviconは毎回確認） | `curl -I`で`cache-control`を見る |

## 7. Terraformの書き方のメモ

### SGのルールを別のリソースで書く理由

SGのルールは、`aws_security_group`の中に`ingress`・`egress`を書く方法と、`aws_vpc_security_group_ingress_rule`などの別のリソースで書く方法があります。このプロジェクトは別のリソースで書きます。

- ルール1つが1つのリソースになるため、`plan`で「どのルールを足す・消すか」が1行ずつ分かります。
- 2つの書き方を混ぜると、Terraformがルールを取り合い、`apply`のたびに足したり消したりします。混ぜないよう、`network.tf`にコメントを残しています。

### 変えると作り直しになる設定

SGの`name`と`description`は、変えるとSGが作り直し（`plan`の記号が`-/+`）になります。EC2やRDSが付いた後は、使用中のSGを消せず`apply`が止まります。サブネットのCIDRやAZも同じく作り直しになり、中のEC2・RDSも巻き込みます。`plan`の記号を必ず確かめます。

### 確認するときの心がけ

- コンソールで見つけた設定は、`network.tf`のどの行に当たるかを対応させて読むと理解が深まります。
- タグ`ManagedBy = terraform`が無い物は、Terraform以外で作られた物です（VPCを作ると自動でできるメインルートテーブルや既定のネットワークACLなど）。
- 使い終わったら`terraform destroy`で消します。ネットワークの段の物は無料ですが、EC2・RDSを作った後は置いておくだけで料金がかかります。
