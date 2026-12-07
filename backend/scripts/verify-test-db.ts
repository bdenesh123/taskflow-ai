import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';

const backendDirectory = resolve(__dirname, '..');
const developmentEnvPath = resolve(backendDirectory, '.env');
if (existsSync(developmentEnvPath)) {
  process.loadEnvFile(developmentEnvPath);
}

interface DatabaseIdentity {
  hostname: string;
  databaseName: string;
}

interface VerificationRow {
  database_name: string;
  database_user: string;
  server_address: string | null;
  server_port: number | null;
  postgres_version: string;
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
const testEnvPath = resolve(backendDirectory, '.env.test');
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

async function verifyTestDatabase(): Promise<void> {
  const testDatabaseUrl = process.env.TEST_DATABASE_URL;
  if (!testDatabaseUrl?.trim()) {
    console.error('Missing required environment variable: TEST_DATABASE_URL.');
    process.exitCode = 1;
    return;
  }

  let testDatabase: DatabaseIdentity;
  try {
    testDatabase = parseDatabaseUrl(testDatabaseUrl, 'TEST_DATABASE_URL');
  } catch {
    console.error(
      'TEST_DATABASE_URL must be a valid PostgreSQL URL with a hostname and database name.',
    );
    process.exitCode = 1;
    return;
  }

  if (
    testDatabase.hostname === developmentDatabase.hostname &&
    testDatabase.databaseName === developmentDatabase.databaseName
  ) {
    console.error(
      'Refusing to connect because the test and development database identities match.',
    );
    process.exitCode = 1;
    return;
  }

  let client: Client | undefined;
  try {
    client = new Client({
      connectionString: testDatabaseUrl,
      ssl: { rejectUnauthorized: true },
    });
    await client.connect();
    const result = await client.query<VerificationRow>(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user,
        inet_server_addr() AS server_address,
        inet_server_port() AS server_port,
        version() AS postgres_version
    `);

    const identity = result.rows[0];
    if (!identity) {
      throw new Error('Database identity query returned no result.');
    }

    console.log(
      JSON.stringify(
        {
          endpoint_hostname: testDatabase.hostname,
          ...identity,
        },
        null,
        2,
      ),
    );
  } catch {
    console.error(
      'Test database verification failed. Check TEST_DATABASE_URL and database availability.',
    );
    process.exitCode = 1;
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        console.error('Could not close the test database connection cleanly.');
        process.exitCode = 1;
      }
    }
  }
}

void verifyTestDatabase();
