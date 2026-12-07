# infra/terraform の state を置くS3バケット。
# infra/terraform で管理すると、destroy でstateの置き場所ごと消えるため、別の構成として分ける。
# この構成自体のstateはローカル（infra/bootstrap/terraform.tfstate、コミットしない）に置く。バケット1つだけなので、
# 失っても terraform import で取り込み直せる。
# destroy はしない（infra/terraform を destroy した後も残す）。prevent_destroy で誤って消すのを防ぐ。

terraform {
  required_version = "~> 1.17.2"

  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}

variable "aws_region" {
  description = "リソースを作るリージョン"
  type        = string
  default     = "ap-northeast-1"
}

variable "aws_account_id" {
  description = "接続を許すAWSアカウントのID。infra/terraform/terraform.tfvars を -var-file で渡す"
  type        = string
}

provider "aws" {
  region              = var.aws_region
  profile             = "eventcal"
  allowed_account_ids = [var.aws_account_id]

  default_tags {
    tags = {
      Project    = "raisetech-eventcal"
      ManagedBy  = "terraform"
      Repository = "RaiseTech_EventCalendar"
    }
  }
}

resource "aws_s3_bucket" "tfstate" {
  # バケット名は全世界で一意のため、アカウントIDを付ける
  bucket = "raisetech-eventcal-tfstate-${var.aws_account_id}"

  lifecycle {
    prevent_destroy = true
  }

  tags = { Name = "raisetech-eventcal-tfstate" }
}

# apply のたびに前のstateを版として残し、誤った変更から戻せるようにする
resource "aws_s3_bucket_versioning" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  versioning_configuration {
    status = "Enabled"
  }
}

# 古い版は90日で消す（容量はごく小さいが、無期限に溜めない）
resource "aws_s3_bucket_lifecycle_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id

  rule {
    id     = "expire-old-versions"
    status = "Enabled"
    filter {}
    noncurrent_version_expiration {
      noncurrent_days = 90
    }
  }

  depends_on = [aws_s3_bucket_versioning.tfstate]
}

resource "aws_s3_bucket_server_side_encryption_configuration" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

resource "aws_s3_bucket_public_access_block" "tfstate" {
  bucket                  = aws_s3_bucket.tfstate.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "tfstate" {
  bucket = aws_s3_bucket.tfstate.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

output "tfstate_bucket" {
  description = "infra/terraform の backend.hcl の bucket に書く名前"
  value       = aws_s3_bucket.tfstate.bucket
}
