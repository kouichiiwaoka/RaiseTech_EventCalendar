package api

import (
	"database/sql"
	"net/http"
	"time"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/db"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/event"
)

// searchEvents はタイトル・説明にキーワードを含む予定を返す（データベース設計書 第4.4節）。
// 期間を指定すると一覧と同じく繰り返しの各回ごとに、省略すると予定ごと（繰り返し予定は初回と規則で1件）に返す。
// どちらも「この予定のみ」で変更した回は、変更後の内容で照合して個別に返す。
func (s *Server) searchEvents(w http.ResponseWriter, r *http.Request) {
	query := r.URL.Query()
	fields := map[string]string{}
	keyword, msg := event.PrepareKeyword(query.Get("q"))
	if msg != "" {
		fields["q"] = msg
	}
	withPeriod := query.Has("from") || query.Has("to")
	rangeStart, rangeEnd := parsePeriodIf(r, withPeriod, fields)
	if len(fields) > 0 {
		writeValidationError(w, fields)
		return
	}

	pattern := event.LikePattern(keyword)
	ctx := r.Context()
	like := sql.NullString{String: pattern, Valid: true}
	changed, err := s.q.SearchActiveChangedExceptions(ctx, db.SearchActiveChangedExceptionsParams{Pattern: like, DescPattern: like})
	if err != nil {
		writeInternalError(w, r, err)
		return
	}

	var items []listItem
	if withPeriod {
		items, err = s.searchInPeriod(r, pattern, changed, rangeStart, rangeEnd)
		if err != nil {
			writeInternalError(w, r, err)
			return
		}
	} else {
		events, err := s.q.SearchActiveEvents(ctx, db.SearchActiveEventsParams{
			Pattern: pattern, DescPattern: sql.NullString{String: pattern, Valid: true},
		})
		if err != nil {
			writeInternalError(w, r, err)
			return
		}
		for _, e := range events {
			items = append(items, listItem{start: e.StartAt, json: toEventJSON(e)})
		}
		for _, row := range changed {
			e, x := row.Event, row.EventException
			if !repeatOf(e).IsOccurrence(e.StartAt, x.OriginalStartAt) {
				continue // 一覧と同じく、規則から求まらない回は返さない
			}
			items = append(items, listItem{start: x.StartAt.Time, json: toExceptionJSON(e, x), changed: true, orig: x.OriginalStartAt})
		}
		sortItems(items)
	}
	writeItems(w, items)
}

func parsePeriodIf(r *http.Request, withPeriod bool, fields map[string]string) (rangeStart, rangeEnd time.Time) {
	if !withPeriod {
		return
	}
	return parsePeriod(r, fields)
}

// searchInPeriod は一覧の結果から、一致するものだけを残す。
// 単発の予定と規則どおりの回は元の予定で、変更した回は変更後の内容で照合する。
func (s *Server) searchInPeriod(r *http.Request, pattern string, changed []db.SearchActiveChangedExceptionsRow, rangeStart, rangeEnd time.Time) ([]listItem, error) {
	ctx := r.Context()
	ids, err := s.q.SearchActiveEventIDs(ctx, db.SearchActiveEventIDsParams{
		Pattern: pattern, DescPattern: sql.NullString{String: pattern, Valid: true},
	})
	if err != nil {
		return nil, err
	}
	matchedEvent := make(map[uint64]bool, len(ids))
	for _, id := range ids {
		matchedEvent[id] = true
	}
	matchedChange := make(map[string]bool, len(changed))
	for _, row := range changed {
		matchedChange[occurrenceKey(row.EventException.EventID, row.EventException.OriginalStartAt)] = true
	}

	all, err := s.collectEvents(ctx, rangeStart, rangeEnd)
	if err != nil {
		return nil, err
	}
	items := all[:0]
	for _, it := range all {
		if it.changed {
			if matchedChange[occurrenceKey(it.json.ID, it.orig)] {
				items = append(items, it)
			}
		} else if matchedEvent[it.json.ID] {
			items = append(items, it)
		}
	}
	return items, nil
}
