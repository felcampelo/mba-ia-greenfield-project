import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { MediaService } from '../media/media.service';
import { StorageService } from '../storage/storage.service';
import { Video, VideoStatus } from '../videos/entities/video.entity';
import { VideoStatusService } from '../videos/video-status.service';
import type { VideoContentType } from '../videos/video-upload.constants';

/** Longer than every FFmpeg time limit added up. */
const VIDEO_URL_TTL_SECONDS = 15 * 60;

@Injectable()
export class VideoProcessingService {
  private readonly logger = new Logger(VideoProcessingService.name);

  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly videoStatusService: VideoStatusService,
    private readonly storageService: StorageService,
    private readonly mediaService: MediaService,
  ) {}

  /**
   * Safe to repeat, since a job can be delivered twice. Throws
   * MediaRejectedError when the file can never be processed; any other error
   * may be temporary.
   */
  async process(videoId: string): Promise<void> {
    const video = await this.videoRepository.findOneBy({ id: videoId });
    if (!video || isFinished(video)) {
      this.logger.warn(`Nothing to process for video ${videoId}`);
      return;
    }

    // The job is enqueued before the API saves the new status, so it can start
    // with the video still in draft.
    await this.videoStatusService.markProcessing(videoId);

    const url = await this.storageService.presignInternalRead(
      { bucket: 'videos', key: video.storage_key },
      VIDEO_URL_TTL_SECONDS,
    );
    const metadata = await this.mediaService.probe(
      url,
      video.content_type as VideoContentType,
    );
    const thumbnail = await this.mediaService.captureThumbnail(
      url,
      metadata.durationSeconds,
    );
    const thumbnailKey = `${videoId}/default.jpg`;
    await this.storageService.putObject(
      { bucket: 'thumbnails', key: thumbnailKey },
      thumbnail,
      'image/jpeg',
    );

    await this.videoStatusService.markReady(videoId, {
      thumbnail_key: thumbnailKey,
      duration_seconds: metadata.durationSeconds,
      width: metadata.width,
      height: metadata.height,
      video_codec: metadata.videoCodec,
      audio_codec: metadata.audioCodec,
      container: metadata.container,
    });
    this.logger.log(`Video ${videoId} is ready`);
  }
}

function isFinished({ status }: Video): boolean {
  return status === VideoStatus.READY || status === VideoStatus.ERROR;
}
