package api

import (
	"database/sql"
	"errors"
	"net/http"

	"github.com/go-sql-driver/mysql"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/category"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
)

const mysqlErrDuplicateEntry = 1062

type categoryJSON struct {
	ID    uint64 `json:"id"`
	Name  string `json:"name"`
	Color string `json:"color"`
}

// categoryRequest は追加・編集の本文。項目が無い・null の場合は空文字として検証する。
type categoryRequest struct {
	Name  *string `json:"name"`
	Color *string `json:"color"`
}

func (c categoryRequest) values() (string, string) {
	var name, color string
	if c.Name != nil {
		name = *c.Name
	}
	if c.Color != nil {
		color = *c.Color
	}
	return name, color
}

func (s *Server) listCategories(w http.ResponseWriter, r *http.Request) {
	rows, err := s.q.ListCategories(r.Context())
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	res := make([]categoryJSON, 0, len(rows))
	for _, c := range rows {
		res = append(res, categoryJSON{ID: c.ID, Name: c.Name, Color: c.Color})
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) createCategory(w http.ResponseWriter, r *http.Request) {
	var req categoryRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	in, errs := category.Prepare(req.values())
	if errs != nil {
		writeValidationError(w, errs)
		return
	}
	id, err := s.q.CreateCategory(r.Context(), db.CreateCategoryParams{Name: in.Name, NameKey: in.NameKey, Color: in.Color})
	if isDuplicate(err) {
		writeDuplicateName(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, categoryJSON{ID: uint64(id), Name: in.Name, Color: in.Color})
}

func (s *Server) updateCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	var req categoryRequest
	if !decodeJSON(w, r, &req) {
		return
	}
	in, errs := category.Prepare(req.values())
	if errs != nil {
		writeValidationError(w, errs)
		return
	}
	// 更新と取得を1つのトランザクションで行い、間に入った別の更新・削除の結果を返さない
	var c db.GetCategoryRow
	err := s.inTx(r.Context(), func(q *db.Queries) error {
		if err := q.UpdateCategory(r.Context(), db.UpdateCategoryParams{Name: in.Name, NameKey: in.NameKey, Color: in.Color, ID: id}); err != nil {
			return err
		}
		// 値が変わらないと更新件数が0になるため、件数ではなく取得して存在を確かめる
		var err error
		c, err = q.GetCategory(r.Context(), id)
		return err
	})
	if isDuplicate(err) {
		writeDuplicateName(w)
		return
	}
	if errors.Is(err, sql.ErrNoRows) {
		writeNotFound(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, categoryJSON{ID: c.ID, Name: c.Name, Color: c.Color})
}

func (s *Server) deleteCategory(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	// 予定・例外の category_id は外部キー（ON DELETE SET NULL）でカテゴリ未設定になる
	n, err := s.q.DeleteCategory(r.Context(), id)
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	if n == 0 {
		writeNotFound(w)
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (s *Server) categoryUsage(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	// 件数の取得はカテゴリが無くても0を返すため、先に存在を確かめる
	if _, err := s.q.GetCategory(r.Context(), id); errors.Is(err, sql.ErrNoRows) {
		writeNotFound(w)
		return
	} else if err != nil {
		writeInternalError(w, r, err)
		return
	}
	n, err := s.q.CountCategoryUsage(r.Context(), db.CountCategoryUsageParams{
		CategoryID: sql.NullInt64{Int64: int64(id), Valid: true},
	})
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]int64{"eventCount": n})
}

func isDuplicate(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == mysqlErrDuplicateEntry
}

func writeDuplicateName(w http.ResponseWriter) {
	writeError(w, http.StatusConflict, "duplicate_name", "入力内容を確認してください。", map[string]string{"name": category.MsgNameExists})
}
