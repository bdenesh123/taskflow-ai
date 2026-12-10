import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import knex, { Knex } from 'knex';
import { Model } from 'objection';
import { DatabaseService } from './database.service';
import { KNEX_CONNECTION } from './database.constants';
import { createRuntimeDatabaseConnection } from './database-config';
import pg from 'pg';

@Module({
  providers: [
    {
      provide: KNEX_CONNECTION,
      inject: [ConfigService],
      useFactory: (config: ConfigService): Knex => {
        pg.types.setTypeParser(1082, (value: string) => value);

        const connection = knex({
          client: 'pg',
          connection: createRuntimeDatabaseConnection({
            NODE_ENV: config.get<string>('NODE_ENV'),
            DATABASE_URL: config.get<string>('DATABASE_URL'),
            DB_HOST: config.get<string>('DB_HOST'),
            DB_PORT: config.get<string>('DB_PORT'),
            DB_USER: config.get<string>('DB_USER'),
            DB_PASSWORD: config.get<string>('DB_PASSWORD'),
            DB_NAME: config.get<string>('DB_NAME'),
            DB_SSL: config.get<string>('DB_SSL'),
          }),
          pool: {
            min: 0,
            max: 10,
          },
        });

        Model.knex(connection);

        return connection;
      },
    },
    DatabaseService,
  ],
  exports: [KNEX_CONNECTION],
})
export class DatabaseModule {}
