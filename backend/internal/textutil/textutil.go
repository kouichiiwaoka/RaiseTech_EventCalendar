// Package textutil は、予定のタイトル・カテゴリ名・検索キーワードで共通に使う見えない文字の判定をまとめる。
package textutil

import (
	"strings"
	"unicode"
)

// fillers は、Unicode の分類では見える文字だが、表示すると空白に見える文字。
var fillers = map[rune]bool{
	0x115F: true, // ハングルの初声フィラー
	0x1160: true, // ハングルの中声フィラー
	0x3164: true, // ハングルのフィラー
	0xFFA0: true, // 半角ハングルのフィラー
	0x2800: true, // 点字の空白
}

// Invisible は、空白・書式文字（Cf）・空白に見える文字・結合文字（Mn・Me）だけでできていれば true を返す。
// 空文字も true。見た目が空になる値を、空欄と同じに扱うために使う。
func Invisible(s string) bool {
	for _, r := range s {
		if !unicode.IsSpace(r) && !unicode.In(r, unicode.Cf, unicode.Mn, unicode.Me) && !fillers[r] {
			return false
		}
	}
	return true
}

// StripFormat は、ゼロ幅スペースなどの書式文字（Cf）をすべて除く。
func StripFormat(s string) string {
	return strings.Map(func(r rune) rune {
		if unicode.Is(unicode.Cf, r) {
			return -1
		}
		return r
	}, s)
}
