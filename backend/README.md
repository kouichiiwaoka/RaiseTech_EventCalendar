# バックエンド（Go）

イベントカレンダーのAPIサーバーです。採用技術とバージョンの正本は[技術構成書](../技術構成書.md)、テーブル定義は[データベース設計書](../データベース設計書.md)です。

## 現在できること

- 起動時に、未適用のマイグレーション（`migrations/`）をMySQLへ適用します。テーブル3つと初期カテゴリ3件が作られます。
- `GET /api/health`で、APIとDBの接続状態を返します。
- カテゴリの一覧・追加・編集・削除と、削除で影響する予定の件数を返します。
- 予定（単発・繰り返し）の、期間を指定した一覧・1件の取得・追加・編集・削除ができます。繰り返し予定は「この予定のみ」「すべての予定」を選んで編集・削除できます。
- 削除した予定はゴミ箱へ移り、30日以内なら元に戻せます。30日を過ぎた予定は、起動時とその後1日ごとに完全に削除します。

- 予定のタイトル・説明をキーワードで検索できます（期間の指定は任意）。
- MCPサーバー（`cmd/mcp`）で、Claude Codeから予定の参照・登録・編集・削除・復元と、カテゴリの一覧の取得ができます（下記「MCPサーバー」）。

## 必要なもの

- Go 1.27（`go.mod`の`toolchain`で1.27.4に固定。手元が古い場合はGoが自動で取得します）
- Docker Desktop（Docker Compose）

## 設定（環境変数）

接続情報はリポジトリのルートに置く`.env`で渡します。`.env`はコミットしません（`.gitignore`で除外済み）。パスワードは自分で決めた値にします。

| 変数 | 使う場所 | 内容 | 既定値 |
|---|---|---|---|
| `MYSQL_ROOT_PASSWORD` | Compose | MySQLのrootのパスワード | なし（必須） |
| `EVENTCAL_DB_NAME` | Compose・バックエンド | データベース名（例：`eventcal`） | なし（必須） |
| `EVENTCAL_DB_USER` | Compose・バックエンド | バックエンドが使うユーザー（例：`eventcal`） | なし（必須） |
| `EVENTCAL_DB_PASSWORD` | Compose・バックエンド | 上のユーザーのパスワード | なし（必須） |
| `EVENTCAL_DB_HOST` / `EVENTCAL_DB_PORT` | バックエンド | DBの接続先 | `127.0.0.1` / `3306` |
| `EVENTCAL_DB_TLS_CA` | バックエンド | CA証明書（PEM）のパス。指定するとTLSで接続し、証明書とホスト名を確かめる。公開環境でRDSに接続するときに使い、ローカルでは指定しない | なし（TLSなし） |
| `EVENTCAL_API_ADDR` | バックエンド | APIの待ち受けアドレス | `127.0.0.1:8081` |
| `EVENTCAL_API_BASE_URL` | MCPサーバー | 接続先のAPI（`http://`または`https://`）。MCPサーバーの登録時に指定し、`.env`には書きません | `http://127.0.0.1:8081` |

`.env`の例（値は架空です）：

```sh
MYSQL_ROOT_PASSWORD=change-me-root
EVENTCAL_DB_NAME=eventcal
EVENTCAL_DB_USER=eventcal
EVENTCAL_DB_PASSWORD=change-me
```

## 起動と停止

コマンドはリポジトリのルート（`event_calendar/`）で実行します。

スクリプトで起動・停止する場合：

```sh
# Docker Desktop（止まっていれば）、MySQL、バックエンドの順に起動する。.env の値は表示しない。前景で動き続ける
scripts/start-backend.sh

# フロントエンドを起動する（127.0.0.1:5174）
scripts/start-frontend.sh

# バックエンド・フロントエンド・MySQLを止める。ほかのコンテナが無ければ Docker Desktop も終了する
scripts/stop-local.sh
```

- `start-backend.sh`は、`.env`の`EVENTCAL_DB_HOST`が未指定か`127.0.0.1`、`EVENTCAL_DB_PORT`が未指定か`3306`の場合だけ起動し、待ち受けは`.env`によらず`127.0.0.1:8081`にします。8081番が使用中なら、使用元を表示して終了します。
- `stop-local.sh`は、8081・5174番で待ち受けるプロセスのうち、このリポジトリから起動したものだけを止めます。ほかのプロジェクトのプロセスやコンテナは止めません。ほかのコンテナが動いていれば、Docker Desktopは終了せずにコンテナ名を表示します。ほかのプロジェクトでコンテナを作っている途中に実行すると、0件に見えてDocker Desktopを終了することがあるため、その最中には実行しません。

手で起動する場合：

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

- バックエンドは起動時に最大30秒DBの起動を待ち、接続できなければ終了します。その場合は`docker compose ps`でMySQLがhealthyか確認してから再度起動します。
- 停止は、バックエンドをCtrl+C、MySQLを`docker compose stop`で行います。`docker compose down`でもデータ（名前付きボリューム`mysql-data`）は残ります。`down -v`はDBの中身を消すため、使う場合は消えてよいか確認してから実行します。
- 3306・8081番が使用中の場合は、ほかのサービスを止めたり別のポートへ変えたりせず、使用元を確認します（`lsof -nP -iTCP:3306 -sTCP:LISTEN`）。

## `GET /api/health`

| 状態 | HTTPステータス | 本文 |
|---|---|---|
| DBに接続できる | 200 | `{"db":"ok","status":"ok"}` |
| DBに接続できない | 503 | `{"db":"unavailable","status":"error"}` |

接続できない原因の詳細は応答に含めず、バックエンドのログにだけ出します。

## カテゴリのAPI

入力のルールは[機能仕様書](../機能仕様書.md)第2.4節、件数の数え方は[データベース設計書](../データベース設計書.md)第4.3節に従います。JSONの項目名はcamelCaseです。

| メソッドとパス | 本文 | 成功時の応答 |
|---|---|---|
| `GET /api/categories` | なし | 200。作成順の配列`[{"id":1,"name":"仕事","color":"blue"}, ...]` |
| `POST /api/categories` | `{"name":"趣味","color":"teal"}` | 201。追加したカテゴリ`{"id":4,"name":"趣味","color":"teal"}` |
| `PUT /api/categories/{id}` | `{"name":"趣味","color":"pink"}`（名前と色の両方を送る） | 200。変更後のカテゴリ |
| `DELETE /api/categories/{id}` | なし | 204。予定はカテゴリ未設定になる |
| `GET /api/categories/{id}/usage` | なし | 200。`{"eventCount":2}`（削除で影響する予定の件数。ゴミ箱の予定を除く） |

- 名前は前後の空白（全角を含む）を除いて保存します。
- 色は`red` `orange` `green` `teal` `blue` `indigo` `purple` `pink`のいずれかです。
- 1件だけを取得するAPI（`GET /api/categories/{id}`）は、画面で使わないため作りません。

### エラーの応答

```json
{"error":{"code":"validation_error","message":"入力内容を確認してください。","fields":{"name":"カテゴリ名を入力してください。"}}}
```

| 状態 | ステータス | `code` | `fields`の文言 |
|---|---|---|---|
| 名前が空欄・空白のみ、または項目が無い・null | 400 | `validation_error` | `name`：カテゴリ名を入力してください。 |
| 名前が31文字以上 | 400 | `validation_error` | `name`：カテゴリ名は30文字以内で入力してください。 |
| 正規化すると保存できる長さ（120文字）を超える名前（「ﷺ」など、1文字が多くの文字に展開される場合） | 400 | `validation_error` | `name`：カテゴリ名を短くしてください。 |
| 色が候補にない、または項目が無い・null | 400 | `validation_error` | `color`：色は候補から選んでください。 |
| 同じ名前（大文字・小文字、全角・半角だけの違いを含む）がある | 409 | `duplicate_name` | `name`：同じ名前のカテゴリがあります。 |
| JSONの形式の誤り、項目の型の誤り（`"name":1`など）、未知の項目、1MB超 | 400 | `invalid_request` | なし |
| IDのカテゴリが無い、IDが正の整数でない | 404 | `not_found` | なし |
| その他の失敗 | 500 | `internal_error` | なし（詳細はログにだけ出す） |

## 予定のAPI

入力のルールは[機能仕様書](../機能仕様書.md)第2.1〜2.3節、保存方式は[データベース設計書](../データベース設計書.md)第4章に従います。ゴミ箱の予定は一覧に含めず、1件の取得・編集・削除では404を返します。

| メソッドとパス | 本文 | 成功時の応答 |
|---|---|---|
| `GET /api/events?from=2026-12-01&to=2026-12-31` | なし | 200。`from`の0:00から`to`の翌日0:00までに重なる予定と繰り返しの各回の配列。開始日時・ID・`originalStart`の順 |
| `GET /api/events/search?q=会議&from=2026-12-01&to=2026-12-31` | なし | 200。キーワードを含む予定の配列（下記「キーワード検索」）。`from`・`to`は省略できる |
| `GET /api/events/{id}` | なし | 200。予定（繰り返し予定は初回の日時と繰り返し規則） |
| `POST /api/events` | 下記の予定の項目（`id`・`originalStart`を除く） | 201。追加した予定 |
| `PUT /api/events/{id}` | 同上（全項目を送る） | 200。変更後の予定。繰り返し予定では「すべての予定」の変更 |
| `PUT /api/events/{id}?occurrence={originalStart}` | 同上（`repeat`は送らない） | 200。変更後の回。「この予定のみ」の変更 |
| `DELETE /api/events/{id}` | なし | 204。予定（繰り返し予定は全体）をゴミ箱へ移す |
| `DELETE /api/events/{id}?occurrence={originalStart}` | なし | 204。その回だけをゴミ箱へ移す |
| `GET /api/trash` | なし | 200。削除から30日以内の予定と回の配列。削除日時の新しい順 |
| `POST /api/events/{id}/restore` | なし | 200。ゴミ箱から戻した予定 |
| `POST /api/events/{id}/restore?occurrence={originalStart}` | なし | 200。ゴミ箱から戻した回 |

```json
{"id":1,"originalStart":null,"title":"打ち合わせ","description":"資料を持参","allDay":false,"start":"2026-12-03T10:00:00+09:00","end":"2026-12-03T11:00:00+09:00","categoryId":1,"repeat":null,"modified":false}
{"id":2,"originalStart":null,"title":"旅行","description":null,"allDay":true,"start":"2026-12-31","end":"2027-01-02","categoryId":null,"repeat":null,"modified":false}
{"id":3,"originalStart":"2026-12-07T09:00:00+09:00","title":"定例","description":null,"allDay":false,"start":"2026-12-07T09:00:00+09:00","end":"2026-12-07T09:30:00+09:00","categoryId":null,"repeat":{"type":"weekly","weekdays":["MO","WE"],"endType":"count","until":null,"count":10},"modified":false}
```

- `modified`は応答だけの項目で、「この予定のみ」で内容を変更した回なら`true`です（一覧・検索・ゴミ箱・回の編集と復元の応答）。追加・編集の本文には含めません（知らない項目として400になります）。

- 時刻付き予定の`start`・`end`は、タイムゾーンを含むISO 8601（RFC 3339、秒まで）で送ります。日本時間以外で送った値は日本時間に変換して保存し、`+09:00`で返します。
- 終日予定（`allDay: true`）は`start`・`end`を日付（`2026-12-03`）で送り、日付で返します。1日だけの予定は同じ日付を送ります。
- タイトルは前後の空白（全角を含む）を除いて保存します。説明は空文字・省略・`null`なら未設定（`null`）とし、それ以外はそのまま保存します。
- `categoryId`は省略・`null`でカテゴリ未設定です。カテゴリを削除すると、その予定は`null`になります。
- `allDay`は省略・`null`なら`false`です。
- 日付・日時は1900〜9998年だけを受け付けます（1888年より前は日本時間のオフセットが`+09:18:59`になること、9999年は翌日を求めると保存できる範囲を超えることによる、APIの制限です）。一覧の期間（`from`〜`to`）も、予定と同じく366日以内に制限しています。

### 繰り返し

- `repeat`は省略・`null`で繰り返しなしです。`type`は`daily`・`weekly`・`monthly`・`yearly`、`endType`は`none`・`until`・`count`です。
- `weekly`は`weekdays`（`SU`〜`SA`）を1つ以上送り、開始日の曜日を含めます。応答では日曜から順に並べ、重複を除きます。`weekly`以外では送りません。
- `until`（日付）は`endType`が`until`のとき、`count`（1〜999）は`count`のときだけ送ります。
- 一覧の繰り返しの各回は、`id`（予定ID）と`originalStart`（その回の本来の開始日時）の組で特定します。`originalStart`は`start`と同じ形式（終日は日付）です。単発の予定と、`GET /api/events/{id}`の応答では`null`です。
- 「この予定のみ」の編集・削除・復元は、クエリ`occurrence`に`originalStart`を指定します（`+`は`%2B`にエンコードします）。終日予定の回は日付、時刻付き予定の回は日時で指定し、形式が違えば404を返します。
- 「すべての予定」の編集で、繰り返し規則・開始日時・終日の有無のいずれかを変えると、「この予定のみ」の変更・削除（ゴミ箱にある回を含む）は破棄されます。タイトルなど他の項目だけの変更では残ります。

### キーワード検索

- `q`のキーワードを、タイトルか説明に含む予定を返します。照合の方式は[データベース設計書](../データベース設計書.md)第4.4節に従います。前後の空白（全角を含む）を除き、途中の空白も含めて1つの語句として扱います。`%`・`_`などは文字として扱います。
- 大文字・小文字、全角・半角の違いは区別しません。DBの照合順序（`utf8mb4_0900_ai_ci`）により、アクセントや濁点の有無なども同じ文字とみなされる場合があります。
- `from`・`to`を指定すると、一覧と同じく期間に重なる予定と繰り返しの各回を返します。期間の検証も一覧と同じです。
- `from`・`to`を省略すると、予定ごとに返します。繰り返し予定は初回の日時と繰り返し規則で1件（`originalStart`は`null`）です。一部の回を削除・変更していても、元の予定が一致すれば1件返します。
- どちらの場合も、「この予定のみ」で変更した回は変更後の内容で照合し、一致すれば`originalStart`付きで個別に返します。元の予定が一致しても、変更後の内容が一致しない回は返しません。
- ゴミ箱の予定と回は含めません。並びは一覧と同じ（開始日時・ID・`originalStart`の順）です。

### ゴミ箱

- 項目は予定と同じ形に、`deletedAt`（削除日時）と`purgeOn`（完全に削除される日）を加えたものです。「この予定のみ」で削除した回は`originalStart`を持ちます。
- 繰り返し全体を削除した場合はゴミ箱に1件だけ出て、全体を戻すと個別の変更・削除も元に戻ります。全体がゴミ箱にある間は、その回の編集・削除・復元はできません（404）。
- 戻した予定のカテゴリが削除されていた場合は、`categoryId`が`null`になります。

### エラーの応答

形式はカテゴリのAPIと同じです。

| 状態 | ステータス | `code` | `fields`の文言 |
|---|---|---|---|
| タイトルが空欄・空白のみ・無い・null | 400 | `validation_error` | `title`：タイトルを入力してください。 |
| タイトルが101文字以上 | 400 | `validation_error` | `title`：タイトルは100文字以内で入力してください。 |
| 説明が2001文字以上 | 400 | `validation_error` | `description`：説明は2000文字以内で入力してください。 |
| 日時の形式の誤り（タイムゾーンなし、秒未満を含む、範囲外の年など） | 400 | `validation_error` | `start`・`end`：開始日時（終了日時）を正しく入力してください。終日は「開始日（終了日）を正しく入力してください。」 |
| 終了日時が開始日時以前 | 400 | `validation_error` | `end`：終了日時は開始日時より後にしてください。 |
| 終日予定の終了日が開始日より前 | 400 | `validation_error` | `end`：終了日は開始日以降にしてください。 |
| 期間が366日を超える | 400 | `validation_error` | `end`：予定の期間は366日以内にしてください。 |
| カテゴリが無い（`0`を含む） | 400 | `validation_error` | `categoryId`：カテゴリが見つかりません。 |
| 一覧の`from`・`to`が無い・形式の誤り・`to`が`from`より前・366日超 | 400 | `validation_error` | `from`・`to`に理由 |
| 検索の`q`が無い・空白と見えない文字のみ / 101文字以上 | 400 | `validation_error` | `q`：キーワードを入力してください。 / キーワードは100文字以内で入力してください。 |
| 検索の`from`・`to`の片方だけを指定、または一覧と同じ誤り | 400 | `validation_error` | `from`・`to`に理由 |
| 繰り返しの値の誤り（曜日なし・開始日の曜日を含まない・終了日が開始日より前・回数の範囲外など） | 400 | `validation_error` | `repeat.type`・`repeat.weekdays`・`repeat.endType`・`repeat.until`・`repeat.count`に理由 |
| 「この予定のみ」の編集で`repeat`を送った | 400 | `validation_error` | `repeat`：この予定のみの変更では、繰り返しの設定は変更できません。 |
| JSONの形式の誤り、型の誤り（負の`categoryId`など）、未知の項目、1MB超 | 400 | `invalid_request` | なし |
| IDの予定が無い・ゴミ箱にある、IDが正の整数でない | 404 | `not_found` | なし |
| `occurrence`が繰り返しの回でない（形式の誤り、規則から求まらない日時、回数を超えた回、単発の予定）、既に削除した回の編集・削除 | 404 | `not_found` | なし |
| 復元の対象がゴミ箱に無い（削除から30日を過ぎたものを含む） | 404 | `not_found` | なし |
| その他の失敗 | 500 | `internal_error` | なし |

- 編集では本文の検証を先に行うため、存在しないIDでも本文に誤りがあれば400を返します。

## MCPサーバー

Claude Codeから起動され、標準入出力で通信します（ネットワークで待ち受けません）。DBには接続せず、上記のAPIを呼び出します。ツールの一覧は[機能仕様書](../機能仕様書.md)第3.2節、各ツールの入力項目はClaude Codeに表示される説明を参照してください。

### 登録

`backend/`でビルドし、できた実行ファイルをClaude Codeに登録します。接続先は`-e`で指定します（省略するとローカルの`http://127.0.0.1:8081`）。

```sh
go build -o bin/eventcal-mcp ./cmd/mcp
claude mcp add eventcal -e EVENTCAL_API_BASE_URL=http://127.0.0.1:8081 -- "$PWD/bin/eventcal-mcp"
claude mcp list            # eventcal が Connected になる
```

- AWS上の公開環境を使う場合は、`EVENTCAL_API_BASE_URL`に公開環境のURL（`https://xxxx.cloudfront.net`など）を指定して登録し直します（`claude mcp remove eventcal`の後に`add`）。
- 使う前に、接続先のバックエンドを起動しておきます。

### ツールとAPIの対応

| ツール | 呼び出すAPI |
|---|---|
| `list_events` | `GET /api/events` |
| `search_events` | `GET /api/events/search` |
| `get_event` | `GET /api/events/{id}` |
| `list_categories` | `GET /api/categories` |
| `create_event` | `POST /api/events` |
| `update_event` | `PUT /api/events/{id}`（`occurrence`指定時は「この予定のみ」） |
| `delete_event` | 予定全体は`GET /api/events/{id}`で取得してから`DELETE /api/events/{id}`（取得に失敗した場合は削除しない）し、タイトルと日時（繰り返し予定は初回）を返す。`occurrence`を指定した場合は`DELETE`の後に`GET /api/trash`から削除した回を探し、その回のタイトルと日時（変更済みなら変更後）を`start`・`end`に、元の回の日時（`restore_event`に渡す値）を`occurrence`に返す。ゴミ箱から取得できなくても削除は成功として扱う |
| `list_deleted_events` | `GET /api/trash` |
| `restore_event` | `POST /api/events/{id}/restore` |

- 応答はAPIのJSONをそのまま返します。`update_event`は全項目が必須です（APIの編集と同じく全項目を置き換えるため）。
- エラーは、先頭の`[入力の誤り]`（400。`fields`の理由を含む）、`[対象が存在しない]`（404。`occurrence`の形式違いを含む）、`[要求が受け付けられなかった]`（その他の4xx）、`[接続できない]`（接続を確立する前の失敗）、`[応答が得られない]`（参照ツールで接続後にタイムアウト・切断）、`[結果が不明]`（変更ツールで送信後に応答が無い。参照ツールで反映を確認する）、`[サーバーのエラー]`（5xx。本文は転送しない）で区別します。
- ログは標準エラーに、起動時の接続先だけを出します。

## 開発で使うコマンド

`backend/`で実行します。

| コマンド | 内容 |
|---|---|
| `go build -o bin/api ./cmd/api` | 実行ファイルを作る（`bin/`はコミットしない） |
| `go vet ./...` / `gofmt -l .` | 静的解析・書式の確認 |
| `go test ./...` | テストを実行する（DBを使うテストは下記の環境変数があるときだけ） |
| `go tool -modfile=tools.mod sqlc generate` | `internal/db/queries/`のSQLからGoのコードを`internal/db/`に生成する |
| `go tool -modfile=tools.mod sqlc vet` | sqlcの設定とSQLの確認 |
| `go tool -modfile=tools.mod sqlc diff` | 生成済みのコードがSQLと一致しているかの確認 |

- DBを使うテスト（`internal/api`）は、`EVENTCAL_TEST_DB_NAME`を指定したときだけ実行し、未指定ならスキップします。接続先とユーザーは`EVENTCAL_DB_HOST`などの変数を使います。マイグレーションを適用済みのDBを指定してください（バックエンドを一度起動すれば適用されます）。テストはトランザクションの中で動き、最後にロールバックするため、指定したDBに行は残りません（AUTO_INCREMENTの値は進みます）。実行の手順は[テスト運用ルール](../運用/テスト運用ルール.md)第6章に従います。

  ```sh
  # リポジトリのルートで。.env の値は表示しない
  scripts/test-backend.sh -v ./internal/api/
  ```

  スクリプトは、ComposeのMySQL（`raisetech-eventcal-mysql`）が`127.0.0.1:3306`で動いていて、`.env`の`EVENTCAL_DB_HOST`が未指定か`127.0.0.1`、`EVENTCAL_DB_PORT`が未指定か`3306`の場合だけ実行します（`localhost`などの別の書き方は止まります）。テストには接続に必要な値だけを渡します。スクリプトを使えないときは、次を実行します。

  ```sh
  set -a; source .env; set +a
  EVENTCAL_TEST_DB_NAME="$EVENTCAL_DB_NAME" go -C backend test -count=1 -v ./internal/api/
  ```

- sqlcは本体の依存に混ぜないよう、`tools.mod`で版を固定しています。
- sqlcはMySQLの`ENUM`列を専用の型に、`SET`列を文字列に、`BOOLEAN`列を`bool`に変換します。

## フォルダ構成

```text
backend/
├── cmd/api/           APIサーバーの入口（起動・マイグレーション適用）
├── cmd/mcp/           MCPサーバーの入口（標準入出力）
├── internal/api/      HTTPのハンドラーとエラー応答
├── internal/mcpserver/ MCPのツール定義とAPIの呼び出し
├── internal/category/ カテゴリ名の正規化と入力検証
├── internal/event/    予定の入力の正規化と検証、日時の形式
├── internal/textutil/ 見えない文字の判定など、文字列の共通処理
├── internal/dbconn/   MySQLの接続文字列の組み立て
├── internal/db/       sqlcの生成コード
│   └── queries/       sqlcに渡すSQL
├── migrations/        gooseのSQLファイル（実行ファイルに埋め込む）
├── sqlc.yaml          sqlcの設定
├── bin/               ビルドした実行ファイル（コミットしない）
├── go.mod / go.sum    本体の依存
└── tools.mod / tools.sum  sqlcの版の固定
```

新しいマイグレーションは`migrations/`に連番（`00003_xxx.sql`）で追加し、`-- +goose Up`と`-- +goose Down`を書きます。適用済みのファイルは書き換えません。
