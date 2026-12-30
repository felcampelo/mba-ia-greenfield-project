import { VideoErrorReason } from '../videos/entities/video.entity';

export type MediaRejectionReason =
  | VideoErrorReason.INVALID_VIDEO_FILE
  | VideoErrorReason.UNSUPPORTED_FORMAT;

/**
 * The file itself is the problem, so trying again cannot help. Any other error
 * thrown by this module may be temporary.
 */
export class MediaRejectedError extends Error {
  constructor(
    readonly reason: MediaRejectionReason,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = 'MediaRejectedError';
  }
}
