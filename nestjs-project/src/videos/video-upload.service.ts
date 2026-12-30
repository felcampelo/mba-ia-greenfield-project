import { randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { ChannelsService } from '../channels/channels.service';
import { isPgUniqueViolationOnColumn } from '../common/database/pg-errors.util';
import {
  InvalidPartNumberException,
  UploadExpiredException,
  UploadIncompleteException,
  UploadNotInProgressException,
  UploadSizeMismatchException,
} from '../common/exceptions/domain.exception';
import { VideoProcessingProducer } from '../queue/video-processing.producer';
import { StorageService } from '../storage/storage.service';
import type { MultipartUpload, UploadedPart } from '../storage/storage.types';
import type { CreateVideoDto } from './dto/create-video.dto';
import { Video, VideoErrorReason, VideoStatus } from './entities/video.entity';
import { generatePublicId } from './public-id.util';
import { VideoStatusService } from './video-status.service';
import {
  PART_URL_TTL_SECONDS,
  UPLOAD_PART_SIZE_BYTES,
  VIDEO_EXTENSIONS,
} from './video-upload.constants';
import { VideosService } from './videos.service';

const PUBLIC_ID_COLUMN = 'public_id';
const MAX_PUBLIC_ID_ATTEMPTS = 5;

export interface StartedUpload {
  public_id: string;
  title: string;
  status: VideoStatus;
  upload: { part_size_bytes: number; part_count: number };
}

export interface UploadProgress {
  part_size_bytes: number;
  part_count: number;
  uploaded_parts: number[];
  missing_parts: number[];
}

export interface SignedParts {
  parts: { part_number: number; url: string }[];
  expires_at: string;
}

export interface CompletedUpload {
  public_id: string;
  status: VideoStatus;
}

/** The storage already joined the parts; only the processing is missing. */
const ASSEMBLED = Symbol('ASSEMBLED');

@Injectable()
export class VideoUploadService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly videosService: VideosService,
    private readonly channelsService: ChannelsService,
    private readonly storageService: StorageService,
    private readonly videoStatusService: VideoStatusService,
    private readonly videoProcessingProducer: VideoProcessingProducer,
  ) {}

  async start(userId: string, dto: CreateVideoDto): Promise<StartedUpload> {
    const channel = await this.channelsService.findByUserId(userId);
    const id = randomUUID();
    const storageKey = `${id}/original.${VIDEO_EXTENSIONS[dto.content_type]}`;
    const uploadId = await this.storageService.createMultipartUpload(
      { bucket: 'videos', key: storageKey },
      dto.content_type,
    );

    const video = this.videoRepository.create({
      id,
      channel_id: channel.id,
      title: titleFromFilename(dto.filename),
      status: VideoStatus.DRAFT,
      original_filename: dto.filename,
      content_type: dto.content_type,
      size_bytes: dto.size_bytes,
      upload_id: uploadId,
      storage_key: storageKey,
    });
    await this.insertWithPublicId(video);

    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      upload: {
        part_size_bytes: UPLOAD_PART_SIZE_BYTES,
        part_count: countParts(video),
      },
    };
  }

  async getProgress(publicId: string, userId: string): Promise<UploadProgress> {
    const video = await this.findUploading(publicId, userId);
    const expected = partNumbersOf(video);
    const received = await this.readUpload(video);
    const uploaded =
      received === ASSEMBLED
        ? expected
        : received.map(({ partNumber }) => partNumber);

    return {
      part_size_bytes: UPLOAD_PART_SIZE_BYTES,
      part_count: expected.length,
      uploaded_parts: uploaded,
      missing_parts: expected.filter((part) => !uploaded.includes(part)),
    };
  }

  async signParts(
    publicId: string,
    userId: string,
    partNumbers: number[],
  ): Promise<SignedParts> {
    const video = await this.findUploading(publicId, userId);
    const partCount = countParts(video);
    if (partNumbers.some((part) => part > partCount)) {
      throw new InvalidPartNumberException(partCount);
    }
    if ((await this.readUpload(video)) === ASSEMBLED) {
      throw new UploadNotInProgressException();
    }

    const expiresAt = new Date(Date.now() + PART_URL_TTL_SECONDS * 1000);
    const parts = await Promise.all(
      partNumbers.map(async (part) => ({
        part_number: part,
        url: await this.storageService.presignUploadPart(
          multipartOf(video),
          part,
          PART_URL_TTL_SECONDS,
        ),
      })),
    );
    return { parts, expires_at: expiresAt.toISOString() };
  }

  /**
   * Safe to repeat at any point: each step first checks what is already done.
   * The job is enqueued before the video leaves `draft`, so a queue failure
   * leaves the upload ready for another call instead of a stuck video.
   */
  async complete(publicId: string, userId: string): Promise<CompletedUpload> {
    const video = await this.videosService.findOwned(publicId, userId);
    if (video.status === VideoStatus.ERROR) {
      throw new UploadNotInProgressException();
    }

    if (video.status === VideoStatus.DRAFT) {
      await this.assemble(video);
      await this.videoProcessingProducer.enqueue(video.id);
      await this.videoStatusService.markProcessing(video.id);
    }

    // Read again: the worker may have already moved the video forward.
    const { status } = await this.videosService.findOwned(publicId, userId);
    return { public_id: publicId, status };
  }

  /** Leaves the complete file in the storage, with its size confirmed. */
  private async assemble(video: Video): Promise<void> {
    const upload = multipartOf(video);
    const received = await this.readUpload(video);

    if (received !== ASSEMBLED) {
      const missing = partNumbersOf(video).filter(
        (part) => !received.some(({ partNumber }) => partNumber === part),
      );
      if (missing.length > 0) {
        throw new UploadIncompleteException(missing.length);
      }
      if (received.some((part) => part.size !== expectedSize(video, part))) {
        await this.storageService.abortMultipartUpload(upload);
        return this.rejectBySize(video);
      }
      // When it was already completed by a concurrent call, the size check
      // below still applies to the file that call assembled.
      await this.storageService.completeMultipartUpload(upload, received);
    }

    const size = await this.storageService.getObjectSize(upload);
    if (size === null) throw new UploadExpiredException();
    if (size !== video.size_bytes) {
      await this.storageService.deleteObject(upload);
      return this.rejectBySize(video);
    }
  }

  private async rejectBySize(video: Video): Promise<never> {
    await this.videoStatusService.markError(
      video.id,
      VideoErrorReason.UPLOAD_SIZE_MISMATCH,
    );
    throw new UploadSizeMismatchException();
  }

  private async findUploading(
    publicId: string,
    userId: string,
  ): Promise<Video> {
    const video = await this.videosService.findOwned(publicId, userId);
    if (video.status !== VideoStatus.DRAFT) {
      throw new UploadNotInProgressException();
    }
    return video;
  }

  /** What the storage knows about the upload. Throws when it has nothing. */
  private async readUpload(
    video: Video,
  ): Promise<UploadedPart[] | typeof ASSEMBLED> {
    const upload = multipartOf(video);
    const parts = await this.storageService.listUploadedParts(upload);
    if (parts) return parts;

    if ((await this.storageService.getObjectSize(upload)) === null) {
      throw new UploadExpiredException();
    }
    return ASSEMBLED;
  }

  private async insertWithPublicId(video: Video): Promise<void> {
    for (let attempt = 1; ; attempt++) {
      video.public_id = generatePublicId();
      try {
        await this.videoRepository.insert(video);
        return;
      } catch (error) {
        const canRetry =
          attempt < MAX_PUBLIC_ID_ATTEMPTS &&
          isPgUniqueViolationOnColumn(error, PUBLIC_ID_COLUMN);
        if (!canRetry) throw error;
      }
    }
  }
}

function multipartOf(video: Video): MultipartUpload {
  return {
    bucket: 'videos',
    key: video.storage_key,
    uploadId: video.upload_id!,
  };
}

function countParts(video: Video): number {
  return Math.ceil(video.size_bytes / UPLOAD_PART_SIZE_BYTES);
}

function expectedSize(video: Video, { partNumber }: UploadedPart): number {
  const sentBefore = (partNumber - 1) * UPLOAD_PART_SIZE_BYTES;
  return Math.min(UPLOAD_PART_SIZE_BYTES, video.size_bytes - sentBefore);
}

function partNumbersOf(video: Video): number[] {
  return Array.from({ length: countParts(video) }, (_, index) => index + 1);
}

/** Drops the extension, unless nothing would be left. */
function titleFromFilename(filename: string): string {
  return filename.replace(/\.[^.]*$/, '') || filename;
}
