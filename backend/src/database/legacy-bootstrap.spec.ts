import { bootstrapLegacySchema } from './legacy-bootstrap';
import type { PostgresConnectionConfig } from './database-config';

describe('legacy database bootstrap', () => {
  const productionEnvironment: NodeJS.ProcessEnv = {
    NODE_ENV: 'production',
    DATABASE_URL:
      'postgresql://runtime:runtime-password@ep-prod-pooler.region.aws.neon.tech/taskflow?sslmode=require',
    MIGRATIONS_DATABASE_URL:
      'postgresql://migration:migration-password@ep-prod.region.aws.neon.tech/taskflow?sslmode=require',
    PROTECTED_DEVELOPMENT_DATABASE_URL:
      'postgresql://ep-dev.region.aws.neon.tech/taskflow',
  };
  const sql = 'legacy schema SQL';

  function mockClient() {
    const on = jest.fn(
      (_event: 'error', _listener: (error: Error) => void) => {},
    );
    const connect = jest.fn(async () => {});
    const query = jest.fn(async (statement: string) => ({
      rows: statement.includes('pg_catalog.current_database()')
        ? [
            {
              database_name: 'taskflow',
              schema_exists: true,
              has_objects: false,
            },
          ]
        : [],
    }));
    const end = jest.fn(async () => {});
    const createClient = jest.fn((_connection: PostgresConnectionConfig) => ({
      on,
      connect,
      query,
      end,
    }));
    return { on, connect, query, end, createClient };
  }

  it('uses the verified direct migration connection and commits only after an empty-schema check', async () => {
    const client = mockClient();
    await bootstrapLegacySchema(
      productionEnvironment,
      sql,
      client.createClient,
    );

    const connection = client.createClient.mock.calls[0][0];
    expect(connection).toHaveProperty('ssl', { rejectUnauthorized: true });
    expect(connection).toHaveProperty('connectionString');
    if (!('connectionString' in connection)) {
      throw new Error('Expected a URL connection.');
    }
    const url = new URL(connection.connectionString);
    expect(url.hostname).toBe('ep-prod.region.aws.neon.tech');
    expect(url.searchParams.has('sslmode')).toBe(false);
    expect(client.query).toHaveBeenCalledTimes(4);
    expect(client.query).toHaveBeenNthCalledWith(1, 'BEGIN');
    expect(client.query.mock.calls[1][0]).toContain('pg_catalog.pg_depend');
    expect(client.query).toHaveBeenNthCalledWith(3, sql);
    expect(client.query).toHaveBeenNthCalledWith(4, 'COMMIT');
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('allows public default-privilege dependencies without treating the schema as occupied', async () => {
    const client = mockClient();
    await bootstrapLegacySchema(
      productionEnvironment,
      sql,
      client.createClient,
    );

    const preflight = client.query.mock.calls[1][0];
    expect(preflight).toContain(
      "dependency.classid =\n            'pg_catalog.pg_default_acl'::pg_catalog.regclass\n          AND dependency.deptype = 'a'",
    );
    expect(client.query).toHaveBeenNthCalledWith(3, sql);
    expect(client.query).toHaveBeenNthCalledWith(4, 'COMMIT');
  });

  it.each([
    [
      { NODE_ENV: 'development' },
      'Legacy bootstrap requires NODE_ENV=production.',
    ],
    [
      { MIGRATIONS_DATABASE_URL: undefined },
      'Missing required environment variable: MIGRATIONS_DATABASE_URL.',
    ],
    [
      {
        DATABASE_URL:
          'postgresql://ep-dev-pooler.region.aws.neon.tech/taskflow',
        MIGRATIONS_DATABASE_URL:
          'postgresql://ep-dev.region.aws.neon.tech/taskflow',
      },
      'Production database URLs must not point to the protected development database.',
    ],
    [
      {
        TEST_DATABASE_URL:
          'postgresql://ep-prod-pooler.region.aws.neon.tech/taskflow',
      },
      'MIGRATIONS_DATABASE_URL must not point to the configured test database.',
    ],
  ])(
    'rejects unsafe configuration before opening a client',
    async (overrides, message) => {
      const client = mockClient();
      await expect(
        bootstrapLegacySchema(
          { ...productionEnvironment, ...overrides },
          sql,
          client.createClient,
        ),
      ).rejects.toThrow(message);
      expect(client.createClient).not.toHaveBeenCalled();
    },
  );

  it.each([
    [{ database_name: 'taskflow', schema_exists: false, has_objects: false }],
    [{ database_name: 'other', schema_exists: true, has_objects: false }],
    [],
  ])(
    'rolls back when the target or public schema cannot be verified',
    async (...rows) => {
      const client = mockClient();
      client.query.mockImplementation(async (statement) => ({
        rows: statement.includes('pg_catalog.current_database()') ? rows : [],
      }));

      await expect(
        bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
      ).rejects.toThrow(/Legacy bootstrap (requires|could not verify)/);
      expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
      expect(client.query).not.toHaveBeenCalledWith(sql);
      expect(client.query).not.toHaveBeenCalledWith('COMMIT');
      expect(client.end).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects existing schema objects and keeps the extension check', async () => {
    const client = mockClient();
    client.query.mockImplementation(async (statement) => ({
      rows: statement.includes('pg_catalog.current_database()')
        ? [
            {
              database_name: 'taskflow',
              schema_exists: true,
              has_objects: true,
            },
          ]
        : [],
    }));

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toThrow(
      'Legacy bootstrap requires an existing, empty public schema.',
    );

    const preflight = client.query.mock.calls[1][0];
    expect(preflight).toContain(
      "dependency.classid =\n            'pg_catalog.pg_default_acl'::pg_catalog.regclass\n          AND dependency.deptype = 'a'",
    );
    expect(preflight).toContain('FROM pg_catalog.pg_extension AS extension');
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.query).not.toHaveBeenCalledWith(sql);
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('rolls back a failed bootstrap and does not expose database errors', async () => {
    const client = mockClient();
    client.query.mockImplementation(async (statement) => {
      if (statement === sql) {
        throw new Error('migration-password sensitive database error');
      }
      return {
        rows: statement.includes('pg_catalog.current_database()')
          ? [
              {
                database_name: 'taskflow',
                schema_exists: true,
                has_objects: false,
              },
            ]
          : [],
      };
    });

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toEqual(
      new Error('Legacy bootstrap failed while applying the legacy schema.'),
    );
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('reports an unconfirmed rollback without exposing its error', async () => {
    const client = mockClient();
    client.query.mockImplementation(async (statement) => {
      if (statement === sql || statement === 'ROLLBACK') {
        throw new Error('migration-password');
      }
      return {
        rows: statement.includes('pg_catalog.current_database()')
          ? [
              {
                database_name: 'taskflow',
                schema_exists: true,
                has_objects: false,
              },
            ]
          : [],
      };
    });

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toThrow(
      'Legacy bootstrap failed while applying the legacy schema. Transaction rollback could not be confirmed.',
    );
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('warns that a failed commit has an uncertain outcome', async () => {
    const client = mockClient();
    client.query.mockImplementation(async (statement) => {
      if (statement === 'COMMIT') {
        throw new Error('migration-password');
      }
      return {
        rows: statement.includes('pg_catalog.current_database()')
          ? [
              {
                database_name: 'taskflow',
                schema_exists: true,
                has_objects: false,
              },
            ]
          : [],
      };
    });

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toThrow(
      'Legacy bootstrap commit failed; verify the database before retrying because the outcome may be unknown.',
    );
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('sanitizes connection failures and closes the client without issuing SQL', async () => {
    const client = mockClient();
    client.connect.mockRejectedValue(new Error('migration-password'));

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toEqual(
      new Error('Legacy bootstrap failed while connecting to the database.'),
    );
    expect(client.query).not.toHaveBeenCalled();
    expect(client.end).toHaveBeenCalledTimes(1);
  });

  it('handles a connection error event without exposing it or applying the schema', async () => {
    const client = mockClient();
    client.query.mockImplementation(async (statement) => {
      if (statement.includes('pg_catalog.current_database()')) {
        client.on.mock.calls[0][1](new Error('migration-password'));
        return {
          rows: [
            {
              database_name: 'taskflow',
              schema_exists: true,
              has_objects: false,
            },
          ],
        };
      }
      return { rows: [] };
    });

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toEqual(
      new Error('Legacy bootstrap failed while checking the public schema.'),
    );
    expect(client.query).not.toHaveBeenCalledWith(sql);
    expect(client.query).toHaveBeenLastCalledWith('ROLLBACK');
  });

  it('reports a close failure after commit without exposing the underlying error', async () => {
    const client = mockClient();
    client.end.mockRejectedValue(new Error('migration-password'));

    await expect(
      bootstrapLegacySchema(productionEnvironment, sql, client.createClient),
    ).rejects.toEqual(
      new Error(
        'Legacy bootstrap completed, but the database connection could not be closed cleanly. Verify the database before retrying.',
      ),
    );
    expect(client.query).toHaveBeenLastCalledWith('COMMIT');
  });
});
