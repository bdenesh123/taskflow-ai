import { Client } from 'pg';
import {
  createMigrationDatabaseConnection,
  type PostgresConnectionConfig,
} from './database-config';
import { parseDatabaseUrl } from './test-database-safety';

interface BootstrapClient {
  on(event: 'error', listener: (error: Error) => void): unknown;
  connect(): Promise<unknown>;
  query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }>;
  end(): Promise<void>;
}

type ClientFactory = (connection: PostgresConnectionConfig) => BootstrapClient;

const checkPublicSchema = `
  SELECT
    pg_catalog.current_database() AS database_name,
    EXISTS (
      SELECT 1 FROM pg_catalog.pg_namespace WHERE nspname = 'public'
    ) AS schema_exists,
    EXISTS (
      SELECT 1
      FROM pg_catalog.pg_depend AS dependency
      JOIN pg_catalog.pg_namespace AS namespace
        ON dependency.refobjid = namespace.oid
      WHERE dependency.refclassid = 'pg_catalog.pg_namespace'::pg_catalog.regclass
        AND namespace.nspname = 'public'
        AND NOT (
          dependency.classid =
            'pg_catalog.pg_default_acl'::pg_catalog.regclass
          AND dependency.deptype = 'a'
        )
    ) OR EXISTS (
      SELECT 1
      FROM pg_catalog.pg_extension AS extension
      JOIN pg_catalog.pg_namespace AS namespace
        ON extension.extnamespace = namespace.oid
      WHERE namespace.nspname = 'public'
    ) AS has_objects
`;

class BootstrapPreflightError extends Error {}

export async function bootstrapLegacySchema(
  environment: NodeJS.ProcessEnv,
  sql: string,
  createClient: ClientFactory = (connection) => new Client(connection),
): Promise<void> {
  if (environment.NODE_ENV !== 'production') {
    throw new Error('Legacy bootstrap requires NODE_ENV=production.');
  }
  if (!sql.trim()) {
    throw new Error('Legacy bootstrap SQL file is empty.');
  }

  const connection = createMigrationDatabaseConnection(environment);
  if (!('connectionString' in connection)) {
    throw new Error('Legacy bootstrap requires a direct migration URL.');
  }
  const identity = parseDatabaseUrl(
    connection.connectionString,
    'MIGRATIONS_DATABASE_URL',
  );

  let client: BootstrapClient | undefined;
  let transactionStarted = false;
  let connectionFailed = false;
  let phase = 'connecting to the database';
  let failure: string | undefined;
  const checkConnection = () => {
    if (connectionFailed) {
      throw new Error('Database connection failed.');
    }
  };

  try {
    client = createClient(connection);
    client.on('error', () => {
      connectionFailed = true;
    });
    await client.connect();
    checkConnection();
    phase = 'starting the transaction';
    await client.query('BEGIN');
    transactionStarted = true;
    checkConnection();

    phase = 'checking the public schema';
    const result = await client.query(checkPublicSchema);
    checkConnection();
    const row = result.rows[0];
    if (
      result.rows.length !== 1 ||
      row?.database_name !== identity.databaseName
    ) {
      throw new BootstrapPreflightError(
        'Legacy bootstrap could not verify the connected database identity.',
      );
    }
    if (row.schema_exists !== true || row.has_objects !== false) {
      throw new BootstrapPreflightError(
        'Legacy bootstrap requires an existing, empty public schema.',
      );
    }

    phase = 'applying the legacy schema';
    await client.query(sql);
    checkConnection();
    phase = 'committing the transaction';
    await client.query('COMMIT');
    transactionStarted = false;
    checkConnection();
  } catch (error) {
    failure =
      error instanceof BootstrapPreflightError
        ? error.message
        : phase === 'committing the transaction'
          ? 'Legacy bootstrap commit failed; verify the database before retrying because the outcome may be unknown.'
          : `Legacy bootstrap failed while ${phase}.`;
    if (client && transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch {
        failure += ' Transaction rollback could not be confirmed.';
      }
    }
  }

  if (client) {
    try {
      await client.end();
    } catch {
      failure = failure
        ? `${failure} Database connection could not be closed cleanly.`
        : 'Legacy bootstrap completed, but the database connection could not be closed cleanly. Verify the database before retrying.';
    }
  }
  if (connectionFailed && !failure) {
    failure =
      'Legacy bootstrap connection failed; verify the database before retrying.';
  }
  if (failure) {
    throw new Error(failure);
  }
}
