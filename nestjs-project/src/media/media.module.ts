import { Module } from '@nestjs/common';
import { MediaCommandRunner } from './media-command.runner';
import { MediaService } from './media.service';

@Module({
  providers: [MediaCommandRunner, MediaService],
  exports: [MediaService],
})
export class MediaModule {}
