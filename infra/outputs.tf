output "resource_group" {
  value = azurerm_resource_group.main.name
}

output "web_url" {
  value = local.web_origin
}

output "static_web_app_name" {
  value = azurerm_static_web_app.web.name
}

output "function_app_name" {
  value = azurerm_function_app_flex_consumption.api.name
}

output "api_base_url" {
  value = "https://${azurerm_function_app_flex_consumption.api.default_hostname}"
}

output "entra_client_id" {
  value = azuread_application.web.client_id
}

output "entra_tenant_id" {
  value = var.azure_tenant_id
}

output "photos_bucket" {
  value = aws_s3_bucket.photos.bucket
}

output "thumbnail_lambda" {
  value = aws_lambda_function.thumbnail.function_name
}

output "key_vault" {
  value = azurerm_key_vault.main.name
}
