locals {
  name = var.project
  tags = {
    project    = var.project
    managed-by = "terraform"
    owner      = "ahmet-eren"
  }
}

# Short random suffix for globally unique names (storage account, bucket, ...).
resource "random_string" "suffix" {
  length  = 6
  upper   = false
  special = false
}

# Shared secret the AWS Lambda sends back to the Azure API.
# Stored in Azure Key Vault (read by the API) and AWS SSM Parameter Store (read by the Lambda).
resource "random_password" "callback" {
  length  = 48
  special = false
}

data "azuread_client_config" "current" {}
