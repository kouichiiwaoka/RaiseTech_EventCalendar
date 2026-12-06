// Package event は予定の入力の正規化と検証を行う（機能仕様書 第2.1節）。
package event

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/textutil"
)

const (
	MaxTitleLength       = 100 // events.title の文字数の上限
	MaxDescriptionLength = 2000
	MaxPeriodDays        = 366 // 1件の予定の期間の上限

	DateLayout     = "2006-01-02"
	DateTimeLayout = time.RFC3339
)

// 検証エラーの文言
const (
	MsgTitleRequired     = "タイトルを入力してください。"
	MsgTitleTooLong      = "タイトルは100文字以内で入力してください。"
	MsgDescriptionLong   = "説明は2000文字以内で入力してください。"
	MsgStartInvalid      = "開始日時を正しく入力してください。"
	MsgEndInvalid        = "終了日時を正しく入力してください。"
	MsgStartDateInvalid  = "開始日を正しく入力してください。"
	MsgEndDateInvalid    = "終了日を正しく入力してください。"
	MsgEndBeforeStart    = "終了日時は開始日時より後にしてください。"
	MsgEndDateBeforeFrom = "終了日は開始日以降にしてください。"
	MsgPeriodTooLong     = "予定の期間は366日以内にしてください。"
	MsgCategoryNotFound  = "カテゴリが見つかりません。"
)

// Tokyo は日時を扱うタイムゾーン（技術構成書 第3章）。
var Tokyo = mustLoad("Asia/Tokyo")

func mustLoad(name string) *time.Location {
	loc, err := time.LoadLocation(name)
	if err != nil {
		panic(err)
	}
	return loc
}

// Raw は受け取った値。日時は文字列のまま持つ。
type Raw struct {
	Title       string
	Description string
	AllDay      bool
	Start       string
	End         string
	CategoryID  *uint64
}

// Input は保存する値。終日予定は開始日の0:00:00〜終了日の23:59:59（データベース設計書 第4.1節）。
type Input struct {
	Title       string
	Description *string // 空文字はnil（NULLで保存）
	AllDay      bool
	StartAt     time.Time
	EndAt       time.Time
	CategoryID  *uint64
}

// Prepare は入力を正規化して検証する。問題があれば項目名と文言の組を返す。
// カテゴリの存在はDBで確かめるため、ここでは見ない。
func Prepare(r Raw) (Input, map[string]string) {
	errs := map[string]string{}
	in := Input{Title: strings.TrimSpace(r.Title), AllDay: r.AllDay, CategoryID: r.CategoryID}

	switch n := utf8.RuneCountInString(in.Title); {
	case n == 0 || textutil.Invisible(in.Title):
		errs["title"] = MsgTitleRequired
	case n > MaxTitleLength:
		errs["title"] = MsgTitleTooLong
	}
	if utf8.RuneCountInString(r.Description) > MaxDescriptionLength {
		errs["description"] = MsgDescriptionLong
	} else if r.Description != "" {
		d := r.Description
		in.Description = &d
	}

	if r.AllDay {
		start, okS := ParseDate(r.Start)
		end, okE := ParseDate(r.End)
		if !okS {
			errs["start"] = MsgStartDateInvalid
		}
		if !okE {
			errs["end"] = MsgEndDateInvalid
		}
		if okS && okE {
			days := int(end.Sub(start).Hours()/24) + 1 // 開始日と終了日を含む日数（日本時間に夏時間はない）
			switch {
			case end.Before(start):
				errs["end"] = MsgEndDateBeforeFrom
			case days > MaxPeriodDays:
				errs["end"] = MsgPeriodTooLong
			}
			in.StartAt = start
			in.EndAt = end.Add(24*time.Hour - time.Second)
		}
	} else {
		start, okS := parseDateTime(r.Start)
		end, okE := parseDateTime(r.End)
		if !okS {
			errs["start"] = MsgStartInvalid
		}
		if !okE {
			errs["end"] = MsgEndInvalid
		}
		if okS && okE {
			switch {
			case !end.After(start):
				errs["end"] = MsgEndBeforeStart
			case end.Sub(start) > MaxPeriodDays*24*time.Hour:
				errs["end"] = MsgPeriodTooLong
			}
			in.StartAt, in.EndAt = start, end
		}
	}

	if len(errs) > 0 {
		return Input{}, errs
	}
	return in, nil
}

// ParseDate は "2026-12-03" を日本時間のその日の0:00として読む。
func ParseDate(s string) (time.Time, bool) {
	t, err := time.ParseInLocation(DateLayout, s, Tokyo)
	return t, err == nil && inRange(t)
}

// parseDateTime はタイムゾーン付きのISO 8601（RFC 3339）を読み、日本時間に変換する。
// DATETIME は秒までのため、秒未満を含む値は誤りとする。
func parseDateTime(s string) (time.Time, bool) {
	t, err := time.Parse(DateTimeLayout, s)
	if err != nil || t.Nanosecond() != 0 {
		return time.Time{}, false
	}
	t = t.In(Tokyo)
	return t, inRange(t)
}

// inRange は扱える年（1900〜9998）かを返す。
// 1888年より前は Asia/Tokyo のオフセットが +09:18:59 になり、9999年は翌日を求めると DATETIME の範囲を超えるため除く。
func inRange(t time.Time) bool {
	return t.Year() >= 1900 && t.Year() <= 9998
}

// Format は保存した日時を応答の形式にする。終日予定は日付だけを返す。
func Format(allDay bool, t time.Time) string {
	if allDay {
		return t.In(Tokyo).Format(DateLayout)
	}
	return t.In(Tokyo).Format(DateTimeLayout)
}
