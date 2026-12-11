# ---------------------------------------------------------------------------
# Azure: front end, sign-in, API, database, secrets
# ---------------------------------------------------------------------------

resource "azurerm_resource_group" "main" {
  name     = "rg-${local.name}"
  location = var.azure_location
  tags     = local.tags
}

# ----- Web interface: Static Web Apps (Free) --------------------------------

resource "azurerm_static_web_app" "web" {
  name                = "swa-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = var.swa_location
  sku_tier            = "Free"
  sku_size            = "Free"
  tags                = local.tags

  # The deploy action records the source repository on the site; that is not drift.
  lifecycle {
    ignore_changes = [repository_url, repository_branch]
  }
}

locals {
  web_origin   = "https://${azurerm_static_web_app.web.default_host_name}"
  allowed_cors = [local.web_origin, var.local_dev_origin]
}

# ----- Authentication: Microsoft Entra ID app registration ------------------
# One registration for both the SPA (sign-in) and the API (token audience).

resource "random_uuid" "api_scope" {}

resource "azuread_application" "web" {
  display_name     = "Campus Lost & Found"
  sign_in_audience = "AzureADMyOrg"
  owners           = distinct([data.azuread_client_config.current.object_id, var.admin_object_id, var.ci_object_id])

  api {
    requested_access_token_version = 2

    oauth2_permission_scope {
      id                         = random_uuid.api_scope.result
      value                      = "access_as_user"
      type                       = "User"
      enabled                    = true
      admin_consent_display_name = "Use the Lost & Found API"
      admin_consent_description  = "Lets the Lost & Found web app call its API as the signed-in user."
      user_consent_display_name  = "Use the Lost & Found API"
      user_consent_description   = "Lets the Lost & Found web app call its API as you."
    }
  }

  single_page_application {
    redirect_uris = ["${local.web_origin}/", "${var.local_dev_origin}/"]
  }

  required_resource_access {
    resource_app_id = "00000003-0000-0000-c000-000000000000" # Microsoft Graph
    resource_access {
      id   = "e1fe6dd8-ba31-4d61-89e7-88639da4683d" # User.Read (delegated)
      type = "Scope"
    }
  }

  lifecycle {
    ignore_changes = [identifier_uris]
  }
}

resource "azuread_application_identifier_uri" "web" {
  application_id = azuread_application.web.id
  identifier_uri = "api://${azuread_application.web.client_id}"
}

resource "azuread_service_principal" "web" {
  client_id = azuread_application.web.client_id
  owners    = azuread_application.web.owners
}

# ----- Observability for the API (capped to stay in the free allowance) -----

resource "azurerm_log_analytics_workspace" "main" {
  name                = "log-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  sku                 = "PerGB2018"
  retention_in_days   = 30
  daily_quota_gb      = 0.1
  tags                = local.tags
}

resource "azurerm_application_insights" "api" {
  name                = "appi-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  workspace_id        = azurerm_log_analytics_workspace.main.id
  application_type    = "Node.JS"
  tags                = local.tags
}

# ----- Database: Cosmos DB free tier, keyless (Entra RBAC only) -------------

resource "azurerm_cosmosdb_account" "main" {
  name                         = "cosmos-${local.name}-${random_string.suffix.result}"
  resource_group_name          = azurerm_resource_group.main.name
  location                     = azurerm_resource_group.main.location
  offer_type                   = "Standard"
  kind                         = "GlobalDocumentDB"
  free_tier_enabled            = true
  local_authentication_enabled = false
  tags                         = local.tags

  consistency_policy {
    consistency_level = "Session"
  }

  geo_location {
    location          = azurerm_resource_group.main.location
    failover_priority = 0
  }
}

resource "azurerm_cosmosdb_sql_database" "main" {
  name                = local.name
  resource_group_name = azurerm_resource_group.main.name
  account_name        = azurerm_cosmosdb_account.main.name
  throughput          = 400 # inside the 1000 RU/s free tier
}

resource "azurerm_cosmosdb_sql_container" "items" {
  name                = "items"
  resource_group_name = azurerm_resource_group.main.name
  account_name        = azurerm_cosmosdb_account.main.name
  database_name       = azurerm_cosmosdb_sql_database.main.name
  partition_key_paths = ["/id"]
}

locals {
  cosmos_data_contributor = "${azurerm_cosmosdb_account.main.id}/sqlRoleDefinitions/00000000-0000-0000-0000-000000000002"
}

resource "azurerm_cosmosdb_sql_role_assignment" "api" {
  resource_group_name = azurerm_resource_group.main.name
  account_name        = azurerm_cosmosdb_account.main.name
  role_definition_id  = local.cosmos_data_contributor
  principal_id        = azurerm_function_app_flex_consumption.api.identity[0].principal_id
  scope               = azurerm_cosmosdb_account.main.id
}

# Lets the admin browse the data in the portal's Data Explorer (keys are disabled).
resource "azurerm_cosmosdb_sql_role_assignment" "admin" {
  resource_group_name = azurerm_resource_group.main.name
  account_name        = azurerm_cosmosdb_account.main.name
  role_definition_id  = local.cosmos_data_contributor
  principal_id        = var.admin_object_id
  scope               = azurerm_cosmosdb_account.main.id
}

# ----- Secrets: Key Vault (RBAC) ---------------------------------------------

resource "azurerm_key_vault" "main" {
  name                       = "kv-${local.name}-${random_string.suffix.result}"
  resource_group_name        = azurerm_resource_group.main.name
  location                   = azurerm_resource_group.main.location
  tenant_id                  = var.azure_tenant_id
  sku_name                   = "standard"
  rbac_authorization_enabled = true
  soft_delete_retention_days = 7
  purge_protection_enabled   = false
  tags                       = local.tags
}

# Whoever runs Terraform (admin locally, CI in the pipeline) writes the secrets.
resource "azurerm_role_assignment" "kv_admin" {
  for_each             = toset(distinct([var.admin_object_id, var.ci_object_id]))
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets Officer"
  principal_id         = each.value
}

resource "azurerm_role_assignment" "kv_api" {
  scope                = azurerm_key_vault.main.id
  role_definition_name = "Key Vault Secrets User"
  principal_id         = azurerm_function_app_flex_consumption.api.identity[0].principal_id
}

# RBAC assignments take a little while to become effective.
resource "time_sleep" "kv_rbac" {
  depends_on      = [azurerm_role_assignment.kv_admin]
  create_duration = "60s"
}

resource "azurerm_key_vault_secret" "aws_access_key_id" {
  name         = "aws-access-key-id"
  value        = aws_iam_access_key.azure_api.id
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [time_sleep.kv_rbac]
}

resource "azurerm_key_vault_secret" "aws_secret_access_key" {
  name         = "aws-secret-access-key"
  value        = aws_iam_access_key.azure_api.secret
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [time_sleep.kv_rbac]
}

resource "azurerm_key_vault_secret" "callback" {
  name         = "callback-secret"
  value        = random_password.callback.result
  key_vault_id = azurerm_key_vault.main.id
  depends_on   = [time_sleep.kv_rbac]
}

# ----- Backend: Azure Functions (Flex Consumption, scales to zero) ----------

resource "azurerm_storage_account" "func" {
  name                            = "stfunc${local.name}${random_string.suffix.result}"
  resource_group_name             = azurerm_resource_group.main.name
  location                        = azurerm_resource_group.main.location
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  allow_nested_items_to_be_public = false
  shared_access_key_enabled       = false # identity-based access only
  tags                            = local.tags
}

resource "azurerm_storage_container" "func_deploy" {
  name                  = "deployments"
  storage_account_id    = azurerm_storage_account.func.id
  container_access_type = "private"
}

resource "azurerm_service_plan" "api" {
  name                = "asp-${local.name}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  os_type             = "Linux"
  sku_name            = "FC1"
  tags                = local.tags
}

resource "azurerm_function_app_flex_consumption" "api" {
  name                = "func-${local.name}-${random_string.suffix.result}"
  resource_group_name = azurerm_resource_group.main.name
  location            = azurerm_resource_group.main.location
  service_plan_id     = azurerm_service_plan.api.id
  tags                = local.tags

  # The portal adds this tag when the Application Insights blade is opened; it is not drift.
  lifecycle {
    ignore_changes = [tags["hidden-link: /app-insights-resource-id"]]
  }

  storage_container_type      = "blobContainer"
  storage_container_endpoint  = "${azurerm_storage_account.func.primary_blob_endpoint}${azurerm_storage_container.func_deploy.name}"
  storage_authentication_type = "SystemAssignedIdentity"

  runtime_name           = "node"
  runtime_version        = "22"
  instance_memory_in_mb  = 2048
  maximum_instance_count = 40

  identity {
    type = "SystemAssigned"
  }

  site_config {
    application_insights_connection_string = azurerm_application_insights.api.connection_string

    cors {
      allowed_origins = local.allowed_cors
    }
  }

  app_settings = {
    AzureWebJobsStorage__accountName = azurerm_storage_account.func.name

    ENTRA_TENANT_ID  = var.azure_tenant_id
    ENTRA_CLIENT_ID  = azuread_application.web.client_id
    COSMOS_ENDPOINT  = azurerm_cosmosdb_account.main.endpoint
    COSMOS_DATABASE  = azurerm_cosmosdb_sql_database.main.name
    COSMOS_CONTAINER = azurerm_cosmosdb_sql_container.items.name
    S3_BUCKET        = aws_s3_bucket.photos.bucket
    S3_REGION        = var.aws_region

    # Secrets are Key Vault references, resolved by the platform with the managed identity.
    AWS_ACCESS_KEY_ID     = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.aws_access_key_id.versionless_id})"
    AWS_SECRET_ACCESS_KEY = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.aws_secret_access_key.versionless_id})"
    CALLBACK_SECRET       = "@Microsoft.KeyVault(SecretUri=${azurerm_key_vault_secret.callback.versionless_id})"
  }
}

resource "azurerm_role_assignment" "func_storage" {
  scope                = azurerm_storage_account.func.id
  role_definition_name = "Storage Blob Data Owner"
  principal_id         = azurerm_function_app_flex_consumption.api.identity[0].principal_id
}

# The deploying identity (admin or CI) uploads the code package to the deployment container.
resource "azurerm_role_assignment" "func_storage_deployer" {
  for_each             = toset(distinct([var.admin_object_id, var.ci_object_id]))
  scope                = azurerm_storage_account.func.id
  role_definition_name = "Storage Blob Data Contributor"
  principal_id         = each.value
}
