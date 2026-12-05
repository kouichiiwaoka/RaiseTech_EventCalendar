// Package mcpserver は、Claude Code から予定を操作するMCPサーバー（機能仕様書 第3章）。
// DBには接続せず、画面と同じバックエンドのAPIを呼び出す。
package mcpserver

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/http/httptrace"
	"net/url"
	"strings"
	"sync/atomic"
	"time"
)

// DefaultBaseURL は環境変数 EVENTCAL_API_BASE_URL が無いときの接続先（ローカルのバックエンド）。
const DefaultBaseURL = "http://127.0.0.1:8081"

// エラーの種類。Claude Code が理由を区別できるよう、応答の先頭に付ける（受入条件 A-35）。
const (
	KindInvalidInput = "入力の誤り"
	KindNotFound     = "対象が存在しない"
	KindRejected     = "要求が受け付けられなかった"
	KindUnreachable  = "接続できない"
	KindNoResponse   = "応答が得られない"
	KindUnknown      = "結果が不明"
	KindServer       = "サーバーのエラー"
)

// APIError はAPI呼び出しの失敗。Message にはDBのパスワードなどの秘密を含めない。
type APIError struct {
	Kind    string
	Status  int
	Code    string
	Message string
	Fields  map[string]string
}

func (e *APIError) Error() string {
	var b strings.Builder
	fmt.Fprintf(&b, "[%s] %s", e.Kind, e.Message)
	if e.Status != 0 {
		fmt.Fprintf(&b, "（HTTP %d", e.Status)
		if e.Code != "" {
			fmt.Fprintf(&b, "、%s", e.Code)
		}
		b.WriteString("）")
	}
	if len(e.Fields) > 0 {
		f, _ := json.Marshal(e.Fields)
		fmt.Fprintf(&b, "\n項目ごとの理由: %s", f)
	}
	return b.String()
}

// Client はバックエンドのAPIを呼び出す。
type Client struct {
	base *url.URL
	http *http.Client
}

// NewClient は接続先URL（http または https）を検証してクライアントを作る。
func NewClient(baseURL string) (*Client, error) {
	u, err := url.Parse(strings.TrimRight(baseURL, "/"))
	if err != nil || (u.Scheme != "http" && u.Scheme != "https") || u.Host == "" || u.RawQuery != "" || u.User != nil {
		return nil, errors.New("EVENTCAL_API_BASE_URL は http:// または https:// で始まるURL（認証情報・クエリなし）で指定してください")
	}
	return &Client{base: u, http: &http.Client{Timeout: 10 * time.Second}}, nil
}

// BaseURL は接続先を返す。
func (c *Client) BaseURL() string { return c.base.String() }

// eventPath は予定IDからパスを作る。IDは数値のため、パスに任意の文字列が入らない。
func eventPath(id uint64, suffix string) string {
	return fmt.Sprintf("/api/events/%d%s", id, suffix)
}

// occurrenceQuery は「この予定のみ」の対象の回をクエリにする。url.Values で組み立て、「+」を %2B にする。
func occurrenceQuery(occurrence string) url.Values {
	if occurrence == "" {
		return nil
	}
	return url.Values{"occurrence": {occurrence}}
}

type apiErrorBody struct {
	Error struct {
		Code    string            `json:"code"`
		Message string            `json:"message"`
		Fields  map[string]string `json:"fields"`
	} `json:"error"`
}

// do はAPIを呼び、成功時の本文を返す。
func (c *Client) do(ctx context.Context, method, path string, query url.Values, body any) ([]byte, error) {
	u := *c.base
	u.Path = c.base.Path + path
	u.RawQuery = query.Encode()

	var reader io.Reader
	if body != nil {
		b, err := json.Marshal(body)
		if err != nil {
			return nil, &APIError{Kind: KindInvalidInput, Message: "入力をJSONにできません"}
		}
		reader = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, u.String(), reader)
	if err != nil {
		return nil, &APIError{Kind: KindUnreachable, Message: "リクエストを作れません"}
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	// 接続を確立できたかを記録し、接続前の失敗（接続拒否・接続前のタイムアウト）と、接続後の失敗を区別する。
	// 使い回した接続が切れていると Transport が再試行するため、試行のたびに記録を戻す。
	var connected atomic.Bool
	req = req.WithContext(httptrace.WithClientTrace(req.Context(), &httptrace.ClientTrace{
		GetConn: func(string) { connected.Store(false) },
		GotConn: func(httptrace.GotConnInfo) { connected.Store(true) },
	}))
	res, err := c.http.Do(req)
	if err != nil {
		return nil, transportError(method, c.BaseURL(), connected.Load())
	}
	defer res.Body.Close()
	data, err := io.ReadAll(io.LimitReader(res.Body, 10<<20))
	if err != nil {
		return nil, transportError(method, c.BaseURL(), true)
	}
	if res.StatusCode >= 200 && res.StatusCode < 300 {
		return data, nil
	}
	return nil, statusError(res.StatusCode, data)
}

// transportError は応答を受け取れなかった場合の分類。
// 接続前の失敗は「接続できない」。接続後の失敗（タイムアウト・切断・呼び出しの取り消し）は、
// 参照系は「応答が得られない」、変更系はAPIに届いて反映された可能性があるため「結果が不明」とする。
func transportError(method, base string, connected bool) error {
	switch {
	case !connected:
		return &APIError{Kind: KindUnreachable, Message: fmt.Sprintf("バックエンド（%s）に接続できません。起動しているか、接続先の設定を確認してください", base)}
	case method == http.MethodGet:
		return &APIError{Kind: KindNoResponse, Message: fmt.Sprintf("バックエンド（%s）に接続しましたが、応答を受け取れませんでした（タイムアウトまたは切断）。バックエンドの状態を確認してから再実行してください", base)}
	default:
		return &APIError{Kind: KindUnknown, Message: "送信後に応答を受け取れませんでした。変更が反映された可能性があるため、再実行の前に参照ツールで確認してください"}
	}
}

func statusError(status int, data []byte) error {
	if status >= 500 {
		// 500の本文は転送しない（詳細はバックエンドのログにだけ出る）。
		return &APIError{Kind: KindServer, Status: status, Message: "バックエンドで処理に失敗しました"}
	}
	var b apiErrorBody
	_ = json.Unmarshal(data, &b)
	e := &APIError{Status: status, Code: b.Error.Code, Message: b.Error.Message, Fields: b.Error.Fields}
	switch {
	case status == http.StatusBadRequest:
		e.Kind = KindInvalidInput
	case status == http.StatusNotFound:
		e.Kind = KindNotFound
		e.Message = "指定した予定（または回）が見つかりません。ゴミ箱にある、IDが違う、対象の回（occurrence）の形式や日時が違う、のいずれかです"
	default:
		e.Kind = KindRejected
	}
	if e.Message == "" {
		e.Message = "バックエンドが要求を受け付けませんでした"
	}
	return e
}
