// Package api はHTTPのハンドラーとJSONの応答をまとめる。
package api

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"net/http"
	"strconv"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
)

const maxBodyBytes = 1 << 20 // 1MB

// Server はAPIのハンドラーを持つ。
type Server struct {
	conn db.DBTX
	q    *db.Queries
}

// New は db（*sql.DB または *sql.Tx）を使うサーバーを作る。
func New(conn db.DBTX) *Server {
	return &Server{conn: conn, q: db.New(conn)}
}

// inTx は fn を1つのトランザクションで実行する。*sql.DB のときだけ開始し、
// テストで *sql.Tx を渡した場合はその中で実行する（外側のトランザクションがまとめて取り消す）。
func (s *Server) inTx(ctx context.Context, fn func(q *db.Queries) error) error {
	d, ok := s.conn.(*sql.DB)
	if !ok {
		return fn(s.q)
	}
	tx, err := d.BeginTx(ctx, nil)
	if err != nil {
		return err
	}
	// 失敗・panic のどちらでも取り消す（コミット後の Rollback は何もしない）
	defer func() { _ = tx.Rollback() }()
	if err := fn(db.New(tx)); err != nil {
		return err
	}
	return tx.Commit()
}

// Register はルーティングを登録する。
func (s *Server) Register(mux *http.ServeMux) {
	mux.HandleFunc("GET /api/categories", s.listCategories)
	mux.HandleFunc("POST /api/categories", s.createCategory)
	mux.HandleFunc("PUT /api/categories/{id}", s.updateCategory)
	mux.HandleFunc("DELETE /api/categories/{id}", s.deleteCategory)
	mux.HandleFunc("GET /api/categories/{id}/usage", s.categoryUsage)
	mux.HandleFunc("GET /api/events", s.listEvents)
	mux.HandleFunc("POST /api/events", s.createEvent)
	mux.HandleFunc("GET /api/events/search", s.searchEvents)
	mux.HandleFunc("GET /api/events/{id}", s.getEvent)
	mux.HandleFunc("PUT /api/events/{id}", s.updateEvent)
	mux.HandleFunc("DELETE /api/events/{id}", s.deleteEvent)
	mux.HandleFunc("POST /api/events/{id}/restore", s.restoreEvent)
	mux.HandleFunc("GET /api/trash", s.listTrash)
}

type errorBody struct {
	Error errorDetail `json:"error"`
}

type errorDetail struct {
	Code    string            `json:"code"`
	Message string            `json:"message"`
	Fields  map[string]string `json:"fields,omitempty"`
}

func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(v)
}

func writeError(w http.ResponseWriter, status int, code, msg string, fields map[string]string) {
	writeJSON(w, status, errorBody{Error: errorDetail{Code: code, Message: msg, Fields: fields}})
}

func writeValidationError(w http.ResponseWriter, fields map[string]string) {
	writeError(w, http.StatusBadRequest, "validation_error", "入力内容を確認してください。", fields)
}

func writeNotFound(w http.ResponseWriter) {
	writeError(w, http.StatusNotFound, "not_found", "対象が見つかりません。", nil)
}

// writeInternalError は詳細をログにだけ出し、応答には含めない。
func writeInternalError(w http.ResponseWriter, r *http.Request, err error) {
	slog.Error("処理に失敗しました", "method", r.Method, "path", r.URL.Path, "error", err)
	writeError(w, http.StatusInternalServerError, "internal_error", "処理に失敗しました。時間をおいて再度お試しください。", nil)
}

// decodeJSON は本文をJSONとして読む。形式の誤り・未知の項目・1MB超はエラーにする。
func decodeJSON(w http.ResponseWriter, r *http.Request, dst any) bool {
	dec := json.NewDecoder(http.MaxBytesReader(w, r.Body, maxBodyBytes))
	dec.DisallowUnknownFields()
	err := dec.Decode(dst)
	if err == nil {
		// 2つ目のJSONが続く場合も誤りとする
		if dec.Decode(&struct{}{}) != io.EOF {
			err = errors.New("余分なデータがあります")
		}
	}
	if err != nil {
		writeError(w, http.StatusBadRequest, "invalid_request", "リクエストの形式が正しくありません。", nil)
		return false
	}
	return true
}

// pathID はパスの {id} を正の整数として読む。読めなければ false を返す。
func pathID(r *http.Request) (uint64, bool) {
	id, err := strconv.ParseUint(r.PathValue("id"), 10, 64)
	return id, err == nil && id > 0
}
