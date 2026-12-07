import type { Knex } from 'knex';

const PROCESSING_STAGE_CHECK = 'ai_generation_requests_processing_stage_check';

export async function up(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.string('processing_stage', 20).nullable();
  });

  await knex('ai_generation_requests')
    .where('status', 'pending')
    .update({ processing_stage: 'provider_started' });

  await knex('ai_generation_requests')
    .whereIn('status', ['completed', 'failed'])
    .update({ processing_stage: null });

  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.check(
      "(status = 'pending' AND processing_stage IS NOT NULL AND processing_stage IN ('claimed', 'provider_started')) OR (status IN ('completed', 'failed') AND processing_stage IS NULL)",
      {},
      PROCESSING_STAGE_CHECK,
    );
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.alterTable('ai_generation_requests', (table) => {
    table.dropChecks(PROCESSING_STAGE_CHECK);
    table.dropColumn('processing_stage');
  });
}
