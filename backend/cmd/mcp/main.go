// mcp はClaude Codeから起動されるMCPサーバー。標準入出力で通信し、ネットワークの待ち受けはしない。
// 接続先のAPIは環境変数 EVENTCAL_API_BASE_URL（既定 http://127.0.0.1:8081）。
package main

import (
	"context"
	"log"
	"os"

	"github.com/kouichiiwaoka/RaiseTech_EventCalendar/backend/internal/mcpserver"
	"github.com/modelcontextprotocol/go-sdk/mcp"
)

func main() {
	// 標準出力はMCPの通信に使うため、ログは標準エラーへ出す。
	log.SetOutput(os.Stderr)
	base := os.Getenv("EVENTCAL_API_BASE_URL")
	if base == "" {
		base = mcpserver.DefaultBaseURL
	}
	c, err := mcpserver.NewClient(base)
	if err != nil {
		log.Fatal(err)
	}
	log.Printf("eventcal MCPサーバーを起動します（接続先 %s）", c.BaseURL())
	if err := mcpserver.New(c).Run(context.Background(), &mcp.StdioTransport{}); err != nil {
		log.Fatal(err)
	}
}
