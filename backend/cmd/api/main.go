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

	_ "github.com/go-sql-driver/mysql"
	"github.com/pressly/goose/v3"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/api"
	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/dbconn"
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
	api.New(db).Register(mux)

	srv := &http.Server{
		Addr:              cfg.addr,
		Handler:           mux,
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go purgeLoop(ctx, db)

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

	// 公開環境ではRDSのCA証明書のパスを渡し、TLSで接続する。未指定ならTLSなし（ローカル）
	var dsn string
	var err error
	if ca := os.Getenv("EVENTCAL_DB_TLS_CA"); ca != "" {
		dsn, err = dbconn.DSNWithTLS(host, port, name, user, pass, ca)
	} else {
		dsn, err = dbconn.DSN(host, port, name, user, pass)
	}
	if err != nil {
		return config{}, err
	}
	return config{dsn: dsn, addr: addr}, nil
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

// purgeLoop は削除から30日を過ぎた予定を、起動時とその後1日ごとに完全に削除する（データベース設計書 第4.5節）。
// 失敗しても次の実行でまとめて削除されるため、ログに出して続ける。
func purgeLoop(ctx context.Context, db *sql.DB) {
	purge := func() {
		n, err := api.PurgeExpired(ctx, db)
		if errors.Is(err, context.Canceled) {
			return // 停止による中断。残りは次の起動時に削除する
		}
		if err != nil {
			slog.Error("ゴミ箱の完全削除に失敗しました", "error", err)
			return
		}
		slog.Info("ゴミ箱の完全削除を実行しました", "count", n)
	}
	purge()
	ticker := time.NewTicker(24 * time.Hour)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			purge()
		}
	}
}
