// Package category はカテゴリの入力の正規化と検証を行う（機能仕様書 第2.4節）。
package category

import (
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/unicode/norm"
)

const (
	MaxNameLength    = 30  // categories.name の文字数の上限
	MaxNameKeyLength = 120 // categories.name_key（VARCHAR(120)）の文字数の上限
)

// 色の候補（画面設計書 第4.4節）
var colors = map[string]bool{
	"red": true, "orange": true, "green": true, "teal": true,
	"blue": true, "indigo": true, "purple": true, "pink": true,
}

// 検証エラーの文言
const (
	MsgNameRequired = "カテゴリ名を入力してください。"
	MsgNameTooLong  = "カテゴリ名は30文字以内で入力してください。"
	MsgNameKeyLong  = "カテゴリ名を短くしてください。"
	MsgColorInvalid = "色は候補から選んでください。"
	MsgNameExists   = "同じ名前のカテゴリがあります。"
)

// Input は保存する値。Name は前後の空白を除いた表示用の名前、NameKey は同名判定用の値。
type Input struct {
	Name    string
	NameKey string
	Color   string
}

// Prepare は入力を正規化して検証する。問題があれば項目名と文言の組を返す。
func Prepare(name, color string) (Input, map[string]string) {
	in := Input{Name: strings.TrimSpace(name), Color: color}
	in.NameKey = NameKey(in.Name)

	errs := map[string]string{}
	switch n := utf8.RuneCountInString(in.Name); {
	case n == 0 || invisible(in.Name):
		errs["name"] = MsgNameRequired
	case n > MaxNameLength:
		errs["name"] = MsgNameTooLong
	case utf8.RuneCountInString(in.NameKey) > MaxNameKeyLength:
		// NFKCで1文字が複数文字に展開され、保存できる長さを超える場合
		errs["name"] = MsgNameKeyLong
	}
	if !colors[color] {
		errs["color"] = MsgColorInvalid
	}
	if len(errs) > 0 {
		return Input{}, errs
	}
	return in, nil
}

// invisible は、空白とゼロ幅スペースなどの書式文字（Unicode の Cf）だけでできていれば true を返す。
// これらは TrimSpace で除かれず、見た目が空の名前になるため空欄と同じに扱う。
func invisible(s string) bool {
	for _, r := range s {
		if !unicode.IsSpace(r) && !unicode.Is(unicode.Cf, r) {
			return false
		}
	}
	return true
}

// NameKey は同名判定用の値を返す。NFKCで全角・半角をそろえ、大文字を小文字にする。
// 仕様の対象は英字の大文字・小文字のため、strings.ToLower で足りる。
func NameKey(name string) string {
	return strings.ToLower(norm.NFKC.String(name))
}
