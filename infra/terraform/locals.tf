locals {
  # すべてのリソース名の頭に付ける（RaiseTech_TaskManagerのリソースと区別する）
  name_prefix = "raisetech-eventcal"

  # default_tags で全リソースに付けるタグ。費用の区別に Project を使う
  common_tags = {
    Project    = local.name_prefix
    ManagedBy  = "terraform"
    Repository = "RaiseTech_EventCalendar"
  }
}
