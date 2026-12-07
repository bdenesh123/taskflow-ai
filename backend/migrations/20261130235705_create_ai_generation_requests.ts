import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('ai_generation_requests', (table) => {
    table.bigIncrements('id');

    table.bigInteger('user_id').notNullable();
    table.string('idempotency_key', 128).notNullable();
    table.string('request_hash', 64).notNullable();
    table.bigInteger('conversation_id').notNullable();
    table.bigInteger('user_message_id').notNullable();
    table.bigInteger('assistant_message_id').nullable();
    table.string('status', 20).notNullable().defaultTo('pending');
    table.string('error_code', 50).nullable();

    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());
    table.timestamp('updated_at').notNullable().defaultTo(knex.fn.now());

    table
      .foreign('user_id', 'ai_generation_requests_user_id_foreign')
      .references('id')
      .inTable('users')
      .onDelete('CASCADE');

    table
      .foreign(
        'conversation_id',
        'ai_generation_requests_conversation_id_foreign',
      )
      .references('id')
      .inTable('ai_conversations')
      .onDelete('CASCADE');

    table
      .foreign(
        'user_message_id',
        'ai_generation_requests_user_message_id_foreign',
      )
      .references('id')
      .inTable('ai_messages')
      .onDelete('CASCADE');

    table
      .foreign(
        'assistant_message_id',
        'ai_generation_requests_assistant_message_id_foreign',
      )
      .references('id')
      .inTable('ai_messages')
      .onDelete('SET NULL');

    table.unique(['user_id', 'idempotency_key'], {
      indexName: 'ai_generation_requests_user_id_idempotency_key_unique',
    });
    table.unique(['user_message_id'], {
      indexName: 'ai_generation_requests_user_message_id_unique',
    });

    table.check(
      "status IN ('pending', 'completed', 'failed')",
      {},
      'ai_generation_requests_status_check',
    );

    table.index(
      ['conversation_id'],
      'ai_generation_requests_conversation_id_index',
    );
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.dropForeign(
      ['assistant_message_id'],
      'ai_generation_requests_assistant_message_id_foreign',
    );
    table.dropForeign(
      ['user_message_id'],
      'ai_generation_requests_user_message_id_foreign',
    );
    table.dropForeign(
      ['conversation_id'],
      'ai_generation_requests_conversation_id_foreign',
    );
    table.dropForeign(['user_id'], 'ai_generation_requests_user_id_foreign');
    table.dropUnique(
      ['user_id', 'idempotency_key'],
      'ai_generation_requests_user_id_idempotency_key_unique',
    );
    table.dropUnique(
      ['user_message_id'],
      'ai_generation_requests_user_message_id_unique',
    );
    table.dropChecks('ai_generation_requests_status_check');
    table.dropIndex(
      ['conversation_id'],
      'ai_generation_requests_conversation_id_index',
    );
  });

  await knex.schema.dropTableIfExists('ai_generation_requests');
}
