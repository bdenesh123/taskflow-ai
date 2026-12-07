import { randomUUID } from 'node:crypto';
import knex from 'knex';
import { Model } from 'objection';
import testKnexConfig from '../knexfile.test';
import { AiGenerationRequestService } from '../src/ai/ai-generation-request.service';
import { AiGenerationRequest } from '../src/ai/models/ai-generation-request.model';
import { AiConversation } from '../src/ai/models/ai-conversation.model';
import { AiMessage } from '../src/ai/models/ai-message.model';
import { User } from '../src/users/models/user.model';

interface TestFixture {
  userId: string;
  conversationId: string;
  userMessageId: string;
}

const knexConnection = knex(testKnexConfig);
Model.knex(knexConnection);

const aiGenerationRequestService = new AiGenerationRequestService(
  knexConnection,
);
const createdUserIds: string[] = [];

async function createFixture(): Promise<TestFixture> {
  const user = await User.query(knexConnection).insert({
    name: 'AI generation request integration test',
    email: `ai-generation-request-${randomUUID()}@example.test`,
    password_hash: randomUUID(),
  });
  createdUserIds.push(user.id);

  const conversation = await AiConversation.query(knexConnection).insert({
    user_id: user.id,
    title: 'AI generation request integration test',
    deleted_at: null,
  });

  const userMessage = await AiMessage.query(knexConnection).insert({
    conversation_id: conversation.id,
    role: 'user',
    content: 'Integration test request',
  });

  return {
    userId: user.id,
    conversationId: conversation.id,
    userMessageId: userMessage.id,
  };
}

function createClaimFields(fixture: TestFixture, idempotencyKey: string) {
  return {
    user_id: fixture.userId,
    idempotency_key: idempotencyKey,
    request_hash: 'a'.repeat(64),
    conversation_id: fixture.conversationId,
    user_message_id: fixture.userMessageId,
  };
}

describe('AiGenerationRequestService PostgreSQL integration', () => {
  afterAll(async () => {
    try {
      if (createdUserIds.length > 0) {
        await knexConnection.transaction(async (trx) => {
          await AiGenerationRequest.query(trx)
            .delete()
            .whereIn('user_id', createdUserIds);
          await AiConversation.query(trx)
            .delete()
            .whereIn('user_id', createdUserIds);
          await User.query(trx).delete().whereIn('id', createdUserIds);
        });
      }
    } finally {
      await knexConnection.destroy();
    }
  });

  it('creates a generation request for a new user and idempotency key', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `claim-${randomUUID()}`);

    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );

    expect(claimedRequest).not.toBeNull();
    if (!claimedRequest) {
      throw new Error('Expected the new request claim to be inserted.');
    }

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(persistedRequest).toMatchObject({
      id: claimedRequest.id,
      ...fields,
      status: 'pending',
      processing_stage: 'claimed',
      assistant_message_id: null,
      error_code: null,
    });
  });

  it('returns null for a repeated claim without creating a duplicate', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `claim-${randomUUID()}`);

    const firstClaim = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    const repeatedClaim = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );

    expect(firstClaim).not.toBeNull();
    expect(repeatedClaim).toBeNull();
    if (!firstClaim) {
      throw new Error('Expected the initial request claim to be inserted.');
    }

    const persistedRequests = await AiGenerationRequest.query(
      knexConnection,
    ).where({
      user_id: fixture.userId,
      idempotency_key: fields.idempotency_key,
    });

    expect(persistedRequests).toHaveLength(1);
    expect(persistedRequests[0].id).toBe(firstClaim.id);
  });

  it('allows exactly one of two concurrent duplicate claims', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `claim-${randomUUID()}`);

    let readyTransactions = 0;
    let releaseTransactions!: () => void;
    const bothTransactionsReady = new Promise<void>((resolve) => {
      releaseTransactions = resolve;
    });
    const waitForBothTransactions = async (): Promise<void> => {
      readyTransactions += 1;
      if (readyTransactions === 2) {
        releaseTransactions();
      }
      await bothTransactionsReady;
    };

    const claimInTransaction = () =>
      knexConnection.transaction(async (trx) => {
        await waitForBothTransactions();
        return aiGenerationRequestService.claimRequest(trx, fields);
      });

    const claims = await Promise.all([
      claimInTransaction(),
      claimInTransaction(),
    ]);

    expect(claims.filter((claim) => claim !== null)).toHaveLength(1);
    expect(claims.filter((claim) => claim === null)).toHaveLength(1);

    const persistedRequests = await AiGenerationRequest.query(
      knexConnection,
    ).where({
      user_id: fixture.userId,
      idempotency_key: fields.idempotency_key,
    });

    expect(persistedRequests).toHaveLength(1);
  });

  it('allows the same idempotency key for different users', async () => {
    const [firstFixture, secondFixture] = await Promise.all([
      createFixture(),
      createFixture(),
    ]);
    const idempotencyKey = `shared-${randomUUID()}`;
    const firstFields = createClaimFields(firstFixture, idempotencyKey);
    const secondFields = createClaimFields(secondFixture, idempotencyKey);

    const claims = await Promise.all([
      knexConnection.transaction((trx) =>
        aiGenerationRequestService.claimRequest(trx, firstFields),
      ),
      knexConnection.transaction((trx) =>
        aiGenerationRequestService.claimRequest(trx, secondFields),
      ),
    ]);

    expect(claims[0]).not.toBeNull();
    expect(claims[1]).not.toBeNull();

    const persistedRequests = await AiGenerationRequest.query(knexConnection)
      .where('idempotency_key', idempotencyKey)
      .whereIn('user_id', [firstFixture.userId, secondFixture.userId]);

    expect(persistedRequests).toHaveLength(2);
    expect(persistedRequests.map((request) => request.user_id).sort()).toEqual(
      [firstFixture.userId, secondFixture.userId].sort(),
    );
  });

  it('rolls back a claim when its transaction throws', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `rollback-${randomUUID()}`);
    const rollbackError = new Error('Deliberate integration-test rollback');

    const transaction = knexConnection.transaction(async (trx) => {
      const claimedRequest = await aiGenerationRequestService.claimRequest(
        trx,
        fields,
      );
      if (!claimedRequest) {
        throw new Error('Expected the request claim before rollback.');
      }
      throw rollbackError;
    });

    await expect(transaction).rejects.toBe(rollbackError);

    const persistedRequests = await AiGenerationRequest.query(
      knexConnection,
    ).where({
      user_id: fixture.userId,
      idempotency_key: fields.idempotency_key,
    });

    expect(persistedRequests).toHaveLength(0);
  });

  it('lists only stale claimed requests in created_at and id order within the batch limit', async () => {
    const fixture = await createFixture();
    const createRequest = async (label: string) => {
      const userMessage = await AiMessage.query(knexConnection).insert({
        conversation_id: fixture.conversationId,
        role: 'user',
        content: `Integration test request for ${label}`,
      });
      const request = await knexConnection.transaction((trx) =>
        aiGenerationRequestService.claimRequest(trx, {
          ...createClaimFields(fixture, `${label}-${randomUUID()}`),
          user_message_id: userMessage.id,
        }),
      );
      if (!request) {
        throw new Error(`Expected the ${label} request to be claimed.`);
      }
      return request;
    };

    const firstAtSameTimestamp = await createRequest('stale-first');
    const secondAtSameTimestamp = await createRequest('stale-second');
    const staleLater = await createRequest('stale-later');
    const freshClaimed = await createRequest('fresh-claimed');
    const providerStarted = await createRequest('stale-provider-started');
    const completed = await createRequest('stale-completed');
    const failed = await createRequest('stale-failed');

    expect(BigInt(firstAtSameTimestamp.id)).toBeLessThan(
      BigInt(secondAtSameTimestamp.id),
    );

    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.transitionToProviderStarted(
          trx,
          providerStarted.id,
        ),
      ),
    ).toBe(true);
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.transitionToProviderStarted(
          trx,
          completed.id,
        ),
      ),
    ).toBe(true);
    const assistantMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: fixture.conversationId,
      role: 'assistant',
      content: 'Completed request response',
    });
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.completeRequest(
          trx,
          completed.id,
          assistantMessage.id,
        ),
      ),
    ).toBe(1);
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.transitionToProviderStarted(trx, failed.id),
      ),
    ).toBe(true);
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.failRequest(
          trx,
          failed.id,
          'provider_error',
        ),
      ),
    ).toBe(1);

    const cutoff = new Date('2000-03-02T00:00:00.000Z');
    const createdAtByRequest = [
      [firstAtSameTimestamp, new Date('2000-03-01T00:00:00.000Z')],
      [secondAtSameTimestamp, new Date('2000-03-01T00:00:00.000Z')],
      [staleLater, new Date('2000-03-02T00:00:00.000Z')],
      [freshClaimed, new Date('2000-03-02T00:00:00.001Z')],
      [providerStarted, new Date('2000-03-01T00:00:00.000Z')],
      [completed, new Date('2000-03-01T00:00:00.000Z')],
      [failed, new Date('2000-03-01T00:00:00.000Z')],
    ] as const;
    for (const [request, createdAt] of createdAtByRequest) {
      await AiGenerationRequest.query(knexConnection)
        .where('id', request.id)
        .patch({ created_at: createdAt });
    }

    const allMatchingRequests =
      await aiGenerationRequestService.listStaleClaimedRequests(cutoff, 10);
    expect(allMatchingRequests.map((request) => request.id)).toEqual([
      firstAtSameTimestamp.id,
      secondAtSameTimestamp.id,
      staleLater.id,
    ]);

    const limitedRequests =
      await aiGenerationRequestService.listStaleClaimedRequests(cutoff, 2);
    expect(limitedRequests.map((request) => request.id)).toEqual([
      firstAtSameTimestamp.id,
      secondAtSameTimestamp.id,
    ]);
  });

  it('completes a pending request and records its assistant message', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `complete-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const assistantMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: fixture.conversationId,
      role: 'assistant',
      content: 'Integration test assistant response',
    });
    const previousUpdatedAt = new Date('2000-01-01T00:00:00.000Z');
    await AiGenerationRequest.query(knexConnection)
      .where('id', claimedRequest.id)
      .patch({ updated_at: previousUpdatedAt });

    const transitionUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionUpdated).toBe(true);

    const updatedRows = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.completeRequest(
        trx,
        claimedRequest.id,
        assistantMessage.id,
      ),
    );

    expect(updatedRows).toBe(1);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(persistedRequest).toMatchObject({
      status: 'completed',
      processing_stage: null,
      assistant_message_id: assistantMessage.id,
    });
    expect(persistedRequest?.updated_at.getTime()).toBeGreaterThan(
      previousUpdatedAt.getTime(),
    );
  });

  it('only completes pending requests once', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `complete-once-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const firstAssistantMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: fixture.conversationId,
      role: 'assistant',
      content: 'First integration test response',
    });
    const secondAssistantMessage = await AiMessage.query(knexConnection).insert(
      {
        conversation_id: fixture.conversationId,
        role: 'assistant',
        content: 'Second integration test response',
      },
    );

    const transitionUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionUpdated).toBe(true);

    const firstUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.completeRequest(
        trx,
        claimedRequest.id,
        firstAssistantMessage.id,
      ),
    );
    const secondUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.completeRequest(
        trx,
        claimedRequest.id,
        secondAssistantMessage.id,
      ),
    );

    expect(firstUpdate).toBe(1);
    expect(secondUpdate).toBe(0);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(persistedRequest?.assistant_message_id).toBe(
      firstAssistantMessage.id,
    );
    expect(persistedRequest?.processing_stage).toBeNull();
  });

  it('persists a failure for a pending request', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `fail-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const transitionUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionUpdated).toBe(true);

    const updatedRows = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failRequest(
        trx,
        claimedRequest.id,
        'provider_error',
      ),
    );

    expect(updatedRows).toBe(1);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(persistedRequest).toMatchObject({
      status: 'failed',
      processing_stage: null,
      error_code: 'provider_error',
    });
  });

  it('only fails pending requests once', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `fail-once-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const transitionUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionUpdated).toBe(true);

    const firstUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failRequest(
        trx,
        claimedRequest.id,
        'provider_error',
      ),
    );
    const secondUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failRequest(
        trx,
        claimedRequest.id,
        'rate_limited',
      ),
    );

    expect(firstUpdate).toBe(1);
    expect(secondUpdate).toBe(0);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(persistedRequest?.error_code).toBe('provider_error');
    expect(persistedRequest?.processing_stage).toBeNull();
  });

  it('fails a pending claimed request and clears its processing stage', async () => {
    const fixture = await createFixture();
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(
        trx,
        createClaimFields(fixture, `fail-claimed-${randomUUID()}`),
      ),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const updatedRows = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failClaimedRequest(
        trx,
        claimedRequest.id,
        'unexpected_error',
      ),
    );
    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);

    expect(updatedRows).toBe(1);
    expect(persistedRequest).toMatchObject({
      status: 'failed',
      processing_stage: null,
      error_code: 'unexpected_error',
    });
  });

  it('only fails pending claimed requests and preserves ineligible request state', async () => {
    const fixture = await createFixture();
    const providerStartedMessage = await AiMessage.query(knexConnection).insert(
      {
        conversation_id: fixture.conversationId,
        role: 'user',
        content: 'Provider started request',
      },
    );
    const providerStartedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, {
        ...createClaimFields(fixture, `fail-claimed-started-${randomUUID()}`),
        user_message_id: providerStartedMessage.id,
      }),
    );
    if (!providerStartedRequest) {
      throw new Error('Expected the provider_started request to be claimed.');
    }
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.transitionToProviderStarted(
          trx,
          providerStartedRequest.id,
        ),
      ),
    ).toBe(true);

    const providerStartedBefore = await AiGenerationRequest.query(
      knexConnection,
    ).findById(providerStartedRequest.id);
    const providerStartedUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failClaimedRequest(
        trx,
        providerStartedRequest.id,
        'unexpected_error',
      ),
    );
    const providerStartedAfter = await AiGenerationRequest.query(
      knexConnection,
    ).findById(providerStartedRequest.id);

    expect(providerStartedUpdate).toBe(0);
    expect(providerStartedAfter).toMatchObject({
      status: providerStartedBefore?.status,
      processing_stage: providerStartedBefore?.processing_stage,
      error_code: providerStartedBefore?.error_code,
      updated_at: providerStartedBefore?.updated_at,
    });

    const terminalMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: fixture.conversationId,
      role: 'user',
      content: 'Terminal request',
    });
    const terminalRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, {
        ...createClaimFields(fixture, `fail-claimed-terminal-${randomUUID()}`),
        user_message_id: terminalMessage.id,
      }),
    );
    if (!terminalRequest) {
      throw new Error('Expected the terminal request to be claimed.');
    }
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.transitionToProviderStarted(
          trx,
          terminalRequest.id,
        ),
      ),
    ).toBe(true);
    expect(
      await knexConnection.transaction((trx) =>
        aiGenerationRequestService.failRequest(
          trx,
          terminalRequest.id,
          'provider_error',
        ),
      ),
    ).toBe(1);

    const terminalBefore = await AiGenerationRequest.query(
      knexConnection,
    ).findById(terminalRequest.id);
    const terminalUpdate = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failClaimedRequest(
        trx,
        terminalRequest.id,
        'unexpected_error',
      ),
    );
    const terminalAfter = await AiGenerationRequest.query(
      knexConnection,
    ).findById(terminalRequest.id);

    expect(terminalUpdate).toBe(0);
    expect(terminalAfter).toMatchObject({
      status: terminalBefore?.status,
      processing_stage: terminalBefore?.processing_stage,
      error_code: terminalBefore?.error_code,
      updated_at: terminalBefore?.updated_at,
    });
  });

  it('transitions an old claimed request using an inclusive stale cutoff', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `stale-old-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const staleCutoff = new Date('2026-01-01T12:00:00.000Z');
    await AiGenerationRequest.query(knexConnection)
      .where('id', claimedRequest.id)
      .patch({ created_at: new Date('2026-01-01T12:00:00.000Z') });

    const transitioned = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
        staleCutoff,
      ),
    );
    expect(transitioned).toBe(true);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'pending',
      processing_stage: 'provider_started',
    });
  });

  it('does not transition a fresh claimed request with a stale cutoff', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `stale-fresh-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const staleCutoff = new Date('2025-01-01T12:00:00.000Z');
    await AiGenerationRequest.query(knexConnection)
      .where('id', claimedRequest.id)
      .patch({ created_at: new Date('2026-01-01T12:00:00.000Z') });

    const transitioned = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
        staleCutoff,
      ),
    );
    expect(transitioned).toBe(false);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'pending',
      processing_stage: 'claimed',
    });
  });

  it('does not transition a request already in provider_started', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `started-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const firstTransition = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(firstTransition).toBe(true);

    const secondTransition = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(secondTransition).toBe(false);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'pending',
      processing_stage: 'provider_started',
    });
  });

  it('does not transition a terminal request', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(fixture, `terminal-${randomUUID()}`);
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const transitionUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionUpdated).toBe(true);

    const failUpdated = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.failRequest(
        trx,
        claimedRequest.id,
        'provider_error',
      ),
    );
    expect(failUpdated).toBe(1);

    const transitionAfterTerminal = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.transitionToProviderStarted(
        trx,
        claimedRequest.id,
      ),
    );
    expect(transitionAfterTerminal).toBe(false);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'failed',
      processing_stage: null,
    });
  });

  it('allows exactly one concurrent transition to provider_started', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(
      fixture,
      `transition-concurrent-${randomUUID()}`,
    );
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    let readyTransactions = 0;
    let releaseTransactions!: () => void;
    const bothTransactionsReady = new Promise<void>((resolve) => {
      releaseTransactions = resolve;
    });
    const waitForBothTransactions = async (): Promise<void> => {
      readyTransactions += 1;
      if (readyTransactions === 2) {
        releaseTransactions();
      }
      await bothTransactionsReady;
    };

    const transitionInTransaction = () =>
      knexConnection.transaction(async (trx) => {
        await waitForBothTransactions();
        return aiGenerationRequestService.transitionToProviderStarted(
          trx,
          claimedRequest.id,
        );
      });

    const transitionResults = await Promise.allSettled([
      transitionInTransaction(),
      transitionInTransaction(),
    ]);

    expect(
      transitionResults.every((result) => result.status === 'fulfilled'),
    ).toBe(true);

    const transitions = transitionResults.map((result) => {
      if (result.status !== 'fulfilled') {
        throw result.reason;
      }
      return result.value;
    });
    expect(transitions.filter((transition) => transition)).toHaveLength(1);
    expect(transitions.filter((transition) => !transition)).toHaveLength(1);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'pending',
      processing_stage: 'provider_started',
    });
  });

  it('rolls back a provider_started transition transaction', async () => {
    const fixture = await createFixture();
    const fields = createClaimFields(
      fixture,
      `transition-rollback-${randomUUID()}`,
    );
    const claimedRequest = await knexConnection.transaction((trx) =>
      aiGenerationRequestService.claimRequest(trx, fields),
    );
    if (!claimedRequest) {
      throw new Error('Expected the request claim to be inserted.');
    }

    const rollbackError = new Error('Deliberate provider transition rollback');
    const transaction = knexConnection.transaction(async (trx) => {
      const transitioned =
        await aiGenerationRequestService.transitionToProviderStarted(
          trx,
          claimedRequest.id,
        );
      expect(transitioned).toBe(true);
      throw rollbackError;
    });

    await expect(transaction).rejects.toBe(rollbackError);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(claimedRequest.id);
    expect(persistedRequest).toMatchObject({
      status: 'pending',
      processing_stage: 'claimed',
    });
  });
});
