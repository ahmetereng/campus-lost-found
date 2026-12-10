# ---------------------------------------------------------------------------
# AWS: private photo storage and the event-triggered thumbnail function
# ---------------------------------------------------------------------------

# ----- Object storage: private S3 bucket -------------------------------------

resource "aws_s3_bucket" "photos" {
  bucket        = "${local.name}-photos-${random_string.suffix.result}"
  force_destroy = true # lets `terraform destroy` remove uploaded photos too
}

resource "aws_s3_bucket_public_access_block" "photos" {
  bucket                  = aws_s3_bucket.photos.id
  block_public_acls       = true
  block_public_policy     = true
  ignore_public_acls      = true
  restrict_public_buckets = true
}

resource "aws_s3_bucket_ownership_controls" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    object_ownership = "BucketOwnerEnforced"
  }
}

resource "aws_s3_bucket_server_side_encryption_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  rule {
    apply_server_side_encryption_by_default {
      sse_algorithm = "AES256"
    }
  }
}

# The browser uploads/downloads directly with short-lived presigned URLs.
resource "aws_s3_bucket_cors_configuration" "photos" {
  bucket = aws_s3_bucket.photos.id
  cors_rule {
    allowed_methods = ["PUT", "GET"]
    allowed_origins = local.allowed_cors
    allowed_headers = ["*"]
    max_age_seconds = 3000
  }
}

# ----- Identity used by the Azure API to sign presigned URLs -----------------
# Its keys live only in Terraform state and Azure Key Vault.

resource "aws_iam_user" "azure_api" {
  name = "${local.name}-azure-api"
}

resource "aws_iam_user_policy" "azure_api" {
  name = "presign-photos"
  user = aws_iam_user.azure_api.name
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.photos.arn}/uploads/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = ["${aws_s3_bucket.photos.arn}/uploads/*", "${aws_s3_bucket.photos.arn}/thumbnails/*"]
      }
    ]
  })
}

resource "aws_iam_access_key" "azure_api" {
  user = aws_iam_user.azure_api.name
}

# ----- Secret for the Lambda -> Azure API callback ---------------------------

resource "aws_ssm_parameter" "callback" {
  name  = "/${local.name}/callback-secret"
  type  = "SecureString"
  value = random_password.callback.result
}

# ----- Serverless function: thumbnail generator (S3 upload event) -----------

data "archive_file" "thumbnail" {
  type        = "zip"
  source_dir  = "${path.module}/../lambda/thumbnail/dist"
  output_path = "${path.module}/.build/thumbnail.zip"
}

resource "aws_iam_role" "thumbnail" {
  name = "${local.name}-thumbnail-lambda"
  assume_role_policy = jsonencode({
    Version = "2012-10-17"
    Statement = [{
      Effect    = "Allow"
      Principal = { Service = "lambda.amazonaws.com" }
      Action    = "sts:AssumeRole"
    }]
  })
}

resource "aws_iam_role_policy_attachment" "thumbnail_logs" {
  role       = aws_iam_role.thumbnail.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

resource "aws_iam_role_policy" "thumbnail" {
  name = "thumbnail-access"
  role = aws_iam_role.thumbnail.id
  policy = jsonencode({
    Version = "2012-10-17"
    Statement = [
      {
        Effect   = "Allow"
        Action   = ["s3:GetObject"]
        Resource = "${aws_s3_bucket.photos.arn}/uploads/*"
      },
      {
        Effect   = "Allow"
        Action   = ["s3:PutObject"]
        Resource = "${aws_s3_bucket.photos.arn}/thumbnails/*"
      },
      {
        Effect    = "Allow"
        Action    = ["s3:ListBucket"]
        Resource  = aws_s3_bucket.photos.arn
        Condition = { StringLike = { "s3:prefix" = ["uploads/*"] } }
      },
      {
        Effect   = "Allow"
        Action   = ["ssm:GetParameter"]
        Resource = aws_ssm_parameter.callback.arn
      }
    ]
  })
}

resource "aws_cloudwatch_log_group" "thumbnail" {
  name              = "/aws/lambda/${local.name}-thumbnail"
  retention_in_days = 7
}

resource "aws_lambda_function" "thumbnail" {
  function_name    = "${local.name}-thumbnail"
  description      = "Makes a thumbnail for each photo uploaded to S3 and notifies the Azure API"
  role             = aws_iam_role.thumbnail.arn
  runtime          = "nodejs22.x"
  architectures    = ["arm64"]
  handler          = "index.handler"
  filename         = data.archive_file.thumbnail.output_path
  source_code_hash = data.archive_file.thumbnail.output_base64sha256
  memory_size      = 1024
  timeout          = 30

  environment {
    variables = {
      API_BASE_URL          = "https://${azurerm_function_app_flex_consumption.api.default_hostname}"
      CALLBACK_SECRET_PARAM = aws_ssm_parameter.callback.name
    }
  }

  depends_on = [aws_cloudwatch_log_group.thumbnail, aws_iam_role_policy_attachment.thumbnail_logs]
}

resource "aws_lambda_permission" "s3" {
  statement_id   = "AllowS3Invoke"
  action         = "lambda:InvokeFunction"
  function_name  = aws_lambda_function.thumbnail.function_name
  principal      = "s3.amazonaws.com"
  source_arn     = aws_s3_bucket.photos.arn
  source_account = data.aws_caller_identity.current.account_id
}

resource "aws_s3_bucket_notification" "photos" {
  bucket = aws_s3_bucket.photos.id
  lambda_function {
    lambda_function_arn = aws_lambda_function.thumbnail.arn
    events              = ["s3:ObjectCreated:*"]
    filter_prefix       = "uploads/"
  }
  depends_on = [aws_lambda_permission.s3]
}

data "aws_caller_identity" "current" {}
