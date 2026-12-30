import { Injectable } from '@nestjs/common';
import { VideoErrorReason } from '../videos/entities/video.entity';
import type { VideoContentType } from '../videos/video-upload.constants';
import { MediaCommandError, MediaCommandRunner } from './media-command.runner';
import { assertAcceptedFormat } from './media-format.policy';
import { MediaRejectedError } from './media-rejected.error';
import type { VideoMetadata } from './media.types';

const PROBE_TIMEOUT_MS = 30_000;
const THUMBNAIL_TIMEOUT_MS = 60_000;

/** Skips the opening of the video, which is often a black frame. */
const THUMBNAIL_POSITION = 0.1;

const PROBED_FIELDS = [
  'format=format_name,duration,size',
  'format_tags=major_brand',
  'stream=codec_type,codec_name,width,height',
  'stream_disposition=attached_pic',
  'stream_side_data=rotation',
].join(':');

/** AVERROR_INVALIDDATA, how ffprobe reports content it cannot understand. */
const INVALID_DATA_CODE = -1094995529;
const FORMAT_NOT_ALLOWED = 'Format not on whitelist';

interface ProbedStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

interface ProbeOutput {
  streams?: ProbedStream[];
  format?: {
    format_name: string;
    duration?: string;
    size?: string;
    tags?: { major_brand?: string };
  };
  error?: { code: number };
}

/** Reads videos straight from the storage by URL, without copying them. */
@Injectable()
export class MediaService {
  constructor(private readonly runner: MediaCommandRunner) {}

  /** Throws MediaRejectedError when the file can never be processed. */
  async probe(
    url: string,
    contentType: VideoContentType,
  ): Promise<VideoMetadata> {
    const { streams = [], format } = await this.readStreams(url);

    // Cover art is also listed as a video stream.
    const video = streams.find(
      ({ codec_type, disposition }) =>
        codec_type === 'video' && !disposition?.attached_pic,
    );
    const audio = streams.find(({ codec_type }) => codec_type === 'audio');
    const durationSeconds = Number(format?.duration);

    if (!format || !video?.width || !video.height) {
      throw invalidFile('no video track');
    }
    if (!(durationSeconds > 0)) {
      throw invalidFile('no duration');
    }

    const videoCodec = video.codec_name ?? 'unknown';
    const audioCodec = audio ? (audio.codec_name ?? 'unknown') : null;
    const container = assertAcceptedFormat(
      {
        formatName: format.format_name,
        majorBrand: format.tags?.major_brand,
        videoCodec,
        audioCodec,
      },
      contentType,
    );

    return {
      durationSeconds,
      ...displaySize(video.width, video.height, video),
      videoCodec,
      audioCodec,
      container,
      sizeBytes: Number(format.size),
    };
  }

  /** Returns a JPEG of the frame at 10% of the video. */
  async captureThumbnail(
    url: string,
    durationSeconds: number,
  ): Promise<Buffer> {
    const position = durationSeconds * THUMBNAIL_POSITION;
    const frame = await this.captureFrame(url, position);
    if (frame.length > 0) return frame;

    // The video track can end long before the audio, as in a still image with a
    // song: there is nothing at that position, but there is a first frame.
    const firstFrame = await this.captureFrame(url, 0);
    if (firstFrame.length > 0) return firstFrame;
    throw new Error('ffmpeg produced no frame');
  }

  private captureFrame(url: string, seconds: number): Promise<Buffer> {
    return this.runner.run('ffmpeg', {
      url,
      // Before the input, -ss jumps to the position instead of reading up to it.
      inputOptions: ['-nostdin', '-ss', seconds.toFixed(3)],
      outputOptions: [
        // V: video streams, except cover art.
        ...['-map', '0:V:0'],
        ...['-frames:v', '1'],
        ...['-c:v', 'mjpeg', '-q:v', '3'],
        ...['-f', 'image2pipe', 'pipe:1'],
      ],
      timeoutMs: THUMBNAIL_TIMEOUT_MS,
    });
  }

  private async readStreams(url: string): Promise<ProbeOutput> {
    const output = await this.runProbe(url);
    if (output.error?.code !== INVALID_DATA_CODE) return output;

    // A connection lost halfway through is reported exactly like a corrupted
    // file, so a good video is only given up on when a second read agrees.
    const confirmation = await this.runProbe(url);
    if (confirmation.error?.code !== INVALID_DATA_CODE) return confirmation;
    throw invalidFile('ffprobe does not recognize the content');
  }

  /** Resolves with an error only when it is INVALID_DATA_CODE. */
  private async runProbe(url: string): Promise<ProbeOutput> {
    try {
      const stdout = await this.runner.run('ffprobe', {
        url,
        inputOptions: [
          '-show_error',
          ...['-of', 'json'],
          ...['-show_entries', PROBED_FIELDS],
        ],
        timeoutMs: PROBE_TIMEOUT_MS,
      });
      return JSON.parse(stdout.toString()) as ProbeOutput;
    } catch (error) {
      if (!(error instanceof MediaCommandError)) throw error;
      if (error.stderr.includes(FORMAT_NOT_ALLOWED)) {
        throw new MediaRejectedError(
          VideoErrorReason.UNSUPPORTED_FORMAT,
          'container not accepted',
        );
      }
      const output = parseOutput(error.stdout);
      if (output?.error?.code === INVALID_DATA_CODE) return output;
      throw error;
    }
  }
}

/** Phones store portrait videos as landscape plus a rotation. */
function displaySize(
  width: number,
  height: number,
  { side_data_list = [] }: ProbedStream,
): Pick<VideoMetadata, 'width' | 'height'> {
  const rotation = side_data_list.find((data) => data.rotation)?.rotation ?? 0;
  const isSideways = Math.abs(rotation) % 180 === 90;
  return isSideways ? { width: height, height: width } : { width, height };
}

/** Returns null when the command stopped before writing the whole output. */
function parseOutput(stdout: string): ProbeOutput | null {
  try {
    return JSON.parse(stdout) as ProbeOutput;
  } catch {
    return null;
  }
}

function invalidFile(detail: string): MediaRejectedError {
  return new MediaRejectedError(VideoErrorReason.INVALID_VIDEO_FILE, detail);
}
