package api

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"net/http"
	"net/http/httptest"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/category"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
)

// このファイルのテストは *sql.DB を渡し、inTx が実際にトランザクションを開始する経路を通す。
// 書き込みはコミットされるため、作った行はIDを得た直後に t.Cleanup で登録し、そのIDだけを消す。
// 後片付けは t.Context() がキャンセル済みでも動くよう context.Background() を使う。

var nameSeq atomic.Int64

// uniqueName は重ならないカテゴリ名を返す。カテゴリ名は30文字までのため、テスト名は入れず、
// 時刻（実行ごとに違う）と連番（同じ実行の中で違う）で区別する。
func uniqueName() string {
	return fmt.Sprintf("inTx-%d-%d", time.Now().UnixNano(), nameSeq.Add(1))
}

func cleanupCategory(t *testing.T, conn *sql.DB, id uint64) {
	t.Cleanup(func() {
		if _, err := conn.ExecContext(context.Background(), "DELETE FROM categories WHERE id = ?", id); err != nil {
			t.Errorf("後片付け（カテゴリ %d）に失敗しました: %v", id, err)
		}
	})
}

func cleanupEvent(t *testing.T, conn *sql.DB, id uint64) {
	t.Cleanup(func() {
		// 例外の行は外部キーで一緒に消える
		if _, err := conn.ExecContext(context.Background(), "DELETE FROM events WHERE id = ?", id); err != nil {
			t.Errorf("後片付け（予定 %d）に失敗しました: %v", id, err)
		}
	})
}

// categoryExists は別の接続（conn）から、その名前のカテゴリが見えるかを返す。
func categoryExists(t *testing.T, conn *sql.DB, name string) bool {
	t.Helper()
	var id uint64
	err := conn.QueryRowContext(context.Background(), "SELECT id FROM categories WHERE name = ?", name).Scan(&id)
	if errors.Is(err, sql.ErrNoRows) {
		return false
	}
	if err != nil {
		t.Fatal(err)
	}
	// 想定外に残った場合も消す
	cleanupCategory(t, conn, id)
	return true
}

func createIn(t *testing.T, q *db.Queries, name string) {
	t.Helper()
	in, errs := category.Prepare(name, "blue")
	if errs != nil {
		t.Fatal(errs)
	}
	if _, err := q.CreateCategory(context.Background(), db.CreateCategoryParams{Name: in.Name, NameKey: in.NameKey, Color: in.Color}); err != nil {
		t.Fatal(err)
	}
}

// TestInTxRollback は fn がエラーを返すと、途中の書き込みを取り消すことを確かめる。
func TestInTxRollback(t *testing.T) {
	conn := testDB(t)
	s := New(conn)
	name := uniqueName()
	wantErr := errors.New("失敗")
	err := s.inTx(context.Background(), func(q *db.Queries) error {
		createIn(t, q, name)
		return wantErr
	})
	if !errors.Is(err, wantErr) {
		t.Fatalf("inTx = %v, want %v", err, wantErr)
	}
	if categoryExists(t, conn, name) {
		t.Fatal("エラーで終わったトランザクションの書き込みが残っています")
	}
}

// TestInTxPanic は fn が panic しても、途中の書き込みを取り消すことを確かめる。
func TestInTxPanic(t *testing.T) {
	conn := testDB(t)
	s := New(conn)
	name := uniqueName()
	func() {
		defer func() {
			if r := recover(); r == nil {
				t.Fatal("panic が呼び出し元に伝わっていません")
			}
		}()
		_ = s.inTx(context.Background(), func(q *db.Queries) error {
			createIn(t, q, name)
			panic("途中で失敗")
		})
	}()
	if categoryExists(t, conn, name) {
		t.Fatal("panic したトランザクションの書き込みが残っています")
	}
}

// TestInTxCommit は fn が成功すると、別の接続から見えることを確かめる。
func TestInTxCommit(t *testing.T) {
	conn := testDB(t)
	s := New(conn)
	name := uniqueName()
	if err := s.inTx(context.Background(), func(q *db.Queries) error {
		createIn(t, q, name)
		return nil
	}); err != nil {
		t.Fatal(err)
	}
	if !categoryExists(t, conn, name) {
		t.Fatal("コミットした書き込みが見えません")
	}
}

// TestUpdateCategoryInTx は実際のトランザクションでのカテゴリの更新を確かめる。
func TestUpdateCategoryInTx(t *testing.T) {
	conn := testDB(t)
	c := newClient(t, conn)
	var a, b categoryJSON
	nameA, nameB := uniqueName()+"a", uniqueName()+"b"
	if code := c.do("POST", "/api/categories", `{"name":"`+nameA+`","color":"red"}`, &a); code != 201 {
		t.Fatalf("作成 = %d", code)
	}
	cleanupCategory(t, conn, a.ID)
	if code := c.do("POST", "/api/categories", `{"name":"`+nameB+`","color":"red"}`, &b); code != 201 {
		t.Fatalf("作成 = %d", code)
	}
	cleanupCategory(t, conn, b.ID)
	path := "/api/categories/" + strconv.FormatUint(a.ID, 10)

	var got categoryJSON
	if code := c.do("PUT", path, `{"name":"`+nameA+`","color":"green"}`, &got); code != 200 || got.Color != "green" || got.Name != nameA {
		t.Fatalf("更新 = %d %+v", code, got)
	}
	// 値が変わらない（更新件数が0の）場合も200で現在の値を返す
	if code := c.do("PUT", path, `{"name":"`+nameA+`","color":"green"}`, &got); code != 200 || got.Color != "green" {
		t.Fatalf("同じ値での更新 = %d %+v", code, got)
	}
	mustCode(t, c, "PUT", path, `{"name":"`+nameB+`","color":"green"}`, 409)
	mustCode(t, c, "PUT", "/api/categories/18446744073709551615", `{"name":"x","color":"green"}`, 404)
	// 失敗した更新は保存されていない
	var name, color string
	if err := conn.QueryRow("SELECT name, color FROM categories WHERE id = ?", a.ID).Scan(&name, &color); err != nil || name != nameA || color != "green" {
		t.Fatalf("保存された値 = %q %q %v", name, color, err)
	}
}

// TestUpdateEventReadsLockedRowAfterRelease は、予定の更新が最初の読み取り（FOR UPDATE）の時点で、
// 別のトランザクションが押さえた行の解放を待つことを確かめる。
// 相手は押さえている間に予定を削除してコミットする。読み取りで待っていれば削除後の行を読んで404になる。
// FOR UPDATE が無いと、読み取りは削除前の行を読んで先へ進み（後続のUPDATEだけが待つ）、404にならない。
func TestUpdateEventReadsLockedRowAfterRelease(t *testing.T) {
	conn := testDB(t)
	c := newClient(t, conn)
	var ev eventJSON
	if code := c.do("POST", "/api/events", eventBody("ロック前", true, "9006-01-01", "9006-01-01", 0, ""), &ev); code != 201 {
		t.Fatalf("作成 = %d", code)
	}
	cleanupEvent(t, conn, ev.ID)

	// 行を押さえる。Cleanup は登録の逆順に動くため、予定の削除より先に Rollback される
	lock, err := conn.BeginTx(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = lock.Rollback() })
	if _, err := lock.Exec("SELECT id FROM events WHERE id = ? FOR UPDATE", ev.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := lock.Exec("UPDATE events SET deleted_at = NOW() WHERE id = ?", ev.ID); err != nil {
		t.Fatal(err)
	}

	// 締め切りを付け、テストが失敗してもロック待ちで止まり続けないようにする
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	done := make(chan *httptest.ResponseRecorder, 1)
	go func() {
		req := httptest.NewRequestWithContext(ctx, "PUT", "/api/events/"+strconv.FormatUint(ev.ID, 10),
			strings.NewReader(eventBody("ロック後", true, "9006-01-01", "9006-01-01", 0, "")))
		rec := httptest.NewRecorder()
		c.mux.ServeHTTP(rec, req)
		done <- rec
	}()

	select {
	case rec := <-done:
		t.Fatalf("行を押さえている間に更新が終わりました: %d %s", rec.Code, rec.Body.String())
	case <-time.After(500 * time.Millisecond):
	}
	if err := lock.Commit(); err != nil {
		t.Fatal(err)
	}
	select {
	case rec := <-done:
		if rec.Code != http.StatusNotFound {
			t.Fatalf("削除された予定の更新 = %d %s, want 404", rec.Code, rec.Body.String())
		}
	case <-ctx.Done():
		t.Fatal("ロックを解放した後も更新が終わりません")
	}
	var title string
	if err := conn.QueryRow("SELECT title FROM events WHERE id = ?", ev.ID).Scan(&title); err != nil || title != "ロック前" {
		t.Fatalf("保存されたタイトル = %q %v", title, err)
	}
}
