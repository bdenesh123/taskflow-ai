import type { Knex } from 'knex';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.boolean('tool_operations_started').notNullable().defaultTo(false);
  });

  await knex('ai_generation_requests').update({
    tool_operations_started: true,
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.dropColumn('tool_operations_started');
  });
}
