import knex from 'knex';
import { Model } from 'objection';
import { AiGenerationRequestService } from '../src/ai/ai-generation-request.service';
import testKnexConfig from '../knexfile.test';
import {
  down,
  up,
} from '../migrations/20261209140200_add_tool_operations_started_to_ai_generation_requests';

const knexConnection = knex(testKnexConfig);
Model.knex(knexConnection);
const requestService = new AiGenerationRequestService(knexConnection);

describe('tool operations marker migration', () => {
  afterAll(async () => {
    await knexConnection.destroy();
  });

  it('backfills legacy requests, defaults new requests to false, and rolls back', async () => {
    await knexConnection.transaction(async (trx) => {
      await trx.raw(`
        CREATE TEMPORARY TABLE ai_generation_requests (
          id bigint PRIMARY KEY,
          status varchar(20) NOT NULL,
          processing_stage varchar(30),
          error_code varchar(50),
          updated_at timestamptz NOT NULL DEFAULT now()
        ) ON COMMIT DROP
      `);
      await trx('ai_generation_requests').insert({
        id: 1,
        status: 'failed',
        processing_stage: null,
        error_code: 'provider_unavailable',
      });

      await up(trx);

      const [legacyRequest] = await trx('ai_generation_requests')
        .where({ id: 1 })
        .select('tool_operations_started');
      expect(legacyRequest.tool_operations_started).toBe(true);
      await expect(requestService.claimTransientRetry(trx, '1')).resolves.toBe(
        0,
      );

      await trx('ai_generation_requests').insert({
        id: 2,
        status: 'failed',
        processing_stage: null,
        error_code: 'provider_unavailable',
      });
      const [newRequest] = await trx('ai_generation_requests')
        .where({ id: 2 })
        .select('tool_operations_started');
      expect(newRequest.tool_operations_started).toBe(false);
      await expect(requestService.claimTransientRetry(trx, '2')).resolves.toBe(
        1,
      );

      await down(trx);

      const [rolledBackRequest] = await trx('ai_generation_requests')
        .where({ id: 1 })
        .select('*');
      expect(rolledBackRequest).toBeDefined();
      expect(Object.keys(rolledBackRequest)).not.toContain(
        'tool_operations_started',
      );
    });
  });
});
