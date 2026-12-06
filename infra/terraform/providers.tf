# 接続にはAWSプロファイル eventcal だけを使う（CLAUDE.md「AWSへのデプロイ」）。
# allowed_account_ids により、想定と違うアカウントに接続した場合は plan の時点で止まる。
provider "aws" {
  region              = var.aws_region
  profile             = "eventcal"
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = local.common_tags
  }
}

# リソースが無い段でもプロバイダの設定（アカウントの照合）が必ず走るように読む。費用はかからない。
data "aws_caller_identity" "current" {}
