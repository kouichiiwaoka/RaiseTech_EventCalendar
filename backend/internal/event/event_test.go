package event

import (
	"strings"
	"testing"
	"time"
)

func jst(s string) time.Time {
	t, err := time.ParseInLocation("2006-01-02 15:04:05", s, Tokyo)
	if err != nil {
		panic(err)
	}
	return t
}

// runes は符号位置の並びから文字列を作る。見えない文字をソースに直接書かないために使う。
func runes(rs ...rune) string { return string(rs) }

func TestPrepareTitleAndDescription(t *testing.T) {
	base := Raw{Start: "2026-12-03T10:00:00+09:00", End: "2026-12-03T11:00:00+09:00"}
	tests := []struct {
		name, title, desc string
		wantErrs          map[string]string
		wantTitle         string
		wantDesc          *string
	}{
		{"前後の空白を除く", " 会議　", "", nil, "会議", nil},
		{"空欄", "", "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"全角空白のみ", "　 ", "", map[string]string{"title": MsgTitleRequired}, "", nil},
		// 見えない文字だけのタイトルは空欄と同じ（文字の種類は textutil のテストで確かめる）
		{"ゼロ幅スペースのみ", runes(0x200B), "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"書式文字と空白のみ", runes(' ', 0x2060, 0xFEFF, 0x00AD, ' '), "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"ハングルのフィラーのみ", runes(0x3164), "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"点字の空白のみ", runes(0x2800), "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"結合文字のみ", runes(0x0301, 0x0308), "", map[string]string{"title": MsgTitleRequired}, "", nil},
		{"見える文字があれば書式文字も残して保存", runes('a', 0x200B), "", nil, runes('a', 0x200B), nil},
		{"結合文字付きの文字は保存", runes('e', 0x0301), "", nil, runes('e', 0x0301), nil},
		{"100文字（絵文字）", strings.Repeat("😀", 100), "", nil, strings.Repeat("😀", 100), nil},
		{"101文字（全角）", strings.Repeat("あ", 101), "", map[string]string{"title": MsgTitleTooLong}, "", nil},
		{"説明2000文字", "a", strings.Repeat("説", 2000), nil, "a", ptr(strings.Repeat("説", 2000))},
		{"説明2001文字", "a", strings.Repeat("説", 2001), map[string]string{"description": MsgDescriptionLong}, "", nil},
		{"空白だけの説明はそのまま保存", "a", "  ", nil, "a", ptr("  ")},
	}
	for _, tt := range tests {
		r := base
		r.Title, r.Description = tt.title, tt.desc
		in, errs := Prepare(r)
		if !sameErrs(errs, tt.wantErrs) {
			t.Errorf("%s: errs = %v, want %v", tt.name, errs, tt.wantErrs)
			continue
		}
		if errs != nil {
			continue
		}
		if in.Title != tt.wantTitle || !sameStr(in.Description, tt.wantDesc) {
			t.Errorf("%s: = %q %v", tt.name, in.Title, in.Description)
		}
	}
}

func TestPreparePeriod(t *testing.T) {
	tests := []struct {
		name         string
		allDay       bool
		start, end   string
		wantErrs     map[string]string
		wantS, wantE string // 日本時間の "2006-01-02 15:04:05"
	}{
		{"時刻付き", false, "2026-12-03T10:00:00+09:00", "2026-12-03T11:00:00+09:00", nil, "2026-12-03 10:00:00", "2026-12-03 11:00:00"},
		{"翌日0:00まで", false, "2026-12-03T23:00:00+09:00", "2026-12-04T00:00:00+09:00", nil, "2026-12-03 23:00:00", "2026-12-04 00:00:00"},
		{"UTCを日本時間に変換", false, "2026-12-03T01:00:00Z", "2026-12-03T02:00:00+00:00", nil, "2026-12-03 10:00:00", "2026-12-03 11:00:00"},
		{"終了＝開始", false, "2026-12-03T10:00:00+09:00", "2026-12-03T10:00:00+09:00", map[string]string{"end": MsgEndBeforeStart}, "", ""},
		{"終了＜開始", false, "2026-12-03T10:00:00+09:00", "2026-12-03T09:00:00+09:00", map[string]string{"end": MsgEndBeforeStart}, "", ""},
		{"ちょうど366日", false, "2026-01-01T00:00:00+09:00", "2027-01-02T00:00:00+09:00", nil, "2026-01-01 00:00:00", "2027-01-02 00:00:00"},
		{"366日と1秒", false, "2026-01-01T00:00:00+09:00", "2027-01-02T00:00:01+09:00", map[string]string{"end": MsgPeriodTooLong}, "", ""},
		{"オフセットなし", false, "2026-12-03T10:00:00", "2026-12-03T11:00:00+09:00", map[string]string{"start": MsgStartInvalid}, "", ""},
		{"秒未満", false, "2026-12-03T10:00:00+09:00", "2026-12-03T11:00:00.5+09:00", map[string]string{"end": MsgEndInvalid}, "", ""},
		{"1899年", false, "1899-12-31T10:00:00+09:00", "2026-12-03T11:00:00+09:00", map[string]string{"start": MsgStartInvalid}, "", ""},
		{"9999年", false, "2026-12-03T10:00:00+09:00", "9999-01-01T00:00:00+09:00", map[string]string{"end": MsgEndInvalid}, "", ""},
		{"項目なし", false, "", "", map[string]string{"start": MsgStartInvalid, "end": MsgEndInvalid}, "", ""},
		{"1日の終日", true, "2026-12-03", "2026-12-03", nil, "2026-12-03 00:00:00", "2026-12-03 23:59:59"},
		{"複数日の終日", true, "2026-12-31", "2027-01-02", nil, "2026-12-31 00:00:00", "2027-01-02 23:59:59"},
		{"終日の終了＜開始", true, "2026-12-03", "2026-12-02", map[string]string{"end": MsgEndDateBeforeFrom}, "", ""},
		{"終日366日", true, "2026-01-01", "2027-01-01", nil, "2026-01-01 00:00:00", "2027-01-01 23:59:59"},
		{"終日367日", true, "2026-01-01", "2027-01-02", map[string]string{"end": MsgPeriodTooLong}, "", ""},
		{"終日に日時を渡す", true, "2026-12-03T00:00:00+09:00", "2026-12-03", map[string]string{"start": MsgStartDateInvalid}, "", ""},
		{"存在しない日付", true, "2026-02-30", "2026-03-01", map[string]string{"start": MsgStartDateInvalid}, "", ""},
	}
	for _, tt := range tests {
		in, errs := Prepare(Raw{Title: "a", AllDay: tt.allDay, Start: tt.start, End: tt.end})
		if !sameErrs(errs, tt.wantErrs) {
			t.Errorf("%s: errs = %v, want %v", tt.name, errs, tt.wantErrs)
			continue
		}
		if errs != nil {
			continue
		}
		if !in.StartAt.Equal(jst(tt.wantS)) || !in.EndAt.Equal(jst(tt.wantE)) || in.StartAt.Location() != Tokyo {
			t.Errorf("%s: = %v 〜 %v", tt.name, in.StartAt, in.EndAt)
		}
	}
}

func TestFormat(t *testing.T) {
	if got := Format(true, jst("2026-12-03 23:59:59")); got != "2026-12-03" {
		t.Errorf("終日 = %q", got)
	}
	if got := Format(false, jst("2026-12-03 10:00:00").UTC()); got != "2026-12-03T10:00:00+09:00" {
		t.Errorf("時刻付き = %q", got)
	}
}

func ptr(s string) *string { return &s }

func sameStr(a, b *string) bool {
	return (a == nil && b == nil) || (a != nil && b != nil && *a == *b)
}

func sameErrs(got, want map[string]string) bool {
	if len(got) != len(want) {
		return false
	}
	for k, v := range want {
		if got[k] != v {
			return false
		}
	}
	return true
}
