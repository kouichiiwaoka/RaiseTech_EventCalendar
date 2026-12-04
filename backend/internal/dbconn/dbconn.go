// Package dbconn はMySQLへの接続文字列（DSN）を組み立てる。
package dbconn

import (
	"time"
	_ "time/tzdata" // 日本時間のデータを実行ファイルに埋め込み、OSの設定に依存しない

	"github.com/go-sql-driver/mysql"
)

// DSN は日本時間で接続するDSNを返す。
func DSN(host, port, name, user, pass string) (string, error) {
	loc, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		return "", err
	}
	mc := mysql.NewConfig()
	mc.Net = "tcp"
	mc.Addr = host + ":" + port
	mc.DBName = name
	mc.User = user
	mc.Passwd = pass
	mc.ParseTime = true
	mc.Loc = loc
	// セッションのタイムゾーンを日本時間にする（FormatDSN が値をエスケープする）
	mc.Params = map[string]string{"time_zone": "'+09:00'"}
	return mc.FormatDSN(), nil
}
