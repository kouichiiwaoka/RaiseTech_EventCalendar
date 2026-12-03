// APIサーバーの入口。起動時にマイグレーションを適用し、HTTPで待ち受ける。
package main

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"
	_ "time/tzdata" // 日本時間のデータを実行ファイルに埋め込み、OSの設定に依存しない

	"github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/migrations"
)

const (
	dbWaitTimeout = 30 * time.Second // 起動時にDBの準備を待つ時間
	pingTimeout   = 2 * time.Second
)

func main() {
	if err := run(); err != nil {
		slog.Error("バックエンドを終了します", "error", err)
		os.Exit(1)
	}
}

func run() error {
	cfg, err := loadConfig()
	if err != nil {
		return err
	}

	db, err := sql.Open("mysql", cfg.dsn)
	if err != nil {
		return fmt.Errorf("DB接続の準備に失敗しました: %w", err)
	}
	defer db.Close()

	if err := waitForDB(db); err != nil {
		return err
	}

	goose.SetBaseFS(migrations.FS)
	if err := goose.SetDialect("mysql"); err != nil {
		return err
	}
	if err := goose.Up(db, "."); err != nil {
		return fmt.Errorf("マイグレーションに失敗しました: %w", err)
	}

	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/health", healthHandler(db))

	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	errCh := make(chan error, 1)
	go func() {
		slog.Info("待ち受けを開始します", "addr", cfg.addr)
		errCh <- srv.ListenAndServe()
	}()

	select {
	case err := <-errCh:
		if !errors.Is(err, http.ErrServerClosed) {
			return err
		}
	case <-ctx.Done():
		slog.Info("停止します")
		shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		return srv.Shutdown(shutdownCtx)
	}
	return nil
}

type config struct {
	dsn  string
	addr string
}

func loadConfig() (config, error) {
	loc, err := time.LoadLocation("Asia/Tokyo")
	if err != nil {
		return config{}, err
	}

	var missing []string
	get := func(key, def string) string {
		if v := os.Getenv(key); v != "" {
			return v
		}
		if def == "" {
			missing = append(missing, key)
		}
		return def
	}

	host := get("EVENTCAL_DB_HOST", "127.0.0.1")
	port := get("EVENTCAL_DB_PORT", "3306")
	name := get("EVENTCAL_DB_NAME", "")
	user := get("EVENTCAL_DB_USER", "")
	pass := get("EVENTCAL_DB_PASSWORD", "")
	addr := get("EVENTCAL_API_ADDR", "127.0.0.1:8081")
	if len(missing) > 0 {
		return config{}, fmt.Errorf("環境変数が設定されていません: %v", missing)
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

	return config{dsn: mc.FormatDSN(), addr: addr}, nil
}

// waitForDB はDBの起動を一定時間待つ。時間内に接続できなければエラーを返す。
func waitForDB(db *sql.DB) error {
	deadline := time.Now().Add(dbWaitTimeout)
	for {
		ctx, cancel := context.WithTimeout(context.Background(), pingTimeout)
		err := db.PingContext(ctx)
		cancel()
		if err == nil {
			return nil
		}
		if time.Now().After(deadline) {
			return fmt.Errorf("%s以内にDBへ接続できませんでした: %w", dbWaitTimeout, err)
		}
		slog.Info("DBの起動を待っています")
		time.Sleep(2 * time.Second)
	}
}

func healthHandler(db *sql.DB) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		ctx, cancel := context.WithTimeout(r.Context(), pingTimeout)
		defer cancel()

		status, body := http.StatusOK, map[string]string{"status": "ok", "db": "ok"}
		if err := db.PingContext(ctx); err != nil {
			// エラーの詳細（接続先など）は応答に含めずログにだけ出す
			slog.Error("DBへの接続確認に失敗しました", "error", err)
			status, body = http.StatusServiceUnavailable, map[string]string{"status": "error", "db": "unavailable"}
		}
		w.Header().Set("Content-Type", "application/json; charset=utf-8")
		w.WriteHeader(status)
		_ = json.NewEncoder(w).Encode(body)
	}
}
