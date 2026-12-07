# 公開環境のDB（技術構成書第2.2節）。プライベートサブネットに置き、EC2のセキュリティグループからの3306番だけを受け付ける（規則はnetwork.tfのRDS用SG）。
# マスターパスワードはRDSにSecrets Managerで管理させる。パスワードはTerraformのファイルにもstateにも入らない（入るのはシークレットのARN）。

resource "aws_db_subnet_group" "main" {
  name        = "${local.name_prefix}-db"
  description = "Private subnets for RDS"
  subnet_ids  = [for s in aws_subnet.private : s.id]
  tags        = { Name = "${local.name_prefix}-db" }
}

# name を変えると作り直しになり、RDSが付いた後は止まる。変えない。
resource "aws_db_parameter_group" "mysql" {
  name        = "${local.name_prefix}-mysql97"
  family      = "mysql9.7"
  description = "MySQL 9.7 for raisetech-eventcal"

  # 既定でも1だが、TLSなしの接続を拒否する方針をコードに残す。
  # 作成時にAWSが apply_method を pending-reboot として記録し、省略すると毎回 plan に差分が出るため合わせる。
  # 値は作成時から反映済み（ParameterApplyStatus が in-sync）。後で値を変えた場合は、apply_immediately に関係なく再起動まで反映されない
  parameter {
    name         = "require_secure_transport"
    value        = "1"
    apply_method = "pending-reboot"
  }

  tags = { Name = "${local.name_prefix}-mysql97" }
}

resource "aws_db_instance" "main" {
  identifier = "${local.name_prefix}-db"

  # ローカルのComposeと同じ版に固定する（技術構成書第1.3節）
  engine                     = "mysql"
  engine_version             = "9.7.4"
  auto_minor_version_upgrade = false

  instance_class    = "db.t4g.micro"
  storage_type      = "gp3"
  allocated_storage = 20
  storage_encrypted = true

  # 費用を抑えるためシングルAZ。EC2と同じAZに置く
  multi_az          = false
  availability_zone = local.private_subnets.a.az

  db_subnet_group_name   = aws_db_subnet_group.main.name
  vpc_security_group_ids = [aws_security_group.rds.id]
  publicly_accessible    = false
  parameter_group_name   = aws_db_parameter_group.mysql.name

  db_name                     = "eventcal"
  username                    = "eventcal_admin"
  manage_master_user_password = true

  # 自動バックアップは使わない（こうくんの決定、2026年12月7日）。destroy・作り直しでデータは戻らない。
  # 後で1以上に変えると、変更時にDBが一時停止する
  backup_retention_period = 0
  skip_final_snapshot     = true

  # 学習用のため、destroyで消せるようにする
  deletion_protection = false

  # 後の設定変更を次のメンテナンスウィンドウまで待たずに反映する。再起動を伴う変更は plan で確かめてから apply する。
  # メンテナンスウィンドウは指定せず、AWSが決めた時間帯を使う
  apply_immediately = true

  performance_insights_enabled = false

  tags = { Name = "${local.name_prefix}-db" }
}
