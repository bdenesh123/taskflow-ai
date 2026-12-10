import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Knex } from 'knex';
import pg from 'pg';
import {
  APPROVED_TEST_DATABASE_FINGERPRINT,
  validateTestDatabaseTarget,
} from './src/database/test-database-safety';
import { createVerifiedSslConnection } from './src/database/database-config';

const developmentEnvPath = resolve(__dirname, '.env');
if (existsSync(developmentEnvPath)) {
  process.loadEnvFile(developmentEnvPath);
}

const testEnvPath = resolve(__dirname, '.env.test');
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

const testDatabase = validateTestDatabaseTarget(
  process.env,
  APPROVED_TEST_DATABASE_FINGERPRINT,
);

pg.types.setTypeParser(1082, (value: string) => value);

const config: Knex.Config = {
  client: 'pg',
  connection: createVerifiedSslConnection(
    testDatabase.connectionString,
    'TEST_DATABASE_URL',
  ),
  pool: {
    min: 0,
    max: 2,
  },
  migrations: {
    directory: resolve(__dirname, 'migrations'),
    extension: 'ts',
  },
};

export default config;
