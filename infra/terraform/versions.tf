terraform {
  required_version = "~> 1.17.2"

  required_providers {
    aws = {
      # 6系の中で更新を許す。実際の版は .terraform.lock.hcl で固定する
      source  = "hashicorp/aws"
      version = "~> 6.75"
    }
  }
}
