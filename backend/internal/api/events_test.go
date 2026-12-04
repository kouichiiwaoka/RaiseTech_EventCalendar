package api

import (
	"fmt"
	"reflect"
	"strconv"
	"testing"
)

// eventBody は追加・編集の本文を作る。categoryID が 0 ならカテゴリ未設定（null）。
func eventBody(title string, allDay bool, start, end string, categoryID uint64, desc string) string {
	cat := "null"
	if categoryID != 0 {
		cat = strconv.FormatUint(categoryID, 10)
	}
	return fmt.Sprintf(`{"title":%q,"description":%q,"allDay":%t,"start":%q,"end":%q,"categoryId":%s}`,
		title, desc, allDay, start, end, cat)
}

func u64(v uint64) *uint64 { return &v }

func TestEventCRUD(t *testing.T) {
	c := newClient(t, testTx(t))
	var cat categoryJSON
	c.do("POST", "/api/categories", `{"name":"予定テスト","color":"red"}`, &cat)

	// 時刻付き（カテゴリ・説明あり）。UTCで送っても日本時間で返す
	var timed eventJSON
	body := eventBody(" 会議 ", false, "2026-12-03T01:00:00Z", "2026-12-03T02:30:00Z", cat.ID, "議題")
	if code := c.do("POST", "/api/events", body, &timed); code != 201 {
		t.Fatalf("追加 = %d", code)
	}
	want := eventJSON{ID: timed.ID, Title: "会議", Description: ptrStr("議題"), AllDay: false,
		Start: "2026-12-03T10:00:00+09:00", End: "2026-12-03T11:30:00+09:00", CategoryID: u64(cat.ID)}
	if !reflect.DeepEqual(timed, want) {
		t.Fatalf("追加の応答 = %+v", timed)
	}
	tid := strconv.FormatUint(timed.ID, 10)
	var got eventJSON
	if code := c.do("GET", "/api/events/"+tid, "", &got); code != 200 || !reflect.DeepEqual(got, want) {
		t.Fatalf("取得 = %d %+v", code, got)
	}

	// 終日（カテゴリ・説明なし。項目を省略しても未設定になる）
	var allDay eventJSON
	if code := c.do("POST", "/api/events", `{"title":"旅行","allDay":true,"start":"2026-12-31","end":"2027-01-02"}`, &allDay); code != 201 {
		t.Fatalf("終日の追加 = %d", code)
	}
	if allDay.Start != "2026-12-31" || allDay.End != "2027-01-02" || allDay.Description != nil || allDay.CategoryID != nil || !allDay.AllDay {
		t.Fatalf("終日の応答 = %+v", allDay)
	}

	// 編集：時刻付きを終日に変え、カテゴリと説明を外す
	var updated eventJSON
	body = eventBody("会議（終日）", true, "2026-12-04", "2026-12-04", 0, "")
	if code := c.do("PUT", "/api/events/"+tid, body, &updated); code != 200 {
		t.Fatalf("編集 = %d", code)
	}
	want = eventJSON{ID: timed.ID, Title: "会議（終日）", AllDay: true, Start: "2026-12-04", End: "2026-12-04"}
	if !reflect.DeepEqual(updated, want) {
		t.Fatalf("編集の応答 = %+v", updated)
	}
	// 同じ値で保存しても200
	if code := c.do("PUT", "/api/events/"+tid, body, &updated); code != 200 || !reflect.DeepEqual(updated, want) {
		t.Fatalf("同じ値での編集 = %d %+v", code, updated)
	}
	got = eventJSON{}
	c.do("GET", "/api/events/"+tid, "", &got)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("編集後の取得 = %+v", got)
	}

	// 編集が失敗しても元の値のまま
	if code := c.do("PUT", "/api/events/"+tid, eventBody("", true, "2026-12-05", "2026-12-05", 0, ""), nil); code != 400 {
		t.Fatalf("空欄での編集 = %d", code)
	}
	if code := c.do("PUT", "/api/events/"+tid, eventBody("別", true, "2026-12-05", "2026-12-05", 999999999, ""), nil); code != 400 {
		t.Fatalf("存在しないカテゴリでの編集 = %d", code)
	}
	got = eventJSON{}
	c.do("GET", "/api/events/"+tid, "", &got)
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("失敗後の取得 = %+v", got)
	}

	// カテゴリを削除すると、予定はカテゴリ未設定になる
	var withCat eventJSON
	c.do("POST", "/api/events", eventBody("カテゴリ付き", false, "2026-12-03T10:00:00+09:00", "2026-12-03T11:00:00+09:00", cat.ID, ""), &withCat)
	c.do("DELETE", "/api/categories/"+strconv.FormatUint(cat.ID, 10), "", nil)
	got = eventJSON{}
	c.do("GET", "/api/events/"+strconv.FormatUint(withCat.ID, 10), "", &got)
	if got.ID != withCat.ID || got.CategoryID != nil {
		t.Fatalf("カテゴリ削除後の取得 = %+v", got)
	}
}

func ptrStr(s string) *string { return &s }

// TestListEvents は期間の重なり（データベース設計書 第4.1節）と、ゴミ箱の予定を除き繰り返しの回を含めることを確かめる。
func TestListEvents(t *testing.T) {
	tx := testTx(t)
	c := newClient(t, tx)

	add := func(title string, allDay bool, start, end string) uint64 {
		t.Helper()
		var e eventJSON
		if code := c.do("POST", "/api/events", eventBody(title, allDay, start, end, 0, ""), &e); code != 201 {
			t.Fatalf("%s の追加 = %d", title, code)
		}
		return e.ID
	}
	// 遠い未来の日付を使い、開発用DBの既存の予定と重ならないようにする
	add("前日に終わる", false, "9000-01-01T23:00:00+09:00", "9000-01-02T00:00:00+09:00")
	add("前日の終日", true, "9000-01-01", "9000-01-01")
	multi := add("複数日の終日", true, "9000-01-01", "9000-01-03")
	timed := add("当日の時刻付き", false, "9000-01-02T09:00:00+09:00", "9000-01-02T10:00:00+09:00")
	allDay := add("当日の終日", true, "9000-01-02", "9000-01-02")
	add("翌日に始まる", false, "9000-01-03T00:00:00+09:00", "9000-01-03T01:00:00+09:00")
	deleted := add("ゴミ箱", false, "9000-01-02T12:00:00+09:00", "9000-01-02T13:00:00+09:00")
	if _, err := tx.Exec("UPDATE events SET deleted_at = NOW() WHERE id = ?", deleted); err != nil {
		t.Fatal(err)
	}
	res, err := tx.Exec(`INSERT INTO events (title, start_at, end_at, repeat_type, repeat_end_type)
		VALUES ('繰り返し', '9000-01-02 08:00:00', '9000-01-02 09:00:00', 'daily', 'none')`)
	if err != nil {
		t.Fatal(err)
	}
	repeatID, _ := res.LastInsertId()

	var list []eventJSON
	if code := c.do("GET", "/api/events?from=9000-01-02&to=9000-01-02", "", &list); code != 200 {
		t.Fatalf("一覧 = %d", code)
	}
	var ids []uint64
	for _, e := range list {
		ids = append(ids, e.ID)
	}
	// 開始日時の順（同じならID順）
	if want := []uint64{multi, allDay, uint64(repeatID), timed}; !reflect.DeepEqual(ids, want) {
		t.Fatalf("一覧のID = %v, want %v（%+v）", ids, want, list)
	}
	if list[0].Start != "9000-01-01" || list[3].Start != "9000-01-02T09:00:00+09:00" || list[2].Start != "9000-01-02T08:00:00+09:00" || str(list[2].OriginalStart) != "9000-01-02T08:00:00+09:00" {
		t.Fatalf("一覧の日時の形式 = %+v", list)
	}

	// ゴミ箱の予定は1件の取得・編集でも404
	for _, id := range []uint64{deleted} {
		p := "/api/events/" + strconv.FormatUint(id, 10)
		if code := c.do("GET", p, "", nil); code != 404 {
			t.Errorf("%s の取得 = %d", p, code)
		}
		if code := c.do("PUT", p, eventBody("a", true, "9000-01-02", "9000-01-02", 0, ""), nil); code != 404 {
			t.Errorf("%s の編集 = %d", p, code)
		}
	}

	// ちょうど366日の期間はOK
	if code := c.do("GET", "/api/events?from=2026-01-01&to=2027-01-01", "", nil); code != 200 {
		t.Errorf("366日の一覧 = %d", code)
	}
}

func TestEventErrors(t *testing.T) {
	c := newClient(t, testTx(t))
	var e eventJSON
	c.do("POST", "/api/events", eventBody("a", true, "2026-12-03", "2026-12-03", 0, ""), &e)
	id := strconv.FormatUint(e.ID, 10)
	ok := eventBody("a", true, "2026-12-03", "2026-12-03", 0, "")

	tests := []struct {
		title, method, path, body string
		wantStatus                int
		wantCode                  string
		wantFields                map[string]string
	}{
		{"項目なし", "POST", "/api/events", `{}`, 400, "validation_error", map[string]string{"title": "タイトルを入力してください。", "start": "開始日時を正しく入力してください。", "end": "終了日時を正しく入力してください。"}},
		{"null", "POST", "/api/events", `{"title":null,"allDay":null,"start":null,"end":null}`, 400, "validation_error", map[string]string{"title": "タイトルを入力してください。"}},
		{"終了が開始以前", "POST", "/api/events", eventBody("a", false, "2026-12-03T10:00:00+09:00", "2026-12-03T10:00:00+09:00", 0, ""), 400, "validation_error", map[string]string{"end": "終了日時は開始日時より後にしてください。"}},
		{"存在しないカテゴリ", "POST", "/api/events", eventBody("a", true, "2026-12-03", "2026-12-03", 999999999, ""), 400, "validation_error", map[string]string{"categoryId": "カテゴリが見つかりません。"}},
		{"カテゴリ0", "POST", "/api/events", `{"title":"a","allDay":true,"start":"2026-12-03","end":"2026-12-03","categoryId":0}`, 400, "validation_error", map[string]string{"categoryId": "カテゴリが見つかりません。"}},
		{"カテゴリが負の数", "POST", "/api/events", `{"title":"a","allDay":true,"start":"2026-12-03","end":"2026-12-03","categoryId":-1}`, 400, "invalid_request", nil},
		{"カテゴリが文字列", "POST", "/api/events", `{"title":"a","allDay":true,"start":"2026-12-03","end":"2026-12-03","categoryId":"1"}`, 400, "invalid_request", nil},
		{"繰り返しの項目", "POST", "/api/events", `{"title":"a","allDay":true,"start":"2026-12-03","end":"2026-12-03","repeatType":"daily"}`, 400, "invalid_request", nil},
		{"JSONの誤り", "POST", "/api/events", `{"title":`, 400, "invalid_request", nil},
		{"編集で検証エラー", "PUT", "/api/events/" + id, eventBody("a", true, "2026-12-03", "2026-12-02", 0, ""), 400, "validation_error", map[string]string{"end": "終了日は開始日以降にしてください。"}},
		{"存在しないIDの編集", "PUT", "/api/events/999999999", ok, 404, "not_found", nil},
		{"存在しないIDに不正な本文（本文の検証が先）", "PUT", "/api/events/999999999", `{}`, 400, "validation_error", nil},
		{"存在しないID", "GET", "/api/events/999999999", ``, 404, "not_found", nil},
		{"0のID", "GET", "/api/events/0", ``, 404, "not_found", nil},
		{"数値でないID", "PUT", "/api/events/abc", ok, 404, "not_found", nil},
		{"一覧の期間なし", "GET", "/api/events", ``, 400, "validation_error", map[string]string{"from": "開始日を正しく指定してください。", "to": "終了日を正しく指定してください。"}},
		{"一覧の形式誤り", "GET", "/api/events?from=2026-12-1&to=2026-12-31", ``, 400, "validation_error", map[string]string{"from": "開始日を正しく指定してください。"}},
		{"一覧の終了＜開始", "GET", "/api/events?from=2026-12-31&to=2026-12-01", ``, 400, "validation_error", map[string]string{"to": "終了日は開始日以降にしてください。"}},
		{"一覧の367日", "GET", "/api/events?from=2026-01-01&to=2027-01-02", ``, 400, "validation_error", map[string]string{"to": "期間は366日以内で指定してください。"}},
		{"一覧の9999年", "GET", "/api/events?from=9998-12-31&to=9999-12-31", ``, 400, "validation_error", map[string]string{"to": "終了日を正しく指定してください。"}},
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
}
