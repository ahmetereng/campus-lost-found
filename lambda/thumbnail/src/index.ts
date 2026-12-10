import { GetObjectCommand, NoSuchKey, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { GetParameterCommand, SSMClient } from "@aws-sdk/client-ssm";
import type { S3Event } from "aws-lambda";
import { Jimp } from "jimp";
import { parseUploadKey, thumbnailKey } from "./keys.js";

const s3 = new S3Client({});
const ssm = new SSMClient({});
const THUMB_SIZE = 480;

let callbackSecret: string | undefined;

/** Reads the shared callback secret from SSM Parameter Store once per container. */
async function getCallbackSecret(): Promise<string> {
  if (!callbackSecret) {
    const out = await ssm.send(
      new GetParameterCommand({ Name: process.env.CALLBACK_SECRET_PARAM, WithDecryption: true }),
    );
    callbackSecret = out.Parameter?.Value;
    if (!callbackSecret) throw new Error("Callback secret is empty");
  }
  return callbackSecret;
}

/** Tells the Azure API that the thumbnail is ready (cross-cloud call). */
async function notifyApi(body: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${process.env.API_BASE_URL}/api/internal/thumbnail-ready`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-callback-secret": await getCallbackSecret() },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`Azure API callback failed: ${res.status} ${await res.text()}`);
  }
}

export const handler = async (event: S3Event): Promise<void> => {
  for (const record of event.Records) {
    const bucket = record.s3.bucket.name;
    const ref = parseUploadKey(record.s3.object.key);
    if (!ref) {
      console.warn("Skipping object that is not an upload", record.s3.object.key);
      continue;
    }

    const started = Date.now();
    let bytes: Uint8Array;
    try {
      const original = await s3.send(new GetObjectCommand({ Bucket: bucket, Key: ref.key }));
      bytes = await original.Body!.transformToByteArray();
    } catch (err) {
      if (err instanceof NoSuchKey) {
        console.warn("Upload was deleted before processing", ref.key);
        continue;
      }
      throw err;
    }

    const image = await Jimp.read(Buffer.from(bytes));
    image.scaleToFit({ w: THUMB_SIZE, h: THUMB_SIZE });
    const thumb = await image.getBuffer("image/jpeg", { quality: 80 });

    const key = thumbnailKey(ref.itemId);
    await s3.send(
      new PutObjectCommand({ Bucket: bucket, Key: key, Body: thumb, ContentType: "image/jpeg" }),
    );

    await notifyApi({
      itemId: ref.itemId,
      thumbnailKey: key,
      width: image.bitmap.width,
      height: image.bitmap.height,
    });

    console.log(
      JSON.stringify({ msg: "thumbnail created", itemId: ref.itemId, bytesIn: bytes.length, bytesOut: thumb.length, ms: Date.now() - started }),
    );
  }
};
