import {
  fingerprintDatabaseIdentity,
  parseDatabaseUrl,
  validateMigrationDatabaseTarget,
  validateTestDatabaseTarget,
} from './test-database-safety';

describe('test database safety', () => {
  const testDatabaseUrl = 'postgresql://test-db.example/taskflow_test';
  const productionDatabaseUrl = 'postgresql://prod-db.example/taskflow';
  const approvedFingerprint = fingerprintDatabaseIdentity(
    parseDatabaseUrl(testDatabaseUrl, 'TEST_DATABASE_URL'),
  );

  const environment = (
    overrides: NodeJS.ProcessEnv = {},
  ): NodeJS.ProcessEnv => ({
    DATABASE_URL: productionDatabaseUrl,
    TEST_DATABASE_URL: testDatabaseUrl,
    ...overrides,
  });

  it('requires TEST_DATABASE_URL and does not fall back to DATABASE_URL', () => {
    expect(() =>
      validateTestDatabaseTarget(
        environment({ TEST_DATABASE_URL: undefined }),
        approvedFingerprint,
      ),
    ).toThrow('Missing required environment variable: TEST_DATABASE_URL.');
  });

  it.each([
    'not-a-url',
    'https://test-db.example/taskflow_test',
    'postgresql://test-db.example',
    'postgresql://test-db.example/taskflow_test?host=prod-db.example',
  ])('rejects invalid or ambiguous test URLs: %s', (testDatabaseUrl) => {
    expect(() =>
      validateTestDatabaseTarget(
        environment({ TEST_DATABASE_URL: testDatabaseUrl }),
        approvedFingerprint,
      ),
    ).toThrow();
  });

  it('rejects a test URL matching the configured production database', () => {
    expect(() =>
      validateTestDatabaseTarget(
        environment({
          DATABASE_URL: testDatabaseUrl,
        }),
        approvedFingerprint,
      ),
    ).toThrow(
      'TEST_DATABASE_URL must not point to the configured development database.',
    );
  });

  it('rejects a test URL matching the DB_HOST and DB_NAME production configuration', () => {
    expect(() =>
      validateTestDatabaseTarget(
        environment({
          DATABASE_URL: undefined,
          DB_HOST: 'test-db.example',
          DB_NAME: 'taskflow_test',
        }),
        approvedFingerprint,
      ),
    ).toThrow(
      'TEST_DATABASE_URL must not point to the configured development database.',
    );
  });

  it('rejects an otherwise valid target that is not the approved test database', () => {
    expect(() =>
      validateTestDatabaseTarget(
        environment({
          TEST_DATABASE_URL: 'postgresql://other-db.example/taskflow_test',
        }),
        approvedFingerprint,
      ),
    ).toThrow(
      'TEST_DATABASE_URL does not match the approved test database identity.',
    );
  });

  it('accepts the approved test target and returns its explicit connection string', () => {
    expect(
      validateTestDatabaseTarget(environment(), approvedFingerprint),
    ).toEqual({
      connectionString: testDatabaseUrl,
      identity: {
        hostname: 'test-db.example',
        port: 5432,
        databaseName: 'taskflow_test',
      },
    });
  });

  it('rejects migration targets matching the protected development database, including pooler variants', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'development',
          DATABASE_URL:
            'postgresql://dev-user:dev-password@ep-dev-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://dev-user:dev-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL must not point to the protected development database.',
    );
  });

  it('rejects migration targets matching the approved test database', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'development',
          DATABASE_URL: productionDatabaseUrl,
          TEST_DATABASE_URL: testDatabaseUrl,
          MIGRATIONS_DATABASE_URL: testDatabaseUrl,
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL must not point to the approved test database.',
    );
  });

  it.each([
    [
      'postgresql://ep-test-pooler.region.aws.neon.tech/taskflow_test',
      'postgresql://ep-test.region.aws.neon.tech/taskflow_test',
    ],
    [
      'postgresql://ep-test.region.aws.neon.tech/taskflow_test',
      'postgresql://ep-test-pooler.region.aws.neon.tech/taskflow_test',
    ],
  ])(
    'rejects the alternate Neon endpoint for the approved test fingerprint',
    (approvedUrl, migrationUrl) => {
      const fingerprint = fingerprintDatabaseIdentity(
        parseDatabaseUrl(approvedUrl, 'TEST_DATABASE_URL'),
      );
      expect(() =>
        validateMigrationDatabaseTarget(
          {
            NODE_ENV: 'development',
            DATABASE_URL: productionDatabaseUrl,
            MIGRATIONS_DATABASE_URL: migrationUrl,
          },
          fingerprint,
        ),
      ).toThrow(
        'MIGRATIONS_DATABASE_URL must not point to the approved test database.',
      );
    },
  );

  it('rejects a production direct target when the approved test fingerprint uses its pooled endpoint', () => {
    const fingerprint = fingerprintDatabaseIdentity(
      parseDatabaseUrl(
        'postgresql://ep-test-pooler.region.aws.neon.tech/taskflow',
        'TEST_DATABASE_URL',
      ),
    );
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://ep-test-pooler.region.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://ep-test.region.aws.neon.tech/taskflow',
          PROTECTED_DEVELOPMENT_DATABASE_URL:
            'postgresql://ep-dev.region.aws.neon.tech/taskflow',
        },
        fingerprint,
      ),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL must not point to the approved test database.',
    );
  });

  it('does not broaden the approved test URL fingerprint check', () => {
    const fingerprint = fingerprintDatabaseIdentity(
      parseDatabaseUrl(
        'postgresql://ep-test-pooler.region.aws.neon.tech/taskflow_test',
        'TEST_DATABASE_URL',
      ),
    );
    expect(() =>
      validateTestDatabaseTarget(
        environment({
          TEST_DATABASE_URL:
            'postgresql://ep-test.region.aws.neon.tech/taskflow_test',
        }),
        fingerprint,
      ),
    ).toThrow(
      'TEST_DATABASE_URL does not match the approved test database identity.',
    );
  });

  it('allows a distinct migration target when it differs from protected databases', () => {
    expect(
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'development',
          DATABASE_URL: productionDatabaseUrl,
          MIGRATIONS_DATABASE_URL:
            'postgresql://migration-db.example/taskflow_migrations',
          TEST_DATABASE_URL: testDatabaseUrl,
        },
        approvedFingerprint,
      ).identity,
    ).toEqual({
      hostname: 'migration-db.example',
      port: 5432,
      databaseName: 'taskflow_migrations',
    });
  });

  it('only allows implicit migration fallback to a local database', () => {
    expect(
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'development',
          DATABASE_URL: 'postgresql://localhost/taskflow_dev',
        },
        approvedFingerprint,
      ).connectionString,
    ).toBe('postgresql://localhost/taskflow_dev');

    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'development',
          DATABASE_URL: productionDatabaseUrl,
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL is required for non-local migration targets.',
    );
  });

  it('requires a direct migration URL matching the pooled production database', () => {
    const target = validateMigrationDatabaseTarget(
      {
        NODE_ENV: 'production',
        DATABASE_URL:
          'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow?sslmode=require',
        MIGRATIONS_DATABASE_URL:
          'postgresql://migration-user:migration-password@ep-prod.ap-southeast-1.aws.neon.tech/taskflow?sslmode=require',
        PROTECTED_DEVELOPMENT_DATABASE_URL:
          'postgresql://dev-user:dev-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
      },
      approvedFingerprint,
    );

    expect(target.identity.hostname).toBe(
      'ep-prod.ap-southeast-1.aws.neon.tech',
    );
  });

  it('requires the migration URL in production even when DATABASE_URL is set', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          DB_HOST: 'localhost',
          DB_PORT: '5432',
          DB_USER: 'migration-user',
          DB_PASSWORD: 'migration-password',
          DB_NAME: 'taskflow',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'Missing required environment variable: MIGRATIONS_DATABASE_URL.',
    );
  });

  it('requires an independent protected development URL in production', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://migration-user:migration-password@ep-prod.ap-southeast-1.aws.neon.tech/taskflow',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'Missing required environment variable: PROTECTED_DEVELOPMENT_DATABASE_URL.',
    );
  });

  it('rejects production runtime and migration URLs pointing to the protected development database', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://runtime-user:runtime-password@ep-dev-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://migration-user:migration-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
          PROTECTED_DEVELOPMENT_DATABASE_URL:
            'postgresql://dev-user:dev-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'Production database URLs must not point to the protected development database.',
    );
  });

  it('rejects invalid protected development URLs in production', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://migration-user:migration-password@ep-prod.ap-southeast-1.aws.neon.tech/taskflow',
          PROTECTED_DEVELOPMENT_DATABASE_URL: 'not-a-url',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'PROTECTED_DEVELOPMENT_DATABASE_URL must be a valid PostgreSQL URL.',
    );
  });

  it('rejects production migration URLs that target another database', () => {
    expect(() =>
      validateMigrationDatabaseTarget(
        {
          NODE_ENV: 'production',
          DATABASE_URL:
            'postgresql://runtime-user:runtime-password@ep-prod-pooler.ap-southeast-1.aws.neon.tech/taskflow',
          MIGRATIONS_DATABASE_URL:
            'postgresql://migration-user:migration-password@ep-dev.ap-southeast-1.aws.neon.tech/taskflow',
          PROTECTED_DEVELOPMENT_DATABASE_URL:
            'postgresql://dev-user:dev-password@ep-other.ap-southeast-1.aws.neon.tech/taskflow',
        },
        approvedFingerprint,
      ),
    ).toThrow(
      'MIGRATIONS_DATABASE_URL must target the production database configured by DATABASE_URL.',
    );
  });
});
