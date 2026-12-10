# 公開環境のネットワーク（技術構成書第2.2節）。
# NATゲートウェイは費用がかかるため作らない。EC2はパブリックサブネットからIGW経由で外へ出る。

locals {
  vpc_cidr = "10.20.0.0/16"

  # ap-northeast-1b は新しいリソースを作れないため使わない
  public_subnet = { az = "ap-northeast-1a", cidr = "10.20.1.0/24" }

  # RDSのサブネットグループは2つ以上のAZを求める
  private_subnets = {
    a = { az = "ap-northeast-1a", cidr = "10.20.11.0/24" }
    c = { az = "ap-northeast-1c", cidr = "10.20.12.0/24" }
  }
}

resource "aws_vpc" "main" {
  cidr_block = local.vpc_cidr

  # Session Manager とRDSのエンドポイント名の解決に使う
  enable_dns_support   = true
  enable_dns_hostnames = true

  tags = { Name = "${local.name_prefix}-vpc" }
}

resource "aws_internet_gateway" "main" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name_prefix}-igw" }
}

resource "aws_subnet" "public" {
  vpc_id            = aws_vpc.main.id
  availability_zone = local.public_subnet.az
  cidr_block        = local.public_subnet.cidr

  # パブリックIPv4は有料のため自動では付けない。EC2の側で付ける（ec2.tf）
  map_public_ip_on_launch = false

  tags = { Name = "${local.name_prefix}-public-a" }
}

resource "aws_subnet" "private" {
  for_each = local.private_subnets

  vpc_id            = aws_vpc.main.id
  availability_zone = each.value.az
  cidr_block        = each.value.cidr

  tags = { Name = "${local.name_prefix}-private-${each.key}" }
}

resource "aws_route_table" "public" {
  vpc_id = aws_vpc.main.id

  route {
    cidr_block = "0.0.0.0/0"
    gateway_id = aws_internet_gateway.main.id
  }

  tags = { Name = "${local.name_prefix}-public-rt" }
}

resource "aws_route_table_association" "public" {
  subnet_id      = aws_subnet.public.id
  route_table_id = aws_route_table.public.id
}

# プライベートサブネットはVPC内のルートだけを持つ。メインルートテーブルの設定に左右されないよう専用に作る
resource "aws_route_table" "private" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name_prefix}-private-rt" }
}

resource "aws_route_table_association" "private" {
  for_each = aws_subnet.private

  subnet_id      = each.value.id
  route_table_id = aws_route_table.private.id
}

# 既定のセキュリティグループは規則を空にして使えなくする。
# 既定のネットワークACL（全許可）はセキュリティグループで絞るため管理しない。
resource "aws_default_security_group" "default" {
  vpc_id = aws_vpc.main.id
  tags   = { Name = "${local.name_prefix}-default-unused" }
}

# CloudFrontからオリジンへの通信元のIP範囲（AWS管理）
data "aws_ec2_managed_prefix_list" "cloudfront" {
  name = "com.amazonaws.global.cloudfront.origin-facing"
}

# セキュリティグループの name と description は変えると作り直しになり、EC2・RDSが付いた後は止まる。変えない。
# 規則は aws_vpc_security_group_*_rule で書き、グループの中に ingress / egress を書かない（取り合いになる）。
resource "aws_security_group" "ec2" {
  name        = "${local.name_prefix}-ec2"
  description = "EC2: HTTP from CloudFront only, no SSH"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name_prefix}-ec2" }
}

# このプレフィックスリストはセキュリティグループの規則数を約55件分使う（上限は既定60）。
# 同じグループに443番などを足すと上限を超えるため、足す場合は別のグループに分ける。
resource "aws_vpc_security_group_ingress_rule" "ec2_http_from_cloudfront" {
  security_group_id = aws_security_group.ec2.id
  description       = "HTTP from CloudFront"
  ip_protocol       = "tcp"
  from_port         = 80
  to_port           = 80
  prefix_list_id    = data.aws_ec2_managed_prefix_list.cloudfront.id
}

# Session Manager・パッケージの取得・Secrets Managerへの接続にNATなしで外へ出る
resource "aws_vpc_security_group_egress_rule" "ec2_all" {
  security_group_id = aws_security_group.ec2.id
  description       = "All outbound"
  ip_protocol       = "-1"
  cidr_ipv4         = "0.0.0.0/0"
}

resource "aws_security_group" "rds" {
  name        = "${local.name_prefix}-rds"
  description = "RDS: MySQL from EC2 only"
  vpc_id      = aws_vpc.main.id
  tags        = { Name = "${local.name_prefix}-rds" }
}

resource "aws_vpc_security_group_ingress_rule" "rds_mysql_from_ec2" {
  security_group_id            = aws_security_group.rds.id
  description                  = "MySQL from EC2"
  ip_protocol                  = "tcp"
  from_port                    = 3306
  to_port                      = 3306
  referenced_security_group_id = aws_security_group.ec2.id
}
