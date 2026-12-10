import pg from 'pg';
import {
  createMigrationDatabaseConnection,
  createRuntimeDatabaseConnection,
  createVerifiedSslConnection,
} from './database-config';

describe('database connection configuration', () => {
  const pooledProductionUrl =
    'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow?sslmode=require&channel_binding=require';
  const directProductionUrl =
    'postgresql://migration-user:migration-password@ep-prod.ap-southeast-1.aws.neon.tech/taskflow?sslmode=require&channel_binding=require';

  it('uses DATABASE_URL for runtime and preserves verified SSL after URL parsing', () => {
    const connection = createRuntimeDatabaseConnection({
      NODE_ENV: 'production',
      DATABASE_URL: pooledProductionUrl,
    });

    expect('connectionString' in connection).toBe(true);
    if (!('connectionString' in connection)) {
      throw new Error('Expected a URL-based runtime connection.');
    }

    const connectionUrl = new URL(connection.connectionString);
    expect(connectionUrl.searchParams.has('sslmode')).toBe(false);
    expect(connectionUrl.searchParams.get('channel_binding')).toBe('require');

    const client = new pg.Client(connection);
    expect(client.connectionParameters.ssl).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('requires DATABASE_URL in production and does not fall back to DB settings', () => {
    expect(() =>
      createRuntimeDatabaseConnection({
        NODE_ENV: 'production',
        DB_HOST: 'localhost',
        DB_PORT: '5432',
        DB_USER: 'runtime-user',
        DB_PASSWORD: 'runtime-password',
        DB_NAME: 'taskflow',
      }),
    ).toThrow('Missing required environment variable: DATABASE_URL.');
  });

  it('preserves local DB_* runtime configuration outside production', () => {
    expect(
      createRuntimeDatabaseConnection({
        NODE_ENV: 'development',
        DB_HOST: 'localhost',
        DB_PORT: '5432',
        DB_USER: 'local-user',
        DB_PASSWORD: 'local-password',
        DB_NAME: 'taskflow',
        DB_SSL: 'true',
      }),
    ).toEqual({
      host: 'localhost',
      port: 5432,
      user: 'local-user',
      password: 'local-password',
      database: 'taskflow',
      ssl: { rejectUnauthorized: true },
    });
  });

  it('uses MIGRATIONS_DATABASE_URL for production migration connections', () => {
    const connection = createMigrationDatabaseConnection({
      NODE_ENV: 'production',
      DATABASE_URL: pooledProductionUrl,
      MIGRATIONS_DATABASE_URL: directProductionUrl,
      PROTECTED_DEVELOPMENT_DATABASE_URL:
        'postgresql://dev-user:dev-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
    });

    expect('connectionString' in connection).toBe(true);
    if (!('connectionString' in connection)) {
      throw new Error('Expected a URL-based migration connection.');
    }

    expect(new URL(connection.connectionString).hostname).toBe(
      'ep-prod.ap-southeast-1.aws.neon.tech',
    );
    expect(
      new URL(connection.connectionString).searchParams.has('sslmode'),
    ).toBe(false);

    const client = new pg.Client(connection);
    expect(client.connectionParameters.ssl).toEqual({
      rejectUnauthorized: true,
    });
  });

  it('preserves legacy migration settings for local databases only', () => {
    expect(
      createMigrationDatabaseConnection({
        NODE_ENV: 'development',
        DB_HOST: '127.0.0.1',
        DB_PORT: '5432',
        DB_USER: 'local-user',
        DB_PASSWORD: 'local-password',
        DB_NAME: 'taskflow',
        DB_SSL: 'true',
      }),
    ).toEqual({
      host: '127.0.0.1',
      port: 5432,
      user: 'local-user',
      password: 'local-password',
      database: 'taskflow',
      ssl: { rejectUnauthorized: true },
    });

    expect(() =>
      createMigrationDatabaseConnection({
        NODE_ENV: 'development',
        DB_HOST: 'protected-db.example',
        DB_PORT: '5432',
        DB_USER: 'migration-user',
        DB_PASSWORD: 'migration-password',
        DB_NAME: 'taskflow',
      }),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL is required for non-local migration targets.',
    );
  });

  it('does not expose credentials in connection URL validation errors', () => {
    const secretConnectionString =
      'postgresql://private-user:private-password@db.example/taskflow?host=override.example';

    let errorMessage = '';
    try {
      createVerifiedSslConnection(secretConnectionString, 'DATABASE_URL');
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : '';
    }

    expect(errorMessage).toContain('DATABASE_URL');
    expect(errorMessage).not.toContain('private-user');
    expect(errorMessage).not.toContain('private-password');
    expect(errorMessage).not.toContain(secretConnectionString);
  });

  it('rejects custom SSL file parameters rather than discarding certificate settings', () => {
    expect(() =>
      createVerifiedSslConnection(
        'postgresql://db.example/taskflow?sslrootcert=%2Ftmp%2Froot.crt',
        'DATABASE_URL',
      ),
    ).toThrow('DATABASE_URL must not contain SSL certificate file parameters.');
  });

  it.each([
    'ssl=0',
    'ssl=false',
    'ssl=1&ssl=0',
    'sslmode=disable',
    'sslmode=no-verify',
    'ssl=1&sslmode=no-verify',
  ])('rejects insecure SSL URL parameters: %s', (parameters) => {
    expect(() =>
      createVerifiedSslConnection(
        `postgresql://db.example/taskflow?${parameters}`,
        'DATABASE_URL',
      ),
    ).toThrow(
      'DATABASE_URL must not contain SSL parameters that disable TLS or certificate verification.',
    );
  });

  it('keeps explicit verification when a URL requests SSL', () => {
    const connection = createVerifiedSslConnection(
      'postgresql://db.example/taskflow?ssl=1&sslmode=require',
      'DATABASE_URL',
    );
    const client = new pg.Client(connection);

    expect(new URL(connection.connectionString).searchParams.has('ssl')).toBe(
      false,
    );
    expect(client.connectionParameters.ssl).toEqual({
      rejectUnauthorized: true,
    });
  });
});
