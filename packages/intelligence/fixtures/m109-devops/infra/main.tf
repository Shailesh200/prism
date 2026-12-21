module "net" {
  source = "./modules/net"
  region = var.region
}

resource "aws_s3_bucket" "logs" {
  bucket = "${local.prefix}-logs"
}

locals {
  prefix = "m109"
}
