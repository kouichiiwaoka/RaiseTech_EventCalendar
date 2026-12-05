package api

import (
	"context"
	"database/sql"
	"errors"
	"net/http"
	"sort"
	"strconv"
	"time"

	"github.com/go-sql-driver/mysql"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/event"
)

const (
	mysqlErrNoReferencedRow = 1452 // 外部キーの参照先が無い
	trashDays               = 30   // ゴミ箱に残す日数（機能仕様書 第2.3節）
)

// MsgRepeatNotChangeable は「この予定のみ」の編集で繰り返しを送った場合の文言。
const MsgRepeatNotChangeable = "この予定のみの変更では、繰り返しの設定は変更できません。"

// errNotFound はトランザクション内で対象が無いことを伝える。
var errNotFound = errors.New("not found")

type repeatJSON struct {
	Type     string   `json:"type"`
	Weekdays []string `json:"weekdays"`
	EndType  string   `json:"endType"`
	Until    *string  `json:"until"`
	Count    *int     `json:"count"`
}

// eventJSON は予定と繰り返しの各回の応答。各回は id と originalStart の組で特定する（データベース設計書 第4.2節）。
type eventJSON struct {
	ID            uint64      `json:"id"`
	OriginalStart *string     `json:"originalStart"`
	Title         string      `json:"title"`
	Description   *string     `json:"description"`
	AllDay        bool        `json:"allDay"`
	Start         string      `json:"start"`
	End           string      `json:"end"`
	CategoryID    *uint64     `json:"categoryId"`
	Repeat        *repeatJSON `json:"repeat"`
	// Modified は「この予定のみ」で内容を変更した回なら true（画面設計書 第5章「この回のみ変更済み」）
	Modified bool `json:"modified"`
}

type trashJSON struct {
	eventJSON
	DeletedAt string `json:"deletedAt"`
	PurgeOn   string `json:"purgeOn"` // 完全に削除される日
}

type repeatRequest struct {
	Type     string   `json:"type"`
	Weekdays []string `json:"weekdays"`
	EndType  string   `json:"endType"`
	Until    *string  `json:"until"`
	Count    *int     `json:"count"`
}

// eventRequest は追加・編集の本文。編集でも全項目を送る。無い・null の項目は空・false・未設定として検証する。
// repeat が無い・null なら繰り返さない。
type eventRequest struct {
	Title       *string        `json:"title"`
	Description *string        `json:"description"`
	AllDay      *bool          `json:"allDay"`
	Start       *string        `json:"start"`
	End         *string        `json:"end"`
	CategoryID  *uint64        `json:"categoryId"`
	Repeat      *repeatRequest `json:"repeat"`
}

func str(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

func (e eventRequest) raw() event.Raw {
	return event.Raw{
		Title:       str(e.Title),
		Description: str(e.Description),
		AllDay:      e.AllDay != nil && *e.AllDay,
		Start:       str(e.Start),
		End:         str(e.End),
		CategoryID:  e.CategoryID,
	}
}

func (e eventRequest) rawRepeat() *event.RawRepeat {
	if e.Repeat == nil {
		return nil
	}
	return &event.RawRepeat{
		Type: e.Repeat.Type, Weekdays: e.Repeat.Weekdays, EndType: e.Repeat.EndType,
		Until: str(e.Repeat.Until), Count: e.Repeat.Count,
	}
}

// ===== 変換 =====

func repeatOf(e db.Event) event.Repeat {
	r := event.Repeat{Type: string(e.RepeatType)}
	if !r.IsRepeating() {
		return event.Repeat{Type: event.RepeatNone}
	}
	if e.RepeatWeekdays.Valid {
		r.Weekdays = event.ParseWeekdaysSet(string(e.RepeatWeekdays.EventsRepeatWeekdays))
	}
	r.EndType = string(e.RepeatEndType.EventsRepeatEndType)
	if e.RepeatUntil.Valid {
		u := e.RepeatUntil.Time
		r.Until = time.Date(u.Year(), u.Month(), u.Day(), 0, 0, 0, 0, event.Tokyo)
	}
	if e.RepeatCount.Valid {
		r.Count = int(e.RepeatCount.Int16)
	}
	return r
}

func toRepeatJSON(r event.Repeat) *repeatJSON {
	if !r.IsRepeating() {
		return nil
	}
	res := &repeatJSON{Type: r.Type, Weekdays: r.WeekdayCodes(), EndType: r.EndType}
	if res.Weekdays == nil {
		res.Weekdays = []string{}
	}
	if r.EndType == event.EndUntil {
		u := r.Until.Format(event.DateLayout)
		res.Until = &u
	}
	if r.EndType == event.EndCount {
		c := r.Count
		res.Count = &c
	}
	return res
}

func nullStr(s sql.NullString) *string {
	if !s.Valid {
		return nil
	}
	return &s.String
}

func nullCat(c sql.NullInt64) *uint64 {
	if !c.Valid {
		return nil
	}
	v := uint64(c.Int64)
	return &v
}

// toEventJSON は予定（単発、または繰り返しの元の予定）の応答を作る。
func toEventJSON(e db.Event) eventJSON {
	return eventJSON{
		ID: e.ID, Title: e.Title, Description: nullStr(e.Description), AllDay: e.AllDay,
		Start: event.Format(e.AllDay, e.StartAt), End: event.Format(e.AllDay, e.EndAt),
		CategoryID: nullCat(e.CategoryID), Repeat: toRepeatJSON(repeatOf(e)),
	}
}

// formatOccurrence は回の指定（本来の開始日時）を元の予定と同じ形式にする。終日は日付。
func formatOccurrence(e db.Event, orig time.Time) *string {
	s := event.Format(e.AllDay, orig)
	return &s
}

// toOccurrenceJSON は規則から求めた回（変更なし）の応答を作る。時刻と長さは初回と同じ。
func toOccurrenceJSON(e db.Event, orig time.Time) eventJSON {
	res := toEventJSON(e)
	res.OriginalStart = formatOccurrence(e, orig)
	res.Start = event.Format(e.AllDay, orig)
	res.End = event.Format(e.AllDay, orig.Add(e.EndAt.Sub(e.StartAt)))
	return res
}

// toExceptionJSON は「この予定のみ」で変更した回の応答を作る。x は変更内容を持つこと。
func toExceptionJSON(e db.Event, x db.EventException) eventJSON {
	allDay := x.AllDay.Bool
	return eventJSON{
		ID: e.ID, OriginalStart: formatOccurrence(e, x.OriginalStartAt),
		Title: x.Title.String, Description: nullStr(x.Description), AllDay: allDay,
		Start: event.Format(allDay, x.StartAt.Time), End: event.Format(allDay, x.EndAt.Time),
		CategoryID: nullCat(x.CategoryID), Repeat: toRepeatJSON(repeatOf(e)), Modified: true,
	}
}

// toOccurrenceOrExceptionJSON は例外の内容があればそれを、無ければ規則から求めた回を返す。
func toOccurrenceOrExceptionJSON(e db.Event, x db.EventException) eventJSON {
	if x.Title.Valid {
		return toExceptionJSON(e, x)
	}
	return toOccurrenceJSON(e, x.OriginalStartAt)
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

type repeatCols struct {
	typ      db.EventsRepeatType
	weekdays db.NullEventsRepeatWeekdays
	endType  db.NullEventsRepeatEndType
	until    sql.NullTime
	count    sql.NullInt16
}

func toRepeatCols(r event.Repeat) repeatCols {
	if !r.IsRepeating() {
		return repeatCols{typ: db.EventsRepeatType(event.RepeatNone)}
	}
	c := repeatCols{
		typ:     db.EventsRepeatType(r.Type),
		endType: db.NullEventsRepeatEndType{EventsRepeatEndType: db.EventsRepeatEndType(r.EndType), Valid: true},
	}
	if len(r.Weekdays) > 0 {
		c.weekdays = db.NullEventsRepeatWeekdays{EventsRepeatWeekdays: db.EventsRepeatWeekdays(r.WeekdaysSet()), Valid: true}
	}
	if r.EndType == event.EndUntil {
		c.until = sql.NullTime{Time: r.Until, Valid: true}
	}
	if r.EndType == event.EndCount {
		c.count = sql.NullInt16{Int16: int16(r.Count), Valid: true}
	}
	return c
}

// ===== 一覧・取得 =====

type listItem struct {
	start   time.Time
	json    eventJSON
	changed bool      // 「この予定のみ」で変更した回
	orig    time.Time // 変更した回の本来の開始日時
}

func occurrenceKey(id uint64, t time.Time) string {
	return strconv.FormatUint(id, 10) + "@" + strconv.FormatInt(t.Unix(), 10)
}

func (s *Server) listEvents(w http.ResponseWriter, r *http.Request) {
	fields := map[string]string{}
	rangeStart, rangeEnd := parsePeriod(r, fields)
	if len(fields) > 0 {
		writeValidationError(w, fields)
		return
	}
	items, err := s.collectEvents(r.Context(), rangeStart, rangeEnd)
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeItems(w, items)
}

func writeItems(w http.ResponseWriter, items []listItem) {
	res := make([]eventJSON, 0, len(items))
	for _, it := range items {
		res = append(res, it.json)
	}
	writeJSON(w, http.StatusOK, res)
}

// parsePeriod はクエリの from・to を検証し、from の0:00から to の翌日0:00（含まない）までを返す。
// 誤りは fields に入れる。
func parsePeriod(r *http.Request, fields map[string]string) (time.Time, time.Time) {
	from, okF := event.ParseDate(r.URL.Query().Get("from"))
	to, okT := event.ParseDate(r.URL.Query().Get("to"))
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
	return from, to.AddDate(0, 0, 1)
}

// collectEvents は期間に重なる単発の予定と繰り返しの各回を求める（データベース設計書 第4.2節）。
// 開始日時・予定ID・本来の開始日時の順に並べる。
func (s *Server) collectEvents(ctx context.Context, rangeStart, rangeEnd time.Time) ([]listItem, error) {
	singles, err := s.q.ListActiveSingleEventsInRange(ctx, db.ListActiveSingleEventsInRangeParams{RangeStart: rangeStart, RangeEnd: rangeEnd})
	if err != nil {
		return nil, err
	}
	series, err := s.q.ListActiveRepeatingEventsBefore(ctx, rangeEnd)
	if err != nil {
		return nil, err
	}
	keys, err := s.q.ListActiveExceptionKeysBefore(ctx, rangeEnd)
	if err != nil {
		return nil, err
	}
	changed, err := s.q.ListActiveChangedExceptionsInRange(ctx, db.ListActiveChangedExceptionsInRangeParams{RangeStart: sql.NullTime{Time: rangeStart, Valid: true}, RangeEnd: sql.NullTime{Time: rangeEnd, Valid: true}})
	if err != nil {
		return nil, err
	}

	var items []listItem
	for _, e := range singles {
		items = append(items, listItem{start: e.StartAt, json: toEventJSON(e)})
	}
	// 手順3：例外のある回は規則から求めた回に含めない（削除した回は除き、変更した回は手順4で加える）
	excepted := make(map[string]bool, len(keys))
	for _, k := range keys {
		excepted[occurrenceKey(k.EventID, k.OriginalStartAt)] = true
	}
	for _, e := range series {
		for _, t := range repeatOf(e).Occurrences(e.StartAt, e.EndAt, rangeStart, rangeEnd) {
			if excepted[occurrenceKey(e.ID, t)] {
				continue
			}
			items = append(items, listItem{start: t, json: toOccurrenceJSON(e, t)})
		}
	}
	// 手順4：変更した回は、変更後の日時が期間に重なるものだけを加える（元の日時が期間外でも含める）
	for _, row := range changed {
		e, x := row.Event, row.EventException
		if !repeatOf(e).IsOccurrence(e.StartAt, x.OriginalStartAt) {
			continue // 規則から求まらない回は表示しない（規則の変更時に破棄されるため通常は無い）
		}
		items = append(items, listItem{start: x.StartAt.Time, json: toExceptionJSON(e, x), changed: true, orig: x.OriginalStartAt})
	}
	sortItems(items)
	return items, nil
}

// sortItems は開始日時・予定ID・本来の開始日時の順に並べる。
func sortItems(items []listItem) {
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if !a.start.Equal(b.start) {
			return a.start.Before(b.start)
		}
		if a.json.ID != b.json.ID {
			return a.json.ID < b.json.ID
		}
		return str(a.json.OriginalStart) < str(b.json.OriginalStart)
	})
}

// getEvent は予定（繰り返し予定は元の予定と繰り返し規則）を返す。
func (s *Server) getEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	e, err := s.q.GetActiveEvent(r.Context(), id)
	if errors.Is(err, sql.ErrNoRows) {
		writeNotFound(w)
		return
	}
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusOK, toEventJSON(e))
}

// ===== 追加・編集 =====

// readEvent は本文を読み、予定の項目を検証する。カテゴリの存在も確かめる。
// allowRepeat が false のとき repeat を送ると誤りにする。失敗時は応答を書いて false を返す。
func (s *Server) readEvent(w http.ResponseWriter, r *http.Request, allowRepeat bool) (event.Input, event.Repeat, bool) {
	var req eventRequest
	if !decodeJSON(w, r, &req) {
		return event.Input{}, event.Repeat{}, false
	}
	in, errs := event.Prepare(req.raw())
	if errs == nil {
		errs = map[string]string{}
	}
	var rep event.Repeat
	if !allowRepeat {
		if req.Repeat != nil {
			errs["repeat"] = MsgRepeatNotChangeable
		}
	} else {
		var repErrs map[string]string
		rep, repErrs = event.PrepareRepeat(req.rawRepeat(), in.StartAt)
		for k, v := range repErrs {
			errs[k] = v
		}
	}
	if req.CategoryID != nil {
		_, err := s.q.GetCategory(r.Context(), *req.CategoryID)
		if errors.Is(err, sql.ErrNoRows) {
			errs["categoryId"] = event.MsgCategoryNotFound
		} else if err != nil {
			writeInternalError(w, r, err)
			return event.Input{}, event.Repeat{}, false
		}
	}
	if len(errs) > 0 {
		writeValidationError(w, errs)
		return event.Input{}, event.Repeat{}, false
	}
	return in, rep, true
}

func (s *Server) createEvent(w http.ResponseWriter, r *http.Request) {
	in, rep, ok := s.readEvent(w, r, true)
	if !ok {
		return
	}
	desc, cat := nullable(in)
	rc := toRepeatCols(rep)
	id, err := s.q.CreateEvent(r.Context(), db.CreateEventParams{
		Title: in.Title, Description: desc, AllDay: in.AllDay, StartAt: in.StartAt, EndAt: in.EndAt, CategoryID: cat,
		RepeatType: rc.typ, RepeatWeekdays: rc.weekdays, RepeatEndType: rc.endType, RepeatUntil: rc.until, RepeatCount: rc.count,
	})
	if s.writeWriteError(w, r, err) {
		return
	}
	e, err := s.q.GetActiveEvent(r.Context(), uint64(id))
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	writeJSON(w, http.StatusCreated, toEventJSON(e))
}

// updateEvent は予定を編集する。occurrence を付けると「この予定のみ」、無ければ予定全体（すべての予定）を変更する。
func (s *Server) updateEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	orig, hasOcc, ok := occurrenceParam(r)
	if !ok {
		writeNotFound(w)
		return
	}
	if hasOcc {
		s.updateOccurrence(w, r, id, orig)
		return
	}
	in, rep, ok := s.readEvent(w, r, true)
	if !ok {
		return
	}
	desc, cat := nullable(in)
	rc := toRepeatCols(rep)
	var res db.Event
	err := s.inTx(r.Context(), func(q *db.Queries) error {
		old, err := q.GetActiveEventForUpdate(r.Context(), id)
		if errors.Is(err, sql.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if err := q.UpdateActiveEvent(r.Context(), db.UpdateActiveEventParams{
			Title: in.Title, Description: desc, AllDay: in.AllDay, StartAt: in.StartAt, EndAt: in.EndAt, CategoryID: cat,
			RepeatType: rc.typ, RepeatWeekdays: rc.weekdays, RepeatEndType: rc.endType, RepeatUntil: rc.until, RepeatCount: rc.count,
			ID: id,
		}); err != nil {
			return err
		}
		// 規則か開始日時（終日の切り替えを含む）を変えると、各回の本来の開始日時が変わるため例外を破棄する（第4.3節）
		if !repeatOf(old).Equal(rep) || !old.StartAt.Equal(in.StartAt) || old.AllDay != in.AllDay {
			if err := q.DeleteExceptionsOfEvent(r.Context(), id); err != nil {
				return err
			}
		}
		res, err = q.GetActiveEvent(r.Context(), id)
		return err
	})
	if s.writeWriteError(w, r, err) {
		return
	}
	writeJSON(w, http.StatusOK, toEventJSON(res))
}

// lockOccurrence は親の予定をロックし、orig がその繰り返しの回かを確かめる。
// 回の指定は originalStart と同じ形式（終日は日付、時刻付きは日時）に限る。
func lockOccurrence(ctx context.Context, q *db.Queries, r *http.Request, id uint64, orig time.Time) (db.Event, error) {
	e, err := q.GetActiveEventForUpdate(ctx, id)
	if errors.Is(err, sql.ErrNoRows) {
		return db.Event{}, errNotFound
	}
	if err != nil {
		return db.Event{}, err
	}
	if occurrenceIsDate(r) != e.AllDay || !repeatOf(e).IsRepeating() || !repeatOf(e).IsOccurrence(e.StartAt, orig) {
		return db.Event{}, errNotFound
	}
	return e, nil
}

// getException は回の例外を返す。無ければ ok が false。
func getException(ctx context.Context, q *db.Queries, id uint64, orig time.Time) (db.EventException, bool, error) {
	x, err := q.GetException(ctx, db.GetExceptionParams{EventID: id, OriginalStartAt: orig})
	if errors.Is(err, sql.ErrNoRows) {
		return db.EventException{}, false, nil
	}
	return x, err == nil, err
}

func (s *Server) updateOccurrence(w http.ResponseWriter, r *http.Request, id uint64, orig time.Time) {
	in, _, ok := s.readEvent(w, r, false)
	if !ok {
		return
	}
	desc, cat := nullable(in)
	var res eventJSON
	err := s.inTx(r.Context(), func(q *db.Queries) error {
		e, err := lockOccurrence(r.Context(), q, r, id, orig)
		if err != nil {
			return err
		}
		x, found, err := getException(r.Context(), q, id, orig)
		if err != nil {
			return err
		}
		allDay := sql.NullBool{Bool: in.AllDay, Valid: true}
		start, end := sql.NullTime{Time: in.StartAt, Valid: true}, sql.NullTime{Time: in.EndAt, Valid: true}
		title := sql.NullString{String: in.Title, Valid: true}
		switch {
		case found && x.DeletedAt.Valid:
			return errNotFound // 削除した回は、復元してから編集する
		case found:
			err = q.UpdateExceptionContent(r.Context(), db.UpdateExceptionContentParams{
				Title: title, Description: desc, AllDay: allDay, StartAt: start, EndAt: end, CategoryID: cat, ID: x.ID,
			})
		default:
			err = q.InsertExceptionContent(r.Context(), db.InsertExceptionContentParams{
				EventID: id, OriginalStartAt: orig,
				Title: title, Description: desc, AllDay: allDay, StartAt: start, EndAt: end, CategoryID: cat,
			})
		}
		if err != nil {
			return err
		}
		x, _, err = getException(r.Context(), q, id, orig)
		res = toExceptionJSON(e, x)
		return err
	})
	if s.writeWriteError(w, r, err) {
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// ===== 削除・ゴミ箱・復元 =====

// deleteEvent は予定をゴミ箱へ移す。occurrence を付けると「この予定のみ」、無ければ予定全体を削除する。
func (s *Server) deleteEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	orig, hasOcc, ok := occurrenceParam(r)
	if !ok {
		writeNotFound(w)
		return
	}
	var err error
	if hasOcc {
		err = s.inTx(r.Context(), func(q *db.Queries) error {
			if _, err := lockOccurrence(r.Context(), q, r, id, orig); err != nil {
				return err
			}
			x, found, err := getException(r.Context(), q, id, orig)
			switch {
			case err != nil:
				return err
			case found && x.DeletedAt.Valid:
				return errNotFound
			case found:
				return q.MarkExceptionDeleted(r.Context(), x.ID)
			default:
				return q.InsertExceptionDeleted(r.Context(), db.InsertExceptionDeletedParams{EventID: id, OriginalStartAt: orig})
			}
		})
	} else {
		var n int64
		n, err = s.q.SoftDeleteActiveEvent(r.Context(), id)
		if err == nil && n == 0 {
			err = errNotFound
		}
	}
	if s.writeWriteError(w, r, err) {
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// listTrash は削除から30日以内の予定と回を、削除日時の新しい順に返す（データベース設計書 第4.5節）。
func (s *Server) listTrash(w http.ResponseWriter, r *http.Request) {
	events, err := s.q.ListTrashEvents(r.Context())
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	exceptions, err := s.q.ListTrashExceptions(r.Context())
	if err != nil {
		writeInternalError(w, r, err)
		return
	}
	type item struct {
		deletedAt time.Time
		json      trashJSON
	}
	items := make([]item, 0, len(events)+len(exceptions))
	for _, e := range events {
		items = append(items, item{e.DeletedAt.Time, toTrashJSON(toEventJSON(e), e.DeletedAt.Time)})
	}
	for _, row := range exceptions {
		e, x := row.Event, row.EventException
		items = append(items, item{x.DeletedAt.Time, toTrashJSON(toOccurrenceOrExceptionJSON(e, x), x.DeletedAt.Time)})
	}
	sort.SliceStable(items, func(i, j int) bool {
		a, b := items[i], items[j]
		if !a.deletedAt.Equal(b.deletedAt) {
			return a.deletedAt.After(b.deletedAt)
		}
		if a.json.ID != b.json.ID {
			return a.json.ID > b.json.ID
		}
		return str(a.json.OriginalStart) < str(b.json.OriginalStart)
	})
	res := make([]trashJSON, 0, len(items))
	for _, it := range items {
		res = append(res, it.json)
	}
	writeJSON(w, http.StatusOK, res)
}

func toTrashJSON(e eventJSON, deletedAt time.Time) trashJSON {
	d := deletedAt.In(event.Tokyo)
	return trashJSON{
		eventJSON: e,
		DeletedAt: d.Format(event.DateTimeLayout),
		PurgeOn:   d.AddDate(0, 0, trashDays).Format(event.DateLayout),
	}
}

// restoreEvent はゴミ箱の予定を元に戻す。occurrence を付けると「この予定のみ」で削除した回を戻す。
func (s *Server) restoreEvent(w http.ResponseWriter, r *http.Request) {
	id, ok := pathID(r)
	if !ok {
		writeNotFound(w)
		return
	}
	orig, hasOcc, ok := occurrenceParam(r)
	if !ok {
		writeNotFound(w)
		return
	}
	var res eventJSON
	err := s.inTx(r.Context(), func(q *db.Queries) error {
		if !hasOcc {
			if _, err := q.GetTrashEventForUpdate(r.Context(), id); errors.Is(err, sql.ErrNoRows) {
				return errNotFound
			} else if err != nil {
				return err
			}
			// 例外の行は削除前のまま残っているため、個別の変更・削除も元に戻る
			if err := q.RestoreTrashEvent(r.Context(), id); err != nil {
				return err
			}
			e, err := q.GetActiveEvent(r.Context(), id)
			res = toEventJSON(e)
			return err
		}
		e, err := q.GetActiveEventForUpdate(r.Context(), id)
		if errors.Is(err, sql.ErrNoRows) {
			return errNotFound // 繰り返し全体がゴミ箱にある場合は、全体を復元する
		}
		if err != nil {
			return err
		}
		if occurrenceIsDate(r) != e.AllDay {
			return errNotFound
		}
		x, err := q.GetTrashExceptionForUpdate(r.Context(), db.GetTrashExceptionForUpdateParams{EventID: id, OriginalStartAt: orig})
		if errors.Is(err, sql.ErrNoRows) {
			return errNotFound
		}
		if err != nil {
			return err
		}
		if x.Title.Valid {
			err = q.RestoreTrashException(r.Context(), x.ID)
		} else {
			err = q.DeleteException(r.Context(), x.ID)
		}
		x.DeletedAt = sql.NullTime{}
		res = toOccurrenceOrExceptionJSON(e, x)
		return err
	})
	if s.writeWriteError(w, r, err) {
		return
	}
	writeJSON(w, http.StatusOK, res)
}

// PurgeExpired は削除から30日を過ぎた予定を完全に削除し、件数を返す。
func PurgeExpired(ctx context.Context, conn db.DBTX) (int64, error) {
	return db.New(conn).PurgeExpiredEvents(ctx)
}

// ===== 共通 =====

// occurrenceParam はクエリの occurrence（回の本来の開始日時）を読む。無ければ has が false。
// 形式の誤りは ok が false（存在しない回として404にする）。
func occurrenceParam(r *http.Request) (t time.Time, has, ok bool) {
	q := r.URL.Query()
	if !q.Has("occurrence") {
		return time.Time{}, false, true
	}
	t, ok = event.ParseOccurrence(q.Get("occurrence"))
	return t, true, ok
}

// occurrenceIsDate は occurrence が日付（終日予定の回の形式）で指定されたかを返す。
func occurrenceIsDate(r *http.Request) bool {
	_, ok := event.ParseDate(r.URL.Query().Get("occurrence"))
	return ok
}

// writeWriteError は変更処理の誤りを応答に書く。誤りが無ければ false を返す。
func (s *Server) writeWriteError(w http.ResponseWriter, r *http.Request, err error) bool {
	switch {
	case err == nil:
		return false
	case errors.Is(err, errNotFound):
		writeNotFound(w)
	case isNoReferencedRow(err):
		// 確認後にカテゴリが削除され、外部キーの参照先が無くなった場合
		writeValidationError(w, map[string]string{"categoryId": event.MsgCategoryNotFound})
	default:
		writeInternalError(w, r, err)
	}
	return true
}

func isNoReferencedRow(err error) bool {
	var me *mysql.MySQLError
	return errors.As(err, &me) && me.Number == mysqlErrNoReferencedRow
}
