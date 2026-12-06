package event

import (
	"strings"
	"unicode/utf8"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/textutil"
)

// MaxKeywordLength はキーワードの文字数の上限。タイトルの上限に合わせる。
const MaxKeywordLength = MaxTitleLength

const (
	MsgKeywordRequired = "キーワードを入力してください。"
	MsgKeywordTooLong  = "キーワードは100文字以内で入力してください。"
)

// likeEscaper は LIKE の特殊文字を文字として扱うためのもの。SQL側は ESCAPE '!' と書く。
// sql_mode の NO_BACKSLASH_ESCAPES に左右されないよう、エスケープ文字に \ を使わない。
var likeEscaper = strings.NewReplacer("!", "!!", "%", "!%", "_", "!_")

// PrepareKeyword は前後の空白（全角を含む）を除いて検証する。途中の空白も含めて1つの語句として扱う。
// 見えない文字（textutil.Invisible）と空白だけなら空欄と同じに扱う。見える文字があれば入力どおり使う。
func PrepareKeyword(s string) (string, string) {
	k := strings.TrimSpace(s)
	switch n := utf8.RuneCountInString(k); {
	case n == 0 || textutil.Invisible(k):
		return "", MsgKeywordRequired
	case n > MaxKeywordLength:
		return "", MsgKeywordTooLong
	}
	return k, ""
}

// LikePattern はキーワードを含む値に一致する LIKE のパターンを返す（データベース設計書 第4.4節）。
func LikePattern(keyword string) string {
	return "%" + likeEscaper.Replace(keyword) + "%"
}
