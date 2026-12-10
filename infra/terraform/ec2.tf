# 公開環境のEC2（技術構成書第2.2節）。nginxが80番で受け、/api/ を127.0.0.1:8081のGoのバックエンドへ転送する。
# 22番は開けず、キーペアも付けない。接続はSession Managerだけを使う。
# バックエンドの実行ファイルはuser_dataでは置かない。scripts/deploy-backend.sh でS3経由で配置する。

# Amazon Linux 2023（arm64）の最新AMI。新しいAMIが出てもEC2を作り直さないよう、aws_instance で ami の変更を無視する
data "aws_ssm_parameter" "al2023_arm64" {
  name = "/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-arm64"
}

# ---- 実行ファイルの受け渡し用のS3バケット（非公開） ----

resource "aws_s3_bucket" "artifacts" {
  # バケット名は全世界で一意のため、アカウントIDを付ける
  bucket = "${local.name_prefix}-artifacts-${data.aws_caller_identity.current.account_id}"

  # 中身はビルドした実行ファイル・画面のファイル・nginxの設定で、Macから作り直せる。destroyで中身ごと消す
  force_destroy = true

  tags = { Name = "${local.name_prefix}-artifacts" }
}

resource "aws_s3_bucket_public_access_block" "artifacts" {
  bucket                  = aws_s3_bucket.artifacts.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "artifacts" {
  bucket = aws_s3_bucket.artifacts.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

# ---- EC2のIAMロール ----

data "aws_iam_policy_document" "ec2_assume" {
  statement {
    actions = ["sts:AssumeRole"]
    principals {
      type        = "Service"
      identifiers = ["ec2.amazonaws.com"]
    }
  }
}

resource "aws_iam_role" "ec2" {
  name               = "${local.name_prefix}-ec2"
  assume_role_policy = data.aws_iam_policy_document.ec2_assume.json
}

# Session Managerでの接続に使う（AWS管理ポリシー）
resource "aws_iam_role_policy_attachment" "ec2_ssm" {
  role       = aws_iam_role.ec2.name
  policy_arn = "arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore"
}

# RDSのシークレット1件の読み取りと、実行ファイルの取得だけを許す。
# シークレットは既定の鍵（aws/secretsmanager）で暗号化されており、KMSの許可は別に要らない
data "aws_iam_policy_document" "ec2_app" {
  statement {
    sid       = "ReadDbSecret"
    actions   = ["secretsmanager:GetSecretValue"]
    resources = [aws_db_instance.main.master_user_secret[0].secret_arn]
  }
  statement {
    sid       = "GetBackendBinary"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.artifacts.arn}/backend/*"]
  }
  # 画面のファイルとnginxの設定（scripts/deploy-frontend.sh で置く）
  statement {
    sid       = "GetFrontendFiles"
    actions   = ["s3:GetObject"]
    resources = ["${aws_s3_bucket.artifacts.arn}/frontend/*"]
  }
  # 秘密のヘッダー（cloudfront.tf のSSMパラメータ）。AmazonSSMManagedInstanceCore に含まれるかは
  # バージョンによるため、対象を1件に絞って明示する。既定の鍵（aws/ssm）での復号はキーポリシーが
  # kms:ViaService で許すため、kms:Decrypt は足さない
  statement {
    sid       = "GetOriginHeaderParameter"
    actions   = ["ssm:GetParameter"]
    resources = [aws_ssm_parameter.origin_header.arn]
  }
}

resource "aws_iam_role_policy" "ec2_app" {
  name   = "${local.name_prefix}-ec2-app"
  role   = aws_iam_role.ec2.id
  policy = data.aws_iam_policy_document.ec2_app.json
}

resource "aws_iam_instance_profile" "ec2" {
  name = "${local.name_prefix}-ec2"
  role = aws_iam_role.ec2.name
}

# ---- DBパスワードのローテーション ----

# RDSが管理するシークレットは既定で7日ごとにパスワードを変える。バックエンドは起動時に1回だけ読むため、
# 間隔を上限の1000日に延ばす（こうくんの決定、2026年12月7日）。ローテーション後はバックエンドの再起動で読み直す
resource "aws_secretsmanager_secret_rotation" "db_master" {
  secret_id          = aws_db_instance.main.master_user_secret[0].secret_arn
  rotate_immediately = false

  rotation_rules {
    automatically_after_days = 1000
  }
}

# ---- EC2本体 ----

resource "aws_instance" "api" {
  ami           = data.aws_ssm_parameter.al2023_arm64.value
  instance_type = "t4g.micro"

  subnet_id              = aws_subnet.public.id
  vpc_security_group_ids = [aws_security_group.ec2.id]
  iam_instance_profile   = aws_iam_instance_profile.ec2.name

  # NATが無いため、外へ出る経路として起動時にパブリックIPv4を1つ付ける。作成後は下の aws_eip に置き換わる
  associate_public_ip_address = true

  # IMDSv2だけを使う。hop limit 1 でコンテナなどからの取得を防ぐ
  metadata_options {
    http_endpoint               = "enabled"
    http_tokens                 = "required"
    http_put_response_hop_limit = 1
  }

  root_block_device {
    volume_type = "gp3"
    encrypted   = true
  }

  # user_data は初回起動時だけ動く。秘密の値は入れない（IMDSや DescribeInstanceAttribute で読めるため）。
  # 変えても既存のEC2には反映されないため、変えた場合は同じ内容をSession Managerで手で反映するか、EC2を作り直す
  user_data = templatefile("${path.module}/templates/user_data.sh.tftpl", {
    aws_region    = var.aws_region
    db_host       = aws_db_instance.main.address
    db_port       = aws_db_instance.main.port
    db_name       = aws_db_instance.main.db_name
    db_secret_arn = aws_db_instance.main.master_user_secret[0].secret_arn
  })
  user_data_replace_on_change = false

  lifecycle {
    ignore_changes = [ami, user_data]
  }

  tags = { Name = "${local.name_prefix}-api" }

  # シークレットのローテーション間隔を延ばしてから起動する
  depends_on = [aws_secretsmanager_secret_rotation.db_master]
}

# CloudFrontのオリジンに使う名前を、停止・起動で変わらないようにする（#75の引き継ぎ）。
# 付けると自動で付いたIPv4は解放され、料金は同じ（1時間0.005USD）。EC2が止まっている間も課金される。
# associate_public_ip_address は true のまま変えない（変えるとEC2の作り直し）。
# EIPだけを外すと外へ出る経路を失うため、外さない（環境ごとの destroy は止めないよう prevent_destroy は付けない）。
resource "aws_eip" "api" {
  domain = "vpc"
  tags   = { Name = "${local.name_prefix}-api" }
}

resource "aws_eip_association" "api" {
  allocation_id = aws_eip.api.id
  instance_id   = aws_instance.api.id
}

output "ec2_instance_id" {
  description = "Session Managerでの接続に使うEC2のID"
  value       = aws_instance.api.id
}

output "artifacts_bucket" {
  description = "バックエンドの実行ファイルを置くS3バケット"
  value       = aws_s3_bucket.artifacts.bucket
}
