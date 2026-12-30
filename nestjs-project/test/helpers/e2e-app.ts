import type { S3Client } from '@aws-sdk/client-s3';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { AppModule } from '../../src/app.module';
import { DomainExceptionFilter } from '../../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../../src/common/filters/validation-exception.filter';
import { VIDEO_PROCESSING_QUEUE } from '../../src/queue/video-processing.contract';
import { INTERNAL_S3_CLIENT } from '../../src/storage/storage.constants';
import { cleanAllTables } from '../../src/test/create-test-data-source';
import { cleanTestBuckets } from '../../src/test/test-buckets';
import { cleanTestQueue } from '../../src/test/test-queue';
import { User } from '../../src/users/entities/user.entity';
import { UsersService } from '../../src/users/users.service';

export interface E2eUser {
  user: User;
  /** Ready to use as the value of the Authorization header. */
  authorization: string;
}

/** Boots the real application with the global configuration of `main.ts`. */
export async function createE2eApp(): Promise<INestApplication<App>> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();

  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  return app.init();
}

/** Clears the test database, buckets and queue. */
export async function cleanE2eState(app: INestApplication): Promise<void> {
  await cleanAllTables(app.get(DataSource));
  await cleanTestBuckets(
    app.get<S3Client>(INTERNAL_S3_CLIENT, { strict: false }),
  );
  await cleanTestQueue(
    app.get<Queue>(getQueueToken(VIDEO_PROCESSING_QUEUE), { strict: false }),
  );
}

/** Creates a confirmed user, with its channel, and an access token for it. */
export async function createConfirmedUser(
  app: INestApplication,
  email: string,
): Promise<E2eUser> {
  const users = app.get(UsersService, { strict: false });
  const user = await users.createUserWithChannel(email, 'not-a-real-hash');
  user.is_confirmed = true;
  await app.get(DataSource).getRepository(User).save(user);

  const token = await app
    .get(JwtService, { strict: false })
    .signAsync({ sub: user.id, email });
  return { user, authorization: `Bearer ${token}` };
}
