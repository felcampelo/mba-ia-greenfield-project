import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

export interface VideoOptions {
  extension?: string;
  seconds?: number;
  size?: string;
  videoCodec?: string;
  /** Null generates a video without sound. */
  audioCodec?: string | null;
  audioSeconds?: number;
  /** FFmpeg filter applied to the picture. */
  filter?: string;
  /** Degrees the player must turn the picture, as phones record. */
  rotation?: number;
  /** Any other output option. */
  extra?: string[];
}

// Speed matters more than quality here, and each encoder has its own switch.
const FAST_ENCODING: Record<string, string[]> = {
  libx264: ['-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
  libx265: ['-preset', 'ultrafast', '-x265-params', 'log-level=none'],
  libvpx: ['-deadline', 'realtime', '-cpu-used', '8'],
  'libvpx-vp9': ['-deadline', 'realtime', '-cpu-used', '8'],
  libsvtav1: ['-preset', '12'],
};

/** Encodes a small real video, so no binary has to live in the repository. */
export async function generateVideo({
  extension = 'mp4',
  seconds = 1,
  size = '320x240',
  videoCodec = 'libx264',
  audioCodec = 'aac',
  audioSeconds = seconds,
  filter = 'null',
  rotation,
  extra = [],
}: VideoOptions = {}): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'video-'));
  const file = join(directory, `video.${extension}`);
  const picture = `color=c=red:size=${size}:rate=25:duration=${seconds}`;
  const sound = `sine=duration=${audioSeconds}`;
  try {
    await run('ffmpeg', [
      ...['-nostdin', '-v', 'error'],
      ...['-f', 'lavfi', '-i', picture],
      ...(audioCodec ? ['-f', 'lavfi', '-i', sound] : []),
      ...['-vf', filter, '-c:v', videoCodec],
      ...(FAST_ENCODING[videoCodec] ?? []),
      ...(audioCodec ? ['-c:a', audioCodec] : []),
      ...extra,
      file,
    ]);
    if (rotation === undefined) return await readFile(file);

    // FFmpeg drops the rotation when encoding: it has to be set on a copy.
    const rotated = join(directory, `rotated.${extension}`);
    await run('ffmpeg', [
      ...['-nostdin', '-v', 'error', '-i', file, '-c', 'copy'],
      ...['-metadata:s:v:0', `rotate=${rotation}`],
      rotated,
    ]);
    return await readFile(rotated);
  } finally {
    await rm(directory, { recursive: true });
  }
}
