package dbconn

import (
	"crypto/ecdsa"
	"crypto/elliptic"
	"crypto/rand"
	"crypto/x509"
	"crypto/x509/pkix"
	"encoding/pem"
	"math/big"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/go-sql-driver/mysql"
)

// writeTestCA はテスト用の自己署名CA証明書をPEMで書き出し、そのパスを返す。
func writeTestCA(t *testing.T) string {
	t.Helper()
	key, err := ecdsa.GenerateKey(elliptic.P256(), rand.Reader)
	if err != nil {
		t.Fatal(err)
	}
	tmpl := &x509.Certificate{
		SerialNumber:          big.NewInt(1),
		Subject:               pkix.Name{CommonName: "test-ca"},
		NotBefore:             time.Now().Add(-time.Hour),
		NotAfter:              time.Now().Add(time.Hour),
		IsCA:                  true,
		BasicConstraintsValid: true,
		KeyUsage:              x509.KeyUsageCertSign,
	}
	der, err := x509.CreateCertificate(rand.Reader, tmpl, tmpl, &key.PublicKey, key)
	if err != nil {
		t.Fatal(err)
	}
	path := filepath.Join(t.TempDir(), "ca.pem")
	if err := os.WriteFile(path, pem.EncodeToMemory(&pem.Block{Type: "CERTIFICATE", Bytes: der}), 0o600); err != nil {
		t.Fatal(err)
	}
	return path
}

func TestDSNWithoutTLS(t *testing.T) {
	dsn, err := DSN("127.0.0.1", "3306", "eventcal", "u", "p")
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(dsn, "tls=") {
		t.Errorf("TLSなしのDSNに tls= が入っている: %s", dsn)
	}
}

func TestDSNWithTLS(t *testing.T) {
	const host = "db.example.ap-northeast-1.rds.amazonaws.com"
	dsn, err := DSNWithTLS(host, "3306", "eventcal", "u", "p", writeTestCA(t))
	if err != nil {
		t.Fatal(err)
	}
	cfg, err := mysql.ParseDSN(dsn)
	if err != nil {
		t.Fatal(err)
	}
	if cfg.TLSConfig != TLSConfigName {
		t.Errorf("tls = %q, want %q", cfg.TLSConfig, TLSConfigName)
	}
	if cfg.TLS == nil || cfg.TLS.ServerName != host {
		t.Fatalf("証明書のホスト名の検証先が %q になっていない: %+v", host, cfg.TLS)
	}
	if cfg.TLS.InsecureSkipVerify {
		t.Error("証明書の検証が無効になっている")
	}
	if cfg.TLS.RootCAs == nil {
		t.Error("CA証明書が設定されていない")
	}
}

func TestDSNWithTLSInvalidCA(t *testing.T) {
	notPEM := filepath.Join(t.TempDir(), "bad.pem")
	if err := os.WriteFile(notPEM, []byte("not a certificate"), 0o600); err != nil {
		t.Fatal(err)
	}
	tests := map[string]string{
		"ファイルが無い":  filepath.Join(t.TempDir(), "missing.pem"),
		"PEMでない内容": notPEM,
	}
	for name, path := range tests {
		t.Run(name, func(t *testing.T) {
			if _, err := DSNWithTLS("h", "3306", "n", "u", "p", path); err == nil {
				t.Error("エラーにならなかった")
			}
		})
	}
}
