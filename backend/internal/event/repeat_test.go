package event

import (
	"testing"
	"time"
)

func jm(s string) time.Time {
	t, err := time.ParseInLocation("2006-01-02 15:04", s, Tokyo)
	if err != nil {
		panic(err)
	}
	return t
}

func fmtAll(ts []time.Time) []string {
	res := make([]string, 0, len(ts))
	for _, t := range ts {
		res = append(res, t.Format("2006-01-02 15:04"))
	}
	return res
}

func intp(v int) *int { return &v }

func mustRepeat(t *testing.T, raw RawRepeat, start time.Time) Repeat {
	t.Helper()
	r, errs := PrepareRepeat(&raw, start)
	if errs != nil {
		t.Fatalf("PrepareRepeat(%+v) = %v", raw, errs)
	}
	return r
}

func TestOccurrences(t *testing.T) {
	tests := []struct {
		name       string
		raw        RawRepeat
		start, end string
		from, to   string
		want       []string
	}{
		{"毎日・終了なし", RawRepeat{Type: "daily", EndType: "none"}, "2026-12-01 10:00", "2026-12-01 11:00",
			"2026-12-03 00:00", "2026-12-05 00:00", []string{"2026-12-03 10:00", "2026-12-04 10:00"}},
		{"毎日・古い繰り返しを飛ばして求める", RawRepeat{Type: "daily", EndType: "none"}, "1900-01-01 09:00", "1900-01-01 10:00",
			"2026-12-03 00:00", "2026-12-04 00:00", []string{"2026-12-03 09:00"}},
		{"毎週・複数の曜日", RawRepeat{Type: "weekly", Weekdays: []string{"WE", "MO"}, EndType: "none"}, "2026-11-30 10:00", "2026-11-30 11:00",
			"2026-11-30 00:00", "2026-12-08 00:00", []string{"2026-11-30 10:00", "2026-12-02 10:00", "2026-12-07 10:00"}},
		{"毎月・31日がない月は作らない", RawRepeat{Type: "monthly", EndType: "none"}, "2026-01-31 10:00", "2026-01-31 11:00",
			"2026-01-01 00:00", "2026-06-01 00:00", []string{"2026-01-31 10:00", "2026-03-31 10:00", "2026-05-31 10:00"}},
		{"毎年・2月29日はうるう年だけ", RawRepeat{Type: "yearly", EndType: "none"}, "2024-02-29 10:00", "2024-02-29 11:00",
			"2024-01-01 00:00", "2029-01-01 00:00", []string{"2024-02-29 10:00", "2028-02-29 10:00"}},
		{"終了日に始まる回までを含む", RawRepeat{Type: "daily", EndType: "until", Until: "2026-12-03"}, "2026-12-01 23:00", "2026-12-02 01:00",
			"2026-12-01 00:00", "2026-12-10 00:00", []string{"2026-12-01 23:00", "2026-12-02 23:00", "2026-12-03 23:00"}},
		{"終了日を過ぎても最後の回の続きは期間に入る", RawRepeat{Type: "daily", EndType: "until", Until: "2026-12-03"}, "2026-12-01 23:00", "2026-12-02 01:00",
			"2026-12-04 00:00", "2026-12-05 00:00", []string{"2026-12-03 23:00"}},
		{"回数・作られない月は数えない", RawRepeat{Type: "monthly", EndType: "count", Count: intp(3)}, "2026-01-31 10:00", "2026-01-31 11:00",
			"2026-01-01 00:00", "2027-01-01 00:00", []string{"2026-01-31 10:00", "2026-03-31 10:00", "2026-05-31 10:00"}},
		{"回数・期間より前の回も数える", RawRepeat{Type: "daily", EndType: "count", Count: intp(5)}, "2026-12-01 10:00", "2026-12-01 11:00",
			"2026-12-04 00:00", "2026-12-31 00:00", []string{"2026-12-04 10:00", "2026-12-05 10:00"}},
		{"毎週・古い繰り返しを飛ばして求める（1900-01-01は月曜）", RawRepeat{Type: "weekly", Weekdays: []string{"MO", "TH"}, EndType: "until", Until: "2026-12-31"}, "1900-01-01 10:00", "1900-01-01 11:00",
			"2026-11-30 00:00", "2026-12-07 00:00", []string{"2026-11-30 10:00", "2026-12-03 10:00"}},
		{"毎月31日・古い繰り返しを飛ばして求める", RawRepeat{Type: "monthly", EndType: "none"}, "1900-01-31 10:00", "1900-01-31 11:00",
			"2026-11-01 00:00", "2027-01-01 00:00", []string{"2026-12-31 10:00"}},
		{"毎年2月29日・古い繰り返しを飛ばして求める", RawRepeat{Type: "yearly", EndType: "none"}, "1904-02-29 10:00", "1904-02-29 11:00",
			"2027-01-01 00:00", "2029-01-01 00:00", []string{"2028-02-29 10:00"}},
		{"毎月・複数日の回が前の月から期間にまたがる", RawRepeat{Type: "monthly", EndType: "none"}, "1900-01-31 10:00", "1900-02-02 10:00",
			"2027-02-01 00:00", "2027-02-02 00:00", []string{"2027-01-31 10:00"}},
		{"終日・複数日の回は前の期間にまたがる", RawRepeat{Type: "weekly", Weekdays: []string{"SA"}, EndType: "none"}, "2026-12-05 00:00", "2026-12-06 23:59",
			"2026-12-13 00:00", "2026-12-14 00:00", []string{"2026-12-12 00:00"}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			start, end := jm(tt.start), jm(tt.end)
			r := mustRepeat(t, tt.raw, start)
			got := fmtAll(r.Occurrences(start, end, jm(tt.from), jm(tt.to)))
			if len(got) != len(tt.want) {
				t.Fatalf("got %v, want %v", got, tt.want)
			}
			for i := range got {
				if got[i] != tt.want[i] {
					t.Fatalf("got %v, want %v", got, tt.want)
				}
			}
		})
	}
}

func TestIsOccurrence(t *testing.T) {
	start := jm("2026-01-31 10:00")
	r := mustRepeat(t, RawRepeat{Type: "monthly", EndType: "count", Count: intp(2)}, start)
	// 終了なしの毎週で遠い日時を指定しても、手前を飛ばして求める（9998年の上限まで）
	weekly := mustRepeat(t, RawRepeat{Type: "weekly", Weekdays: []string{"MO"}, EndType: "none"}, jm("1900-01-01 10:00"))
	if !weekly.IsOccurrence(jm("1900-01-01 10:00"), jm("9998-12-28 10:00")) || weekly.IsOccurrence(jm("1900-01-01 10:00"), jm("9998-12-29 10:00")) {
		t.Error("遠い日時の毎週の判定が違います")
	}
	for s, want := range map[string]bool{
		"2026-01-31 10:00": true,
		"2026-03-31 10:00": true,
		"2026-05-31 10:00": false, // 3回目は回数を超える
		"2026-02-28 10:00": false,
		"2026-03-31 10:01": false,
		"2025-12-31 10:00": false,
	} {
		if got := r.IsOccurrence(start, jm(s)); got != want {
			t.Errorf("IsOccurrence(%s) = %v", s, got)
		}
	}
}

func TestPrepareRepeatErrors(t *testing.T) {
	start := jm("2026-12-02 10:00") // 水曜
	tests := []struct {
		name  string
		raw   RawRepeat
		field string
		msg   string
	}{
		{"種類の誤り", RawRepeat{Type: "hourly", EndType: "none"}, "repeat.type", MsgRepeatTypeInvalid},
		{"曜日なし", RawRepeat{Type: "weekly", EndType: "none"}, "repeat.weekdays", MsgWeekdaysRequired},
		{"曜日の誤り", RawRepeat{Type: "weekly", Weekdays: []string{"XX"}, EndType: "none"}, "repeat.weekdays", MsgWeekdaysInvalid},
		{"開始日の曜日を含まない", RawRepeat{Type: "weekly", Weekdays: []string{"MO"}, EndType: "none"}, "repeat.weekdays", MsgWeekdaysNeedStartDay},
		{"毎週以外で曜日", RawRepeat{Type: "daily", Weekdays: []string{"WE"}, EndType: "none"}, "repeat.weekdays", MsgWeekdaysNotWeekly},
		{"終了条件の誤り", RawRepeat{Type: "daily", EndType: "never"}, "repeat.endType", MsgEndTypeInvalid},
		{"終了条件なし", RawRepeat{Type: "daily"}, "repeat.endType", MsgEndTypeInvalid},
		{"終了日が開始日より前", RawRepeat{Type: "daily", EndType: "until", Until: "2026-12-01"}, "repeat.until", MsgUntilBeforeStart},
		{"終了日の形式", RawRepeat{Type: "daily", EndType: "until", Until: "2026/12/03"}, "repeat.until", MsgUntilInvalid},
		{"終了日が不要", RawRepeat{Type: "daily", EndType: "none", Until: "2026-12-03"}, "repeat.until", MsgUntilNotNeeded},
		{"回数0", RawRepeat{Type: "daily", EndType: "count", Count: intp(0)}, "repeat.count", MsgCountInvalid},
		{"回数1000", RawRepeat{Type: "daily", EndType: "count", Count: intp(1000)}, "repeat.count", MsgCountInvalid},
		{"回数なし", RawRepeat{Type: "daily", EndType: "count"}, "repeat.count", MsgCountInvalid},
		{"回数が不要", RawRepeat{Type: "daily", EndType: "none", Count: intp(3)}, "repeat.count", MsgCountNotNeeded},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			_, errs := PrepareRepeat(&tt.raw, start)
			if errs[tt.field] != tt.msg {
				t.Fatalf("errs = %v", errs)
			}
		})
	}
	// 繰り返しなしに他の項目を付けると誤り
	if _, errs := PrepareRepeat(&RawRepeat{Type: "none", Count: intp(3)}, start); errs["repeat.type"] != MsgRepeatTypeInvalid {
		t.Errorf("none に回数: %v", errs)
	}
	// 毎週の曜日は重複を除き、日曜から順に並べる
	r := mustRepeat(t, RawRepeat{Type: "weekly", Weekdays: []string{"SA", "WE", "SU", "WE"}, EndType: "none"}, start)
	if r.WeekdaysSet() != "SU,WE,SA" {
		t.Errorf("WeekdaysSet = %q", r.WeekdaysSet())
	}
	// 境界：終了日＝開始日、回数1と999は受け付ける
	for _, raw := range []RawRepeat{
		{Type: "daily", EndType: "until", Until: "2026-12-02"},
		{Type: "daily", EndType: "count", Count: intp(1)},
		{Type: "daily", EndType: "count", Count: intp(999)},
	} {
		if _, errs := PrepareRepeat(&raw, start); errs != nil {
			t.Errorf("%+v: %v", raw, errs)
		}
	}
}
