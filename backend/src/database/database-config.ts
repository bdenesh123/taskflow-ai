import {
  APPROVED_TEST_DATABASE_FINGERPRINT,
  isNeonPooledHostname,
  parseDatabaseUrl,
  validateMigrationDatabaseTarget,
} from './test-database-safety';

type VerifiedSslConnection = {
  connectionString: string;
  ssl: { rejectUnauthorized: true };
};

type LegacyConnection = {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
  ssl: false | { rejectUnauthorized: true };
};

export type PostgresConnectionConfig = VerifiedSslConnection | LegacyConnection;

function getRequiredEnvironmentValue(
  environment: NodeJS.ProcessEnv,
  name: string,
): string {
  const value = environment[name];
  if (value === undefined || value.length === 0) {
    throw new Error(`Missing required environment variable: ${name}.`);
  }

  return value;
}

function getPort(environment: NodeJS.ProcessEnv): number {
  const value = getRequiredEnvironmentValue(environment, 'DB_PORT');
  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be a valid port.');
  }

  return port;
}

export function createVerifiedSslConnection(
  connectionString: string,
  variableName: string,
): VerifiedSslConnection {
  parseDatabaseUrl(connectionString, variableName);

  const url = new URL(connectionString);
  const unsupportedCertificateParameters = ['sslcert', 'sslkey', 'sslrootcert'];
  const insecureSslModes = ['disable', 'no-verify'];
  if (
    unsupportedCertificateParameters.some((parameter) =>
      url.searchParams.has(parameter),
    )
  ) {
    throw new Error(
      `${variableName} must not contain SSL certificate file parameters.`,
    );
  }

  if (
    url.searchParams
      .getAll('ssl')
      .some((value) => value !== 'true' && value !== '1') ||
    url.searchParams
      .getAll('sslmode')
      .some((value) => insecureSslModes.includes(value.toLowerCase()))
  ) {
    throw new Error(
      `${variableName} must not contain SSL parameters that disable TLS or certificate verification.`,
    );
  }

  url.searchParams.delete('ssl');
  url.searchParams.delete('sslmode');

  return {
    connectionString: url.toString(),
    ssl: { rejectUnauthorized: true },
  };
}

export function createRuntimeDatabaseConnection(
  environment: NodeJS.ProcessEnv,
): PostgresConnectionConfig {
  const databaseUrl = environment.DATABASE_URL?.trim();
  if (environment.NODE_ENV === 'production' && !databaseUrl) {
    throw new Error('Missing required environment variable: DATABASE_URL.');
  }

  if (databaseUrl) {
    const identity = parseDatabaseUrl(databaseUrl, 'DATABASE_URL');
    if (
      environment.NODE_ENV === 'production' &&
      !isNeonPooledHostname(identity.hostname)
    ) {
      throw new Error(
        'DATABASE_URL must use a pooled Neon endpoint in production.',
      );
    }

    return createVerifiedSslConnection(databaseUrl, 'DATABASE_URL');
  }

  if (environment.NODE_ENV === 'production') {
    throw new Error('Missing required environment variable: DATABASE_URL.');
  }

  return {
    host: getRequiredEnvironmentValue(environment, 'DB_HOST'),
    port: getPort(environment),
    user: getRequiredEnvironmentValue(environment, 'DB_USER'),
    password: getRequiredEnvironmentValue(environment, 'DB_PASSWORD'),
    database: getRequiredEnvironmentValue(environment, 'DB_NAME'),
    ssl: environment.DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
  };
}

export function createMigrationDatabaseConnection(
  environment: NodeJS.ProcessEnv,
): PostgresConnectionConfig {
  const target = validateMigrationDatabaseTarget(
    environment,
    APPROVED_TEST_DATABASE_FINGERPRINT,
  );

  if (target.connectionString) {
    const variableName = environment.MIGRATIONS_DATABASE_URL?.trim()
      ? 'MIGRATIONS_DATABASE_URL'
      : 'DATABASE_URL';
    return createVerifiedSslConnection(target.connectionString, variableName);
  }

  return {
    host: getRequiredEnvironmentValue(environment, 'DB_HOST'),
    port: getPort(environment),
    user: getRequiredEnvironmentValue(environment, 'DB_USER'),
    password: getRequiredEnvironmentValue(environment, 'DB_PASSWORD'),
    database: getRequiredEnvironmentValue(environment, 'DB_NAME'),
    ssl: environment.DB_SSL === 'true' ? { rejectUnauthorized: true } : false,
  };
}
