import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Knex } from 'knex';
import pg from 'pg';

const developmentEnvPath = resolve(__dirname, '.env');
if (existsSync(developmentEnvPath)) {
  process.loadEnvFile(developmentEnvPath);
}

interface DatabaseIdentity {
  hostname: string;
  databaseName: string;
}

function normalizeHostname(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

function parseDatabaseUrl(
  connectionString: string,
  variableName: string,
): DatabaseIdentity {
  let url: URL;
  try {
    url = new URL(connectionString);
  } catch {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }

  if (url.protocol !== 'postgres:' && url.protocol !== 'postgresql:') {
    throw new Error(`${variableName} must be a valid PostgreSQL URL.`);
  }

  let databaseName: string;
  try {
    databaseName = decodeURIComponent(url.pathname.replace(/^\/+/, ''));
  } catch {
    throw new Error(`${variableName} must include a valid database name.`);
  }

  if (!url.hostname || !databaseName) {
    throw new Error(
      `${variableName} must include a hostname and database name.`,
    );
  }

  return {
    hostname: normalizeHostname(url.hostname),
    databaseName,
  };
}

function getDevelopmentDatabaseIdentity(): DatabaseIdentity {
  const developmentUrl = process.env.DATABASE_URL;
  if (developmentUrl?.trim()) {
    return parseDatabaseUrl(developmentUrl, 'DATABASE_URL');
  }

  const developmentHost = process.env.DB_HOST;
  const developmentName = process.env.DB_NAME;
  if (!developmentHost?.trim() && !developmentName?.trim()) {
    throw new Error(
      'A development database identity must be configured using DATABASE_URL or both DB_HOST and DB_NAME.',
    );
  }

  if (!developmentHost?.trim() || !developmentName?.trim()) {
    throw new Error(
      'DB_HOST and DB_NAME must both be configured to validate the development database target.',
    );
  }

  return {
    hostname: normalizeHostname(developmentHost.trim()),
    databaseName: developmentName.trim(),
  };
}

const developmentDatabase = getDevelopmentDatabaseIdentity();

const testEnvPath = resolve(__dirname, '.env.test');
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

const testDatabaseUrl = process.env.TEST_DATABASE_URL;
if (!testDatabaseUrl?.trim()) {
  throw new Error(
    'Missing required environment variable: TEST_DATABASE_URL. Set it to an isolated PostgreSQL test database.',
  );
}

const testDatabase = parseDatabaseUrl(testDatabaseUrl, 'TEST_DATABASE_URL');
if (
  testDatabase.hostname === developmentDatabase.hostname &&
  testDatabase.databaseName === developmentDatabase.databaseName
) {
  throw new Error(
    'TEST_DATABASE_URL must not point to the configured development database.',
  );
}

pg.types.setTypeParser(1082, (value: string) => value);

const config: Knex.Config = {
  client: 'pg',
  connection: {
    connectionString: testDatabaseUrl,
    ssl: { rejectUnauthorized: true },
  },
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
