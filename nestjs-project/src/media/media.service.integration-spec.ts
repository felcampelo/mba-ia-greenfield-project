import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readdirSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { S3Client } from '@aws-sdk/client-s3';
import { ConfigModule } from '@nestjs/config';
import { Test, type TestingModule } from '@nestjs/testing';
import storageConfig from '../config/storage.config';
import { INTERNAL_S3_CLIENT } from '../storage/storage.constants';
import { StorageModule } from '../storage/storage.module';
import { StorageService } from '../storage/storage.service';
import { generateVideo } from '../test/generate-video';
import { cleanTestBuckets } from '../test/test-buckets';
import { VideoErrorReason } from '../videos/entities/video.entity';
import { MediaCommandError } from './media-command.runner';
import { MediaModule } from './media.module';
import { MediaService } from './media.service';

const ONE_MINUTE = 60;
const GREEN = [0, 128, 0];

describe('MediaService (integration)', () => {
  let module: TestingModule;
  let media: MediaService;
  let storage: StorageService;

  beforeAll(async () => {
    module = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({ isGlobal: true, load: [storageConfig] }),
        StorageModule,
        MediaModule,
      ],
    }).compile();
    await module.init();
    media = module.get(MediaService);
    storage = module.get(StorageService);
  });

  afterAll(async () => {
    await cleanTestBuckets(module.get<S3Client>(INTERNAL_S3_CLIENT));
    await module.close();
  });

  async function store(content: Buffer): Promise<string> {
    const object = {
      bucket: 'videos',
      key: `${randomUUID()}/original`,
    } as const;
    await storage.putObject(object, content, 'application/octet-stream');
    return storage.presignInternalRead(object, ONE_MINUTE);
  }

  async function listen(server: Server): Promise<string> {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }

  async function close(server: Server): Promise<void> {
    server.closeAllConnections();
    server.close();
    await once(server, 'close');
  }

  describe('probe', () => {
    it('should extract the metadata of an MP4', async () => {
      const content = await generateVideo({ seconds: 10, size: '1280x720' });

      const metadata = await media.probe(await store(content), 'video/mp4');

      expect(metadata).toEqual({
        durationSeconds: expect.closeTo(10, 0) as number,
        width: 1280,
        height: 720,
        videoCodec: 'h264',
        audioCodec: 'aac',
        container: 'mp4',
        sizeBytes: content.length,
      });
    });

    it.each([
      ['libvpx', 'libvorbis', 'vp8', 'vorbis'],
      ['libvpx-vp9', 'libopus', 'vp9', 'opus'],
      ['libsvtav1', 'libopus', 'av1', 'opus'],
    ])(
      'should accept a WebM encoded with %s and %s',
      async (videoEncoder, audioEncoder, videoCodec, audioCodec) => {
        const content = await generateVideo({
          extension: 'webm',
          videoCodec: videoEncoder,
          audioCodec: audioEncoder,
        });

        const metadata = await media.probe(await store(content), 'video/webm');

        expect(metadata).toMatchObject({
          videoCodec,
          audioCodec,
          container: 'webm',
        });
      },
    );

    it('should accept an MP4 without audio', async () => {
      const url = await store(await generateVideo({ audioCodec: null }));

      const metadata = await media.probe(url, 'video/mp4');

      expect(metadata).toMatchObject({ videoCodec: 'h264', audioCodec: null });
    });

    it('should report the size a rotated video is displayed at', async () => {
      const url = await store(await generateVideo({ rotation: 90 }));

      const metadata = await media.probe(url, 'video/mp4');

      expect(metadata).toMatchObject({ width: 240, height: 320 });
    });

    it.each([
      ['an MP4 with HEVC', { videoCodec: 'libx265' }],
      ['a MOV', { extension: 'mov' }],
      ['an AVI', { extension: 'avi', videoCodec: 'mpeg4', audioCodec: null }],
    ])('should reject %s as unsupported', async (_case, options) => {
      const url = await store(await generateVideo(options));

      await expect(media.probe(url, 'video/mp4')).rejects.toMatchObject({
        name: 'MediaRejectedError',
        reason: VideoErrorReason.UNSUPPORTED_FORMAT,
      });
    });

    it('should reject a playlist without opening the addresses in it', async () => {
      let requests = 0;
      const server = createServer((_request, response) => {
        requests += 1;
        response.end();
      });
      const target = await listen(server);
      const url = await store(
        Buffer.from(
          `#EXTM3U\n#EXT-X-TARGETDURATION:10\n#EXTINF:10,\n${target}/a.ts\n#EXT-X-ENDLIST\n`,
        ),
      );

      await expect(media.probe(url, 'video/mp4')).rejects.toMatchObject({
        reason: VideoErrorReason.UNSUPPORTED_FORMAT,
      });

      expect(requests).toBe(0);
      await close(server);
    });

    it.each([
      ['a text file', () => Buffer.from('this is not a video')],
      [
        'a truncated MP4',
        async () => {
          const content = await generateVideo();
          return content.subarray(0, content.length / 2);
        },
      ],
      [
        'an MP4 with only audio',
        // The picture is still generated, but left out of the file.
        () => generateVideo({ extra: ['-map', '1:a'] }),
      ],
    ])('should reject %s as invalid', async (_case, content) => {
      const url = await store(await content());

      await expect(media.probe(url, 'video/mp4')).rejects.toMatchObject({
        name: 'MediaRejectedError',
        reason: VideoErrorReason.INVALID_VIDEO_FILE,
      });
    });

    it('should not blame the file when it cannot be read', async () => {
      const url = await storage.presignInternalRead(
        { bucket: 'videos', key: 'missing' },
        ONE_MINUTE,
      );

      await expect(media.probe(url, 'video/mp4')).rejects.toBeInstanceOf(
        MediaCommandError,
      );
    });

    describe('when the connection drops while reading a good file', () => {
      let server: Server;
      let url: string;
      let recovers: boolean;
      let attempts: number;

      // ffprobe asks for the start of the file first and then, for this file,
      // jumps to the index at the end: the connection drops at the jump.
      beforeAll(async () => {
        // Noise makes the file too large to be read in the first request.
        const content = await generateVideo({
          seconds: 2,
          size: '1280x720',
          filter: 'noise=alls=60:allf=t',
        });
        server = createServer((request, response) => {
          const start = Number(/bytes=(\d+)/.exec(request.headers.range!)![1]);
          if (start === 0) attempts += 1;
          const isDown = recovers
            ? attempts === 1 && start > 0
            : attempts > 1 || start > 0;
          if (isDown) return request.socket.destroy();
          response.writeHead(206, {
            'Content-Range': `bytes ${start}-${content.length - 1}/${content.length}`,
            'Content-Length': content.length - start,
          });
          response.end(content.subarray(start));
        });
        url = await listen(server);
      });

      beforeEach(() => {
        attempts = 0;
      });

      afterAll(() => close(server));

      it('should read it again', async () => {
        recovers = true;

        const metadata = await media.probe(url, 'video/mp4');

        expect(metadata).toMatchObject({ width: 1280, videoCodec: 'h264' });
        expect(attempts).toBe(2);
      });

      it('should not reject it as invalid if the storage stays down', async () => {
        recovers = false;

        const error: unknown = await media
          .probe(url, 'video/mp4')
          .catch((reason: unknown) => reason);

        expect(error).toBeInstanceOf(MediaCommandError);
      });
    });
  });

  describe('captureThumbnail', () => {
    /** Average color of a JPEG, decoded by FFmpeg. */
    function averageColor(jpeg: Buffer): number[] {
      const pixel = execFileSync(
        'ffmpeg',
        [
          ...['-v', 'error', '-f', 'mjpeg', '-i', 'pipe:0'],
          ...['-vf', 'scale=1:1:flags=area', '-pix_fmt', 'rgb24'],
          ...['-f', 'rawvideo', 'pipe:1'],
        ],
        { input: jpeg },
      );
      return [...pixel];
    }

    function expectColor(jpeg: Buffer, expected: number[]): void {
      averageColor(jpeg).forEach((channel, index) => {
        expect(Math.abs(channel - expected[index])).toBeLessThan(20);
      });
    }

    it('should return a JPEG of the frame at 10% of the video', async () => {
      // Of the 250 frames, all red, only the one at 1 second is green.
      const url = await store(
        await generateVideo({
          seconds: 10,
          filter: "drawbox=color=green:thickness=fill:enable='eq(n,25)'",
        }),
      );

      const jpeg = await media.captureThumbnail(url, 10);

      expect([...jpeg.subarray(0, 3)]).toEqual([0xff, 0xd8, 0xff]);
      expectColor(jpeg, GREEN);
    });

    it('should use the first frame when the picture ends before 10%', async () => {
      const url = await store(
        await generateVideo({
          seconds: 0.2,
          audioSeconds: 10,
          filter: "drawbox=color=green:thickness=fill:enable='eq(n,0)'",
        }),
      );

      expectColor(await media.captureThumbnail(url, 10), GREEN);
    });

    it('should fail as temporary when the file cannot be read', async () => {
      const url = await storage.presignInternalRead(
        { bucket: 'videos', key: 'missing' },
        ONE_MINUTE,
      );

      await expect(media.captureThumbnail(url, 10)).rejects.toBeInstanceOf(
        MediaCommandError,
      );
    });
  });

  it('should not leave files on disk', async () => {
    const url = await store(await generateVideo());
    const listFiles = () =>
      [process.cwd(), tmpdir()].map((d) => readdirSync(d));
    const before = listFiles();

    const { durationSeconds } = await media.probe(url, 'video/mp4');
    await media.captureThumbnail(url, durationSeconds);

    expect(listFiles()).toEqual(before);
  });
});
