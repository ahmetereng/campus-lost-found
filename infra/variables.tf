variable "project" {
  description = "Short project name used in resource names."
  type        = string
  default     = "lostfound"
}

variable "azure_subscription_id" {
  type = string
}

variable "azure_tenant_id" {
  type = string
}

variable "azure_location" {
  description = "Region for Azure Functions, Cosmos DB and Key Vault."
  type        = string
  default     = "swedencentral"
}

variable "swa_location" {
  description = "Static Web Apps is only offered in a few regions."
  type        = string
  default     = "westeurope"
}

variable "aws_region" {
  type    = string
  default = "eu-north-1"
}

variable "admin_object_id" {
  description = "Entra object ID of the human admin (Key Vault access, app owner)."
  type        = string
}

variable "ci_object_id" {
  description = "Entra object ID of the GitHub Actions service principal (app owner)."
  type        = string
}

variable "local_dev_origin" {
  description = "Origin of the local Vite dev server, allowed for CORS and sign-in redirects."
  type        = string
  default     = "http://localhost:5173"
}
