import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from 'pg';
import {
  APPROVED_TEST_DATABASE_FINGERPRINT,
  validateTestDatabaseTarget,
} from '../src/database/test-database-safety';
import { createVerifiedSslConnection } from '../src/database/database-config';

const backendDirectory = resolve(__dirname, '..');
const developmentEnvPath = resolve(backendDirectory, '.env');
if (existsSync(developmentEnvPath)) {
  process.loadEnvFile(developmentEnvPath);
}

const testEnvPath = resolve(backendDirectory, '.env.test');
if (existsSync(testEnvPath)) {
  process.loadEnvFile(testEnvPath);
}

async function verifyTestDatabase(): Promise<void> {
  let testDatabase: ReturnType<typeof validateTestDatabaseTarget>;
  try {
    testDatabase = validateTestDatabaseTarget(
      process.env,
      APPROVED_TEST_DATABASE_FINGERPRINT,
    );
  } catch (error) {
    console.error(
      error instanceof Error
        ? error.message
        : 'Test database configuration could not be verified.',
    );
    process.exitCode = 1;
    return;
  }

  let client: Client | undefined;
  try {
    client = new Client(
      createVerifiedSslConnection(
        testDatabase.connectionString,
        'TEST_DATABASE_URL',
      ),
    );
    await client.connect();
    const result = await client.query<{ database_name: string }>(
      'SELECT current_database() AS database_name',
    );

    if (result.rows[0]?.database_name !== testDatabase.identity.databaseName) {
      throw new Error('Connected database identity did not match.');
    }

    console.log('Approved test database is reachable and verified.');
  } catch {
    console.error(
      'Test database preflight failed. Verify the approved test database configuration and availability.',
    );
    process.exitCode = 1;
  } finally {
    if (client) {
      try {
        await client.end();
      } catch {
        console.error('Test database connection could not be closed cleanly.');
        process.exitCode = 1;
      }
    }
  }
}

void verifyTestDatabase();
