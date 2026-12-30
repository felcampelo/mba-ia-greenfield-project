import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import type { QueryDeepPartialEntity } from 'typeorm/query-builder/QueryPartialEntity.js';
import { Video, VideoStatus, VideoErrorReason } from './entities/video.entity';

export type ProcessingResult = Pick<
  Video,
  | 'thumbnail_key'
  | 'duration_seconds'
  | 'width'
  | 'height'
  | 'video_codec'
  | 'audio_codec'
  | 'container'
>;

/**
 * Owns the status transitions, shared by the API and the worker. Each one is a
 * single UPDATE conditioned on the current status, so a repeated request or a
 * job delivered twice never moves a video backwards. They return whether the
 * transition happened.
 */
@Injectable()
export class VideoStatusService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
  ) {}

  markProcessing(id: string): Promise<boolean> {
    return this.transition(id, [VideoStatus.DRAFT], {
      status: VideoStatus.PROCESSING,
      upload_id: null,
    });
  }

  markReady(id: string, result: ProcessingResult): Promise<boolean> {
    return this.transition(id, [VideoStatus.PROCESSING], {
      ...result,
      status: VideoStatus.READY,
    });
  }

  markError(id: string, reason: VideoErrorReason): Promise<boolean> {
    return this.transition(id, [VideoStatus.DRAFT, VideoStatus.PROCESSING], {
      status: VideoStatus.ERROR,
      error_reason: reason,
      upload_id: null,
    });
  }

  private async transition(
    id: string,
    from: VideoStatus[],
    changes: QueryDeepPartialEntity<Video>,
  ): Promise<boolean> {
    const { affected } = await this.videoRepository.update(
      { id, status: In(from) },
      changes,
    );
    return affected === 1;
  }
}
