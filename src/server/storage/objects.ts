import "server-only";
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { config } from "@/server/config";

let instance: { client: S3Client; bucket: string } | undefined;
let ready: Promise<unknown> | undefined;

function storage() {
  if (!instance) {
    const env = config();
    instance = {
      bucket: env.STORAGE_BUCKET,
      client: new S3Client({
        endpoint: env.STORAGE_ENDPOINT,
        region: process.env.STORAGE_REGION ?? "us-east-1",
        forcePathStyle: true,
        credentials: { accessKeyId: env.STORAGE_ACCESS_KEY, secretAccessKey: env.STORAGE_SECRET_KEY },
      }),
    };
  }
  return instance;
}

export async function putObject(key: string, data: Buffer, contentType: string) {
  const { client, bucket } = storage();
  if (process.env.NODE_ENV !== "production") {
    ready ??= client.send(new HeadBucketCommand({ Bucket: bucket })).catch(async (error: { name?: string }) => {
      if (error.name !== "NotFound" && error.name !== "NoSuchBucket") throw error;
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
    }).catch((error: unknown) => { ready = undefined; throw error; });
    await ready;
  }
  await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentType: contentType }));
}

export async function getObject(key: string) {
  const { client, bucket } = storage();
  const object = await client.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
  return object.Body?.transformToWebStream();
}

export async function removeObject(key: string) {
  const { client, bucket } = storage();
  await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
}
