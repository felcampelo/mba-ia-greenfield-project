import 'dotenv/config';
import { DataSource } from 'typeorm';
import databaseConfig from '../config/database.config';

const TEST_DB_NAME_PATTERN = /^[a-z0-9_]+_test$/;

/**
 * Points the whole Jest run at a dedicated database and rebuilds it from the
 * migrations, so suites never touch the development data.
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
