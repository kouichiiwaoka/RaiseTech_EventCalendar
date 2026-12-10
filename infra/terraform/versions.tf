terraform {
  required_version = "~> 1.17.2"

  # stateはS3（infra/bootstrap で作るバケット）に置く。バケット名にはアカウントIDが入るため、
  # backend.hcl（コミットしない）に書き、init で -backend-config=backend.hcl を渡す
  backend "s3" {
    key          = "infra/terraform.tfstate"
    region       = "ap-northeast-1"
    profile      = "eventcal"
    encrypt      = true
    use_lockfile = true
  }

  required_providers {
    aws = {
      # 6系の中で更新を許す。実際の版は .terraform.lock.hcl で固定する
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
    # CloudFrontからEC2への秘密のヘッダーの値を作る（cloudfront.tf）
    random = {
      source  = "hashicorp/random"
      version = "~> 3.7"
    }
  }
}
