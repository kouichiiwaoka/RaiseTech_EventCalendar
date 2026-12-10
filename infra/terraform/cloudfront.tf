# 公開環境の入口（技術構成書第2.2節）。AWSが用意する xxxx.cloudfront.net の名前と証明書でHTTPSを提供し、
# 許可したIPv4以外を CloudFront Functions で403にする。EC2へはHTTP（80番）で送り、秘密のヘッダーを付ける。

# ---- 秘密のヘッダー ----

# 他人が作ったCloudFrontからEC2へ届く通信を、nginxで拒むための値。
# nginxの map とヘッダーの書式を壊さないよう英数字だけにする。値はstateとSSMパラメータに入る。表示しない
resource "random_password" "origin_header" {
  length  = 48
  special = false
}

# EC2が scripts/deploy-frontend.sh の中で読み、nginxの設定に書く。標準のパラメータは無料
resource "aws_ssm_parameter" "origin_header" {
  name        = "/${local.name_prefix}/origin-header"
  description = "CloudFront to EC2 secret header value (do not display)"
  type        = "SecureString"
  value       = random_password.origin_header.result
}

# ---- IPの制限 ----

resource "aws_cloudfront_function" "viewer_ip" {
  name    = "${local.name_prefix}-viewer-ip"
  runtime = "cloudfront-js-2.0"
  comment = "Allow only listed viewer IPv4 addresses"
  publish = true
  code = templatefile("${path.module}/templates/viewer_request.js.tftpl", {
    allowed_ips = jsonencode(var.allowed_viewer_ips)
  })
}

# ---- AWS管理のポリシー（IDを直接書かず名前で引く） ----

data "aws_cloudfront_cache_policy" "caching_optimized" {
  name = "Managed-CachingOptimized"
}

data "aws_cloudfront_cache_policy" "caching_disabled" {
  name = "Managed-CachingDisabled"
}

data "aws_cloudfront_origin_request_policy" "all_viewer_except_host" {
  name = "Managed-AllViewerExceptHostHeader"
}

# ---- ディストリビューション ----

locals {
  origin_id = "${local.name_prefix}-ec2"
}

resource "aws_cloudfront_distribution" "main" {
  enabled = true
  comment = "${local.name_prefix} public environment"

  # IPの制限をIPv4だけで扱うため、IPv6では受けない
  is_ipv6_enabled = false
  http_version    = "http2"

  # 日本を含む価格クラス
  price_class = "PriceClass_200"

  origin {
    # EIPの名前。停止・起動で変わらない。aws_instance の public_dns は付け替え前の値が残ることがあるため使わない
    domain_name = aws_eip.api.public_dns
    origin_id   = local.origin_id

    custom_header {
      name  = "X-Eventcal-Origin"
      value = random_password.origin_header.result
    }

    custom_origin_config {
      http_port              = 80
      https_port             = 443
      origin_protocol_policy = "http-only"
      origin_ssl_protocols   = ["TLSv1.2"]
    }
  }

  # 動作（behavior）を足すときは、必ず IPの制限の関数を付ける
  default_cache_behavior {
    target_origin_id       = local.origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true

    # 画面のファイル。index.html は nginx が no-cache を付け、毎回オリジンへ確かめる。
    # オリジンリクエストポリシーは付けない（不要なヘッダーやCookieを送らない）
    cache_policy_id = data.aws_cloudfront_cache_policy.caching_optimized.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer_ip.arn
    }
  }

  # APIはキャッシュしない。クエリ・本文・ヘッダー（Hostを除く）をそのまま送る
  ordered_cache_behavior {
    path_pattern           = "/api/*"
    target_origin_id       = local.origin_id
    viewer_protocol_policy = "redirect-to-https"
    allowed_methods        = ["GET", "HEAD", "OPTIONS", "PUT", "POST", "PATCH", "DELETE"]
    cached_methods         = ["GET", "HEAD"]
    compress               = true

    cache_policy_id          = data.aws_cloudfront_cache_policy.caching_disabled.id
    origin_request_policy_id = data.aws_cloudfront_origin_request_policy.all_viewer_except_host.id

    function_association {
      event_type   = "viewer-request"
      function_arn = aws_cloudfront_function.viewer_ip.arn
    }
  }

  restrictions {
    geo_restriction {
      restriction_type = "none"
    }
  }

  # 既定の *.cloudfront.net の証明書を使う。独自ドメインは使わない
  viewer_certificate {
    cloudfront_default_certificate = true
  }

  tags = { Name = "${local.name_prefix}-cdn" }

  depends_on = [aws_eip_association.api]
}

output "cloudfront_domain_name" {
  description = "公開環境の名前（https://<この値>/ で開く）"
  value       = aws_cloudfront_distribution.main.domain_name
}

output "cloudfront_function_name" {
  description = "IPの制限の関数の名前（aws cloudfront test-function で使う）"
  value       = aws_cloudfront_function.viewer_ip.name
}
