import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Video } from './entities/video.entity';
import { VideoStatusService } from './video-status.service';

/** Separate from VideosModule so the worker does not load the HTTP side. */
@Module({
  imports: [TypeOrmModule.forFeature([Video])],
  providers: [VideoStatusService],
  exports: [VideoStatusService],
})
export class VideoStatusModule {}
