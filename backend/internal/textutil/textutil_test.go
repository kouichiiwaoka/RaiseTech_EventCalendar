package textutil

import "testing"

// s は符号位置の並びから文字列を作る。見えない文字をソースに直接書かないために使う。
func s(rs ...rune) string { return string(rs) }

func TestInvisible(t *testing.T) {
	tests := []struct {
		name string
		s    string
		want bool
	}{
		{"空文字", "", true},
		{"空白", s(' ', 0x3000, '\t', '\n'), true},
		{"ゼロ幅スペース（Cf）", s(0x200B), true},
		{"単語結合子・BOM・ソフトハイフン（Cf）", s(0x2060, 0xFEFF, 0x00AD), true},
		{"タグ文字（Cf）", s(0xE0041), true},
		{"ハングルのフィラー", s(0x3164), true},
		{"半角ハングルのフィラー", s(0xFFA0), true},
		{"ハングルの初声・中声フィラー", s(0x115F, 0x1160), true},
		{"点字の空白", s(0x2800), true},
		{"結合文字（Mn）だけ", s(0x0301, 0x0308), true},
		{"囲み結合文字（Me）", s(0x20DD), true},
		{"異体字セレクタ（Mn）だけ", s(0xFE0F), true},
		{"混在", s(' ', 0x3164, 0x200B, ' '), true},
		{"フィラーと英字", s(0x3164, 'a'), false},
		{"結合文字と英字", s(0x0301, 'a'), false},
		{"結合文字付きの英字", s('e', 0x0301), false},
		{"ハングル", "가", false},
		{"スペーシング結合文字（Mc）は幅があるため見える文字", s(0x0903), false},
	}
	for _, tt := range tests {
		if got := Invisible(tt.s); got != tt.want {
			t.Errorf("%s: Invisible(%q) = %v, want %v", tt.name, tt.s, got, tt.want)
		}
	}
}

func TestStripFormat(t *testing.T) {
	tests := []struct{ name, s, want string }{
		{"ゼロ幅スペース", s('a', 0x200B, 'b'), "ab"},
		{"単語結合子・ソフトハイフン・BOM", s(0x2060, 'w', 0x00AD, 'o', 'r', 'k', 0xFEFF), "work"},
		{"結合文字（Mn）は除かない", s('か', 0x3099), s('か', 0x3099)},
		{"結合アクセントは除かない", s('e', 0x0301), s('e', 0x0301)},
	}
	for _, tt := range tests {
		if got := StripFormat(tt.s); got != tt.want {
			t.Errorf("%s: StripFormat(%q) = %q, want %q", tt.name, tt.s, got, tt.want)
		}
	}
}
