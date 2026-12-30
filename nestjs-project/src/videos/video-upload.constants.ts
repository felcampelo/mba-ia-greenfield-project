export const MAX_VIDEO_SIZE_BYTES = 10 * 1024 ** 3;

/** Every part has this size, except the last one. */
export const UPLOAD_PART_SIZE_BYTES = 64 * 1024 ** 2;

export const MAX_UPLOAD_PARTS = MAX_VIDEO_SIZE_BYTES / UPLOAD_PART_SIZE_BYTES;

export const PART_URL_TTL_SECONDS = 60 * 60;

export const VIDEO_EXTENSIONS = {
  'video/mp4': 'mp4',
  'video/webm': 'webm',
} as const;

export type VideoContentType = keyof typeof VIDEO_EXTENSIONS;

export const VIDEO_CONTENT_TYPES = Object.keys(
  VIDEO_EXTENSIONS,
) as VideoContentType[];
