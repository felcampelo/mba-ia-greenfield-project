import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  ListMultipartUploadsCommand,
  paginateListObjectsV2,
  S3Client,
} from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';

const TEST_BUCKET_SUFFIX = '-test';

/** Empties both test buckets, including uploads left unfinished. */
export async function cleanTestBuckets(client: S3Client): Promise<void> {
  const { videosBucket, thumbnailsBucket } = storageConfig();

  for (const Bucket of [videosBucket, thumbnailsBucket]) {
    // Everything in the bucket is deleted: refuse any that is not a test one.
    if (!Bucket.endsWith(TEST_BUCKET_SUFFIX)) {
      throw new Error(`Not a test bucket: ${Bucket}`);
    }
    for await (const page of paginateListObjectsV2({ client }, { Bucket })) {
      for (const { Key } of page.Contents ?? []) {
        await client.send(new DeleteObjectCommand({ Bucket, Key }));
      }
    }
    const { Uploads } = await client.send(
      new ListMultipartUploadsCommand({ Bucket }),
    );
    for (const { Key, UploadId } of Uploads ?? []) {
      await client.send(
        new AbortMultipartUploadCommand({ Bucket, Key, UploadId }),
      );
    }
  }
}
