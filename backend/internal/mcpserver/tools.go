package mcpserver

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/event"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

// Version はMCPサーバーとして名乗る版。
const Version = "0.1.0"

const dateTimeNote = "日時は日本時間で、時刻付きは RFC 3339（例 2026-12-03T10:00:00+09:00）、終日は日付（例 2026-12-03）。"

type rangeInput struct {
	From string `json:"from" jsonschema:"期間の開始日（例 2026-12-01）"`
	To   string `json:"to" jsonschema:"期間の終了日（この日を含む。366日以内）"`
}

type searchInput struct {
	Q    string `json:"q" jsonschema:"キーワード（タイトル・説明に含むものを探す。100文字以内）"`
	From string `json:"from,omitempty" jsonschema:"期間の開始日（任意。指定する場合は to も必要）"`
	To   string `json:"to,omitempty" jsonschema:"期間の終了日（任意。指定する場合は from も必要）"`
}

type idInput struct {
	ID uint64 `json:"id" jsonschema:"予定ID"`
}

type occurrenceInput struct {
	ID         uint64 `json:"id" jsonschema:"予定ID"`
	Occurrence string `json:"occurrence,omitempty" jsonschema:"対象の回（参照ツールが返す originalStart）。指定すると「この予定のみ」、省略すると予定全体（繰り返しは「すべての予定」）が対象"`
}

type repeatInput struct {
	Type     string   `json:"type" jsonschema:"daily・weekly・monthly・yearly"`
	Weekdays []string `json:"weekdays" jsonschema:"weekly のときの曜日（SU〜SA、開始日の曜日を含める）。weekly 以外は null"`
	EndType  string   `json:"endType" jsonschema:"none・until・count"`
	Until    *string  `json:"until" jsonschema:"endType が until のときの終了日。それ以外は null"`
	Count    *int     `json:"count" jsonschema:"endType が count のときの回数（1〜999）。それ以外は null"`
}

type createInput struct {
	Title       string       `json:"title" jsonschema:"タイトル（100文字以内）"`
	Description *string      `json:"description,omitempty" jsonschema:"説明（2000文字以内）"`
	AllDay      bool         `json:"allDay,omitempty" jsonschema:"終日なら true"`
	Start       string       `json:"start" jsonschema:"開始日時（終日は開始日）"`
	End         string       `json:"end" jsonschema:"終了日時（終日は終了日。1日だけなら開始日と同じ）"`
	CategoryID  *uint64      `json:"categoryId,omitempty" jsonschema:"カテゴリID（list_categories で確認）。省略で未設定"`
	Repeat      *repeatInput `json:"repeat,omitempty" jsonschema:"繰り返し規則。省略で繰り返しなし"`
}

// updateInput は全項目を必須にする。省略した項目で値が消えることを防ぐ（APIの編集は全項目の置き換え）。
type updateInput struct {
	ID          uint64       `json:"id" jsonschema:"予定ID"`
	Occurrence  string       `json:"occurrence,omitempty" jsonschema:"対象の回（originalStart）。指定すると「この予定のみ」、省略すると「すべての予定」を変更"`
	Title       string       `json:"title" jsonschema:"タイトル（100文字以内）"`
	Description *string      `json:"description" jsonschema:"説明。未設定は null"`
	AllDay      bool         `json:"allDay" jsonschema:"終日なら true"`
	Start       string       `json:"start" jsonschema:"開始日時（終日は開始日）"`
	End         string       `json:"end" jsonschema:"終了日時（終日は終了日）"`
	CategoryID  *uint64      `json:"categoryId" jsonschema:"カテゴリID。未設定は null"`
	Repeat      *repeatInput `json:"repeat" jsonschema:"繰り返し規則。繰り返しなしは null。occurrence を指定する場合は null（この予定のみの変更では繰り返しを変えられない）"`
}

type eventBody struct {
	Title       string       `json:"title"`
	Description *string      `json:"description"`
	AllDay      bool         `json:"allDay"`
	Start       string       `json:"start"`
	End         string       `json:"end"`
	CategoryID  *uint64      `json:"categoryId"`
	Repeat      *repeatInput `json:"repeat,omitempty"`
}

type noInput struct{}

func boolPtr(b bool) *bool { return &b }

// New はツールを登録したMCPサーバーを作る。
func New(c *Client) *mcp.Server {
	s := mcp.NewServer(&mcp.Implementation{Name: "eventcal", Version: Version}, nil)
	read := &mcp.ToolAnnotations{ReadOnlyHint: true}

	mcp.AddTool(s, &mcp.Tool{Name: "list_events", Annotations: read,
		Description: "期間内の予定を一覧する。繰り返し予定は各回に展開し、各回は id と originalStart の組で特定する。ゴミ箱の予定は含まない。" + dateTimeNote},
		func(ctx context.Context, _ *mcp.CallToolRequest, in rangeInput) (*mcp.CallToolResult, any, error) {
			return respond(c.do(ctx, http.MethodGet, "/api/events", url.Values{"from": {in.From}, "to": {in.To}}, nil))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "search_events", Annotations: read,
		Description: "タイトル・説明にキーワードを含む予定を探す。期間を省略すると予定ごと（繰り返しは初回と規則で1件）に返す。" + dateTimeNote},
		func(ctx context.Context, _ *mcp.CallToolRequest, in searchInput) (*mcp.CallToolResult, any, error) {
			q := url.Values{"q": {in.Q}}
			if in.From != "" {
				q.Set("from", in.From)
			}
			if in.To != "" {
				q.Set("to", in.To)
			}
			return respond(c.do(ctx, http.MethodGet, "/api/events/search", q, nil))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "get_event", Annotations: read,
		Description: "予定IDで予定の全項目を取得する。繰り返し予定は初回の日時と繰り返し規則を返す。update_event の前に現在の値を確かめるのに使う。"},
		func(ctx context.Context, _ *mcp.CallToolRequest, in idInput) (*mcp.CallToolResult, any, error) {
			return respond(c.do(ctx, http.MethodGet, eventPath(in.ID, ""), nil, nil))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "list_categories", Annotations: read,
		Description: "カテゴリの一覧（ID・名前・色）を取得する。"},
		func(ctx context.Context, _ *mcp.CallToolRequest, _ noInput) (*mcp.CallToolResult, any, error) {
			return respond(c.do(ctx, http.MethodGet, "/api/categories", nil, nil))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "create_event",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: boolPtr(false)},
		Description: "予定を登録し、登録した予定を返す。" + dateTimeNote},
		func(ctx context.Context, _ *mcp.CallToolRequest, in createInput) (*mcp.CallToolResult, any, error) {
			body := eventBody{Title: in.Title, Description: in.Description, AllDay: in.AllDay,
				Start: in.Start, End: in.End, CategoryID: in.CategoryID, Repeat: in.Repeat}
			return respond(c.do(ctx, http.MethodPost, "/api/events", nil, body))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "update_event",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: boolPtr(true), IdempotentHint: true},
		Description: "予定を編集する。全項目を指定して置き換えるため、先に get_event か list_events で現在の値を取得し、変えない項目も現在の値のまま送る。" +
			"occurrence を指定すると「この予定のみ」、省略すると「すべての予定」を変更する。" +
			"「すべての予定」で繰り返し規則・開始日時・終日の有無を変えると、「この予定のみ」の変更・削除（ゴミ箱の回を含む）は破棄される。" + dateTimeNote},
		func(ctx context.Context, _ *mcp.CallToolRequest, in updateInput) (*mcp.CallToolResult, any, error) {
			body := eventBody{Title: in.Title, Description: in.Description, AllDay: in.AllDay,
				Start: in.Start, End: in.End, CategoryID: in.CategoryID, Repeat: in.Repeat}
			return respond(c.do(ctx, http.MethodPut, eventPath(in.ID, ""), occurrenceQuery(in.Occurrence), body))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "delete_event",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: boolPtr(true), IdempotentHint: true},
		Description: "予定をゴミ箱へ移す（30日以内なら restore_event で戻せる）。occurrence を指定すると「この予定のみ」、省略すると予定全体（繰り返しは「すべての予定」）を削除する。" +
			"ゴミ箱へ移した予定のタイトルと日時（start・end）を返す。繰り返し予定全体では初回の日時、「この予定のみ」では削除した回の日時（変更済みの回は変更後の内容）を返し、" +
			"occurrence には元の回の日時（restore_event に渡す値）を返す。"},
		func(ctx context.Context, _ *mcp.CallToolRequest, in occurrenceInput) (*mcp.CallToolResult, any, error) {
			if in.Occurrence != "" {
				return deleteOccurrence(ctx, c, in)
			}
			// 返すタイトルを得るため先に取得する。取得に失敗したら削除しない。
			data, err := c.do(ctx, http.MethodGet, eventPath(in.ID, ""), nil, nil)
			if err != nil {
				return respond(nil, err)
			}
			var ev deletedEvent
			if err := json.Unmarshal(data, &ev); err != nil {
				return respond(nil, &APIError{Kind: KindServer, Message: "予定の応答を読めません"})
			}
			if _, err := c.do(ctx, http.MethodDelete, eventPath(in.ID, ""), nil, nil); err != nil {
				return respond(nil, err)
			}
			b, _ := json.Marshal(map[string]any{"id": in.ID, "title": ev.Title, "allDay": ev.AllDay,
				"start": ev.Start, "end": ev.End, "movedToTrash": true}) // 繰り返し予定は初回の日時
			return respond(b, nil)
		})

	mcp.AddTool(s, &mcp.Tool{Name: "list_deleted_events", Annotations: read,
		Description: "ゴミ箱の予定（削除から30日以内）を削除日時の新しい順に返す。deletedAt は削除日時、purgeOn は完全に削除される日。「この予定のみ」で削除した回は originalStart を持つ。"},
		func(ctx context.Context, _ *mcp.CallToolRequest, _ noInput) (*mcp.CallToolResult, any, error) {
			return respond(c.do(ctx, http.MethodGet, "/api/trash", nil, nil))
		})

	mcp.AddTool(s, &mcp.Tool{Name: "restore_event",
		Annotations: &mcp.ToolAnnotations{DestructiveHint: boolPtr(false)},
		Description: "ゴミ箱の予定を元に戻し、戻した予定を返す。「この予定のみ」で削除した回は occurrence に list_deleted_events の originalStart を指定する。"},
		func(ctx context.Context, _ *mcp.CallToolRequest, in occurrenceInput) (*mcp.CallToolResult, any, error) {
			return respond(c.do(ctx, http.MethodPost, eventPath(in.ID, "/restore"), occurrenceQuery(in.Occurrence), nil))
		})

	return s
}

// respond はAPIの応答本文、またはエラーをツールの結果にする。エラーは IsError 付きで返し、Claude Code が理由を読めるようにする。
func respond(data []byte, err error) (*mcp.CallToolResult, any, error) {
	if err != nil {
		var ae *APIError
		if !errors.As(err, &ae) {
			ae = &APIError{Kind: KindServer, Message: "処理に失敗しました"}
		}
		return &mcp.CallToolResult{IsError: true, Content: []mcp.Content{&mcp.TextContent{Text: ae.Error()}}}, nil, nil
	}
	return &mcp.CallToolResult{Content: []mcp.Content{&mcp.TextContent{Text: string(data)}}}, nil, nil
}

// deletedEvent は削除した予定・回について返す項目。
type deletedEvent struct {
	ID            uint64  `json:"id"`
	OriginalStart *string `json:"originalStart"`
	Title         string  `json:"title"`
	AllDay        bool    `json:"allDay"`
	Start         string  `json:"start"`
	End           string  `json:"end"`
}

// deleteOccurrence は「この予定のみ」を削除し、ゴミ箱から削除した回の内容（変更済みなら変更後）を返す。
// 回が存在するか・削除済みでないかは DELETE の404で判定する。
func deleteOccurrence(ctx context.Context, c *Client, in occurrenceInput) (*mcp.CallToolResult, any, error) {
	if _, err := c.do(ctx, http.MethodDelete, eventPath(in.ID, ""), occurrenceQuery(in.Occurrence), nil); err != nil {
		return respond(nil, err)
	}
	out := map[string]any{"id": in.ID, "occurrence": in.Occurrence, "movedToTrash": true}
	if ev, ok := findTrashedOccurrence(ctx, c, in.ID, in.Occurrence); ok {
		out["title"], out["allDay"], out["start"], out["end"] = ev.Title, ev.AllDay, ev.Start, ev.End
	} else {
		// 削除は完了しているため、エラーにせず再実行も促さない。
		out["note"] = "削除は完了しました。削除した回のタイトルと日時は取得できなかったため、list_deleted_events で確認してください"
	}
	b, _ := json.Marshal(out)
	return respond(b, nil)
}

// findTrashedOccurrence はゴミ箱から、予定IDと元の回の日時が一致する回を探す。
// 予定全体の削除（originalStart が無い）は除く。日時は表記（Z と +09:00 など）によらず時刻で比べる。
// ゴミ箱を取得・解析できない場合（件数が読み取りの上限を超えた場合を含む）や、見つからない場合は ok が false。
func findTrashedOccurrence(ctx context.Context, c *Client, id uint64, occurrence string) (deletedEvent, bool) {
	want, ok := event.ParseOccurrence(occurrence)
	if !ok {
		return deletedEvent{}, false
	}
	data, err := c.do(ctx, http.MethodGet, "/api/trash", nil, nil)
	if err != nil {
		return deletedEvent{}, false
	}
	var items []deletedEvent
	if err := json.Unmarshal(data, &items); err != nil {
		return deletedEvent{}, false
	}
	// 削除日時の新しい順に並ぶため、最初に一致したものを使う。
	for _, it := range items {
		if it.ID != id || it.OriginalStart == nil {
			continue
		}
		if got, ok := event.ParseOccurrence(*it.OriginalStart); ok && got.Equal(want) {
			return it, true
		}
	}
	return deletedEvent{}, false
}
