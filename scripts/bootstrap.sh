#!/usr/bin/env bash
# One-time bootstrap for things Terraform itself depends on (chicken-and-egg).
# Everything else is created by Terraform in infra/. See README "Created by hand".
#
#   azure : Terraform remote state storage + GitHub Actions OIDC identity on Azure
#   aws   : GitHub Actions OIDC identity on AWS (IAM OIDC provider + role)
#   github: repository variables (identifiers only, no secrets)
#
# Usage: scripts/bootstrap.sh [azure] [aws] [github]     (default: all three)
# Budget alerts are created separately, before anything else (see README).
# Prerequisites: az login, aws login, gh auth login.
set -euo pipefail
export PYTHONWARNINGS=ignore

STEPS=" ${*:-azure aws github} "
GITHUB_REPO="${GITHUB_REPO:-ahmetereng/campus-lost-found}"
AZ_LOCATION="${AZ_LOCATION:-swedencentral}"
AWS_REGION="${AWS_REGION:-eu-north-1}"
CI_APP_NAME="lostfound-github-actions"
AWS_ROLE_NAME="lostfound-github-actions"

SUB_ID="$(az account show --query id -o tsv)"
TENANT_ID="$(az account show --query tenantId -o tsv)"
ADMIN_OID="$(az ad signed-in-user show --query id -o tsv)"

TFSTATE_RG="rg-lostfound-tfstate"
# e.g. repo:ahmetereng@138934771/campus-lost-found@1491734422
GITHUB_SUBJECT_IDS="$(gh api "repos/$GITHUB_REPO" --jq '"repo:\(.owner.login)@\(.owner.id)/\(.name)@\(.id)"')"
TFSTATE_SA="stlftf$(echo "$SUB_ID" | tr -d '-' | cut -c1-12)"
TFSTATE_CONTAINER="tfstate"

if [[ "$STEPS" == *" azure "* ]]; then
  echo "== Terraform state storage: $TFSTATE_SA"
  az group create -n "$TFSTATE_RG" -l "$AZ_LOCATION" --tags project=lostfound purpose=tfstate -o none
  if ! az storage account show -n "$TFSTATE_SA" -g "$TFSTATE_RG" -o none 2>/dev/null; then
    az storage account create -n "$TFSTATE_SA" -g "$TFSTATE_RG" -l "$AZ_LOCATION" \
      --sku Standard_LRS --kind StorageV2 --min-tls-version TLS1_2 \
      --allow-blob-public-access false --tags project=lostfound purpose=tfstate -o none
  fi
  az storage account blob-service-properties update -n "$TFSTATE_SA" -g "$TFSTATE_RG" \
    --enable-versioning true -o none
  SA_ID="$(az storage account show -n "$TFSTATE_SA" -g "$TFSTATE_RG" --query id -o tsv)"
  SA_KEY="$(az storage account keys list -n "$TFSTATE_SA" -g "$TFSTATE_RG" --query '[0].value' -o tsv)"
  az storage container create -n "$TFSTATE_CONTAINER" --account-name "$TFSTATE_SA" \
    --account-key "$SA_KEY" -o none

  echo "== Azure OIDC identity for GitHub Actions: $CI_APP_NAME"
  CI_APP_ID="$(az ad app list --display-name "$CI_APP_NAME" --query '[0].appId' -o tsv)"
  if [ -z "$CI_APP_ID" ]; then
    CI_APP_ID="$(az ad app create --display-name "$CI_APP_NAME" --query appId -o tsv)"
  fi
  CI_SP_OID="$(az ad sp show --id "$CI_APP_ID" --query id -o tsv 2>/dev/null || true)"
  if [ -z "$CI_SP_OID" ]; then
    CI_SP_OID="$(az ad sp create --id "$CI_APP_ID" --query id -o tsv)"
  fi

  add_fic() { # name subject
    if ! az ad app federated-credential show --id "$CI_APP_ID" --federated-credential-id "$1" -o none 2>/dev/null; then
      az ad app federated-credential create --id "$CI_APP_ID" -o none --parameters "{
        \"name\": \"$1\", \"issuer\": \"https://token.actions.githubusercontent.com\",
        \"subject\": \"$2\", \"audiences\": [\"api://AzureADTokenExchange\"]}"
    fi
  }
  # GitHub puts the repo in the OIDC subject either as "owner/repo" or, for newer
  # repositories, with immutable IDs ("owner@id/repo@id"). Trust both forms.
  add_fic "github-pull-request"     "repo:${GITHUB_REPO}:pull_request"
  add_fic "github-main"             "repo:${GITHUB_REPO}:ref:refs/heads/main"
  add_fic "github-pull-request-ids" "${GITHUB_SUBJECT_IDS}:pull_request"
  add_fic "github-main-ids"         "${GITHUB_SUBJECT_IDS}:ref:refs/heads/main"

  # Owner on the subscription: Terraform creates role assignments (Key Vault, storage, Cosmos DB).
  az role assignment create --assignee-object-id "$CI_SP_OID" --assignee-principal-type ServicePrincipal \
    --role Owner --scope "/subscriptions/$SUB_ID" -o none
  az role assignment create --assignee-object-id "$CI_SP_OID" --assignee-principal-type ServicePrincipal \
    --role "Storage Blob Data Contributor" --scope "$SA_ID" -o none
  az role assignment create --assignee-object-id "$ADMIN_OID" --assignee-principal-type User \
    --role "Storage Blob Data Contributor" --scope "$SA_ID" -o none

  # Microsoft Graph Application.ReadWrite.OwnedBy: lets CI manage only the Entra apps it owns.
  GRAPH_API="00000003-0000-0000-c000-000000000000"
  OWNEDBY_ROLE="18a4783c-866b-4cc7-a460-3d5e5662c884"
  az ad app permission add --id "$CI_APP_ID" --api "$GRAPH_API" --api-permissions "${OWNEDBY_ROLE}=Role" -o none 2>/dev/null || true
  sleep 20
  az ad app permission admin-consent --id "$CI_APP_ID"

  echo "   ci_client_id = $CI_APP_ID"
  echo "   ci_object_id = $CI_SP_OID"
fi

if [[ "$STEPS" == *" aws "* || "$STEPS" == *" github "* ]]; then
  AWS_ACCOUNT_ID="$(aws sts get-caller-identity --query Account --output text)"
  AWS_ROLE_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:role/${AWS_ROLE_NAME}"
fi

if [[ "$STEPS" == *" aws "* ]]; then
  echo "== AWS OIDC identity for GitHub Actions: $AWS_ROLE_NAME"
  OIDC_ARN="arn:aws:iam::${AWS_ACCOUNT_ID}:oidc-provider/token.actions.githubusercontent.com"
  if ! aws iam get-open-id-connect-provider --open-id-connect-provider-arn "$OIDC_ARN" >/dev/null 2>&1; then
    aws iam create-open-id-connect-provider --url https://token.actions.githubusercontent.com \
      --client-id-list sts.amazonaws.com --tags Key=project,Value=lostfound >/dev/null
  fi
  TRUST="$(cat <<EOF
{"Version":"2012-10-17","Statement":[{"Effect":"Allow",
 "Principal":{"Federated":"${OIDC_ARN}"},"Action":"sts:AssumeRoleWithWebIdentity",
 "Condition":{"StringEquals":{"token.actions.githubusercontent.com:aud":"sts.amazonaws.com"},
  "StringLike":{"token.actions.githubusercontent.com:sub":["repo:${GITHUB_REPO}:pull_request","repo:${GITHUB_REPO}:ref:refs/heads/main","${GITHUB_SUBJECT_IDS}:pull_request","${GITHUB_SUBJECT_IDS}:ref:refs/heads/main"]}}}]}
EOF
)"
  if aws iam get-role --role-name "$AWS_ROLE_NAME" >/dev/null 2>&1; then
    aws iam update-assume-role-policy --role-name "$AWS_ROLE_NAME" --policy-document "$TRUST"
  else
    aws iam create-role --role-name "$AWS_ROLE_NAME" --assume-role-policy-document "$TRUST" \
      --tags Key=project,Value=lostfound >/dev/null
  fi
  aws iam attach-role-policy --role-name "$AWS_ROLE_NAME" --policy-arn arn:aws:iam::aws:policy/AdministratorAccess
  echo "   aws_role_arn = $AWS_ROLE_ARN"
fi

if [[ "$STEPS" == *" github "* ]]; then
  echo "== GitHub repository variables (identifiers, not secrets)"
  CI_APP_ID="$(az ad app list --display-name "$CI_APP_NAME" --query '[0].appId' -o tsv)"
  gh variable set AZURE_CLIENT_ID       -R "$GITHUB_REPO" -b "$CI_APP_ID"
  gh variable set AZURE_TENANT_ID       -R "$GITHUB_REPO" -b "$TENANT_ID"
  gh variable set AZURE_SUBSCRIPTION_ID -R "$GITHUB_REPO" -b "$SUB_ID"
  gh variable set AWS_ROLE_ARN          -R "$GITHUB_REPO" -b "$AWS_ROLE_ARN"
  gh variable set AWS_REGION            -R "$GITHUB_REPO" -b "$AWS_REGION"
fi

echo "Done. State storage: $TFSTATE_RG / $TFSTATE_SA / $TFSTATE_CONTAINER, admin_object_id = $ADMIN_OID"
