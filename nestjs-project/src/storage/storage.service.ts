import {
  AbortMultipartUploadCommand,
  BucketAlreadyOwnedByYou,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListPartsCommand,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  Inject,
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { attachmentDisposition } from './content-disposition.util';
import { INTERNAL_S3_CLIENT, PUBLIC_S3_CLIENT } from './storage.constants';
import type {
  MultipartUpload,
  PresignReadOptions,
  StorageBucket,
  StoredObject,
  UploadedPart,
} from './storage.types';

const HTTP_NOT_FOUND = 404;

@Injectable()
export class StorageService implements OnModuleInit, OnApplicationShutdown {
  private readonly bucketNames: Record<StorageBucket, string>;

  constructor(
    @Inject(INTERNAL_S3_CLIENT) private readonly client: S3Client,
    @Inject(PUBLIC_S3_CLIENT) private readonly publicClient: S3Client,
    @Inject(storageConfig.KEY) config: ConfigType<typeof storageConfig>,
  ) {
    this.bucketNames = {
      videos: config.videosBucket,
      thumbnails: config.thumbnailsBucket,
    };
  }

  async onModuleInit(): Promise<void> {
    await Promise.all(
      Object.values(this.bucketNames).map((name) => this.ensureBucket(name)),
    );
  }

  onApplicationShutdown(): void {
    this.client.destroy();
    this.publicClient.destroy();
  }

  async createMultipartUpload(
    object: StoredObject,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        ...this.locate(object),
        ContentType: contentType,
      }),
    );
    return UploadId!;
  }

  /** Returns null when the storage no longer has the upload. */
  async listUploadedParts(
    upload: MultipartUpload,
  ): Promise<UploadedPart[] | null> {
    const parts: UploadedPart[] = [];
    let marker: string | undefined;
    let isTruncated = true;
    try {
      // The SDK paginator is not used: the storage also sends a next marker on
      // the last page, which makes it loop forever.
      while (isTruncated) {
        const page = await this.client.send(
          new ListPartsCommand({
            ...this.locateUpload(upload),
            PartNumberMarker: marker,
          }),
        );
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber!,
            etag: part.ETag!,
            size: part.Size!,
          });
        }
        marker = page.NextPartNumberMarker;
        isTruncated = page.IsTruncated ?? false;
      }
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
    return parts;
  }

  /** Returns false when the storage no longer has the upload. */
  async completeMultipartUpload(
    upload: MultipartUpload,
    parts: UploadedPart[],
  ): Promise<boolean> {
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          ...this.locateUpload(upload),
          MultipartUpload: {
            Parts: parts.map(({ partNumber, etag }) => ({
              PartNumber: partNumber,
              ETag: etag,
            })),
          },
        }),
      );
      return true;
    } catch (error) {
      if (isNotFound(error)) return false;
      throw error;
    }
  }

  async abortMultipartUpload(upload: MultipartUpload): Promise<void> {
    await this.client.send(
      new AbortMultipartUploadCommand(this.locateUpload(upload)),
    );
  }

  /** Returns null when the object does not exist. */
  async getObjectSize(object: StoredObject): Promise<number | null> {
    try {
      const { ContentLength } = await this.client.send(
        new HeadObjectCommand(this.locate(object)),
      );
      return ContentLength!;
    } catch (error) {
      if (isNotFound(error)) return null;
      throw error;
    }
  }

  async putObject(
    object: StoredObject,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        ...this.locate(object),
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  async deleteObject(object: StoredObject): Promise<void> {
    await this.client.send(new DeleteObjectCommand(this.locate(object)));
  }

  presignUploadPart(
    upload: MultipartUpload,
    partNumber: number,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        ...this.locateUpload(upload),
        PartNumber: partNumber,
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** URL for clients outside Docker. */
  presignRead(
    object: StoredObject,
    { expiresInSeconds, downloadAs }: PresignReadOptions,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        ...this.locate(object),
        ...(downloadAs !== undefined && {
          ResponseContentDisposition: attachmentDisposition(downloadAs),
        }),
      }),
      { expiresIn: expiresInSeconds },
    );
  }

  /** URL for tools running inside the Docker network, such as FFmpeg. */
  presignInternalRead(
    object: StoredObject,
    expiresInSeconds: number,
  ): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand(this.locate(object)),
      { expiresIn: expiresInSeconds },
    );
  }

  private locate({ bucket, key }: StoredObject) {
    return { Bucket: this.bucketNames[bucket], Key: key };
  }

  private locateUpload(upload: MultipartUpload) {
    return { ...this.locate(upload), UploadId: upload.uploadId };
  }

  private async ensureBucket(name: string): Promise<void> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: name }));
      return;
    } catch (error) {
      if (!isNotFound(error)) throw error;
    }

    try {
      await this.client.send(new CreateBucketCommand({ Bucket: name }));
    } catch (error) {
      // The API and the worker may start together and race to create it.
      if (!(error instanceof BucketAlreadyOwnedByYou)) throw error;
    }
  }
}

function isNotFound(error: unknown): boolean {
  return (
    error instanceof S3ServiceException &&
    error.$metadata.httpStatusCode === HTTP_NOT_FOUND
  );
}
