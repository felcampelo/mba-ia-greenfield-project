import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Channel } from './channels/entities/channel.entity';
import databaseConfig from './config/database.config';
import { envValidationSchema } from './config/env.validation';
import queueConfig from './config/queue.config';
import storageConfig from './config/storage.config';
import { buildTypeOrmOptions } from './database/typeorm-options';
import { User } from './users/entities/user.entity';
import { VideoProcessingModule } from './video-processing/video-processing.module';

/** Root of the background process: consumes the queue, with no HTTP server. */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      load: [databaseConfig, queueConfig, storageConfig],
      validationSchema: envValidationSchema,
      validationOptions: { allowUnknown: true, abortEarly: false },
    }),
    TypeOrmModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: buildTypeOrmOptions,
    }),
    // Not used here, but TypeORM needs every entity that Video relates to.
    TypeOrmModule.forFeature([User, Channel]),
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
