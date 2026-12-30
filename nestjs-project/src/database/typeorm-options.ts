import type { ConfigType } from '@nestjs/config';
import type { TypeOrmModuleOptions } from '@nestjs/typeorm';
import type databaseConfig from '../config/database.config';

/** Shared by the API and the worker, which use the same database. */
export function buildTypeOrmOptions(
  config: ConfigType<typeof databaseConfig>,
): TypeOrmModuleOptions {
  return {
    type: 'postgres',
    host: config.host,
    port: config.port,
    username: config.username,
    password: config.password,
    database: config.name,
    autoLoadEntities: true,
    synchronize: false,
  };
}
