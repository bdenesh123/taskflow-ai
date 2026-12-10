import { createHash } from 'node:crypto';

export interface DatabaseIdentity {
  hostname: string;
  port: number;
  databaseName: string;
}

export interface TestDatabaseTarget {
  connectionString: string;
  identity: DatabaseIdentity;
}

export interface MigrationDatabaseTarget {
  connectionString?: string;
  identity: DatabaseIdentity;
}

export const APPROVED_TEST_DATABASE_FINGERPRINT =
  '26e1d456165c6996e9cf124646e6ae5591e50a1053328b33496b110669d71646';

const TARGET_OVERRIDE_PARAMETERS = [
  'db',
  'database',
  'host',
  'hostaddr',
  'port',
  'service',
  'servicefile',
];

function normalizeHostname(hostname: string): string {
  return hostname
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '')
    .toLowerCase();
}

function normalizeNeonEndpoint(hostname: string): string {
  return isNeonHostname(hostname)
    ? hostname.replace(/-pooler(?=\.)/, '')
    : hostname;
}

export function isNeonHostname(hostname: string): boolean {
  return hostname.endsWith('.neon.tech');
}

export function isNeonPooledHostname(hostname: string): boolean {
  return isNeonHostname(hostname) && /-pooler(?=\.)/.test(hostname);
}

function isLoopbackHostname(hostname: string): boolean {
  return (
    hostname === 'localhost' ||
    hostname === '::1' ||
    hostname.startsWith('127.')
  );
}

export function parseDatabaseUrl(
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

  if (
    TARGET_OVERRIDE_PARAMETERS.some((parameter) =>
      url.searchParams.has(parameter),
    )
  ) {
    throw new Error(
      `${variableName} must not contain connection parameters that override its target.`,
    );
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

  const port = Number(url.port || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${variableName} must include a valid port.`);
  }

  return {
    hostname: normalizeHostname(url.hostname),
    port,
    databaseName,
  };
}

export function fingerprintDatabaseIdentity(
  identity: DatabaseIdentity,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        hostname: identity.hostname,
        port: identity.port,
        databaseName: identity.databaseName,
      }),
    )
    .digest('hex');
}

function matchesApprovedTestFingerprint(
  identity: DatabaseIdentity,
  approvedFingerprint: string,
): boolean {
  if (fingerprintDatabaseIdentity(identity) === approvedFingerprint) {
    return true;
  }

  if (!isNeonHostname(identity.hostname)) {
    return false;
  }

  const alternateHostname = isNeonPooledHostname(identity.hostname)
    ? normalizeNeonEndpoint(identity.hostname)
    : identity.hostname.replace(/^([^.]+)\./, '$1-pooler.');

  return (
    fingerprintDatabaseIdentity({
      ...identity,
      hostname: alternateHostname,
    }) === approvedFingerprint
  );
}

function getDevelopmentDatabaseIdentity(
  environment: NodeJS.ProcessEnv,
): DatabaseIdentity {
  const developmentUrl = environment.DATABASE_URL;
  if (developmentUrl?.trim()) {
    return parseDatabaseUrl(developmentUrl, 'DATABASE_URL');
  }

  const developmentHost = environment.DB_HOST;
  const developmentName = environment.DB_NAME;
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

  const port = Number(environment.DB_PORT || 5432);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('DB_PORT must be a valid port.');
  }

  return {
    hostname: normalizeHostname(developmentHost.trim()),
    port,
    databaseName: developmentName.trim(),
  };
}

function sameDatabaseIdentity(
  first: DatabaseIdentity,
  second: DatabaseIdentity,
): boolean {
  return (
    normalizeNeonEndpoint(first.hostname) ===
      normalizeNeonEndpoint(second.hostname) &&
    first.port === second.port &&
    first.databaseName === second.databaseName
  );
}

export function validateTestDatabaseTarget(
  environment: NodeJS.ProcessEnv,
  approvedFingerprint: string,
): TestDatabaseTarget {
  const connectionString = environment.TEST_DATABASE_URL;
  if (!connectionString?.trim()) {
    throw new Error(
      'Missing required environment variable: TEST_DATABASE_URL. Set it to the approved isolated PostgreSQL test database.',
    );
  }

  const identity = parseDatabaseUrl(
    connectionString.trim(),
    'TEST_DATABASE_URL',
  );
  const developmentIdentity = getDevelopmentDatabaseIdentity(environment);

  if (sameDatabaseIdentity(identity, developmentIdentity)) {
    throw new Error(
      'TEST_DATABASE_URL must not point to the configured development database.',
    );
  }

  if (fingerprintDatabaseIdentity(identity) !== approvedFingerprint) {
    throw new Error(
      'TEST_DATABASE_URL does not match the approved test database identity.',
    );
  }

  return {
    connectionString: connectionString.trim(),
    identity,
  };
}

export function validateMigrationDatabaseTarget(
  environment: NodeJS.ProcessEnv,
  approvedTestFingerprint: string,
): MigrationDatabaseTarget {
  const isProduction = environment.NODE_ENV === 'production';
  const migrationUrl = environment.MIGRATIONS_DATABASE_URL?.trim();

  if (isProduction && !migrationUrl) {
    throw new Error(
      'Missing required environment variable: MIGRATIONS_DATABASE_URL.',
    );
  }

  let connectionString = migrationUrl;
  let identity: DatabaseIdentity;

  if (connectionString) {
    identity = parseDatabaseUrl(connectionString, 'MIGRATIONS_DATABASE_URL');
  } else {
    const developmentUrl = environment.DATABASE_URL?.trim();
    if (developmentUrl) {
      identity = parseDatabaseUrl(developmentUrl, 'DATABASE_URL');
      if (!isLoopbackHostname(identity.hostname)) {
        throw new Error(
          'MIGRATIONS_DATABASE_URL is required for non-local migration targets.',
        );
      }

      connectionString = developmentUrl;
    } else {
      const host = environment.DB_HOST?.trim();
      const databaseName = environment.DB_NAME?.trim();
      if (!host && !databaseName) {
        throw new Error(
          'Missing required environment variable: MIGRATIONS_DATABASE_URL.',
        );
      }

      if (!host || !databaseName) {
        throw new Error(
          'DB_HOST and DB_NAME must both be configured for local migrations.',
        );
      }

      const port = Number(environment.DB_PORT || 5432);
      if (!Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('DB_PORT must be a valid port.');
      }

      identity = {
        hostname: normalizeHostname(host),
        port,
        databaseName,
      };

      if (!isLoopbackHostname(identity.hostname)) {
        throw new Error(
          'MIGRATIONS_DATABASE_URL is required for non-local migration targets.',
        );
      }
    }
  }

  if (matchesApprovedTestFingerprint(identity, approvedTestFingerprint)) {
    throw new Error(
      'MIGRATIONS_DATABASE_URL must not point to the approved test database.',
    );
  }

  const testUrl = environment.TEST_DATABASE_URL?.trim();
  if (testUrl) {
    const testIdentity = parseDatabaseUrl(testUrl, 'TEST_DATABASE_URL');
    if (sameDatabaseIdentity(identity, testIdentity)) {
      throw new Error(
        'MIGRATIONS_DATABASE_URL must not point to the configured test database.',
      );
    }
  }

  if (isProduction) {
    const runtimeUrl = environment.DATABASE_URL?.trim();
    if (!runtimeUrl) {
      throw new Error('Missing required environment variable: DATABASE_URL.');
    }

    const protectedDevelopmentUrl =
      environment.PROTECTED_DEVELOPMENT_DATABASE_URL?.trim();
    if (!protectedDevelopmentUrl) {
      throw new Error(
        'Missing required environment variable: PROTECTED_DEVELOPMENT_DATABASE_URL.',
      );
    }

    const runtimeIdentity = parseDatabaseUrl(runtimeUrl, 'DATABASE_URL');
    const protectedDevelopmentIdentity = parseDatabaseUrl(
      protectedDevelopmentUrl,
      'PROTECTED_DEVELOPMENT_DATABASE_URL',
    );
    if (!isNeonPooledHostname(runtimeIdentity.hostname)) {
      throw new Error(
        'DATABASE_URL must use a pooled Neon endpoint in production.',
      );
    }

    if (
      !isNeonHostname(identity.hostname) ||
      isNeonPooledHostname(identity.hostname)
    ) {
      throw new Error(
        'MIGRATIONS_DATABASE_URL must use a direct Neon endpoint in production.',
      );
    }

    if (
      sameDatabaseIdentity(identity, protectedDevelopmentIdentity) ||
      sameDatabaseIdentity(runtimeIdentity, protectedDevelopmentIdentity)
    ) {
      throw new Error(
        'Production database URLs must not point to the protected development database.',
      );
    }

    if (!sameDatabaseIdentity(identity, runtimeIdentity)) {
      throw new Error(
        'MIGRATIONS_DATABASE_URL must target the production database configured by DATABASE_URL.',
      );
    }
  } else {
    const developmentIdentity = getDevelopmentDatabaseIdentity(environment);
    if (
      !isLoopbackHostname(developmentIdentity.hostname) &&
      sameDatabaseIdentity(identity, developmentIdentity)
    ) {
      throw new Error(
        'MIGRATIONS_DATABASE_URL must not point to the protected development database.',
      );
    }
  }

  return {
    connectionString,
    identity,
  };
}
