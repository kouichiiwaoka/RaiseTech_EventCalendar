// Package migrations は goose のマイグレーション（SQLファイル）を実行ファイルに埋め込む。
package migrations

import "embed"

//go:embed *.sql
var FS embed.FS
