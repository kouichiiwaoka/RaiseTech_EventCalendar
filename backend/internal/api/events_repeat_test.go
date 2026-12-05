package api

import (
	"database/sql"
	"net/url"
	"reflect"
	"strconv"
	"testing"
)

// 開発用DBの既存の予定と重ならないよう、遠い未来の日付を使う。

func repeatBody(title, start, end, repeat string) string {
	return `{"title":"` + title + `","start":"` + start + `","end":"` + end + `","repeat":` + repeat + `}`
}

func occPath(id uint64, suffix, occurrence string) string {
	return "/api/events/" + strconv.FormatUint(id, 10) + suffix + "?occurrence=" + url.QueryEscape(occurrence)
}

// listRange は期間の一覧から、指定した予定IDのものだけを「開始|本来の開始|タイトル」の形で返す。
func listRange(t *testing.T, c *testClient, from, to string, id uint64) []string {
	t.Helper()
	var list []eventJSON
	if code := c.do("GET", "/api/events?from="+from+"&to="+to, "", &list); code != 200 {
		t.Fatalf("一覧 = %d", code)
	}
	var res []string
	for _, e := range list {
		if e.ID == id {
			res = append(res, e.Start+"|"+str(e.OriginalStart)+"|"+e.Title)
		}
	}
	return res
}

func trashOf(t *testing.T, c *testClient, ids ...uint64) []trashJSON {
	t.Helper()
	var list []trashJSON
	if code := c.do("GET", "/api/trash", "", &list); code != 200 {
		t.Fatalf("ゴミ箱 = %d", code)
	}
	var res []trashJSON
	for _, e := range list {
		for _, id := range ids {
			if e.ID == id {
				res = append(res, e)
			}
		}
	}
	return res
}

// mustCode は準備の操作が期待どおりの状態で終わったかを確かめる。
func mustCode(t *testing.T, c *testClient, method, path, body string, want int) {
	t.Helper()
	if code := c.do(method, path, body, nil); code != want {
		t.Fatalf("%s %s = %d, want %d", method, path, code, want)
	}
}

func assertList(t *testing.T, got []string, want ...string) {
	t.Helper()
	if len(got) == 0 && len(want) == 0 {
		return
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("一覧 = %v\nwant %v", got, want)
	}
}

// TestRepeatingCreateAndExpand は繰り返しの登録・取得と、各回の展開（回数）を確かめる。
func TestRepeatingCreateAndExpand(t *testing.T) {
	c := newClient(t, testTx(t))
	var e eventJSON
	// 9001-01-01 は木曜。毎週 木・土、4回（重複・順不同の曜日は整える）
	body := repeatBody("定例", "9001-01-01T10:00:00+09:00", "9001-01-01T11:00:00+09:00",
		`{"type":"weekly","weekdays":["SA","TH","TH"],"endType":"count","count":4}`)
	if code := c.do("POST", "/api/events", body, &e); code != 201 {
		t.Fatalf("追加 = %d", code)
	}
	four := 4
	wantRepeat := &repeatJSON{Type: "weekly", Weekdays: []string{"TH", "SA"}, EndType: "count", Count: &four}
	if !reflect.DeepEqual(e.Repeat, wantRepeat) || e.OriginalStart != nil {
		t.Fatalf("追加の応答 = %+v %+v", e, e.Repeat)
	}
	var got eventJSON
	c.do("GET", "/api/events/"+strconv.FormatUint(e.ID, 10), "", &got)
	if !reflect.DeepEqual(got, e) {
		t.Fatalf("取得 = %+v", got)
	}
	assertList(t, listRange(t, c, "9001-01-01", "9001-01-31", e.ID),
		"9001-01-01T10:00:00+09:00|9001-01-01T10:00:00+09:00|定例",
		"9001-01-03T10:00:00+09:00|9001-01-03T10:00:00+09:00|定例",
		"9001-01-08T10:00:00+09:00|9001-01-08T10:00:00+09:00|定例",
		"9001-01-10T10:00:00+09:00|9001-01-10T10:00:00+09:00|定例")

	// 「この予定のみ」で削除した回も回数に数える（5回目は作られない）
	if code := c.do("DELETE", occPath(e.ID, "", "9001-01-03T10:00:00+09:00"), "", nil); code != 204 {
		t.Fatalf("回の削除 = %d", code)
	}
	assertList(t, listRange(t, c, "9001-01-01", "9001-01-31", e.ID),
		"9001-01-01T10:00:00+09:00|9001-01-01T10:00:00+09:00|定例",
		"9001-01-08T10:00:00+09:00|9001-01-08T10:00:00+09:00|定例",
		"9001-01-10T10:00:00+09:00|9001-01-10T10:00:00+09:00|定例")

	// 終日・終了日。回の指定は日付
	var allDay eventJSON
	body = `{"title":"連休","allDay":true,"start":"9001-03-01","end":"9001-03-02","repeat":{"type":"monthly","endType":"until","until":"9001-05-01"}}`
	if code := c.do("POST", "/api/events", body, &allDay); code != 201 {
		t.Fatalf("終日の追加 = %d", code)
	}
	assertList(t, listRange(t, c, "9001-03-02", "9001-05-31", allDay.ID),
		"9001-03-01|9001-03-01|連休", "9001-04-01|9001-04-01|連休", "9001-05-01|9001-05-01|連休")
	if code := c.do("DELETE", occPath(allDay.ID, "", "9001-04-01"), "", nil); code != 204 {
		t.Fatalf("終日の回の削除 = %d", code)
	}
	assertList(t, listRange(t, c, "9001-03-02", "9001-05-31", allDay.ID),
		"9001-03-01|9001-03-01|連休", "9001-05-01|9001-05-01|連休")
}

// TestOccurrenceEdit は「この予定のみ」の編集と、すべての予定の編集で例外が残る・破棄される条件を確かめる。
func TestOccurrenceEdit(t *testing.T) {
	tx := testTx(t)
	c := newClient(t, tx)
	var e eventJSON
	c.do("POST", "/api/events", repeatBody("朝会", "9002-01-01T09:00:00+09:00", "9002-01-01T09:30:00+09:00",
		`{"type":"daily","endType":"none"}`), &e)

	// 同じ期間内で別の日へ移す：元の日には出ず、移した先に1件だけ出る
	var moved eventJSON
	body := eventBody("朝会（移動）", false, "9002-01-03T15:00:00+09:00", "9002-01-03T16:00:00+09:00", 0, "メモ")
	if code := c.do("PUT", occPath(e.ID, "", "9002-01-02T09:00:00+09:00"), body, &moved); code != 200 {
		t.Fatalf("回の編集 = %d", code)
	}
	if str(moved.OriginalStart) != "9002-01-02T09:00:00+09:00" || moved.Start != "9002-01-03T15:00:00+09:00" ||
		str(moved.Description) != "メモ" || moved.Repeat == nil || !moved.Modified {
		t.Fatalf("回の編集の応答 = %+v", moved)
	}
	// 一覧でも、変更した回だけ modified が true。予定の取得では false
	var list []eventJSON
	c.do("GET", "/api/events?from=9002-01-01&to=9002-01-03", "", &list)
	modified := 0
	for _, x := range list {
		if x.ID != e.ID {
			continue
		}
		if x.Modified != (x.Title == "朝会（移動）") {
			t.Fatalf("一覧の modified = %+v", x)
		}
		if x.Modified {
			modified++
		}
	}
	if modified != 1 {
		t.Fatalf("一覧の変更済みの回 = %d件, want 1", modified)
	}
	var parent eventJSON
	if c.do("GET", "/api/events/"+strconv.FormatUint(e.ID, 10), "", &parent); parent.Modified {
		t.Fatalf("取得の modified = %+v", parent)
	}
	assertList(t, listRange(t, c, "9002-01-01", "9002-01-03", e.ID),
		"9002-01-01T09:00:00+09:00|9002-01-01T09:00:00+09:00|朝会",
		"9002-01-03T09:00:00+09:00|9002-01-03T09:00:00+09:00|朝会",
		"9002-01-03T15:00:00+09:00|9002-01-02T09:00:00+09:00|朝会（移動）")
	// 期間外へ移した回：元の日の期間には出ず、移した先の期間に出る
	body = eventBody("朝会（遠く）", false, "9002-02-10T09:00:00+09:00", "9002-02-10T10:00:00+09:00", 0, "")
	mustCode(t, c, "PUT", occPath(e.ID, "", "9002-01-02T09:00:00+09:00"), body, 200)
	assertList(t, listRange(t, c, "9002-01-02", "9002-01-02", e.ID))
	assertList(t, listRange(t, c, "9002-02-10", "9002-02-10", e.ID),
		"9002-02-10T09:00:00+09:00|9002-01-02T09:00:00+09:00|朝会（遠く）",
		"9002-02-10T09:00:00+09:00|9002-02-10T09:00:00+09:00|朝会")

	// 繰り返しは変更できない
	var errRes errorBody
	body = `{"title":"a","start":"9002-01-05T09:00:00+09:00","end":"9002-01-05T10:00:00+09:00","repeat":{"type":"daily","endType":"none"}}`
	if code := c.do("PUT", occPath(e.ID, "", "9002-01-05T09:00:00+09:00"), body, &errRes); code != 400 || errRes.Error.Fields["repeat"] != MsgRepeatNotChangeable {
		t.Fatalf("回の編集で繰り返し = %d %+v", code, errRes)
	}

	// 1回目を削除しておく
	mustCode(t, c, "DELETE", occPath(e.ID, "", "9002-01-01T09:00:00+09:00"), "", 204)

	// タイトルだけ変えても、個別の変更・削除は残る
	all := repeatBody("朝会2", "9002-01-01T09:00:00+09:00", "9002-01-01T09:45:00+09:00", `{"type":"daily","endType":"none"}`)
	if code := c.do("PUT", "/api/events/"+strconv.FormatUint(e.ID, 10), all, nil); code != 200 {
		t.Fatalf("すべての予定の編集 = %d", code)
	}
	assertList(t, listRange(t, c, "9002-01-01", "9002-01-02", e.ID))
	assertList(t, listRange(t, c, "9002-02-10", "9002-02-10", e.ID),
		"9002-02-10T09:00:00+09:00|9002-01-02T09:00:00+09:00|朝会（遠く）",
		"9002-02-10T09:00:00+09:00|9002-02-10T09:00:00+09:00|朝会2")

	countExceptions := func() int {
		var n int
		if err := tx.QueryRow("SELECT COUNT(*) FROM event_exceptions WHERE event_id = ?", e.ID).Scan(&n); err != nil {
			t.Fatal(err)
		}
		return n
	}
	if n := countExceptions(); n != 2 {
		t.Fatalf("例外の行 = %d", n)
	}
	// 規則・開始日時・終日の切り替えは、それぞれ例外を破棄する
	changes := []string{
		repeatBody("朝会2", "9002-01-01T09:00:00+09:00", "9002-01-01T09:45:00+09:00", `{"type":"daily","endType":"count","count":100}`),
		repeatBody("朝会2", "9002-01-01T08:00:00+09:00", "9002-01-01T08:45:00+09:00", `{"type":"daily","endType":"count","count":100}`),
	}
	for i, b := range changes {
		// どちらの変更の前も開始は9:00
		c.do("DELETE", occPath(e.ID, "", "9002-01-04T09:00:00+09:00"), "", nil)
		if countExceptions() == 0 {
			t.Fatalf("変更%d: 事前の例外が作れていない", i)
		}
		if code := c.do("PUT", "/api/events/"+strconv.FormatUint(e.ID, 10), b, nil); code != 200 {
			t.Fatalf("変更%d = %d", i, code)
		}
		if n := countExceptions(); n != 0 {
			t.Fatalf("変更%d 後の例外の行 = %d", i, n)
		}
	}
	// 終日の切り替えだけで開始日時が変わらない場合（0:00開始の時刻付き → 同じ日の終日）も破棄する
	mustCode(t, c, "PUT", "/api/events/"+strconv.FormatUint(e.ID, 10),
		repeatBody("朝会2", "9002-01-01T00:00:00+09:00", "9002-01-01T00:45:00+09:00", `{"type":"daily","endType":"count","count":100}`), 200)
	mustCode(t, c, "DELETE", occPath(e.ID, "", "9002-01-04T00:00:00+09:00"), "", 204)
	allDayBody := `{"title":"朝会2","allDay":true,"start":"9002-01-01","end":"9002-01-01","repeat":{"type":"daily","endType":"count","count":100}}`
	mustCode(t, c, "PUT", "/api/events/"+strconv.FormatUint(e.ID, 10), allDayBody, 200)
	if n := countExceptions(); n != 0 {
		t.Fatalf("終日への切り替え後の例外の行 = %d", n)
	}
	assertList(t, listRange(t, c, "9002-01-04", "9002-01-04", e.ID), "9002-01-04|9002-01-04|朝会2")

	// 繰り返しを外すと単発になり、回の指定は404
	mustCode(t, c, "PUT", "/api/events/"+strconv.FormatUint(e.ID, 10), eventBody("単発", true, "9002-01-01", "9002-01-01", 0, ""), 200)
	if code := c.do("DELETE", occPath(e.ID, "", "9002-01-01"), "", nil); code != 404 {
		t.Fatalf("単発への回の削除 = %d", code)
	}
}

// TestDeleteTrashRestore は削除・ゴミ箱・復元の流れを確かめる（データベース設計書 第4.5節）。
func TestDeleteTrashRestore(t *testing.T) {
	tx := testTx(t)
	c := newClient(t, tx)
	var cat categoryJSON
	c.do("POST", "/api/categories", `{"name":"ゴミ箱テスト","color":"red"}`, &cat)

	var single, series eventJSON
	c.do("POST", "/api/events", eventBody("単発", false, "9003-01-01T10:00:00+09:00", "9003-01-01T11:00:00+09:00", cat.ID, ""), &single)
	c.do("POST", "/api/events", repeatBody("毎日", "9003-01-01T08:00:00+09:00", "9003-01-01T09:00:00+09:00", `{"type":"daily","endType":"none"}`), &series)
	sid := strconv.FormatUint(single.ID, 10)
	rid := strconv.FormatUint(series.ID, 10)

	// 変更してから削除した回と、変更せずに削除した回
	c.do("PUT", occPath(series.ID, "", "9003-01-02T08:00:00+09:00"),
		eventBody("変更した回", false, "9003-01-02T12:00:00+09:00", "9003-01-02T13:00:00+09:00", 0, ""), nil)
	for _, o := range []string{"9003-01-02T08:00:00+09:00", "9003-01-03T08:00:00+09:00"} {
		if code := c.do("DELETE", occPath(series.ID, "", o), "", nil); code != 204 {
			t.Fatalf("回の削除 %s = %d", o, code)
		}
	}
	// 削除済みの回の再削除・編集は404
	if code := c.do("DELETE", occPath(series.ID, "", "9003-01-03T08:00:00+09:00"), "", nil); code != 404 {
		t.Fatalf("削除済みの回の削除 = %d", code)
	}
	if code := c.do("PUT", occPath(series.ID, "", "9003-01-03T08:00:00+09:00"),
		eventBody("a", false, "9003-01-03T12:00:00+09:00", "9003-01-03T13:00:00+09:00", 0, ""), nil); code != 404 {
		t.Fatalf("削除済みの回の編集 = %d", code)
	}
	assertList(t, listRange(t, c, "9003-01-02", "9003-01-03", series.ID))

	// 単発の削除：取得・編集・再削除は404
	if code := c.do("DELETE", "/api/events/"+sid, "", nil); code != 204 {
		t.Fatalf("削除 = %d", code)
	}
	for _, m := range []string{"GET", "DELETE"} {
		if code := c.do(m, "/api/events/"+sid, "", nil); code != 404 {
			t.Fatalf("削除後の %s = %d", m, code)
		}
	}
	assertList(t, listRange(t, c, "9003-01-01", "9003-01-01", single.ID))

	// 削除日時をずらして並び順と30日の境界を確かめる
	setDeleted := func(table, where string, daysAgo int, args ...any) {
		t.Helper()
		q := "UPDATE " + table + " SET deleted_at = NOW() - INTERVAL " + strconv.Itoa(daysAgo) + " DAY WHERE " + where
		if _, err := tx.Exec(q, args...); err != nil {
			t.Fatal(err)
		}
	}
	setDeleted("events", "id = ?", 1, single.ID)
	setDeleted("event_exceptions", "event_id = ? AND original_start_at = '9003-01-02 08:00:00'", 2, series.ID)
	setDeleted("event_exceptions", "event_id = ? AND original_start_at = '9003-01-03 08:00:00'", 3, series.ID)

	trash := trashOf(t, c, single.ID, series.ID)
	if len(trash) != 3 || trash[0].ID != single.ID || trash[0].OriginalStart != nil ||
		trash[1].Title != "変更した回" || trash[1].Start != "9003-01-02T12:00:00+09:00" ||
		trash[2].Title != "毎日" || str(trash[2].OriginalStart) != "9003-01-03T08:00:00+09:00" || trash[2].Start != "9003-01-03T08:00:00+09:00" ||
		trash[0].Modified || !trash[1].Modified || trash[2].Modified {
		t.Fatalf("ゴミ箱 = %+v", trash)
	}
	// 完全に削除される日は、DBで求めた「削除日時＋30日」の日付と一致する
	var purgeOn, deletedAt string
	if err := tx.QueryRow(`SELECT DATE_FORMAT(deleted_at + INTERVAL 30 DAY, '%Y-%m-%d'), DATE_FORMAT(deleted_at, '%Y-%m-%dT%H:%i:%s+09:00')
		FROM events WHERE id = ?`, single.ID).Scan(&purgeOn, &deletedAt); err != nil {
		t.Fatal(err)
	}
	if trash[0].PurgeOn != purgeOn || trash[0].DeletedAt != deletedAt {
		t.Fatalf("完全に削除される日 = %+v, want %s %s", trash[0], purgeOn, deletedAt)
	}

	// 回の復元：変更なしの回は元の日時、変更した回は変更後の内容で戻る
	var restored eventJSON
	if code := c.do("POST", occPath(series.ID, "/restore", "9003-01-03T08:00:00+09:00"), "", &restored); code != 200 || restored.Start != "9003-01-03T08:00:00+09:00" || restored.Modified {
		t.Fatalf("回の復元 = %d %+v", code, restored)
	}
	c.do("POST", occPath(series.ID, "/restore", "9003-01-02T08:00:00+09:00"), "", nil)
	assertList(t, listRange(t, c, "9003-01-02", "9003-01-03", series.ID),
		"9003-01-02T12:00:00+09:00|9003-01-02T08:00:00+09:00|変更した回",
		"9003-01-03T08:00:00+09:00|9003-01-03T08:00:00+09:00|毎日")
	// ゴミ箱にない回の復元は404
	if code := c.do("POST", occPath(series.ID, "/restore", "9003-01-03T08:00:00+09:00"), "", nil); code != 404 {
		t.Fatalf("ゴミ箱にない回の復元 = %d", code)
	}

	// 単発の復元：カテゴリが削除されていれば未設定で戻る
	c.do("DELETE", "/api/categories/"+strconv.FormatUint(cat.ID, 10), "", nil)
	if code := c.do("POST", "/api/events/"+sid+"/restore", "", &restored); code != 200 || restored.CategoryID != nil || restored.Title != "単発" {
		t.Fatalf("復元 = %d %+v", code, restored)
	}
	if code := c.do("POST", "/api/events/"+sid+"/restore", "", nil); code != 404 {
		t.Fatalf("ゴミ箱にない予定の復元 = %d", code)
	}

	// 繰り返し全体の削除：回の操作は404、ゴミ箱には1件、例外は残し全体の復元で戻る
	c.do("DELETE", occPath(series.ID, "", "9003-01-05T08:00:00+09:00"), "", nil)
	if code := c.do("DELETE", "/api/events/"+rid, "", nil); code != 204 {
		t.Fatalf("繰り返し全体の削除 = %d", code)
	}
	if trash = trashOf(t, c, series.ID); len(trash) != 1 || trash[0].OriginalStart != nil || trash[0].Repeat == nil {
		t.Fatalf("全体の削除後のゴミ箱 = %+v", trash)
	}
	for _, req := range [][2]string{
		{"PUT", occPath(series.ID, "", "9003-01-06T08:00:00+09:00")},
		{"DELETE", occPath(series.ID, "", "9003-01-06T08:00:00+09:00")},
		{"POST", occPath(series.ID, "/restore", "9003-01-05T08:00:00+09:00")},
		{"PUT", "/api/events/" + rid},
	} {
		body := eventBody("a", false, "9003-01-06T12:00:00+09:00", "9003-01-06T13:00:00+09:00", 0, "")
		if code := c.do(req[0], req[1], body, nil); code != 404 {
			t.Fatalf("全体の削除後の %s %s = %d", req[0], req[1], code)
		}
	}
	assertList(t, listRange(t, c, "9003-01-01", "9003-01-10", series.ID))
	if code := c.do("POST", "/api/events/"+rid+"/restore", "", nil); code != 200 {
		t.Fatalf("繰り返し全体の復元 = %d", code)
	}
	// 全体を戻すと、個別に削除した回はゴミ箱に戻る
	if trash = trashOf(t, c, series.ID); len(trash) != 1 || str(trash[0].OriginalStart) != "9003-01-05T08:00:00+09:00" {
		t.Fatalf("全体の復元後のゴミ箱 = %+v", trash)
	}
	got := listRange(t, c, "9003-01-02", "9003-01-05", series.ID)
	assertList(t, got,
		"9003-01-02T12:00:00+09:00|9003-01-02T08:00:00+09:00|変更した回",
		"9003-01-03T08:00:00+09:00|9003-01-03T08:00:00+09:00|毎日",
		"9003-01-04T08:00:00+09:00|9003-01-04T08:00:00+09:00|毎日")
}

// TestTrashExpiryAndPurge は30日の境界と完全削除を確かめる。
// 完全削除はトランザクション内で開発用DBの古い削除済みの行にも及ぶが、テストの終了時にロールバックされる。
func TestTrashExpiryAndPurge(t *testing.T) {
	tx := testTx(t)
	c := newClient(t, tx)
	var recent, old, series, oldSeries eventJSON
	c.do("POST", "/api/events", eventBody("29日前", true, "9004-01-01", "9004-01-01", 0, ""), &recent)
	c.do("POST", "/api/events", eventBody("31日前", true, "9004-01-01", "9004-01-01", 0, ""), &old)
	c.do("POST", "/api/events", repeatBody("毎日", "9004-01-01T08:00:00+09:00", "9004-01-01T09:00:00+09:00", `{"type":"daily","endType":"none"}`), &series)
	c.do("POST", "/api/events", repeatBody("全体を削除", "9004-01-01T08:00:00+09:00", "9004-01-01T09:00:00+09:00", `{"type":"daily","endType":"none"}`), &oldSeries)
	mustCode(t, c, "DELETE", occPath(series.ID, "", "9004-01-02T08:00:00+09:00"), "", 204)
	mustCode(t, c, "DELETE", occPath(oldSeries.ID, "", "9004-01-02T08:00:00+09:00"), "", 204)
	mustCode(t, c, "DELETE", "/api/events/"+strconv.FormatUint(oldSeries.ID, 10), "", 204)
	for id, days := range map[uint64]int{recent.ID: 29, old.ID: 31, oldSeries.ID: 31} {
		if _, err := tx.Exec("UPDATE events SET deleted_at = NOW() - INTERVAL ? DAY WHERE id = ?", days, id); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := tx.Exec("UPDATE event_exceptions SET deleted_at = NOW() - INTERVAL 31 DAY WHERE event_id = ?", series.ID); err != nil {
		t.Fatal(err)
	}
	if trash := trashOf(t, c, recent.ID, old.ID, series.ID); len(trash) != 1 || trash[0].ID != recent.ID {
		t.Fatalf("ゴミ箱 = %+v", trash)
	}
	for _, p := range []string{"/api/events/" + strconv.FormatUint(old.ID, 10) + "/restore", occPath(series.ID, "/restore", "9004-01-02T08:00:00+09:00")} {
		if code := c.do("POST", p, "", nil); code != 404 {
			t.Fatalf("30日を過ぎた %s の復元 = %d", p, code)
		}
	}

	// 開発用DBの古い行も対象になるため、PurgeExpiredEvents と同じ条件で事前に数える。
	// RowsAffected は events の行だけを数える（外部キーで消える例外の行は含まない）。
	// NOW() は文ごとに決まるため、数えた後に30日の境目を越える古い行があると n が増える。そのため下限で確かめる
	var want int64
	if err := tx.QueryRow("SELECT COUNT(*) FROM events WHERE deleted_at < NOW() - INTERVAL 30 DAY").Scan(&want); err != nil {
		t.Fatal(err)
	}
	var ours int
	if err := tx.QueryRow("SELECT COUNT(*) FROM events WHERE deleted_at < NOW() - INTERVAL 30 DAY AND id IN (?, ?)", old.ID, oldSeries.ID).Scan(&ours); err != nil || ours != 2 {
		t.Fatalf("完全削除の対象に old・oldSeries が含まれていません: %d %v", ours, err)
	}
	n, err := PurgeExpired(t.Context(), tx)
	if err != nil || n < want {
		t.Fatalf("完全削除 = %d %v, want %d 以上", n, err, want)
	}
	exists := func(q string, id uint64) bool {
		var v int
		err := tx.QueryRow(q, id).Scan(&v)
		if err != nil && err != sql.ErrNoRows {
			t.Fatal(err)
		}
		return err == nil
	}
	if exists("SELECT 1 FROM events WHERE id = ?", old.ID) || exists("SELECT 1 FROM events WHERE id = ?", oldSeries.ID) ||
		!exists("SELECT 1 FROM events WHERE id = ?", recent.ID) {
		t.Fatal("完全削除の対象が違います")
	}
	// 完全に削除した予定の例外は外部キーで一緒に消える
	if exists("SELECT 1 FROM event_exceptions WHERE event_id = ? LIMIT 1", oldSeries.ID) {
		t.Fatal("完全に削除した予定の例外が残っています")
	}
	// 「この予定のみ」の削除は30日を過ぎても行を残し、その回は表示しない
	if !exists("SELECT 1 FROM event_exceptions WHERE event_id = ?", series.ID) {
		t.Fatal("回の削除の行が消えています")
	}
	assertList(t, listRange(t, c, "9004-01-02", "9004-01-02", series.ID))
}

// TestRepeatErrors は繰り返しと回の指定の誤りを確かめる。
func TestRepeatErrors(t *testing.T) {
	c := newClient(t, testTx(t))
	var single, series eventJSON
	c.do("POST", "/api/events", eventBody("単発", true, "9005-01-01", "9005-01-01", 0, ""), &single)
	c.do("POST", "/api/events", repeatBody("毎月", "9005-01-31T10:00:00+09:00", "9005-01-31T11:00:00+09:00", `{"type":"monthly","endType":"count","count":2}`), &series)
	var midnight, allDay eventJSON
	c.do("POST", "/api/events", repeatBody("0時", "9005-01-01T00:00:00+09:00", "9005-01-01T01:00:00+09:00", `{"type":"daily","endType":"none"}`), &midnight)
	c.do("POST", "/api/events", `{"title":"終日","allDay":true,"start":"9005-01-01","end":"9005-01-01","repeat":{"type":"daily","endType":"none"}}`, &allDay)
	start, end := "9005-01-07T10:00:00+09:00", "9005-01-07T11:00:00+09:00" // 9005-01-07 は月曜

	tests := []struct {
		title, method, path, body string
		wantStatus                int
		wantCode                  string
		wantFields                map[string]string
	}{
		{"曜日なし", "POST", "/api/events", repeatBody("a", start, end, `{"type":"weekly","endType":"none"}`), 400, "validation_error", map[string]string{"repeat.weekdays": "曜日を1つ以上選んでください。"}},
		{"開始日の曜日を含まない", "POST", "/api/events", repeatBody("a", start, end, `{"type":"weekly","weekdays":["TU"],"endType":"none"}`), 400, "validation_error", map[string]string{"repeat.weekdays": "曜日には開始日の曜日を含めてください。"}},
		{"種類の誤り", "POST", "/api/events", repeatBody("a", start, end, `{"type":"hourly","endType":"none"}`), 400, "validation_error", map[string]string{"repeat.type": "繰り返しの種類を正しく選んでください。"}},
		{"終了日が開始日より前", "POST", "/api/events", repeatBody("a", start, end, `{"type":"daily","endType":"until","until":"9005-01-06"}`), 400, "validation_error", map[string]string{"repeat.until": "繰り返しの終了日は開始日以降にしてください。"}},
		{"回数1000", "POST", "/api/events", repeatBody("a", start, end, `{"type":"daily","endType":"count","count":1000}`), 400, "validation_error", map[string]string{"repeat.count": "回数は1〜999回で入力してください。"}},
		{"繰り返しの未知の項目", "POST", "/api/events", repeatBody("a", start, end, `{"type":"daily","endType":"none","interval":2}`), 400, "invalid_request", nil},
		{"規則にない回", "DELETE", occPath(series.ID, "", "9005-02-28T10:00:00+09:00"), "", 404, "not_found", nil},
		{"回数を超えた回", "DELETE", occPath(series.ID, "", "9005-05-31T10:00:00+09:00"), "", 404, "not_found", nil},
		{"時刻のずれた回", "DELETE", occPath(series.ID, "", "9005-01-31T10:00:01+09:00"), "", 404, "not_found", nil},
		{"回の形式の誤り", "DELETE", occPath(series.ID, "", "9005/01/31"), "", 404, "not_found", nil},
		{"時刻付きの回を日付で指定", "DELETE", occPath(midnight.ID, "", "9005-01-02"), "", 404, "not_found", nil},
		{"終日の回を日時で指定", "DELETE", occPath(allDay.ID, "", "9005-01-02T00:00:00+09:00"), "", 404, "not_found", nil},
		{"終日の回を日時で復元", "POST", occPath(allDay.ID, "/restore", "9005-01-02T00:00:00+09:00"), "", 404, "not_found", nil},
		{"単発への回の指定", "DELETE", occPath(single.ID, "", "9005-01-01"), "", 404, "not_found", nil},
		{"存在しない予定の削除", "DELETE", "/api/events/999999999", "", 404, "not_found", nil},
		{"存在しない予定の復元", "POST", "/api/events/999999999/restore", "", 404, "not_found", nil},
		{"回の編集の検証エラー", "PUT", occPath(series.ID, "", "9005-01-31T10:00:00+09:00"), eventBody("", false, start, end, 0, ""), 400, "validation_error", map[string]string{"title": "タイトルを入力してください。"}},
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
	// 3月31日の回（2回目）は回の指定として受け付ける
	if code := c.do("DELETE", occPath(series.ID, "", "9005-03-31T10:00:00+09:00"), "", nil); code != 204 {
		t.Fatalf("2回目の削除 = %d", code)
	}
}
