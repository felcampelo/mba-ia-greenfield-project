import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { VideoNotFoundException } from '../common/exceptions/domain.exception';
import { Video } from './entities/video.entity';
import { isPublicId } from './public-id.util';

@Injectable()
export class VideosService {
  constructor(
    @InjectRepository(Video)
    private readonly videoRepository: Repository<Video>,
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
}
