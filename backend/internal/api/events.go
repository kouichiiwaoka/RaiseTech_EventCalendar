package api

import (
	"database/sql"
	"errors"
	"net/http"
	"time"

	"github.com/go-sql-driver/mysql"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/event"
)

const mysqlErrNoReferencedRow = 1452 // 外部キーの参照先が無い

type eventJSON struct {
	ID          uint64  `json:"id"`
	Title       string  `json:"title"`
	Description *string `json:"description"`
	AllDay      bool    `json:"allDay"`
	Start       string  `json:"start"`
	End         string  `json:"end"`
	CategoryID  *uint64 `json:"categoryId"`
}

// eventRequest は追加・編集の本文。編集でも全項目を送る。無い・null の項目は空・false・未設定として検証する。
type eventRequest struct {
	Title       *string `json:"title"`
	Description *string `json:"description"`
	AllDay      *bool   `json:"allDay"`
	Start       *string `json:"start"`
	End         *string `json:"end"`
	CategoryID  *uint64 `json:"categoryId"`
}

func (e eventRequest) raw() event.Raw {
	str := func(p *string) string {
		if p == nil {
			return ""
		}
		return *p
	}
	return event.Raw{
		Title:       str(e.Title),
		Description: str(e.Description),
		AllDay:      e.AllDay != nil && *e.AllDay,
		Start:       str(e.Start),
		End:         str(e.End),
		CategoryID:  e.CategoryID,
	}
}

func toEventJSON(id uint64, title string, desc sql.NullString, allDay bool, start, end time.Time, cat sql.NullInt64) eventJSON {
	res := eventJSON{
		ID: id, Title: title, AllDay: allDay,
		Start: event.Format(allDay, start), End: event.Format(allDay, end),
	}
	if desc.Valid {
		res.Description = &desc.String
	}
	if cat.Valid {
		c := uint64(cat.Int64)
		res.CategoryID = &c
	}
	return res
}

func (s *Server) listEvents(w http.ResponseWriter, r *http.Request) {
	from, okF := event.ParseDate(r.URL.Query().Get("from"))
	to, okT := event.ParseDate(r.URL.Query().Get("to"))
	fields := map[string]string{}
	if !okF {
		fields["from"] = "開始日を正しく指定してください。"
	}
	if !okT {
		fields["to"] = "終了日を正しく指定してください。"
	}
	if okF && okT {
		if to.Before(from) {
			fields["to"] = "終了日は開始日以降にしてください。"
		} else if to.Sub(from) >= event.MaxPeriodDays*24*time.Hour {
			fields["to"] = "期間は366日以内で指定してください。"
		}
	}
	if len(fields) > 0 {
		writeValidationError(w, fields)
		return
	}
	rows, err := s.q.ListSingleEventsInRange(r.Context(), db.ListSingleEventsInRangeParams{
		RangeStart: from,
		RangeEnd:   to.AddDate(0, 0, 1), // 終了日の翌日0:00（含まない）
	})
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	res := make([]eventJSON, 0, len(rows))
	for _, e := range rows {
		res = append(res, toEventJSON(e.ID, e.Title, e.Description, e.AllDay, e.StartAt, e.EndAt, e.CategoryID))
	}
	writeJSON(w, http.StatusOK, res)
}

func (s *Server) getEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	s.writeEvent(w, r, id, http.StatusOK)
}

// writeEvent は保存済みの予定を取得して返す。無ければ404。
func (s *Server) writeEvent(w http.ResponseWriter, r *http.Request, id uint64, status int) {
	e, err := s.q.GetActiveSingleEvent(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		writeNotFound(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, status, toEventJSON(e.ID, e.Title, e.Description, e.AllDay, e.StartAt, e.EndAt, e.CategoryID))
}

// prepareEvent は本文を読んで検証する。カテゴリの存在も確かめる。失敗時は応答を書いて false を返す。
func (s *Server) prepareEvent(w http.ResponseWriter, r *http.Request) (event.Input, bool) {
	var req eventRequest
	if !decodeJSON(w, r, &req) {
		return event.Input{}, false
	}
	in, errs := event.Prepare(req.raw())
	if req.CategoryID != nil {
		_, err := s.q.GetCategory(r.Context(), *req.CategoryID)
		if errors.Is(err, sql.ErrNoRows) {
			if errs == nil {
				errs = map[string]string{}
			}
			errs["categoryId"] = event.MsgCategoryNotFound
		} else if err != nil {
			writeInternalError(w, r, err)
			return event.Input{}, false
		}
	}
	if errs != nil {
		writeValidationError(w, errs)
		return event.Input{}, false
	}
	return in, true
}

func nullable(in event.Input) (sql.NullString, sql.NullInt64) {
	var desc sql.NullString
	if in.Description != nil {
		desc = sql.NullString{String: *in.Description, Valid: true}
	}
	var cat sql.NullInt64
	if in.CategoryID != nil {
		cat = sql.NullInt64{Int64: int64(*in.CategoryID), Valid: true}
	}
	return desc, cat
}

func (s *Server) createEvent(w http.ResponseWriter, r *http.Request) {
	in, ok := s.prepareEvent(w, r)
	if !ok {
		return
	}
	desc, cat := nullable(in)
	id, err := s.q.CreateEvent(r.Context(), db.CreateEventParams{
		Title: in.Title, Description: desc, AllDay: in.AllDay, StartAt: in.StartAt, EndAt: in.EndAt, CategoryID: cat,
	})
	if isNoReferencedRow(err) {
		writeCategoryNotFound(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	s.writeEvent(w, r, uint64(id), http.StatusCreated)
}

func (s *Server) updateEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	in, ok := s.prepareEvent(w, r)
	if !ok {
		return
	}
	desc, cat := nullable(in)
	err := s.q.UpdateActiveSingleEvent(r.Context(), db.UpdateActiveSingleEventParams{
		Title: in.Title, Description: desc, AllDay: in.AllDay, StartAt: in.StartAt, EndAt: in.EndAt, CategoryID: cat, ID: id,
	})
	if isNoReferencedRow(err) {
		writeCategoryNotFound(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	// 値が変わらないと更新件数が0になるため、件数ではなく取得して存在を確かめる
	s.writeEvent(w, r, id, http.StatusOK)
}

func isNoReferencedRow(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == mysqlErrNoReferencedRow
}

// writeCategoryNotFound は確認後にカテゴリが削除され、外部キーの参照先が無くなった場合に使う。
func writeCategoryNotFound(w http.ResponseWriter) {
	writeValidationError(w, map[string]string{"categoryId": event.MsgCategoryNotFound})
}
