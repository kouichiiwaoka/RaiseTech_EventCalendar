package mcpserver

import (
	"context"
	"encoding/json"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// recorded はAPIが受け取った依頼。
type recorded struct {
	Method     string
	Path       string
	Occurrence string
	Query      string
	Body       string
}

type fakeAPI struct {
	mu   sync.Mutex
	reqs []recorded
	// handle は依頼ごとの応答を決める。nil なら200で "[]" を返す。
	handle func(w http.ResponseWriter, r *http.Request)
}

func (f *fakeAPI) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	b, _ := io.ReadAll(r.Body)
	f.mu.Lock()
	f.reqs = append(f.reqs, recorded{r.Method, r.URL.Path, r.URL.Query().Get("occurrence"), r.URL.RawQuery, string(b)})
	f.mu.Unlock()
	if f.handle != nil {
		f.handle(w, r)
		return
	}
	w.Write([]byte("[]"))
}

func connect(t *testing.T, baseURL string) *mcp.ClientSession {
	t.Helper()
	c, err := NewClient(baseURL)
	if err != nil {
		t.Fatal(err)
	}
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := New(c).Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cs.Close() })
	return cs
}

func call(t *testing.T, cs *mcp.ClientSession, name string, args map[string]any) (string, bool) {
	t.Helper()
	res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: name, Arguments: args})
	if err != nil {
		t.Fatalf("%s: %v", name, err)
	}
	return res.Content[0].(*mcp.TextContent).Text, res.IsError
}

func TestToolList(t *testing.T) {
	cs := connect(t, "http://127.0.0.1:1")
	res, err := cs.ListTools(context.Background(), nil)
	if err != nil {
		t.Fatal(err)
	}
	var names []string
	for _, tool := range res.Tools {
		names = append(names, tool.Name)
		ro := tool.Annotations != nil && tool.Annotations.ReadOnlyHint
		wantRO := !slices.Contains([]string{"create_event", "update_event", "delete_event", "restore_event"}, tool.Name)
		if ro != wantRO {
			t.Errorf("%s: readOnlyHint=%v", tool.Name, ro)
		}
		if tool.Name == "update_event" {
			s, _ := json.Marshal(tool.InputSchema)
			var schema struct{ Required []string }
			json.Unmarshal(s, &schema)
			for _, f := range []string{"id", "title", "description", "allDay", "start", "end", "categoryId", "repeat"} {
				if !slices.Contains(schema.Required, f) {
					t.Errorf("update_event: %s が必須でない（%s）", f, s)
				}
			}
			if slices.Contains(schema.Required, "occurrence") {
				t.Error("update_event: occurrence が必須になっている")
			}
		}
	}
	slices.Sort(names)
	want := []string{"create_event", "delete_event", "get_event", "list_categories", "list_deleted_events", "list_events", "restore_event", "search_events", "update_event"}
	if !slices.Equal(names, want) {
		t.Errorf("tools = %v", names)
	}
}

func TestReadTools(t *testing.T) {
	api := &fakeAPI{}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)

	cases := []struct {
		tool string
		args map[string]any
		want recorded
	}{
		{"list_events", map[string]any{"from": "2026-12-01", "to": "2026-12-31"}, recorded{Method: "GET", Path: "/api/events", Query: "from=2026-12-01&to=2026-12-31"}},
		{"search_events", map[string]any{"q": "会議 A&B"}, recorded{Method: "GET", Path: "/api/events/search", Query: "q=%E4%BC%9A%E8%AD%B0+A%26B"}},
		{"search_events", map[string]any{"q": "x", "from": "2026-12-01", "to": "2026-12-02"}, recorded{Method: "GET", Path: "/api/events/search", Query: "from=2026-12-01&q=x&to=2026-12-02"}},
		{"get_event", map[string]any{"id": 3}, recorded{Method: "GET", Path: "/api/events/3"}},
		{"list_categories", map[string]any{}, recorded{Method: "GET", Path: "/api/categories"}},
		{"list_deleted_events", map[string]any{}, recorded{Method: "GET", Path: "/api/trash"}},
	}
	for _, c := range cases {
		api.reqs = nil
		text, isErr := call(t, cs, c.tool, c.args)
		if isErr || text != "[]" {
			t.Errorf("%s: %q isErr=%v", c.tool, text, isErr)
		}
		if len(api.reqs) != 1 || api.reqs[0] != c.want {
			t.Errorf("%s: reqs = %+v", c.tool, api.reqs)
		}
	}
}

func TestSchemaRejectsBadInput(t *testing.T) {
	api := &fakeAPI{}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)

	for name, args := range map[string]map[string]any{
		"list_events without to":     {"from": "2026-12-01"},
		"get_event with string id":   {"id": "1/../../categories"},
		"get_event with negative id": {"id": -1},
		"update_event missing title": {"id": 1, "description": nil, "allDay": false, "start": "2026-12-03", "end": "2026-12-03", "categoryId": nil, "repeat": nil},
	} {
		tool := strings.Fields(name)[0]
		res, err := cs.CallTool(context.Background(), &mcp.CallToolParams{Name: tool, Arguments: args})
		if err == nil && !res.IsError {
			t.Errorf("%s: 受け付けられた", name)
		}
	}
	if len(api.reqs) != 0 {
		t.Errorf("APIが呼ばれた: %+v", api.reqs)
	}
}

func TestWriteTools(t *testing.T) {
	api := &fakeAPI{handle: func(w http.ResponseWriter, r *http.Request) {
		switch r.Method {
		case "GET":
			w.Write([]byte(`{"id":3,"originalStart":null,"title":"定例","description":null,"allDay":false,"start":"2026-12-07T09:00:00+09:00","end":"2026-12-07T09:30:00+09:00","categoryId":null,"repeat":null}`))
		case "DELETE":
			w.WriteHeader(http.StatusNoContent)
		default:
			w.Write([]byte(`{"id":3}`))
		}
	}}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)

	// 作成：省略した項目は null として送る。
	call(t, cs, "create_event", map[string]any{"title": "打ち合わせ", "start": "2026-12-03T10:00:00+09:00", "end": "2026-12-03T11:00:00+09:00"})
	if got := api.reqs[0]; got.Method != "POST" || got.Path != "/api/events" ||
		got.Body != `{"title":"打ち合わせ","description":null,"allDay":false,"start":"2026-12-03T10:00:00+09:00","end":"2026-12-03T11:00:00+09:00","categoryId":null}` {
		t.Errorf("create: %+v", got)
	}

	// この予定のみの編集：時刻付きの回の「+」がエンコードされてAPIに届く。repeat が null なら送らない。
	api.reqs = nil
	full := map[string]any{"id": 3, "title": "定例", "description": "メモ", "allDay": false,
		"start": "2026-12-08T10:00:00+09:00", "end": "2026-12-08T10:30:00+09:00", "categoryId": 2, "repeat": nil,
		"occurrence": "2026-12-07T09:00:00+09:00"}
	if text, isErr := call(t, cs, "update_event", full); isErr {
		t.Fatal(text)
	}
	got := api.reqs[0]
	if got.Method != "PUT" || got.Path != "/api/events/3" || got.Occurrence != "2026-12-07T09:00:00+09:00" ||
		!strings.Contains(got.Query, "%2B09%3A00") || strings.Contains(got.Body, "repeat") || !strings.Contains(got.Body, `"categoryId":2`) {
		t.Errorf("update occurrence: %+v", got)
	}

	// すべての予定の編集：繰り返し規則を送る。
	api.reqs = nil
	delete(full, "occurrence")
	full["repeat"] = map[string]any{"type": "weekly", "weekdays": []string{"MO"}, "endType": "count", "until": nil, "count": 5}
	call(t, cs, "update_event", full)
	if got := api.reqs[0]; got.Query != "" || !strings.Contains(got.Body, `"repeat":{"type":"weekly","weekdays":["MO"],"endType":"count","until":null,"count":5}`) {
		t.Errorf("update all: %+v", got)
	}

	// 全体の削除：取得してから削除し、親のタイトルと初回の日時を返す。
	api.reqs = nil
	text, _ := call(t, cs, "delete_event", map[string]any{"id": 3})
	if !strings.Contains(text, `"title":"定例"`) || !strings.Contains(text, `"start":"2026-12-07T09:00:00+09:00"`) ||
		!strings.Contains(text, `"end":"2026-12-07T09:30:00+09:00"`) || len(api.reqs) != 2 ||
		api.reqs[0].Method != "GET" || api.reqs[1].Method != "DELETE" || api.reqs[1].Query != "" {
		t.Errorf("delete all: %s %+v", text, api.reqs)
	}

	// 復元
	api.reqs = nil
	call(t, cs, "restore_event", map[string]any{"id": 3, "occurrence": "2026-12-07T09:00:00+09:00"})
	if got := api.reqs[0]; got.Method != "POST" || got.Path != "/api/events/3/restore" || got.Occurrence != "2026-12-07T09:00:00+09:00" {
		t.Errorf("restore: %+v", got)
	}
}

func TestErrors(t *testing.T) {
	status := 0
	body := ""
	api := &fakeAPI{handle: func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(status)
		w.Write([]byte(body))
	}}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)

	cases := []struct {
		status  int
		body    string
		want    []string
		notWant string
	}{
		{400, `{"error":{"code":"validation_error","message":"入力内容を確認してください。","fields":{"title":"タイトルを入力してください。"}}}`,
			[]string{"[入力の誤り]", "validation_error", "タイトルを入力してください。"}, ""},
		{400, `{"error":{"code":"invalid_request","message":"リクエストの形式が正しくありません。"}}`, []string{"[入力の誤り]", "invalid_request"}, ""},
		{404, `{"error":{"code":"not_found","message":"見つかりません。"}}`, []string{"[対象が存在しない]", "occurrence"}, ""},
		{409, `{"error":{"code":"duplicate_name","message":"同じ名前があります。"}}`, []string{"[要求が受け付けられなかった]", "409"}, ""},
		{500, `{"error":{"code":"internal_error","message":"password=secret"}}`, []string{"[サーバーのエラー]"}, "secret"},
	}
	for _, c := range cases {
		status, body = c.status, c.body
		text, isErr := call(t, cs, "get_event", map[string]any{"id": 1})
		if !isErr {
			t.Errorf("%d: エラーにならない", c.status)
		}
		for _, w := range c.want {
			if !strings.Contains(text, w) {
				t.Errorf("%d: %q に %q が無い", c.status, text, w)
			}
		}
		if c.notWant != "" && strings.Contains(text, c.notWant) {
			t.Errorf("%d: %q を転送した", c.status, c.notWant)
		}
	}

	// 削除前の取得が404なら削除しない。
	api.reqs = nil
	status, body = 404, `{"error":{"code":"not_found"}}`
	if _, isErr := call(t, cs, "delete_event", map[string]any{"id": 9}); !isErr || len(api.reqs) != 1 {
		t.Errorf("delete 404: reqs=%+v", api.reqs)
	}
}

// trashBody はゴミ箱の応答。予定全体の削除（originalStart が null）と、他の予定の同じ回、変更済みの回を含む。
const trashBody = `[
{"id":3,"originalStart":null,"title":"親（全体の削除）","allDay":false,"start":"2026-12-07T09:00:00+09:00","end":"2026-12-07T09:30:00+09:00","deletedAt":"x","purgeOn":"y"},
{"id":4,"originalStart":"2026-12-07T10:00:00+09:00","title":"別の予定","allDay":false,"start":"2026-12-07T10:00:00+09:00","end":"2026-12-07T10:30:00+09:00","deletedAt":"x","purgeOn":"y"},
{"id":3,"originalStart":"2026-12-07T10:00:00+09:00","title":"変更後","allDay":true,"start":"2026-12-08","end":"2026-12-08","deletedAt":"x","purgeOn":"y"},
{"id":5,"originalStart":"2026-12-09","title":"終日の回","allDay":true,"start":"2026-12-09","end":"2026-12-09","deletedAt":"x","purgeOn":"y"}
]`

func TestDeleteOccurrence(t *testing.T) {
	var trashOK atomic.Bool
	trashOK.Store(true)
	api := &fakeAPI{handle: func(w http.ResponseWriter, r *http.Request) {
		switch {
		case r.Method == "DELETE":
			w.WriteHeader(http.StatusNoContent)
		case r.URL.Path == "/api/trash" && trashOK.Load():
			w.Write([]byte(trashBody))
		case r.URL.Path == "/api/trash":
			w.WriteHeader(http.StatusInternalServerError)
		default:
			w.Write([]byte(`{"id":3,"title":"親","allDay":false,"start":"2026-12-07T09:00:00+09:00","end":"2026-12-07T09:30:00+09:00"}`))
		}
	}}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)

	// 変更済みの回：表記が違っても（Z）同じ時刻の回を見つけ、変更後のタイトル・終日・日時を返す。事前の取得はしない。
	text, isErr := call(t, cs, "delete_event", map[string]any{"id": 3, "occurrence": "2026-12-07T01:00:00Z"})
	if isErr || !strings.Contains(text, `"title":"変更後"`) || !strings.Contains(text, `"allDay":true`) ||
		!strings.Contains(text, `"start":"2026-12-08"`) || !strings.Contains(text, `"end":"2026-12-08"`) ||
		!strings.Contains(text, `"occurrence":"2026-12-07T01:00:00Z"`) || !strings.Contains(text, `"movedToTrash":true`) {
		t.Errorf("delete changed: %s", text)
	}
	if len(api.reqs) != 2 || api.reqs[0].Method != "DELETE" || api.reqs[0].Occurrence != "2026-12-07T01:00:00Z" ||
		api.reqs[1].Method != "GET" || api.reqs[1].Path != "/api/trash" {
		t.Errorf("delete changed reqs: %+v", api.reqs)
	}

	// 終日の回：日付の occurrence で見つかる。
	text, _ = call(t, cs, "delete_event", map[string]any{"id": 5, "occurrence": "2026-12-09"})
	if !strings.Contains(text, `"title":"終日の回"`) || !strings.Contains(text, `"start":"2026-12-09"`) {
		t.Errorf("delete all-day: %s", text)
	}

	// ゴミ箱に見つからない・取得に失敗した：削除は成功として、タイトルを取れなかった旨を返す。
	for name, args := range map[string]map[string]any{
		"not found": {"id": 3, "occurrence": "2026-12-14T10:00:00+09:00"},
		"trash 500": {"id": 3, "occurrence": "2026-12-07T10:00:00+09:00"},
	} {
		trashOK.Store(name == "not found")
		text, isErr := call(t, cs, "delete_event", args)
		if isErr || !strings.Contains(text, `"movedToTrash":true`) || !strings.Contains(text, "list_deleted_events") || strings.Contains(text, `"title"`) {
			t.Errorf("%s: %s", name, text)
		}
	}
}

func TestDeleteOccurrenceNotFound(t *testing.T) {
	api := &fakeAPI{handle: func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNotFound)
		w.Write([]byte(`{"error":{"code":"not_found"}}`))
	}}
	srv := httptest.NewServer(api)
	defer srv.Close()
	cs := connect(t, srv.URL)
	text, isErr := call(t, cs, "delete_event", map[string]any{"id": 3, "occurrence": "2026-12-09"})
	if !isErr || strings.Contains(text, "movedToTrash") || !strings.Contains(text, "[対象が存在しない]") {
		t.Errorf("delete: %s", text)
	}
	// 404の後にゴミ箱を取得しない。
	if len(api.reqs) != 1 || api.reqs[0].Method != "DELETE" {
		t.Errorf("reqs: %+v", api.reqs)
	}
}

func TestUnreachableAndUnknown(t *testing.T) {
	// 待ち受けていないポートは「接続できない」。変更系でも接続前の失敗なら同じ。
	srv := httptest.NewServer(http.NotFoundHandler())
	url := srv.URL
	srv.Close()
	cs := connect(t, url)
	for tool, args := range map[string]map[string]any{"list_categories": {}, "restore_event": {"id": 1}} {
		text, isErr := call(t, cs, tool, args)
		if !isErr || !strings.Contains(text, "[接続できない]") {
			t.Errorf("%s: %s", tool, text)
		}
	}

	// 接続後に応答なく切断された変更は「結果が不明」。
	cut := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		conn, _, _ := w.(http.Hijacker).Hijack()
		conn.Close()
	}))
	defer cut.Close()
	cs = connect(t, cut.URL)
	text, isErr := call(t, cs, "create_event", map[string]any{"title": "a", "start": "2026-12-03", "end": "2026-12-03", "allDay": true})
	if !isErr || !strings.Contains(text, "[結果が不明]") {
		t.Errorf("create: %s", text)
	}
	// 同じ切断でも参照系は「応答が得られない」。
	text, isErr = call(t, cs, "list_categories", map[string]any{})
	if !isErr || !strings.Contains(text, "[応答が得られない]") || strings.Contains(text, "[接続できない]") {
		t.Errorf("list cut: %s", text)
	}
}

// connectClient は c の設定を変えてから接続する（タイムアウトのテスト用）。
func connectClient(t *testing.T, baseURL string, edit func(c *Client)) *mcp.ClientSession {
	t.Helper()
	c, err := NewClient(baseURL)
	if err != nil {
		t.Fatal(err)
	}
	edit(c)
	ctx := context.Background()
	st, ct := mcp.NewInMemoryTransports()
	if _, err := New(c).Connect(ctx, st, nil); err != nil {
		t.Fatal(err)
	}
	cs, err := mcp.NewClient(&mcp.Implementation{Name: "test", Version: "0"}, nil).Connect(ctx, ct, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { cs.Close() })
	return cs
}

func TestTimeouts(t *testing.T) {
	// 接続後に応答しないまま時間切れ：参照系は「応答が得られない」、変更系は「結果が不明」。
	release := make(chan struct{})
	slow := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		<-release
	}))
	defer slow.Close()
	defer close(release)
	cs := connectClient(t, slow.URL, func(c *Client) { c.http.Timeout = 100 * time.Millisecond })
	if text, isErr := call(t, cs, "get_event", map[string]any{"id": 1}); !isErr || !strings.Contains(text, "[応答が得られない]") {
		t.Errorf("get timeout: %s", text)
	}
	if text, isErr := call(t, cs, "restore_event", map[string]any{"id": 1}); !isErr || !strings.Contains(text, "[結果が不明]") {
		t.Errorf("restore timeout: %s", text)
	}

	// ヘッダーを返した後、本文の途中で切断：参照系は「応答が得られない」。
	partial := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Length", "100")
		w.WriteHeader(http.StatusOK)
		w.Write([]byte("[{"))
		w.(http.Flusher).Flush()
		conn, _, _ := w.(http.Hijacker).Hijack()
		conn.Close()
	}))
	defer partial.Close()
	cs = connect(t, partial.URL)
	if text, isErr := call(t, cs, "list_categories", map[string]any{}); !isErr || !strings.Contains(text, "[応答が得られない]") {
		t.Errorf("partial: %s", text)
	}

	// 接続を確立する前に時間切れ：参照系・変更系とも「接続できない」。
	cs = connectClient(t, "http://127.0.0.1:1", func(c *Client) {
		c.http.Timeout = 100 * time.Millisecond
		c.http.Transport = &http.Transport{DialContext: func(ctx context.Context, _, _ string) (net.Conn, error) {
			<-ctx.Done()
			return nil, ctx.Err()
		}}
	})
	for tool, args := range map[string]map[string]any{"get_event": {"id": 1}, "restore_event": {"id": 1}} {
		if text, isErr := call(t, cs, tool, args); !isErr || !strings.Contains(text, "[接続できない]") {
			t.Errorf("%s dial timeout: %s", tool, text)
		}
	}
}

func TestNewClient(t *testing.T) {
	for _, ok := range []string{"http://127.0.0.1:8081", "https://example.cloudfront.net/", "http://localhost:8081/base"} {
		if _, err := NewClient(ok); err != nil {
			t.Errorf("%s: %v", ok, err)
		}
	}
	for _, ng := range []string{"", "127.0.0.1:8081", "ftp://x", "http://", "http://u:p@x", "http://x?a=1"} {
		if _, err := NewClient(ng); err == nil {
			t.Errorf("%s: 受け付けた", ng)
		}
	}
}
