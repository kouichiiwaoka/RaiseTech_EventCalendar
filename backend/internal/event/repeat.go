package event

import (
	"slices"
	"strings"
	"time"
)

// 繰り返しの種類と終了条件（データベース設計書 第3.2節）
const (
	RepeatNone    = "none"
	RepeatDaily   = "daily"
	RepeatWeekly  = "weekly"
	RepeatMonthly = "monthly"
	RepeatYearly  = "yearly"

	EndNone  = "none"
	EndUntil = "until"
	EndCount = "count"

	MaxRepeatCount = 999
)

// 繰り返しの検証エラーの文言
const (
	MsgRepeatTypeInvalid    = "繰り返しの種類を正しく選んでください。"
	MsgWeekdaysRequired     = "曜日を1つ以上選んでください。"
	MsgWeekdaysInvalid      = "曜日を正しく選んでください。"
	MsgWeekdaysNeedStartDay = "曜日には開始日の曜日を含めてください。"
	MsgWeekdaysNotWeekly    = "曜日は毎週のときだけ指定できます。"
	MsgEndTypeInvalid       = "終了条件を正しく選んでください。"
	MsgUntilInvalid         = "繰り返しの終了日を正しく入力してください。"
	MsgUntilBeforeStart     = "繰り返しの終了日は開始日以降にしてください。"
	MsgUntilNotNeeded       = "終了日は終了条件が「終了日」のときだけ指定できます。"
	MsgCountInvalid         = "回数は1〜999回で入力してください。"
	MsgCountNotNeeded       = "回数は終了条件が「回数」のときだけ指定できます。"
)

// weekdayCodes は time.Weekday（日曜=0）の順の曜日の記号。SET列の定義順と同じ。
var weekdayCodes = []string{"SU", "MO", "TU", "WE", "TH", "FR", "SA"}

// RawRepeat は受け取った繰り返しの値。
type RawRepeat struct {
	Type     string
	Weekdays []string
	EndType  string
	Until    string
	Count    *int
}

// Repeat は保存する繰り返し規則。Type が none のとき他の項目は空。
type Repeat struct {
	Type     string
	Weekdays []time.Weekday // 毎週の曜日（日曜から順）
	EndType  string         // none / until / count。繰り返さないときは空
	Until    time.Time      // 終了日の0:00（EndType が until のとき）
	Count    int            // 回数（EndType が count のとき）
}

// IsRepeating は繰り返す規則かを返す。
func (r Repeat) IsRepeating() bool { return r.Type != "" && r.Type != RepeatNone }

// WeekdaysSet はSET列に保存する文字列（"MO,WE"）を返す。
func (r Repeat) WeekdaysSet() string {
	codes := make([]string, 0, len(r.Weekdays))
	for _, d := range r.Weekdays {
		codes = append(codes, weekdayCodes[d])
	}
	return strings.Join(codes, ",")
}

// WeekdayCodes は曜日の記号の配列を返す。
func (r Repeat) WeekdayCodes() []string {
	if len(r.Weekdays) == 0 {
		return nil
	}
	return strings.Split(r.WeekdaysSet(), ",")
}

// Equal は規則が同じかを返す。
func (r Repeat) Equal(o Repeat) bool {
	norm := func(x Repeat) Repeat {
		if !x.IsRepeating() {
			return Repeat{Type: RepeatNone}
		}
		return x
	}
	a, b := norm(r), norm(o)
	return a.Type == b.Type && slices.Equal(a.Weekdays, b.Weekdays) && a.EndType == b.EndType &&
		a.Until.Equal(b.Until) && a.Count == b.Count
}

// ParseWeekdaysSet はSET列の値から曜日を読む。
func ParseWeekdaysSet(s string) []time.Weekday {
	if s == "" {
		return nil
	}
	var days []time.Weekday
	for _, c := range strings.Split(s, ",") {
		if i := slices.Index(weekdayCodes, c); i >= 0 {
			days = append(days, time.Weekday(i))
		}
	}
	slices.Sort(days)
	return days
}

// PrepareRepeat は繰り返しを検証する（機能仕様書 第2.2節）。raw が nil なら繰り返さない。
// start は初回の開始日時（検証済み）。
func PrepareRepeat(raw *RawRepeat, start time.Time) (Repeat, map[string]string) {
	if raw == nil || raw.Type == RepeatNone {
		if raw != nil && (len(raw.Weekdays) > 0 || raw.EndType != "" || raw.Until != "" || raw.Count != nil) {
			return Repeat{}, map[string]string{"repeat.type": MsgRepeatTypeInvalid}
		}
		return Repeat{Type: RepeatNone}, nil
	}
	errs := map[string]string{}
	r := Repeat{Type: raw.Type, EndType: raw.EndType}
	switch raw.Type {
	case RepeatDaily, RepeatMonthly, RepeatYearly:
		if len(raw.Weekdays) > 0 {
			errs["repeat.weekdays"] = MsgWeekdaysNotWeekly
		}
	case RepeatWeekly:
		seen := map[time.Weekday]bool{}
		for _, c := range raw.Weekdays {
			i := slices.Index(weekdayCodes, c)
			if i < 0 {
				errs["repeat.weekdays"] = MsgWeekdaysInvalid
				break
			}
			if !seen[time.Weekday(i)] {
				seen[time.Weekday(i)] = true
				r.Weekdays = append(r.Weekdays, time.Weekday(i))
			}
		}
		slices.Sort(r.Weekdays)
		if _, bad := errs["repeat.weekdays"]; !bad {
			switch {
			case len(r.Weekdays) == 0:
				errs["repeat.weekdays"] = MsgWeekdaysRequired
			case !start.IsZero() && !seen[start.Weekday()]:
				errs["repeat.weekdays"] = MsgWeekdaysNeedStartDay
			}
		}
	default:
		errs["repeat.type"] = MsgRepeatTypeInvalid
	}

	switch raw.EndType {
	case EndNone, EndUntil, EndCount:
	default:
		errs["repeat.endType"] = MsgEndTypeInvalid
	}
	if raw.EndType == EndUntil {
		u, ok := ParseDate(raw.Until)
		switch {
		case !ok:
			errs["repeat.until"] = MsgUntilInvalid
		case !start.IsZero() && u.Before(dateOf(start)):
			errs["repeat.until"] = MsgUntilBeforeStart
		}
		r.Until = u
	} else if raw.Until != "" {
		errs["repeat.until"] = MsgUntilNotNeeded
	}
	if raw.EndType == EndCount {
		if raw.Count == nil || *raw.Count < 1 || *raw.Count > MaxRepeatCount {
			errs["repeat.count"] = MsgCountInvalid
		} else {
			r.Count = *raw.Count
		}
	} else if raw.Count != nil {
		errs["repeat.count"] = MsgCountNotNeeded
	}
	if len(errs) > 0 {
		return Repeat{}, errs
	}
	return r, nil
}

// dateOf は日本時間のその日の0:00を返す。
func dateOf(t time.Time) time.Time {
	t = t.In(Tokyo)
	return time.Date(t.Year(), t.Month(), t.Day(), 0, 0, 0, 0, Tokyo)
}

// each は規則に従って各回の開始日時を古い順に渡す（データベース設計書 第4.2節）。fn が false を返すと止める。
// notBefore は回数の指定がない規則で、これより前の回を飛ばしてよい目安（ゼロ値なら飛ばさない）。
func (r Repeat) each(start time.Time, notBefore time.Time, fn func(time.Time) bool) {
	start = start.In(Tokyo)
	if !r.IsRepeating() {
		fn(start)
		return
	}
	h, mi, s := start.Clock()
	y, mo, d := start.Date()
	at := func(y int, m time.Month, d int) time.Time { return time.Date(y, m, d, h, mi, s, 0, Tokyo) }
	skip := r.EndType != EndCount && notBefore.After(start)
	n := 0
	// emit は回を渡し、続けるかを返す
	emit := func(t time.Time) bool {
		if t.Year() > 9998 {
			return false
		}
		if r.EndType == EndUntil && dateOf(t).After(r.Until) {
			return false
		}
		n++
		if !fn(t) {
			return false
		}
		return r.EndType != EndCount || n < r.Count
	}
	switch r.Type {
	case RepeatDaily, RepeatWeekly:
		i := 0
		if skip {
			i = int(dateOf(notBefore).Sub(dateOf(start)).Hours()/24) - 1
			i = max(i, 0)
		}
		for ; ; i++ {
			t := at(y, mo, d+i)
			if r.Type == RepeatWeekly && !slices.Contains(r.Weekdays, t.Weekday()) {
				if t.Year() > 9998 {
					return
				}
				continue
			}
			if !emit(t) {
				return
			}
		}
	case RepeatMonthly, RepeatYearly:
		step := 1
		if r.Type == RepeatYearly {
			step = 12
		}
		k := 0
		if skip {
			nb := notBefore.In(Tokyo)
			months := (nb.Year()-y)*12 + int(nb.Month()-mo) - 1
			k = max(months/step, 0)
		}
		for ; ; k++ {
			first := time.Date(y, mo+time.Month(k*step), 1, h, mi, s, 0, Tokyo)
			if first.Year() > 9998 {
				return
			}
			if d > daysIn(first.Year(), first.Month()) {
				continue // その日付がない月・年は作らず、回数にも数えない
			}
			if !emit(at(first.Year(), first.Month(), d)) {
				return
			}
		}
	}
}

func daysIn(y int, m time.Month) int {
	return time.Date(y, m+1, 0, 0, 0, 0, 0, Tokyo).Day()
}

// Occurrences は、初回が start〜end の予定の各回のうち、[from, to) に重なる回の本来の開始日時を返す。
func (r Repeat) Occurrences(start, end, from, to time.Time) []time.Time {
	dur := end.Sub(start)
	var res []time.Time
	r.each(start, from.Add(-dur), func(t time.Time) bool {
		if !t.Before(to) {
			return false
		}
		if t.Add(dur).After(from) {
			res = append(res, t)
		}
		return true
	})
	return res
}

// IsOccurrence は t が規則から求まる回の本来の開始日時かを返す。
func (r Repeat) IsOccurrence(start, t time.Time) bool {
	found := false
	r.each(start, t, func(o time.Time) bool {
		if o.Equal(t) {
			found = true
		}
		return o.Before(t)
	})
	return found
}

// ParseOccurrence は回の指定（本来の開始日時）を読む。終日予定は日付、時刻付きはRFC 3339。
func ParseOccurrence(s string) (time.Time, bool) {
	if t, ok := ParseDate(s); ok {
		return t, true
	}
	return parseDateTime(s)
}
