import { registerAs } from '@nestjs/config';

export default registerAs('storage', () => ({
  // Used by the containers to reach the storage.
  endpoint: process.env.S3_ENDPOINT || 'http://minio:9000',
  // Address handed to clients in presigned URLs; the application never connects to it.
  publicEndpoint: process.env.S3_PUBLIC_ENDPOINT || 'http://localhost:9000',
  region: process.env.S3_REGION || 'us-east-1',
  accessKeyId: process.env.S3_ACCESS_KEY_ID!,
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  videosBucket: process.env.S3_BUCKET_VIDEOS || 'streamtube-videos',
  thumbnailsBucket: process.env.S3_BUCKET_THUMBNAILS || 'streamtube-thumbnails',
}));
