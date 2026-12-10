# tflint（Terraformの書き方の誤り・AWS固有の誤りを見つけるLint）の設定。
# 使い方は .claude/skills/check-terraform-quality/SKILL.md。infra/bootstrap の検査でもこのファイルを使う。

config {
  # 子モジュールは使っていないため、ローカルの .tf だけを検査する
  call_module_type = "none"
}

# Terraform言語の推奨ルール（未使用の変数、型の未指定など）。tflint本体に同梱
plugin "terraform" {
  enabled = true
  preset  = "recommended"
}

# AWS固有のルール（存在しないインスタンスタイプなど）。版を上げたら tflint --init を実行し直す
plugin "aws" {
  enabled = true
  version = "0.50.0"
  source  = "github.com/terraform-linters/tflint-ruleset-aws"
}
