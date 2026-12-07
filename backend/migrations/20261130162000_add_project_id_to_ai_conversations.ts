import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_conversations', (table) => {
    table
      .bigInteger('project_id')
      .nullable()
      .references('id')
      .inTable('projects')
      .onDelete('SET NULL');

    table.index(['project_id']);
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_conversations', (table) => {
    table.dropForeign(['project_id']);
    table.dropIndex(['project_id']);
    table.dropColumn('project_id');
  });
}
