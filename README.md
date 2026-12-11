# Campus Lost & Found

A small multi-cloud web app for a university campus: students who find an item post it with a photo and the place they found it; the owner browses the list, recognises their item and the finder marks it as returned.

The features are deliberately modest. The point of the project is the cloud architecture: **Microsoft Azure + Amazon Web Services**, everything created with **Terraform**, deployed by **GitHub Actions over OIDC**, with no secrets in the code or the repository.

| | |
|---|---|
| **Live app** | Removed with `terraform destroy` after the demo recording, as the assignment asks. It ran at https://mango-stone-0cd48550f.4.azurestaticapps.net (see the video). |
| **Demo video** | https://youtu.be/izodM9GRmgo (4:49) |
| **Author** | Ahmet Eren (solo project) |

## Architecture

```mermaid
flowchart LR
  user([Student in browser])

  subgraph GH[GitHub]
    repo[(Repository)]
    actions[GitHub Actions<br/>PR: checks + terraform plan<br/>main: apply + deploy]
  end

  subgraph AZ[Microsoft Azure]
    entra[Microsoft Entra ID<br/>app registration]
    swa[Static Web Apps<br/>React front end]
    func[Azure Functions<br/>Flex Consumption API]
    cosmos[(Cosmos DB<br/>free tier)]
    kv[Key Vault]
    state[(Storage account<br/>Terraform state)]
  end

  subgraph AWS[Amazon Web Services]
    s3[(S3 bucket<br/>private photos)]
    lambda[Lambda<br/>thumbnail generator]
    ssm[SSM Parameter Store]
  end

  ga[Google Analytics 4]

  user -- "1 sign in" --> entra
  user -- "loads app" --> swa
  user -- "2 API calls + Bearer token" --> func
  user -. "3 PUT/GET photo<br/>presigned URL" .-> s3
  user -. "custom events" .-> ga

  func -- "validates token (JWKS)" --> entra
  func -- "managed identity" --> cosmos
  func -- "Key Vault references" --> kv
  func -- "signs presigned URLs" --> s3

  s3 -- "4 ObjectCreated event" --> lambda
  lambda -- "reads secret" --> ssm
  lambda -- "writes thumbnail" --> s3
  lambda == "5 callback (shared secret)" ==> func

  actions -- "OIDC" --> AZ
  actions -- "OIDC" --> AWS
  actions --- state
  repo --> actions
```

### What happens when a student reports an item

1. The student signs in with **Microsoft Entra ID** (MSAL, authorization code + PKCE). The browser gets an access token for the API scope `api://<client-id>/access_as_user`.
2. The React app calls `POST /api/items` on **Azure Functions** with the token. The API validates the token (signature via Entra JWKS, issuer, audience, expiry, scope), stores the item in **Cosmos DB** with status `processing` and returns a 5-minute **S3 presigned PUT URL**.
3. The browser uploads the photo **directly to the private S3 bucket** (no public access; CORS limited to the app's origin) and sends the GA4 custom event `upload_item`.
4. The S3 `ObjectCreated` **event** triggers the **Lambda**, which makes a 480 px JPEG thumbnail and writes it to `thumbnails/`.
5. The Lambda calls back the Azure API (`POST /api/internal/thumbnail-ready`) with a shared secret it reads from SSM Parameter Store. The API checks it against the copy in Key Vault and sets the item to `open`. The list in the browser refreshes and shows the thumbnail through a short-lived presigned GET URL.

The two clouds talk to each other in both directions: Azure signs S3 URLs with an AWS identity, and AWS calls back into the Azure API.

## Which component runs where, and why

| Component | Cloud | Service | Why here |
|---|---|---|---|
| Web interface | Azure | Static Web Apps (Free, East US 2) | Free static hosting with HTTPS. West Europe was not accepting new Static Web Apps, so it runs in East US 2; it only serves static files, so latency barely matters. |
| Authentication | Azure | Microsoft Entra ID app registration | Required by the assignment; the API validates the v2 access token itself. |
| Backend API | Azure | Azure Functions, Flex Consumption (Node 22) | Scales to zero, free monthly grant, managed identity for Cosmos DB and Key Vault. |
| Database | Azure | Cosmos DB for NoSQL, free tier (1000 RU/s, 25 GB) | Free forever at this size; **keys disabled**, the API uses Entra RBAC (managed identity). |
| Secrets | Azure + AWS | Key Vault (RBAC) + SSM Parameter Store (SecureString) | Each side keeps the secrets it needs; the app reads them through platform identity, never from code or plain settings. |
| Object storage | AWS | S3, private bucket | Cheap, presigned URLs let the browser upload directly without passing large files through the API. |
| Serverless (event) | AWS | Lambda (arm64), triggered by S3 `ObjectCreated` | Classic event-driven pattern; image processing never blocks the user's request. |
| Analytics | Google | GA4 (`G-RW6KVZKSE1`) with custom events `upload_item` (category, file type, size) and `mark_returned` | Required by the assignment. The measurement ID is public and injected at build time from the `GA_MEASUREMENT_ID` repository variable. |
| Infrastructure as code | both | Terraform, remote state in Azure Blob Storage | One root module with one file per cloud (`infra/azure.tf`, `infra/aws.tf`) so cross-cloud values (bucket name, API URL, IAM key into Key Vault) are wired directly. |
| CI/CD | GitHub | GitHub Actions with OIDC to Azure and AWS | No cloud credentials stored in GitHub at all. |

### Where the secrets are

| Secret | Created by | Stored in | Read by |
|---|---|---|---|
| AWS access key of the `lostfound-azure-api` IAM user (S3 presign only, `uploads/*` and `thumbnails/*`) | Terraform | Azure Key Vault | Azure Functions via Key Vault references (managed identity) |
| Lambda → API callback secret | Terraform (`random_password`) | Azure Key Vault and AWS SSM Parameter Store | API (Key Vault reference) and Lambda (SSM at runtime) |
| Cosmos DB access | none | none, local auth is disabled | Managed identity + Cosmos DB data-plane RBAC |
| Function host storage | none | none, shared keys disabled | Managed identity |
| Static Web Apps deployment token | Azure | nowhere, fetched with `az` during the deploy job and masked | GitHub Actions |

The repository only contains identifiers (tenant ID, subscription ID, object IDs, client IDs), which are not secrets. Terraform state does contain the generated secrets, so it lives in a private, versioned Azure storage account that only the admin and the CI identity can read (Entra RBAC, no shared keys used).

## Repository layout

```
frontend/          React + Vite single-page app (MSAL, GA4)
api/               Azure Functions (TypeScript): items API + Lambda callback
lambda/thumbnail/  AWS Lambda (TypeScript, bundled with esbuild, Jimp)
infra/             Terraform: azure.tf, aws.tf, outputs, backend config
scripts/           bootstrap.sh (one-time setup Terraform depends on)
.github/workflows/ ci.yml (pull requests) and deploy.yml (main)
docs/              diagram source and screenshots
```

## How to deploy

### 0. Prerequisites
Azure subscription, AWS account, GitHub repository, and locally: Node 22, Terraform ≥ 1.9, Azure CLI, AWS CLI v2, GitHub CLI.

```bash
az login
aws login
gh auth login
```

### 1. Budget alerts (before anything else)
Both accounts have a **USD 5 monthly budget** with e-mail alerts at 50 % actual, 100 % actual and 100 % forecast (Azure: Cost Management budget `term-project-5usd`; AWS: Budgets `term-project-5usd`).

### 2. Bootstrap (one time)
```bash
./scripts/bootstrap.sh
```
Creates the Terraform state storage, the GitHub OIDC identities on both clouds and the repository variables. Then put the printed IDs in `infra/backend.hcl` and `infra/terraform.tfvars`.

### 3. Infrastructure
```bash
(cd lambda/thumbnail && npm ci && npm run build)   # Terraform zips the Lambda bundle
cd infra
terraform init -backend-config=backend.hcl
terraform apply
```

### 4. Application
Normally done by the **Deploy** workflow on every merge to `main`: it runs `terraform apply`, deploys the API to Azure Functions, builds the front end with the Terraform outputs and uploads it to Static Web Apps, then runs a smoke test.

### CI/CD
- **Pull request** (`ci.yml`): `npm ci`, type-check, unit tests and build for the three packages; `terraform fmt -check`, `validate` and `plan` against both clouds; the plan is posted as a PR comment.
- **Merge to main** (`deploy.yml`): `terraform apply`, deploy API, deploy front end, smoke test.
- Cloud access: `azure/login` and `aws-actions/configure-aws-credentials` with **OIDC**. GitHub only stores IDs as repository *variables*; there are no repository secrets.

## Created by hand (and why)

| Resource | Why it is not in Terraform |
|---|---|
| Storage account `stlftfac615c3fdece` + container `tfstate` (resource group `rg-lostfound-tfstate`) | Holds the Terraform remote state, so it must exist before `terraform init` (chicken-and-egg). Created by `scripts/bootstrap.sh`. |
| Entra app `lostfound-github-actions` + federated credentials + role assignments (Owner on the subscription, Storage Blob Data Contributor on the state account, Graph `Application.ReadWrite.OwnedBy`) | This is the identity Terraform runs as in CI; it cannot create itself. Created by `scripts/bootstrap.sh`. |
| AWS IAM OIDC provider for GitHub + role `lostfound-github-actions` | Same reason, on AWS. Created by `scripts/bootstrap.sh`. |
| Budget alerts (Azure and AWS) | The assignment asks for them before anything is built, and they belong to the account rather than the app (they must survive `terraform destroy`). |
| Google Analytics 4 property and web stream | GA4 has no Terraform-managed resource we use here; it is created in the Google Analytics UI. The measurement ID is a public value stored as a repository variable. |
| Azure resource provider registrations | Subscription-level, one-time setting (`az provider register`). |

## Cost

### Estimate (per month, demo usage)

| Service | Pricing used | Estimate |
|---|---|---|
| Static Web Apps | Free plan | $0 |
| Azure Functions Flex Consumption | 100,000 GB-s + 250,000 executions free per month | $0 |
| Cosmos DB | Free tier: 1000 RU/s and 25 GB (we provision 400 RU/s) | $0 |
| Key Vault | $0.03 per 10,000 operations | < $0.01 |
| Storage (function + state) | LRS, a few MB | < $0.05 |
| Log Analytics / App Insights | First 5 GB free, daily cap 0.1 GB | $0 |
| S3 | A few MB + requests | < $0.01 |
| Lambda | Free tier: 1M requests, 400,000 GB-s | $0 |
| SSM Parameter Store | Standard parameters are free | $0 |
| **Total** | | **≈ $0.10 / month** |

No always-on resources (no VMs, NAT gateways or Kubernetes). The environment is removed with `terraform destroy` after the recording.

### Actual cost

Month-to-date spend for December 2026, read from the two `term-project-5usd` budgets on 11 December 2026 (the day after the stack was created):

| Provider | Source | Actual spend | Budget |
|---|---|---|---|
| Azure | Cost analysis of resource group `rg-lostfound` | **< $0.01** (Key Vault operations, storage) | $5.00 |
| AWS | Cost Explorer (1 June – 11 December 2026) and Budgets `term-project-5usd` | **$0.00** | $5.00 |

Everything used stays inside free tiers or scales to zero, which matches the estimate above. Both providers report usage with a delay of up to 24 hours.

**Azure Cost Management, resource group `rg-lostfound`, December 2026:**

![Azure cost analysis for rg-lostfound: actual cost under $0.01](docs/cost-azure.png)

**AWS Cost Explorer, 1 June – 11 December 2026:**

![AWS Cost Explorer: total cost $0.00](docs/cost-aws.png)

## What I would improve

- Split the CI identity in two: a read-only identity for `plan` on pull requests and a privileged one for `apply`, and replace `Owner`/`AdministratorAccess` with least-privilege custom roles.
- Replace the IAM user access key with keyless federation (Azure managed identity → AWS STS `AssumeRoleWithWebIdentity`).
- Add a queue between S3 and the Lambda for retries/dead-lettering, and malware scanning of uploads.
- Use a GitHub environment with required reviewers before production `apply`.

## Contribution

Solo project: Ahmet Eren did the design, code, infrastructure, pipeline, documentation and video.

## Teardown

The environment was destroyed on 11 December 2026, after the recording:

```bash
cd infra && terraform destroy
```

The Deploy workflow is disabled in GitHub Actions, so a merge to `main` does not recreate it. To bring the environment back, enable the workflow (or run `terraform apply` locally) and deploy again.
Then remove the bootstrap resources (`az group delete -n rg-lostfound-tfstate`, the `lostfound-github-actions` Entra app and AWS role/OIDC provider) if the project is finished.
