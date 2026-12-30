export type StorageBucket = 'videos' | 'thumbnails';

export interface StoredObject {
  bucket: StorageBucket;
  key: string;
}

export interface MultipartUpload extends StoredObject {
  uploadId: string;
}

export interface UploadedPart {
  partNumber: number;
  etag: string;
  size: number;
}

export interface PresignReadOptions {
  expiresInSeconds: number;
  /** When set, the response is sent as an attachment with this filename. */
  downloadAs?: string;
}
