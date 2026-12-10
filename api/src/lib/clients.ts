import { CosmosClient, type Container } from "@azure/cosmos";
import { DefaultAzureCredential } from "@azure/identity";
import { GetObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

// Cosmos DB: keyless, authenticated with the Function App's managed identity
// (or your `az login` identity when running locally).
let container: Container | undefined;
export function items(): Container {
  if (!container) {
    const client = new CosmosClient({
      endpoint: process.env.COSMOS_ENDPOINT!,
      aadCredentials: new DefaultAzureCredential(),
    });
    container = client
      .database(process.env.COSMOS_DATABASE!)
      .container(process.env.COSMOS_CONTAINER!);
  }
  return container;
}

// S3 (AWS): credentials come from Key Vault references in the app settings.
const s3 = new S3Client({ region: process.env.S3_REGION });
const bucket = () => process.env.S3_BUCKET!;

/** Short-lived URL the browser uses to PUT the photo straight into the private bucket. */
export function presignUpload(key: string, contentType: string): Promise<string> {
  return getSignedUrl(s3, new PutObjectCommand({ Bucket: bucket(), Key: key, ContentType: contentType }), {
    expiresIn: 300,
  });
}

/** Short-lived URL to show a private photo or thumbnail. */
export function presignDownload(key: string): Promise<string> {
  return getSignedUrl(s3, new GetObjectCommand({ Bucket: bucket(), Key: key }), { expiresIn: 900 });
}
