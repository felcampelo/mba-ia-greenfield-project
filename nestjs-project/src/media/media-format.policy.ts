import { VideoErrorReason } from '../videos/entities/video.entity';
import type { VideoContentType } from '../videos/video-upload.constants';
import { MediaRejectedError } from './media-rejected.error';
import type { MediaContainer } from './media.types';

/** What ffprobe reports about the file. */
export interface DetectedFormat {
  /** Every name of the demuxer, such as `mov,mp4,m4a,3gp,3g2,mj2`. */
  formatName: string;
  majorBrand?: string;
  videoCodec: string;
  audioCodec: string | null;
}

interface AcceptedFormat {
  container: MediaContainer;
  videoCodecs: readonly string[];
  audioCodecs: readonly string[];
}

const ACCEPTED_FORMATS: Record<VideoContentType, AcceptedFormat> = {
  'video/mp4': {
    container: 'mp4',
    videoCodecs: ['h264'],
    audioCodecs: ['aac'],
  },
  'video/webm': {
    container: 'webm',
    videoCodecs: ['vp8', 'vp9', 'av1'],
    audioCodecs: ['opus', 'vorbis'],
  },
};

const QUICKTIME_BRAND = 'qt';

/** Returns the container, or throws when browsers may not play the file. */
export function assertAcceptedFormat(
  detected: DetectedFormat,
  contentType: VideoContentType,
): MediaContainer {
  const { container, videoCodecs, audioCodecs } = ACCEPTED_FORMATS[contentType];
  const { videoCodec, audioCodec } = detected;

  if (detectContainer(detected) !== container) {
    throw unsupported(`the file is not ${container}`);
  }
  if (!videoCodecs.includes(videoCodec)) {
    throw unsupported(`video codec ${videoCodec} in ${container}`);
  }
  if (audioCodec !== null && !audioCodecs.includes(audioCodec)) {
    throw unsupported(`audio codec ${audioCodec} in ${container}`);
  }
  return container;
}

function detectContainer({
  formatName,
  majorBrand,
}: DetectedFormat): MediaContainer | null {
  const names = formatName.split(',');
  if (names.includes('webm')) return 'webm';
  // MP4 and MOV share a demuxer: only the brand tells them apart, and MOV files
  // older than the brand field do not have one.
  const brand = majorBrand?.trim();
  if (names.includes('mp4') && brand && brand !== QUICKTIME_BRAND) return 'mp4';
  return null;
}

function unsupported(detail: string): MediaRejectedError {
  return new MediaRejectedError(VideoErrorReason.UNSUPPORTED_FORMAT, detail);
}
