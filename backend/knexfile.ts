import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Knex } from 'knex';
import pg from 'pg';
import { createMigrationDatabaseConnection } from './src/database/database-config';

const envFilePath = resolve(__dirname, '.env');
if (existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath);
}

pg.types.setTypeParser(1082, (value: string) => value);

const config: Knex.Config = {
  client: 'pg',
  connection: createMigrationDatabaseConnection(process.env),
  pool: {
    min: 0,
    max: 10,
  },
  migrations: {
    directory: resolve(__dirname, 'migrations'),
    extension: 'ts',
  },
};

export default config;
