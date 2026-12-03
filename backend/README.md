# バックエンド（Go）

イベントカレンダーのAPIサーバーです。採用技術とバージョンの正本は[技術構成書](../技術構成書.md)、テーブル定義は[データベース設計書](../データベース設計書.md)です。

## 現在できること

- 起動時に、未適用のマイグレーション（`migrations/`）をMySQLへ適用します。テーブル3つと初期カテゴリ3件が作られます。
- `GET /api/health` で、APIとDBの接続状態を返します。

予定・カテゴリ・ゴミ箱のAPI、30日後の完全削除、MCPサーバーは未実装です。

## 必要なもの

- Go 1.27（`go.mod` の `toolchain` で1.27.4に固定。手元が古い場合はGoが自動で取得します）
- Docker Desktop（Docker Compose）

## 設定（環境変数）

接続情報はリポジトリのルートに置く `.env` で渡します。`.env` はコミットしません（`.gitignore` で除外済み）。パスワードは自分で決めた値にします。

| 変数 | 使う場所 | 内容 | 既定値 |
|---|---|---|---|
| `MYSQL_ROOT_PASSWORD` | Compose | MySQLのrootのパスワード | なし（必須） |
| `EVENTCAL_DB_NAME` | Compose・バックエンド | データベース名（例：`eventcal`） | なし（必須） |
| `EVENTCAL_DB_USER` | Compose・バックエンド | バックエンドが使うユーザー（例：`eventcal`） | なし（必須） |
| `EVENTCAL_DB_PASSWORD` | Compose・バックエンド | 上のユーザーのパスワード | なし（必須） |
| `EVENTCAL_DB_HOST` / `EVENTCAL_DB_PORT` | バックエンド | DBの接続先 | `127.0.0.1` / `3306` |
| `EVENTCAL_API_ADDR` | バックエンド | APIの待ち受けアドレス | `127.0.0.1:8081` |

`.env` の例（値は架空です）：

```sh
MYSQL_ROOT_PASSWORD=change-me-root
EVENTCAL_DB_NAME=eventcal
EVENTCAL_DB_USER=eventcal
EVENTCAL_DB_PASSWORD=change-me
```

## 起動と停止

コマンドはリポジトリのルート（`event_calendar/`）で実行します。

```sh
# 1. MySQLを起動する（127.0.0.1:3306）。初回はイメージの取得に時間がかかる
docker compose up -d
docker compose ps          # STATUS が healthy になるまで待つ

# 2. バックエンドを起動する（127.0.0.1:8081）。.env の値を環境変数として読み込む
set -a; source .env; set +a
cd backend
go run ./cmd/api

# 3. 別のターミナルで確認する
curl http://127.0.0.1:8081/api/health
# => {"db":"ok","status":"ok"}
```

- バックエンドは起動時に最大30秒DBの起動を待ち、接続できなければ終了します。その場合は `docker compose ps` でMySQLが healthy か確認してから再度起動します。
- 停止は、バックエンドを Ctrl+C、MySQLを `docker compose stop` で行います。`docker compose down` でもデータ（名前付きボリューム `mysql-data`）は残ります。`down -v` はDBの中身を消すため、使う場合は消えてよいか確認してから実行します。
- 3306・8081番が使用中の場合は、ほかのサービスを止めたり別のポートへ変えたりせず、使用元を確認します（`lsof -nP -iTCP:3306 -sTCP:LISTEN`）。

## `GET /api/health`

| 状態 | HTTPステータス | 本文 |
|---|---|---|
| DBに接続できる | 200 | `{"db":"ok","status":"ok"}` |
| DBに接続できない | 503 | `{"db":"unavailable","status":"error"}` |

接続できない原因の詳細は応答に含めず、バックエンドのログにだけ出します。

## 開発で使うコマンド

`backend/` で実行します。

| コマンド | 内容 |
|---|---|
| `go build -o bin/api ./cmd/api` | 実行ファイルを作る（`bin/` はコミットしない） |
| `go vet ./...` / `gofmt -l .` | 静的解析・書式の確認 |
| `go tool -modfile=tools.mod sqlc generate` | `internal/db/queries/` のSQLからGoのコードを `internal/db/` に生成する |
| `go tool -modfile=tools.mod sqlc vet` | sqlcの設定とSQLの確認 |

- sqlcは本体の依存に混ぜないよう、`tools.mod` で版を固定しています。
- sqlcはMySQLの `ENUM` 列を専用の型に、`SET` 列を文字列に、`BOOLEAN` 列を `bool` に変換します。

## フォルダ構成

```text
backend/
├── cmd/api/           APIサーバーの入口（起動・マイグレーション適用・ルーティング）
├── internal/db/       sqlcの生成コード
│   └── queries/       sqlcに渡すSQL
├── migrations/        gooseのSQLファイル（実行ファイルに埋め込む）
├── sqlc.yaml          sqlcの設定
├── go.mod / go.sum    本体の依存
└── tools.mod / tools.sum  sqlcの版の固定
```

新しいマイグレーションは `migrations/` に連番（`00003_xxx.sql`）で追加し、`-- +goose Up` と `-- +goose Down` を書きます。適用済みのファイルは書き換えません。
