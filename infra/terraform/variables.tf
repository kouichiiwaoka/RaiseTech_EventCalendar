variable "aws_region" {
  description = "リソースを作るリージョン"
  type        = string
  default     = "ap-northeast-1"
}

variable "aws_account_id" {
  description = "接続を許すAWSアカウントのID。terraform.tfvars に書き、リポジトリには含めない"
  type        = string

  validation {
    condition     = can(regex("^[0-9]{12}$", var.aws_account_id))
    error_message = "aws_account_id は12桁の数字で指定してください。"
  }
}

variable "allowed_viewer_ips" {
  description = "公開環境（CloudFront）に接続を許すIPv4アドレスの一覧。CIDRの範囲には対応しない。terraform.tfvars に書き、リポジトリには含めない"
  type        = list(string)
  # plan・apply の出力に利用者のアドレスを出さない。CloudFront Functions のコードまで伝播する
  sensitive = true

  validation {
    condition     = length(var.allowed_viewer_ips) > 0
    error_message = "allowed_viewer_ips は1件以上指定してください（空にすると全員が403になります）。"
  }

  validation {
    condition = alltrue([
      for ip in var.allowed_viewer_ips :
      can(regex("^((25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])\\.){3}(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])$", ip))
    ])
    error_message = "allowed_viewer_ips にはIPv4アドレス（例：203.0.113.10）だけを書いてください。CIDRやIPv6は使えません。"
  }
}
