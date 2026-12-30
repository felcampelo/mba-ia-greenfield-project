import { Logger } from '@nestjs/common';
import { type Job, UnrecoverableError } from 'bullmq';
import { MediaRejectedError } from '../media/media-rejected.error';
import type { ProcessVideoPayload } from '../queue/video-processing.contract';
import { VideoErrorReason } from '../videos/entities/video.entity';
import type { VideoStatusService } from '../videos/video-status.service';
import type { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

const VIDEO_ID = 'video-id';

function createJob(fields: Partial<Job> = {}): Job<ProcessVideoPayload> {
  return {
    id: VIDEO_ID,
    data: { video_id: VIDEO_ID },
    attemptsMade: 0,
    opts: { attempts: 3 },
    ...fields,
  } as Job<ProcessVideoPayload>;
}

describe('VideoProcessor', () => {
  const processingService = { process: jest.fn() };
  const statusService = { markError: jest.fn() };
  let processor: VideoProcessor;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    processor = new VideoProcessor(
      processingService as unknown as VideoProcessingService,
      statusService as unknown as VideoStatusService,
    );
  });

  afterAll(() => jest.restoreAllMocks());

  describe('process', () => {
    it('should store the reason and stop retrying on a permanent failure', async () => {
      processingService.process.mockRejectedValue(
        new MediaRejectedError(VideoErrorReason.UNSUPPORTED_FORMAT, 'hevc'),
      );

      await expect(processor.process(createJob())).rejects.toBeInstanceOf(
        UnrecoverableError,
      );

      expect(statusService.markError).toHaveBeenCalledWith(
        VIDEO_ID,
        VideoErrorReason.UNSUPPORTED_FORMAT,
      );
    });

    it('should retry a permanent failure whose reason could not be stored', async () => {
      processingService.process.mockRejectedValue(
        new MediaRejectedError(VideoErrorReason.UNSUPPORTED_FORMAT, 'hevc'),
      );
      const databaseError = new Error('database is down');
      statusService.markError.mockRejectedValue(databaseError);

      await expect(processor.process(createJob())).rejects.toBe(databaseError);
    });

    it.each([0, 1])(
      'should only rethrow a temporary failure after %i attempts',
      async (attemptsMade) => {
        const failure = new Error('storage is down');
        processingService.process.mockRejectedValue(failure);

        await expect(
          processor.process(createJob({ attemptsMade })),
        ).rejects.toBe(failure);

        expect(statusService.markError).not.toHaveBeenCalled();
      },
    );

    it('should store PROCESSING_FAILED when the last attempt fails', async () => {
      const failure = new Error('storage is down');
      processingService.process.mockRejectedValue(failure);

      await expect(
        processor.process(createJob({ attemptsMade: 2 })),
      ).rejects.toBe(failure);

      expect(statusService.markError).toHaveBeenCalledWith(
        VIDEO_ID,
        VideoErrorReason.PROCESSING_FAILED,
      );
    });
  });

  describe('onFailed', () => {
    const error = new Error('job stalled more than allowable limit');

    it('should store PROCESSING_FAILED when the queue gives up on the job', async () => {
      await processor.onFailed(createJob({ finishedOn: Date.now() }), error);

      expect(statusService.markError).toHaveBeenCalledWith(
        VIDEO_ID,
        VideoErrorReason.PROCESSING_FAILED,
      );
    });

    it.each([
      ['the job will be retried', createJob()],
      ['the job no longer exists', undefined],
    ])('should do nothing when %s', async (_case, job) => {
      await processor.onFailed(job, error);

      expect(statusService.markError).not.toHaveBeenCalled();
    });

    it('should not reject when the status cannot be stored', async () => {
      const logError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation();
      statusService.markError.mockRejectedValue(new Error('database is down'));

      await expect(
        processor.onFailed(createJob({ finishedOn: Date.now() }), error),
      ).resolves.toBeUndefined();

      expect(logError).toHaveBeenCalled();
    });
  });
});
