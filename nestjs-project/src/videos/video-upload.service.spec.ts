import { Test } from '@nestjs/testing';
import { getRepositoryToken } from '@nestjs/typeorm';
import { QueryFailedError } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import {
  InvalidPartNumberException,
  ProcessingQueueUnavailableException,
  UploadExpiredException,
  UploadIncompleteException,
  UploadNotInProgressException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoErrorReason, VideoStatus } from './entities/video.entity';
import { VideoStatusService } from './video-status.service';
import { VideoUploadService } from './video-upload.service';
import { VideosService } from './videos.service';

const PART_SIZE = 67_108_864;
const USER_ID = 'user-id';

function uniqueViolation(column: string): QueryFailedError {
  return Object.assign(new QueryFailedError('INSERT', [], new Error()), {
    code: '23505',
    detail: `Key (${column})=(x) already exists.`,
  });
}

describe('VideoUploadService', () => {
  const repository = { create: jest.fn(), insert: jest.fn() };
  const channels = { findByUserId: jest.fn() };
  const videos = { findOwned: jest.fn() };
  const storage = {
    createMultipartUpload: jest.fn(),
    listUploadedParts: jest.fn(),
    getObjectSize: jest.fn(),
    presignUploadPart: jest.fn(),
    completeMultipartUpload: jest.fn(),
    abortMultipartUpload: jest.fn(),
    deleteObject: jest.fn(),
  };
  const statuses = { markProcessing: jest.fn(), markError: jest.fn() };
  const producer = { enqueue: jest.fn() };
  let service: VideoUploadService;

  beforeEach(async () => {
    jest.resetAllMocks();
    repository.create.mockImplementation((data: Partial<Video>) => ({
      ...data,
    }));
    channels.findByUserId.mockResolvedValue({ id: 'channel-id' });
    storage.createMultipartUpload.mockResolvedValue('upload-id');

    const module = await Test.createTestingModule({
      providers: [
        VideoUploadService,
        { provide: getRepositoryToken(Video), useValue: repository },
        { provide: VideosService, useValue: videos },
        { provide: ChannelsService, useValue: channels },
        { provide: StorageService, useValue: storage },
        { provide: VideoStatusService, useValue: statuses },
        { provide: VideoProcessingProducer, useValue: producer },
      ],
    }).compile();
    service = module.get(VideoUploadService);
  });

  const PUBLIC_ID = 'AAAAAAAAAAA';

  /** Makes the user own a three-part draft. */
  const draft = (overrides: Partial<Video> = {}): void => {
    videos.findOwned.mockResolvedValue({
      id: 'video-id',
      public_id: PUBLIC_ID,
      status: VideoStatus.DRAFT,
      storage_key: 'id/original.mp4',
      upload_id: 'upload-id',
      size_bytes: 3 * PART_SIZE,
      ...overrides,
    });
  };

  const dto = (overrides: Partial<CreateVideoDto> = {}): CreateVideoDto => ({
    filename: 'Minha viagem.mp4',
    content_type: 'video/mp4',
    size_bytes: 1024,
    ...overrides,
  });

  describe('start', () => {
    it.each([
      ['Minha viagem.mp4', 'Minha viagem'],
      ['aula.parte.1.webm', 'aula.parte.1'],
      ['sem extensao', 'sem extensao'],
      ['.mp4', '.mp4'],
    ])('should derive the title of "%s" as "%s"', async (filename, title) => {
      const result = await service.start(USER_ID, dto({ filename }));

      expect(result.title).toBe(title);
    });

    it.each([
      [1, 1],
      [PART_SIZE, 1],
      [PART_SIZE + 1, 2],
      [10 * 1024 ** 3, 160],
    ])('should split %i bytes into %i part(s)', async (size, count) => {
      const result = await service.start(USER_ID, dto({ size_bytes: size }));

      expect(result.upload).toEqual({
        part_size_bytes: PART_SIZE,
        part_count: count,
      });
    });

    it('should store the file under the internal id, never the filename', async () => {
      await service.start(USER_ID, dto({ content_type: 'video/webm' }));

      const saved = (repository.insert.mock.calls as [Video][])[0][0];
      expect(saved.storage_key).toBe(`${saved.id}/original.webm`);
      expect(storage.createMultipartUpload).toHaveBeenCalledWith(
        { bucket: 'videos', key: saved.storage_key },
        'video/webm',
      );
    });

    it('should generate another public_id when it collides', async () => {
      const attempted: string[] = [];
      repository.insert.mockImplementation((video: Video) => {
        attempted.push(video.public_id);
        return attempted.length === 1
          ? Promise.reject(uniqueViolation('public_id'))
          : Promise.resolve();
      });

      const result = await service.start(USER_ID, dto());

      expect(attempted).toHaveLength(2);
      expect(result.public_id).toBe(attempted[1]);
      expect(attempted[1]).not.toBe(attempted[0]);
      expect(result.status).toBe(VideoStatus.DRAFT);
    });

    it('should give up after repeated collisions', async () => {
      const error = uniqueViolation('public_id');
      repository.insert.mockRejectedValue(error);

      await expect(service.start(USER_ID, dto())).rejects.toBe(error);
      expect(repository.insert).toHaveBeenCalledTimes(5);
    });

    it('should not retry other database errors', async () => {
      const error = new Error('connection lost');
      repository.insert.mockRejectedValue(error);

      await expect(service.start(USER_ID, dto())).rejects.toBe(error);
      expect(repository.insert).toHaveBeenCalledTimes(1);
    });
  });

  describe('getProgress', () => {
    it('should list the parts that are missing', async () => {
      draft();
      storage.listUploadedParts.mockResolvedValue([
        { partNumber: 1 },
        { partNumber: 3 },
      ]);

      await expect(service.getProgress(PUBLIC_ID, USER_ID)).resolves.toEqual({
        part_size_bytes: PART_SIZE,
        part_count: 3,
        uploaded_parts: [1, 3],
        missing_parts: [2],
      });
      expect(videos.findOwned).toHaveBeenCalledWith(PUBLIC_ID, USER_ID);
    });

    it('should count every part as uploaded when the file is already assembled', async () => {
      draft();
      storage.listUploadedParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(3 * PART_SIZE);

      await expect(
        service.getProgress(PUBLIC_ID, USER_ID),
      ).resolves.toMatchObject({
        uploaded_parts: [1, 2, 3],
        missing_parts: [],
      });
    });

    it('should report an expired upload when the storage has nothing', async () => {
      draft();
      storage.listUploadedParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(null);

      await expect(
        service.getProgress(PUBLIC_ID, USER_ID),
      ).rejects.toBeInstanceOf(UploadExpiredException);
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY, VideoStatus.ERROR])(
      'should refuse a video in %s without asking the storage',
      async (status) => {
        draft({ status });

        await expect(
          service.getProgress(PUBLIC_ID, USER_ID),
        ).rejects.toBeInstanceOf(UploadNotInProgressException);
        expect(storage.listUploadedParts).not.toHaveBeenCalled();
      },
    );
  });

  describe('signParts', () => {
    beforeEach(() => {
      storage.presignUploadPart.mockImplementation(
        (_upload: unknown, part: number) => Promise.resolve(`url-${part}`),
      );
    });

    it('should sign each requested part for one hour', async () => {
      jest.useFakeTimers({ now: new Date('2026-01-01T00:00:00Z') });
      draft();
      storage.listUploadedParts.mockResolvedValue([]);

      const result = await service.signParts(PUBLIC_ID, USER_ID, [1, 3]);

      expect(result).toEqual({
        parts: [
          { part_number: 1, url: 'url-1' },
          { part_number: 3, url: 'url-3' },
        ],
        expires_at: '2026-01-01T01:00:00.000Z',
      });
      expect(storage.presignUploadPart).toHaveBeenCalledWith(
        { bucket: 'videos', key: 'id/original.mp4', uploadId: 'upload-id' },
        1,
        3600,
      );
      jest.useRealTimers();
    });

    it('should refuse a part beyond the last one', async () => {
      draft();

      await expect(
        service.signParts(PUBLIC_ID, USER_ID, [1, 4]),
      ).rejects.toBeInstanceOf(InvalidPartNumberException);
      expect(storage.presignUploadPart).not.toHaveBeenCalled();
    });

    it('should refuse a video that is no longer a draft', async () => {
      draft({ status: VideoStatus.PROCESSING });

      await expect(
        service.signParts(PUBLIC_ID, USER_ID, [1]),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
    });

    it('should not sign parts for a discarded upload', async () => {
      draft();
      storage.listUploadedParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(null);

      await expect(
        service.signParts(PUBLIC_ID, USER_ID, [1]),
      ).rejects.toBeInstanceOf(UploadExpiredException);
    });

    it('should not sign parts for a file already assembled', async () => {
      draft();
      storage.listUploadedParts.mockResolvedValue(null);
      storage.getObjectSize.mockResolvedValue(1);

      await expect(
        service.signParts(PUBLIC_ID, USER_ID, [1]),
      ).rejects.toBeInstanceOf(UploadNotInProgressException);
    });
  });

  describe('complete', () => {
    const part = (partNumber: number, size = PART_SIZE) => ({
      partNumber,
      etag: `etag-${partNumber}`,
      size,
    });
    const allParts = [part(1), part(2), part(3)];

    beforeEach(() => {
      draft();
      storage.listUploadedParts.mockResolvedValue(allParts);
      storage.completeMultipartUpload.mockResolvedValue(true);
      storage.getObjectSize.mockResolvedValue(3 * PART_SIZE);
    });

    it('should only leave draft after the queue accepts the job', async () => {
      const order: string[] = [];
      producer.enqueue.mockImplementation(() => order.push('enqueue'));
      statuses.markProcessing.mockImplementation(() => order.push('status'));

      await service.complete(PUBLIC_ID, USER_ID);

      expect(order).toEqual(['enqueue', 'status']);
      expect(producer.enqueue).toHaveBeenCalledWith('video-id');
    });

    it('should stay in draft when the queue refuses the job', async () => {
      producer.enqueue.mockRejectedValue(
        new ProcessingQueueUnavailableException(),
      );

      await expect(service.complete(PUBLIC_ID, USER_ID)).rejects.toBeInstanceOf(
        ProcessingQueueUnavailableException,
      );
      expect(statuses.markProcessing).not.toHaveBeenCalled();
      expect(statuses.markError).not.toHaveBeenCalled();
    });

    it('should not assemble a file already assembled', async () => {
      storage.listUploadedParts.mockResolvedValue(null);

      await service.complete(PUBLIC_ID, USER_ID);

      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
      expect(producer.enqueue).toHaveBeenCalled();
    });

    it('should refuse when parts are missing', async () => {
      storage.listUploadedParts.mockResolvedValue([part(1), part(3)]);

      await expect(service.complete(PUBLIC_ID, USER_ID)).rejects.toBeInstanceOf(
        UploadIncompleteException,
      );
      expect(storage.completeMultipartUpload).not.toHaveBeenCalled();
    });

    it('should reject unevenly sized parts even when the total matches', async () => {
      storage.listUploadedParts.mockResolvedValue([
        part(1, 1),
        part(2, 2 * PART_SIZE - 1),
        part(3),
      ]);

      await expect(service.complete(PUBLIC_ID, USER_ID)).rejects.toBeInstanceOf(
        UploadSizeMismatchException,
      );
      expect(storage.abortMultipartUpload).toHaveBeenCalled();
      expect(statuses.markError).toHaveBeenCalledWith(
        'video-id',
        VideoErrorReason.UPLOAD_SIZE_MISMATCH,
      );
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it('should delete an assembled file with another size', async () => {
      storage.getObjectSize.mockResolvedValue(3 * PART_SIZE + 1);

      await expect(service.complete(PUBLIC_ID, USER_ID)).rejects.toBeInstanceOf(
        UploadSizeMismatchException,
      );
      expect(storage.deleteObject).toHaveBeenCalled();
      expect(producer.enqueue).not.toHaveBeenCalled();
    });

    it.each([VideoStatus.PROCESSING, VideoStatus.READY])(
      'should answer a repeated call for a video in %s without side effects',
      async (status) => {
        draft({ status });

        await expect(service.complete(PUBLIC_ID, USER_ID)).resolves.toEqual({
          public_id: PUBLIC_ID,
          status,
        });
        expect(storage.listUploadedParts).not.toHaveBeenCalled();
        expect(producer.enqueue).not.toHaveBeenCalled();
      },
    );

    it('should refuse a video in error', async () => {
      draft({ status: VideoStatus.ERROR });

      await expect(service.complete(PUBLIC_ID, USER_ID)).rejects.toBeInstanceOf(
        UploadNotInProgressException,
      );
    });
  });
});
