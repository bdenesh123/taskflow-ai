import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.createTable('ai_messages', (table) => {
    table.bigIncrements('id');

    table
      .bigInteger('conversation_id')
      .notNullable()
      .references('id')
      .inTable('ai_conversations')
      .onDelete('CASCADE');

    table.string('role', 20).notNullable();
    table.text('content').notNullable();

    table.timestamp('created_at').notNullable().defaultTo(knex.fn.now());

    table.index(['conversation_id', 'created_at', 'id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('ai_messages');
}
