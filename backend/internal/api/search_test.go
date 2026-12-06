package api

import (
	"net/url"
	"strconv"
	"strings"
	"testing"
)

// 開発用DBの既存の予定と一致しないよう、キーワードに「zqxj」を含め、遠い未来の日付を使う。

func createEvent(t *testing.T, c *testClient, body string) uint64 {
	t.Helper()
	var e eventJSON
	if code := c.do("POST", "/api/events", body, &e); code != 201 {
		t.Fatalf("追加 = %d: %s", code, body)
	}
	return e.ID
}

// search は検索結果のうち、指定した予定IDのものだけを「開始|本来の開始|タイトル」の形で返す。
func search(t *testing.T, c *testClient, query string, ids ...uint64) []string {
	t.Helper()
	var list []eventJSON
	if code := c.do("GET", "/api/events/search?"+query, "", &list); code != 200 {
		t.Fatalf("検索 %s = %d", query, code)
	}
	var res []string
	for _, e := range list {
		for _, id := range ids {
			if e.ID == id {
				res = append(res, e.Start+"|"+str(e.OriginalStart)+"|"+e.Title)
			}
		}
	}
	return res
}

func q(keyword string) string { return "q=" + url.QueryEscape(keyword) }

func TestSearchEvents(t *testing.T) {
	c := newClient(t, testTx(t))

	a := createEvent(t, c, eventBody("zqxj会議", false, "2097-01-10T10:00:00+09:00", "2097-01-10T11:00:00+09:00", 0, ""))
	b := createEvent(t, c, eventBody("別件", true, "2097-01-11", "2097-01-11", 0, "メモ ZQXJ あり")) // 説明・大文字
	full := createEvent(t, c, eventBody("ｚｑｘｊ全角", true, "2097-01-12", "2097-01-12", 0, ""))    // 全角（照合順序で一致）
	none := createEvent(t, c, eventBody("無関係", true, "2097-01-13", "2097-01-13", 0, "zqx j"))
	del := createEvent(t, c, eventBody("zqxj削除", true, "2097-01-14", "2097-01-14", 0, ""))
	mustCode(t, c, "DELETE", "/api/events/"+strconv.FormatUint(del, 10), "", 204)

	// 繰り返し：2回目はタイトルを一致しないものへ変更、3回目は削除、4回目は一致するタイトルへ変更
	r := createEvent(t, c, repeatBody("zqxj定例", "2097-02-01T09:00:00+09:00", "2097-02-01T10:00:00+09:00", `{"type":"daily","endType":"count","count":5}`))
	mustCode(t, c, "PUT", occPath(r, "", "2097-02-02T09:00:00+09:00"), eventBody("別の会", false, "2097-02-02T09:00:00+09:00", "2097-02-02T10:00:00+09:00", 0, ""), 200)
	mustCode(t, c, "DELETE", occPath(r, "", "2097-02-03T09:00:00+09:00"), "", 204)
	mustCode(t, c, "PUT", occPath(r, "", "2097-02-04T09:00:00+09:00"), eventBody("zqxj変更", false, "2097-02-04T13:00:00+09:00", "2097-02-04T14:00:00+09:00", 0, ""), 200)

	// 繰り返し：説明だけが一致。2回目は説明を空にして変更（親の説明では照合しない）、3回目は一致するタイトルへ変更
	s := createEvent(t, c, `{"title":"普通","description":"zqxj親説明","allDay":true,"start":"2097-03-01","end":"2097-03-01","repeat":{"type":"daily","endType":"count","count":3}}`)
	mustCode(t, c, "PUT", occPath(s, "", "2097-03-02"), eventBody("S変更", true, "2097-03-02", "2097-03-02", 0, ""), 200)
	mustCode(t, c, "PUT", occPath(s, "", "2097-03-03"), eventBody("zqxjS3", true, "2097-03-03", "2097-03-03", 0, ""), 200)

	ids := []uint64{a, b, full, none, del, r, s}

	t.Run("期間なしは予定ごと、変更した回は個別", func(t *testing.T) {
		assertList(t, search(t, c, q("zqxj"), ids...),
			"2097-01-10T10:00:00+09:00||zqxj会議",
			"2097-01-11||別件",
			"2097-01-12||ｚｑｘｊ全角",
			"2097-02-01T09:00:00+09:00||zqxj定例",
			"2097-02-04T13:00:00+09:00|2097-02-04T09:00:00+09:00|zqxj変更",
			"2097-03-01||普通",
			"2097-03-03|2097-03-03|zqxjS3",
		)
	})
	t.Run("期間ありは各回ごと", func(t *testing.T) {
		assertList(t, search(t, c, q("zqxj")+"&from=2097-02-01&to=2097-03-31", ids...),
			"2097-02-01T09:00:00+09:00|2097-02-01T09:00:00+09:00|zqxj定例",
			"2097-02-04T13:00:00+09:00|2097-02-04T09:00:00+09:00|zqxj変更",
			"2097-02-05T09:00:00+09:00|2097-02-05T09:00:00+09:00|zqxj定例",
			"2097-03-01|2097-03-01|普通",
			"2097-03-03|2097-03-03|zqxjS3",
		)
		// 期間の境界：to の日の予定は含み、翌日は含まない
		assertList(t, search(t, c, q("zqxj")+"&from=2097-01-01&to=2097-01-10", ids...),
			"2097-01-10T10:00:00+09:00||zqxj会議")
	})
	t.Run("変更した回だけが一致", func(t *testing.T) {
		assertList(t, search(t, c, q("zqxj変更"), ids...),
			"2097-02-04T13:00:00+09:00|2097-02-04T09:00:00+09:00|zqxj変更")
		assertList(t, search(t, c, q("zqxj変更")+"&from=2097-02-01&to=2097-02-28", ids...),
			"2097-02-04T13:00:00+09:00|2097-02-04T09:00:00+09:00|zqxj変更")
	})
	t.Run("親が一致しても変更後が一致しない回は出ない", func(t *testing.T) {
		assertList(t, search(t, c, q("別の会"), ids...), "2097-02-02T09:00:00+09:00|2097-02-02T09:00:00+09:00|別の会")
		assertList(t, search(t, c, q("zqxj定例")+"&from=2097-02-02&to=2097-02-02", ids...))
	})
}

func TestSearchEventsEscape(t *testing.T) {
	c := newClient(t, testTx(t))
	pct := createEvent(t, c, eventBody("zqxj100%off", true, "2097-04-01", "2097-04-01", 0, ""))
	pctX := createEvent(t, c, eventBody("zqxj100円off", true, "2097-04-02", "2097-04-02", 0, ""))
	und := createEvent(t, c, eventBody("zqxj_a", true, "2097-04-03", "2097-04-03", 0, ""))
	undX := createEvent(t, c, eventBody("zqxjba", true, "2097-04-04", "2097-04-04", 0, ""))
	bs := createEvent(t, c, `{"title":"zqxj\\y","allDay":true,"start":"2097-04-05","end":"2097-04-05"}`)
	ex := createEvent(t, c, eventBody("zqxj!z", true, "2097-04-06", "2097-04-06", 0, ""))
	ids := []uint64{pct, pctX, und, undX, bs, ex}

	assertList(t, search(t, c, q("zqxj100%o"), ids...), "2097-04-01||zqxj100%off")
	assertList(t, search(t, c, q("zqxj_"), ids...), "2097-04-03||zqxj_a")
	assertList(t, search(t, c, q(`zqxj\y`), ids...), `2097-04-05||zqxj\y`)
	assertList(t, search(t, c, q("zqxj!"), ids...), "2097-04-06||zqxj!z")
	assertList(t, search(t, c, q("zqxj!%"), ids...))
}

func TestSearchEventsErrors(t *testing.T) {
	c := newClient(t, testTx(t))
	cases := []struct {
		query string
		field string
		msg   string
	}{
		{"", "q", "キーワードを入力してください。"},
		{q(" 　"), "q", "キーワードを入力してください。"},
		{q("\u200b"), "q", "キーワードを入力してください。"},
		{q(strings.Repeat("あ", 101)), "q", "キーワードは100文字以内で入力してください。"},
		{q("a") + "&from=2097-01-01", "to", "終了日を正しく指定してください。"},
		{q("a") + "&to=2097-01-01", "from", "開始日を正しく指定してください。"},
		{q("a") + "&from=2097-01-02&to=2097-01-01", "to", "終了日は開始日以降にしてください。"},
		{q("a") + "&from=2097-01-01&to=2098-01-02", "to", "期間は366日以内で指定してください。"},
	}
	for _, tc := range cases {
		var res struct {
			Error struct {
				Code   string            `json:"code"`
				Fields map[string]string `json:"fields"`
			} `json:"error"`
		}
		if code := c.do("GET", "/api/events/search?"+tc.query, "", &res); code != 400 || res.Error.Code != "validation_error" || res.Error.Fields[tc.field] != tc.msg {
			t.Errorf("%q = %d %+v", tc.query, code, res.Error)
		}
	}
	// 100文字ちょうどは受け付ける
	if code := c.do("GET", "/api/events/search?"+q(strings.Repeat("あ", 100)), "", nil); code != 200 {
		t.Errorf("100文字 = %d", code)
	}
}
