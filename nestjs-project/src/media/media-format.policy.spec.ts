import { VideoErrorReason } from '../videos/entities/video.entity';
import {
  assertAcceptedFormat,
  type DetectedFormat,
} from './media-format.policy';
import { MediaRejectedError } from './media-rejected.error';

const MP4 = { formatName: 'mov,mp4,m4a,3gp,3g2,mj2', majorBrand: 'isom' };
const MOV = { ...MP4, majorBrand: 'qt  ' };
const MOV_WITHOUT_BRAND = { ...MP4, majorBrand: undefined };
const WEBM = { formatName: 'matroska,webm' };

function rejection(
  detected: DetectedFormat,
  contentType: 'video/mp4' | 'video/webm',
): unknown {
  try {
    assertAcceptedFormat(detected, contentType);
  } catch (error) {
    return error;
  }
  return undefined;
}

describe('assertAcceptedFormat', () => {
  it.each([
    ['h264', 'aac'],
    ['h264', null],
  ])('should accept MP4 with %s and %s', (videoCodec, audioCodec) => {
    expect(
      assertAcceptedFormat({ ...MP4, videoCodec, audioCodec }, 'video/mp4'),
    ).toBe('mp4');
  });

  it.each([
    ['vp8', 'vorbis'],
    ['vp8', 'opus'],
    ['vp9', 'opus'],
    ['vp9', 'vorbis'],
    ['av1', 'opus'],
    ['av1', 'vorbis'],
    ['vp8', null],
    ['vp9', null],
    ['av1', null],
  ])('should accept WebM with %s and %s', (videoCodec, audioCodec) => {
    expect(
      assertAcceptedFormat({ ...WEBM, videoCodec, audioCodec }, 'video/webm'),
    ).toBe('webm');
  });

  it.each([
    ['HEVC in MP4', MP4, 'hevc', 'aac', 'video/mp4'],
    ['a WebM codec in MP4', MP4, 'vp9', 'aac', 'video/mp4'],
    ['MP3 audio in MP4', MP4, 'h264', 'mp3', 'video/mp4'],
    ['Opus audio in MP4', MP4, 'h264', 'opus', 'video/mp4'],
    ['H.264 in WebM', WEBM, 'h264', 'opus', 'video/webm'],
    ['AAC audio in WebM', WEBM, 'vp9', 'aac', 'video/webm'],
    ['a MOV named as MP4', MOV, 'h264', 'aac', 'video/mp4'],
    ['a MOV without brand', MOV_WITHOUT_BRAND, 'h264', 'aac', 'video/mp4'],
    ['a WebM declared as MP4', WEBM, 'vp9', 'opus', 'video/mp4'],
    ['an MP4 declared as WebM', MP4, 'h264', 'aac', 'video/webm'],
    ['an unknown container', { formatName: 'avi' }, 'h264', 'aac', 'video/mp4'],
  ] as const)(
    'should reject %s',
    (_case, container, videoCodec, audioCodec, contentType) => {
      const error = rejection(
        { ...container, videoCodec, audioCodec },
        contentType,
      );

      expect(error).toBeInstanceOf(MediaRejectedError);
      expect((error as MediaRejectedError).reason).toBe(
        VideoErrorReason.UNSUPPORTED_FORMAT,
      );
    },
  );
});
