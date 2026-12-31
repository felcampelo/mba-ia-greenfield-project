import type { Repository } from 'typeorm';
import { VideoNotReadyException } from '../common/exceptions/domain.exception';
import type { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from './entities/video.entity';
import { VideosService } from './videos.service';

const PUBLIC_ID = 'AAAAAAAAAAA';
const SIX_HOURS = 21_600;

describe('VideosService', () => {
  const repository = { findOneBy: jest.fn() };
  const storage = { presignRead: jest.fn() };
  let service: VideosService;

  beforeEach(() => {
    jest.resetAllMocks();
    storage.presignRead.mockResolvedValue('https://signed');
    service = new VideosService(
      repository as unknown as Repository<Video>,
      storage as unknown as StorageService,
    );
  });

  const ownVideo = (overrides: Partial<Video> = {}): void => {
    repository.findOneBy.mockResolvedValue({
      id: 'internal-id',
      public_id: PUBLIC_ID,
      channel_id: 'internal-channel-id',
      status: VideoStatus.READY,
      upload_id: 'internal-upload-id',
      storage_key: 'internal-id/original.mp4',
      thumbnail_key: 'internal-id/default.jpg',
      created_at: new Date('2026-12-30T12:00:00Z'),
      ...overrides,
    });
  };

  describe('getDetails', () => {
    it('should sign the thumbnail for 6 hours', async () => {
      ownVideo();

      const details = await service.getDetails(PUBLIC_ID, 'user-id');

      expect(details.thumbnail_url).toBe('https://signed');
      expect(storage.presignRead).toHaveBeenCalledWith(
        { bucket: 'thumbnails', key: 'internal-id/default.jpg' },
        { expiresInSeconds: SIX_HOURS },
      );
    });

    it('should return a null URL while there is no thumbnail', async () => {
      ownVideo({ thumbnail_key: null });

      const details = await service.getDetails(PUBLIC_ID, 'user-id');

      expect(details.thumbnail_url).toBeNull();
      expect(storage.presignRead).not.toHaveBeenCalled();
    });

    it('should not expose internal fields', async () => {
      ownVideo();

      const details = await service.getDetails(PUBLIC_ID, 'user-id');

      expect(JSON.stringify(details)).not.toContain('internal');
    });
  });

  describe('getStreamUrl', () => {
    it('should sign the original for 6 hours and tell when it expires', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
      ownVideo();

      const result = await service.getStreamUrl(PUBLIC_ID, 'user-id');

      jest.useRealTimers();
      expect(result).toEqual({
        url: 'https://signed',
        expires_at: '2026-12-30T18:00:00.000Z',
      });
      expect(storage.presignRead).toHaveBeenCalledWith(
        { bucket: 'videos', key: 'internal-id/original.mp4' },
        { expiresInSeconds: SIX_HOURS },
      );
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.ERROR])(
      'should refuse a video in %s',
      async (status) => {
        ownVideo({ status });

        await expect(
          service.getStreamUrl(PUBLIC_ID, 'user-id'),
        ).rejects.toBeInstanceOf(VideoNotReadyException);

        expect(storage.presignRead).not.toHaveBeenCalled();
      },
    );
  });

  describe('getDownloadUrl', () => {
    it('should sign the original for 6 hours with its filename', async () => {
      jest.useFakeTimers({ now: new Date('2026-12-30T12:00:00Z') });
      ownVideo({ original_filename: 'Minha viagem.mp4' });

      const result = await service.getDownloadUrl(PUBLIC_ID, 'user-id');

      jest.useRealTimers();
      expect(result).toEqual({
        url: 'https://signed',
        expires_at: '2026-12-30T18:00:00.000Z',
      });
      expect(storage.presignRead).toHaveBeenCalledWith(
        { bucket: 'videos', key: 'internal-id/original.mp4' },
        { expiresInSeconds: SIX_HOURS, downloadAs: 'Minha viagem.mp4' },
      );
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.ERROR])(
      'should refuse a video in %s',
      async (status) => {
        ownVideo({ status });

        await expect(
          service.getDownloadUrl(PUBLIC_ID, 'user-id'),
        ).rejects.toBeInstanceOf(VideoNotReadyException);

        expect(storage.presignRead).not.toHaveBeenCalled();
      },
    );
  });
});
