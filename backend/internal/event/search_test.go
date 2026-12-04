package event

import (
	"strings"
	"testing"
)

func TestPrepareKeyword(t *testing.T) {
	cases := []struct {
		in, want, msg string
	}{
		{" 会議 ", "会議", ""},
		{"　定例 会議　", "定例 会議", ""},
		{"", "", MsgKeywordRequired},
		{" 　", "", MsgKeywordRequired},
		{strings.Repeat("あ", 100), strings.Repeat("あ", 100), ""},
		{strings.Repeat("あ", 101), "", MsgKeywordTooLong},
	}
	for _, c := range cases {
		got, msg := PrepareKeyword(c.in)
		if got != c.want || msg != c.msg {
			t.Errorf("PrepareKeyword(%q) = %q, %q", c.in, got, msg)
		}
	}
}

func TestLikePattern(t *testing.T) {
	cases := map[string]string{
		"会議":    "%会議%",
		"100%":  "%100!%%",
		"a_b":   "%a!_b%",
		"注意!":   "%注意!!%",
		`a\b`:   `%a\b%`,
		"!%_\\": `%!!!%!_\%`,
	}
	for in, want := range cases {
		if got := LikePattern(in); got != want {
			t.Errorf("LikePattern(%q) = %q, want %q", in, got, want)
		}
	}
}
