package category

import (
	"strings"
	"testing"
)

func TestNameKey(t *testing.T) {
	tests := []struct {
		a, b string
		same bool
	}{
		{"Work", "work", true},
		{"Work", "ｗｏｒｋ", true},
		{"WORK", "ｗｏｒｋ", true},
		{"ｼｺﾞﾄ", "シゴト", true},
		{"しごと", "シゴト", false}, // ひらがなとカタカナは区別する
		{"は", "ば", false},     // 濁点の有無は区別する
		{"㍿", "株式会社", true},
	}
	for _, tt := range tests {
		if got := NameKey(tt.a) == NameKey(tt.b); got != tt.same {
			t.Errorf("NameKey(%q) と NameKey(%q) の一致 = %v, want %v", tt.a, tt.b, got, tt.same)
		}
	}
}

func TestPrepare(t *testing.T) {
	// 書式文字：ゼロ幅スペース、単語結合子、BOM（ゼロ幅のノーブレークスペース）、ソフトハイフン
	zwsp, wj, bom, shy := string(rune(0x200B)), string(rune(0x2060)), string(rune(0xFEFF)), string(rune(0x00AD))
	tests := []struct {
		name, color string
		wantName    string
		wantErrs    map[string]string
	}{
		{name: "  仕事　", color: "blue", wantName: "仕事"}, // 半角・全角の空白を除く
		{name: strings.Repeat("あ", 30), color: "red", wantName: strings.Repeat("あ", 30)},
		{name: strings.Repeat("あ", 31), color: "red", wantErrs: map[string]string{"name": MsgNameTooLong}},
		{name: "", color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		{name: " 　 ", color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		// ゼロ幅スペースなどの見えない文字（書式文字）だけの名前も空欄と同じ
		{name: zwsp, color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		{name: " " + zwsp + wj + bom + " ", color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		{name: shy, color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		{name: "\t\n", color: "red", wantErrs: map[string]string{"name": MsgNameRequired}},
		{name: "a" + zwsp, color: "red", wantName: "a" + zwsp}, // 見える文字があれば保存する
		{name: "趣味", color: "black", wantErrs: map[string]string{"color": MsgColorInvalid}},
		{name: "", color: "", wantErrs: map[string]string{"name": MsgNameRequired, "color": MsgColorInvalid}},
		// U+FDFA はNFKCで18文字に展開される。30文字でも name_key が120文字を超える
		{name: strings.Repeat("ﷺ", 7), color: "red", wantErrs: map[string]string{"name": MsgNameKeyLong}},
	}
	for _, tt := range tests {
		in, errs := Prepare(tt.name, tt.color)
		if len(errs) != len(tt.wantErrs) {
			t.Errorf("Prepare(%q, %q) errs = %v, want %v", tt.name, tt.color, errs, tt.wantErrs)
			continue
		}
		for k, v := range tt.wantErrs {
			if errs[k] != v {
				t.Errorf("Prepare(%q, %q) errs[%s] = %q, want %q", tt.name, tt.color, k, errs[k], v)
			}
		}
		if tt.wantErrs == nil && in.Name != tt.wantName {
			t.Errorf("Prepare(%q) Name = %q, want %q", tt.name, in.Name, tt.wantName)
		}
	}
}
