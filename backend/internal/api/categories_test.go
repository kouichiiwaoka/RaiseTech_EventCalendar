package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"strconv"
	"strings"
	"testing"

	_ "github.com/go-sql-driver/mysql"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/dbconn"
)

// testTx はテスト用のDBでトランザクションを開始する。テストの終了時にロールバックするため、データは残らない。
// EVENTCAL_TEST_DB_NAME が無い場合はスキップする。マイグレーションは適用済みであること。
func testTx(t *testing.T) *sql.Tx {
	t.Helper()
	conn := testDB(t)
	tx, err := conn.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = tx.Rollback() })
	return tx
}

// testDB はテスト用のDBへの接続を返す。EVENTCAL_TEST_DB_NAME が無い場合はスキップする。
// 接続はテストの終了時に閉じる。
func testDB(t *testing.T) *sql.DB {
	t.Helper()
	name := os.Getenv("EVENTCAL_TEST_DB_NAME")
	if name == "" {
		t.Skip("EVENTCAL_TEST_DB_NAME が未設定のため、DBを使うテストを省略します")
	}
	env := func(key, def string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		return def
	}
	dsn, err := dbconn.DSN(env("EVENTCAL_DB_HOST", "127.0.0.1"), env("EVENTCAL_DB_PORT", "3306"),
		name, os.Getenv("EVENTCAL_DB_USER"), os.Getenv("EVENTCAL_DB_PASSWORD"))
	if err != nil {
		t.Fatal(err)
	}
	conn, err := sql.Open("mysql", dsn)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = conn.Close() })
	return conn
}

type testClient struct {
	t   *testing.T
	mux *http.ServeMux
}

func newClient(t *testing.T, conn db.DBTX) *testClient {
	mux := http.NewServeMux()
	New(conn).Register(mux)
	return &testClient{t: t, mux: mux}
}

// do はリクエストを送り、ステータスと本文（JSON）を返す。
func (c *testClient) do(method, path, body string, out any) int {
	c.t.Helper()
	req := httptest.NewRequest(method, path, strings.NewReader(body))
	rec := httptest.NewRecorder()
	c.mux.ServeHTTP(rec, req)
	if out != nil && rec.Body.Len() > 0 {
		if err := json.Unmarshal(rec.Body.Bytes(), out); err != nil {
			c.t.Fatalf("%s %s の応答を読めません: %v: %s", method, path, err, rec.Body.String())
		}
	}
	return rec.Code
}

func TestCategoryCRUD(t *testing.T) {
	c := newClient(t, testTx(t))

	// 開発用DBのカテゴリは利用者が変更・削除できるため、既存の行の中身には依存しない
	var first categoryJSON
	if code := c.do("POST", "/api/categories", `{"name":"テスト一覧","color":"red"}`, &first); code != 201 {
		t.Fatalf("1件目の追加 = %d", code)
	}

	// 追加（前後の空白は除く）
	var created categoryJSON
	if code := c.do("POST", "/api/categories", `{"name":"  Work ","color":"teal"}`, &created); code != 201 {
		t.Fatalf("追加 = %d", code)
	}
	if created.Name != "Work" || created.Color != "teal" || created.ID == 0 {
		t.Fatalf("追加の応答 = %+v", created)
	}
	id := strconv.FormatUint(created.ID, 10)

	// 一覧は作成順に並ぶ
	var list []categoryJSON
	if code := c.do("GET", "/api/categories", "", &list); code != 200 || len(list) < 2 {
		t.Fatalf("一覧 = %d %+v", code, list)
	}
	if list[len(list)-2].ID != first.ID || list[len(list)-1].ID != created.ID {
		t.Fatalf("一覧の末尾 = %+v", list[len(list)-2:])
	}

	// 編集（同じ値での保存も200）
	var updated categoryJSON
	if code := c.do("PUT", "/api/categories/"+id, `{"name":"WORK","color":"pink"}`, &updated); code != 200 || updated.Name != "WORK" || updated.Color != "pink" {
		t.Fatalf("編集 = %d %+v", code, updated)
	}
	if code := c.do("PUT", "/api/categories/"+id, `{"name":"WORK","color":"pink"}`, nil); code != 200 {
		t.Fatalf("同じ値での編集 = %d", code)
	}

	// 一覧の最後に並ぶ
	list = nil
	c.do("GET", "/api/categories", "", &list)
	if last := list[len(list)-1]; last.ID != created.ID || last.Name != "WORK" {
		t.Fatalf("一覧の最後 = %+v", last)
	}

	// 削除
	if code := c.do("DELETE", "/api/categories/"+id, "", nil); code != 204 {
		t.Fatalf("削除 = %d", code)
	}
	if code := c.do("DELETE", "/api/categories/"+id, "", nil); code != 404 {
		t.Fatalf("削除済みの削除 = %d", code)
	}
}

func TestCategoryErrors(t *testing.T) {
	c := newClient(t, testTx(t))

	var created, other categoryJSON
	c.do("POST", "/api/categories", `{"name":"Work","color":"red"}`, &created)
	c.do("POST", "/api/categories", `{"name":"趣味","color":"blue"}`, &other)
	id := strconv.FormatUint(created.ID, 10)
	tooLarge := `{"name":"` + strings.Repeat("a", maxBodyBytes) + `","color":"red"}`

	tests := []struct {
		title, method, path, body string
		wantStatus                int
		wantCode                  string
		wantFields                map[string]string
	}{
		{"空欄", "POST", "/api/categories", `{"name":"　","color":"red"}`, 400, "validation_error", map[string]string{"name": "カテゴリ名を入力してください。"}},
		{"31文字", "POST", "/api/categories", `{"name":"` + strings.Repeat("あ", 31) + `","color":"red"}`, 400, "validation_error", map[string]string{"name": "カテゴリ名は30文字以内で入力してください。"}},
		{"色の誤り", "POST", "/api/categories", `{"name":"趣味","color":"black"}`, 400, "validation_error", map[string]string{"color": "色は候補から選んでください。"}},
		{"項目なし", "POST", "/api/categories", `{}`, 400, "validation_error", map[string]string{"name": "カテゴリ名を入力してください。", "color": "色は候補から選んでください。"}},
		{"全角の同名", "POST", "/api/categories", `{"name":"ｗｏｒｋ","color":"red"}`, 409, "duplicate_name", map[string]string{"name": "同じ名前のカテゴリがあります。"}},
		{"空文字", "POST", "/api/categories", `{"name":"","color":"red"}`, 400, "validation_error", map[string]string{"name": "カテゴリ名を入力してください。"}},
		{"null", "POST", "/api/categories", `{"name":null,"color":null}`, 400, "validation_error", map[string]string{"name": "カテゴリ名を入力してください。", "color": "色は候補から選んでください。"}},
		{"色の大文字", "POST", "/api/categories", `{"name":"色","color":"Red"}`, 400, "validation_error", map[string]string{"color": "色は候補から選んでください。"}},
		{"編集で空欄", "PUT", "/api/categories/" + id, `{"name":" ","color":"red"}`, 400, "validation_error", map[string]string{"name": "カテゴリ名を入力してください。"}},
		{"編集で同名", "PUT", "/api/categories/" + id, `{"name":"趣味","color":"red"}`, 409, "duplicate_name", nil},
		{"存在しないIDに既存の名前で編集", "PUT", "/api/categories/999999999", `{"name":"趣味","color":"red"}`, 404, "not_found", nil},
		{"JSONの誤り", "POST", "/api/categories", `{"name":`, 400, "invalid_request", nil},
		{"JSONのあとに余分なデータ", "POST", "/api/categories", `{"name":"a","color":"red"}{}`, 400, "invalid_request", nil},
		{"1MB超", "POST", "/api/categories", tooLarge, 400, "invalid_request", nil},
		{"型の誤り", "POST", "/api/categories", `{"name":1,"color":"red"}`, 400, "invalid_request", nil},
		{"未知の項目", "POST", "/api/categories", `{"name":"a","color":"red","x":1}`, 400, "invalid_request", nil},
		{"存在しないIDの編集", "PUT", "/api/categories/999999999", `{"name":"新規","color":"red"}`, 404, "not_found", nil},
		{"数値でないID", "DELETE", "/api/categories/abc", ``, 404, "not_found", nil},
		{"0のID", "GET", "/api/categories/0/usage", ``, 404, "not_found", nil},
		{"存在しないIDの件数", "GET", "/api/categories/999999999/usage", ``, 404, "not_found", nil},
	}
	for _, tt := range tests {
		var res errorBody
		code := c.do(tt.method, tt.path, tt.body, &res)
		if code != tt.wantStatus || res.Error.Code != tt.wantCode {
			t.Errorf("%s: = %d %q, want %d %q", tt.title, code, res.Error.Code, tt.wantStatus, tt.wantCode)
		}
		for k, v := range tt.wantFields {
			if res.Error.Fields[k] != v {
				t.Errorf("%s: fields[%s] = %q, want %q", tt.title, k, res.Error.Fields[k], v)
			}
		}
	}

	// ひらがなとカタカナ・濁点の有無は別の名前
	for _, name := range []string{"は", "ば", "ハ"} {
		if code := c.do("POST", "/api/categories", `{"name":"`+name+`","color":"red"}`, nil); code != 201 {
			t.Errorf("%s の追加 = %d", name, code)
		}
	}
}

// TestCategoryUsageAndDelete は削除で影響する件数（データベース設計書 第4.3節）と、削除後にカテゴリ未設定になることを確かめる。
func TestCategoryUsageAndDelete(t *testing.T) {
	tx := testTx(t)
	c := newClient(t, tx)

	var target, other categoryJSON
	c.do("POST", "/api/categories", `{"name":"対象","color":"red"}`, &target)
	c.do("POST", "/api/categories", `{"name":"別","color":"blue"}`, &other)

	exec := func(q string, args ...any) int64 {
		t.Helper()
		res, err := tx.Exec(q, args...)
		if err != nil {
			t.Fatal(err)
		}
		id, _ := res.LastInsertId()
		return id
	}
	single := func(cat uint64, deleted bool) int64 {
		q := "INSERT INTO events (title, start_at, end_at, category_id, deleted_at) VALUES ('予定', '2026-12-01 10:00', '2026-12-01 11:00', ?, ?)"
		var del any
		if deleted {
			del = "2026-12-02 00:00:00"
		}
		return exec(q, cat, del)
	}
	weekly := func(cat uint64) int64 {
		return exec("INSERT INTO events (title, start_at, end_at, category_id, repeat_type, repeat_weekdays, repeat_end_type) VALUES ('毎週', '2026-12-01 10:00', '2026-12-01 11:00', ?, 'weekly', 'TU', 'none')", cat)
	}
	exception := func(eventID int64, cat uint64, deleted bool) {
		var del any
		if deleted {
			del = "2026-12-02 00:00:00"
		}
		exec("INSERT INTO event_exceptions (event_id, original_start_at, deleted_at, title, all_day, start_at, end_at, category_id) VALUES (?, '2026-12-08 10:00', ?, '変更', FALSE, '2026-12-08 12:00', '2026-12-08 13:00', ?)", eventID, del, cat)
	}

	single(target.ID, false)              // 数える
	trashed := single(target.ID, true)    // ゴミ箱の予定は数えない
	both := weekly(target.ID)             // 本体と例外の両方が該当しても1件
	exception(both, target.ID, false)     //
	onlyEx := weekly(other.ID)            // 本体は別カテゴリで、例外だけ該当する予定は数える
	exception(onlyEx, target.ID, false)   //
	deletedEx := weekly(other.ID)         // 削除済みの例外だけ該当する予定は数えない
	exception(deletedEx, target.ID, true) //
	single(other.ID, false)               // 別カテゴリは数えない

	var usage map[string]int64
	path := "/api/categories/" + strconv.FormatUint(target.ID, 10)
	if code := c.do("GET", path+"/usage", "", &usage); code != 200 || usage["eventCount"] != 3 {
		t.Fatalf("件数 = %d %v, want 200 3", code, usage)
	}

	// 削除すると、ゴミ箱の予定を含めてカテゴリ未設定になる。予定は消えない
	if code := c.do("DELETE", path, "", nil); code != 204 {
		t.Fatalf("削除 = %d", code)
	}
	var remain int
	if err := tx.QueryRow("SELECT (SELECT COUNT(*) FROM events WHERE category_id = ?) + (SELECT COUNT(*) FROM event_exceptions WHERE category_id = ?)", target.ID, target.ID).Scan(&remain); err != nil {
		t.Fatal(err)
	}
	var trashedCat sql.NullInt64
	if err := tx.QueryRow("SELECT category_id FROM events WHERE id = ?", trashed).Scan(&trashedCat); err != nil {
		t.Fatal(err)
	}
	if remain != 0 || trashedCat.Valid {
		t.Fatalf("削除後に残った参照 = %d, ゴミ箱の予定のカテゴリ = %v", remain, trashedCat)
	}
}
