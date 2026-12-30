import 'dotenv/config';
import { DataSource } from 'typeorm';
import databaseConfig from '../config/database.config';
import queueConfig from '../config/queue.config';
import storageConfig from '../config/storage.config';

const TEST_DB_NAME_PATTERN = /^[a-z0-9_]+_test$/;

/**
 * Points the whole Jest run at a dedicated database, rebuilt from the
 * migrations, and at dedicated buckets and queue keys, so suites never touch
 * the development data.
 */
export default async function globalSetup(): Promise<void> {
  const { name, ...connection } = databaseConfig();
  const testDatabase = process.env.TEST_DB_NAME ?? `${name}_test`;

  // The database is dropped below: refuse any name that is not clearly a test one.
  if (!TEST_DB_NAME_PATTERN.test(testDatabase)) {
    throw new Error(
      `Test database name must end with "_test": ${testDatabase}`,
    );
  }

  await withDataSource(
    new DataSource({ type: 'postgres', ...connection, database: 'postgres' }),
    async (maintenance) => {
      await maintenance.query(
        `DROP DATABASE IF EXISTS "${testDatabase}" WITH (FORCE)`,
      );
      await maintenance.query(`CREATE DATABASE "${testDatabase}"`);
    },
  );

  await withDataSource(
    new DataSource({
      type: 'postgres',
      ...connection,
      database: testDatabase,
      // TypeORM only installs uuid-ossp, used by the migrations, when it knows the entities.
      entities: ['src/**/*.entity.ts'],
      migrations: ['src/database/migrations/*.ts'],
    }),
    async (dataSource) => {
      await dataSource.runMigrations();
    },
  );

  // Inherited by every test file; dotenv does not override variables already set.
  process.env.DB_NAME = testDatabase;
  isolateStorageAndQueue();
}

function isolateStorageAndQueue(): void {
  const storage = storageConfig();
  process.env.S3_BUCKET_VIDEOS = `${storage.videosBucket}-test`;
  process.env.S3_BUCKET_THUMBNAILS = `${storage.thumbnailsBucket}-test`;
  // Tests run inside the container, where the public address is unreachable.
  process.env.S3_PUBLIC_ENDPOINT = storage.endpoint;
  // Keeps the development worker from consuming jobs created by the tests.
  process.env.QUEUE_PREFIX = `${queueConfig().prefix}_test`;
}

async function withDataSource(
  dataSource: DataSource,
  run: (dataSource: DataSource) => Promise<void>,
): Promise<void> {
  await dataSource.initialize();
  try {
    await run(dataSource);
  } finally {
    await dataSource.destroy();
  }
}
