import { Logger } from '@nestjs/common';
import type { Repository } from 'typeorm';
import { MediaRejectedError } from '../media/media-rejected.error';
import type { MediaService } from '../media/media.service';
import type { StorageService } from '../storage/storage.service';
import {
  Video,
  VideoErrorReason,
  VideoStatus,
} from '../videos/entities/video.entity';
import type { VideoStatusService } from '../videos/video-status.service';
import { VideoProcessingService } from './video-processing.service';

const VIDEO_ID = 'video-id';

describe('VideoProcessingService', () => {
  const videoRepository = { findOneBy: jest.fn() };
  const statusService = { markProcessing: jest.fn(), markReady: jest.fn() };
  const storageService = {
    presignInternalRead: jest.fn(),
    putObject: jest.fn(),
  };
  const mediaService = { probe: jest.fn(), captureThumbnail: jest.fn() };
  let service: VideoProcessingService;

  beforeEach(() => {
    jest.resetAllMocks();
    jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    jest.spyOn(Logger.prototype, 'log').mockImplementation();
    service = new VideoProcessingService(
      videoRepository as unknown as Repository<Video>,
      statusService as unknown as VideoStatusService,
      storageService as unknown as StorageService,
      mediaService as unknown as MediaService,
    );
    videoRepository.findOneBy.mockResolvedValue({
      id: VIDEO_ID,
      status: VideoStatus.PROCESSING,
    });
    mediaService.probe.mockResolvedValue({ durationSeconds: 10 });
  });

  afterAll(() => jest.restoreAllMocks());

  it.each([
    ['does not exist', null],
    ['is ready', { status: VideoStatus.READY }],
    ['is in error', { status: VideoStatus.ERROR }],
  ])('should do nothing when the video %s', async (_case, video) => {
    videoRepository.findOneBy.mockResolvedValue(video);

    await service.process(VIDEO_ID);

    expect(statusService.markProcessing).not.toHaveBeenCalled();
    expect(mediaService.probe).not.toHaveBeenCalled();
    expect(statusService.markReady).not.toHaveBeenCalled();
  });

  it('should let a rejected file through as a permanent failure', async () => {
    const rejection = new MediaRejectedError(
      VideoErrorReason.UNSUPPORTED_FORMAT,
      'hevc',
    );
    mediaService.probe.mockRejectedValue(rejection);

    await expect(service.process(VIDEO_ID)).rejects.toBe(rejection);

    expect(storageService.putObject).not.toHaveBeenCalled();
    expect(statusService.markReady).not.toHaveBeenCalled();
  });

  it.each([
    ['reading the metadata', mediaService.probe],
    ['capturing the thumbnail', mediaService.captureThumbnail],
    ['storing the thumbnail', storageService.putObject],
  ])(
    'should let a failure %s through as temporary',
    async (_case, operation) => {
      const failure = new Error('storage is down');
      operation.mockRejectedValue(failure);

      await expect(service.process(VIDEO_ID)).rejects.toBe(failure);

      expect(statusService.markReady).not.toHaveBeenCalled();
    },
  );
});
