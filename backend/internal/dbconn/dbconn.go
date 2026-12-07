// Package dbconn はMySQLへの接続文字列（DSN）を組み立てる。
package dbconn

import (
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"os"
	"time"
	_ "time/tzdata" // 日本時間のデータを実行ファイルに埋め込み、OSの設定に依存しない

	"github.com/go-sql-driver/mysql"
)

// TLSConfigName は DSNWithTLS が登録するTLS設定の名前。DSNの tls= に入る。
const TLSConfigName = "eventcal-ca"

// DSN は日本時間で接続するDSNを返す。TLSは使わない（ローカルのCompose向け）。
func DSN(host, port, name, user, pass string) (string, error) {
	mc, err := baseConfig(host, port, name, user, pass)
	if err != nil {
		return "", err
	}
	return mc.FormatDSN(), nil
}

// DSNWithTLS は caPath のPEM（RDSのCA証明書など）で接続先を検証するTLS付きのDSNを返す。
// 証明書のホスト名は host で確かめる。公開環境のRDSは require_secure_transport=1 でTLSなしの接続を拒否する。
func DSNWithTLS(host, port, name, user, pass, caPath string) (string, error) {
	mc, err := baseConfig(host, port, name, user, pass)
	if err != nil {
		return "", err
	}
	pem, err := os.ReadFile(caPath)
	if err != nil {
		return "", fmt.Errorf("CA証明書を読めませんでした: %w", err)
	}
	pool := x509.NewCertPool()
	if !pool.AppendCertsFromPEM(pem) {
		return "", errors.New("CA証明書のファイルにPEM形式の証明書がありません")
	}
	if err := mysql.RegisterTLSConfig(TLSConfigName, &tls.Config{
		RootCAs:    pool,
		ServerName: host,
		MinVersion: tls.VersionTLS12,
	}); err != nil {
		return "", err
	}
	mc.TLSConfig = TLSConfigName
	return mc.FormatDSN(), nil
}

func baseConfig(host, port, name, user, pass string) (*mysql.Config, error) {
	loc, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		return nil, err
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
	return mc, nil
}
