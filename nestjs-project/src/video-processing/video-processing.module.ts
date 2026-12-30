import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MediaModule } from '../media/media.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { Video } from '../videos/entities/video.entity';
import { VideoStatusModule } from '../videos/video-status.module';
import { VideoProcessingService } from './video-processing.service';
import { VideoProcessor } from './video.processor';

/** Loading this module starts consuming the queue: only the worker does it. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    QueueModule,
    StorageModule,
    MediaModule,
    VideoStatusModule,
  ],
  providers: [VideoProcessingService, VideoProcessor],
})
export class VideoProcessingModule {}
