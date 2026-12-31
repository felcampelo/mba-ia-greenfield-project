import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import {
  VideoNotFoundException,
  VideoNotReadyException,
} from '../common/exceptions/domain.exception';
import { StorageService } from '../storage/storage.service';
import type { ListVideosDto } from './dto/list-videos.dto';
import type { VideoListResponseDto } from './dto/video-list-response.dto';
import type { VideoResponseDto } from './dto/video-response.dto';
import type { VideoUrlResponseDto } from './dto/video-url-response.dto';
import { Video, VideoStatus } from './entities/video.entity';
import { isPublicId } from './public-id.util';

const READ_URL_TTL_SECONDS = 6 * 60 * 60;
const DEFAULT_PAGE_SIZE = 20;

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
    private readonly storageService: StorageService,
  ) {}

  /**
   * Finds a video of the user's own channel. A video of someone else fails
   * exactly like one that does not exist, so its existence is not revealed.
   */
  async findOwned(publicId: string, userId: string): Promise<Video> {
    const video = isPublicId(publicId)
      ? await this.videoRepository.findOneBy({
          public_id: publicId,
          channel: { user_id: userId },
        })
      : null;
    if (!video) throw new VideoNotFoundException();
    return video;
  }

  async getDetails(
    publicId: string,
    userId: string,
  ): Promise<VideoResponseDto> {
    return this.describe(await this.findOwned(publicId, userId));
  }

  /** Videos of the user's own channel in any status, newest first. */
  async list(
    userId: string,
    { page = 1, limit = DEFAULT_PAGE_SIZE }: ListVideosDto,
  ): Promise<VideoListResponseDto> {
    const [videos, total] = await this.videoRepository.findAndCount({
      where: { channel: { user_id: userId } },
      // The id settles ties, so no video repeats or goes missing across pages.
      order: { created_at: 'DESC', id: 'DESC' },
      skip: (page - 1) * limit,
      take: limit,
    });
    const items = await Promise.all(
      videos.map((video) => this.describe(video)),
    );
    return { items, total, page, limit };
  }

  private async describe(video: Video): Promise<VideoResponseDto> {
    return {
      public_id: video.public_id,
      title: video.title,
      status: video.status,
      error_reason: video.error_reason,
      original_filename: video.original_filename,
      content_type: video.content_type,
      size_bytes: video.size_bytes,
      duration_seconds: video.duration_seconds,
      width: video.width,
      height: video.height,
      video_codec: video.video_codec,
      audio_codec: video.audio_codec,
      container: video.container,
      thumbnail_url: await this.signThumbnail(video),
      created_at: video.created_at.toISOString(),
    };
  }

  /** The storage serves the file and answers `Range` requests by itself. */
  async getStreamUrl(
    publicId: string,
    userId: string,
  ): Promise<VideoUrlResponseDto> {
    return this.signOriginal(await this.findReady(publicId, userId));
  }

  /** Makes the browser save the file, with the name it was uploaded with. */
  async getDownloadUrl(
    publicId: string,
    userId: string,
  ): Promise<VideoUrlResponseDto> {
    const video = await this.findReady(publicId, userId);
    return this.signOriginal(video, { downloadAs: video.original_filename });
  }

  private async findReady(publicId: string, userId: string): Promise<Video> {
    const video = await this.findOwned(publicId, userId);
    if (video.status !== VideoStatus.READY) throw new VideoNotReadyException();
    return video;
  }

  private async signOriginal(
    video: Video,
    options: { downloadAs?: string } = {},
  ): Promise<VideoUrlResponseDto> {
    const expiresAt = new Date(Date.now() + READ_URL_TTL_SECONDS * 1000);
    const url = await this.storageService.presignRead(
      { bucket: 'videos', key: video.storage_key },
      { expiresInSeconds: READ_URL_TTL_SECONDS, ...options },
    );
    return { url, expires_at: expiresAt.toISOString() };
  }

  private async signThumbnail({
    thumbnail_key,
  }: Video): Promise<string | null> {
    if (thumbnail_key === null) return null;
    return this.storageService.presignRead(
      { bucket: 'thumbnails', key: thumbnail_key },
      { expiresInSeconds: READ_URL_TTL_SECONDS },
    );
  }
}
