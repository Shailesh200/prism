variable "region" {
  type = string
}

output "bucket" {
  value = aws_s3_bucket.logs.id
}
