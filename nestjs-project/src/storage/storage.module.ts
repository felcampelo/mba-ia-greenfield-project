import { S3Client } from '@aws-sdk/client-s3';
import { Module } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import storageConfig from '../config/storage.config';
import { INTERNAL_S3_CLIENT, PUBLIC_S3_CLIENT } from './storage.constants';
import { StorageService } from './storage.service';

type StorageConfig = ConfigType<typeof storageConfig>;

function createClient(config: StorageConfig, endpoint: string): S3Client {
  return new S3Client({
    endpoint,
    region: config.region,
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    // Bucket names in the hostname do not resolve against a local container.
    forcePathStyle: true,
    // The default would sign a checksum that the uploading client never sends.
    requestChecksumCalculation: 'WHEN_REQUIRED',
  });
}

@Module({
  providers: [
    {
      provide: INTERNAL_S3_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: StorageConfig) =>
        createClient(config, config.endpoint),
    },
    {
      provide: PUBLIC_S3_CLIENT,
      inject: [storageConfig.KEY],
      useFactory: (config: StorageConfig) =>
        createClient(config, config.publicEndpoint),
    },
    StorageService,
  ],
  exports: [StorageService],
})
export class StorageModule {}
