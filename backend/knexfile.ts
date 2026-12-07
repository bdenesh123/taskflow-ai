import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Knex } from 'knex';
import pg from 'pg';

const envFilePath = resolve(__dirname, '.env');

if (existsSync(envFilePath)) {
  process.loadEnvFile(envFilePath);
}

function getRequiredEnv(name: string): string {
  const value = process.env[name];

  if (value === undefined) {
    throw new Error(`Missing required environment variable: ${name}`);
  }

  return value;
}

pg.types.setTypeParser(1082, (value: string) => value);

const databaseUrl = process.env.DATABASE_URL;

const config: Knex.Config = {
  client: 'pg',
  connection: databaseUrl
    ? {
        connectionString: databaseUrl,
        ssl: { rejectUnauthorized: true },
      }
    : {
        host: getRequiredEnv('DB_HOST'),
        port: Number(getRequiredEnv('DB_PORT')),
        user: getRequiredEnv('DB_USER'),
        password: getRequiredEnv('DB_PASSWORD'),
        database: getRequiredEnv('DB_NAME'),
        ssl:
          process.env.DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
      },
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
