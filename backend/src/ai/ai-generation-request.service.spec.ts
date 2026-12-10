import {
  ConflictException,
  InternalServerErrorException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { KNEX_CONNECTION } from '../database/database.constants';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';
import { Knex } from 'knex';

function createInsertQuery(result: AiGenerationRequest) {
  return {
    insert: jest.fn().mockReturnThis(),
    onConflict: jest.fn().mockReturnThis(),
    ignore: jest.fn().mockReturnThis(),
    returning: jest.fn().mockResolvedValue(result),
  };
}

function createFindOneQuery(result: AiGenerationRequest | null) {
  return {
    findOne: jest.fn().mockResolvedValue(result),
  };
}

function createFindByIdQuery(result: AiGenerationRequest | null) {
  return {
    findById: jest.fn().mockResolvedValue(result),
  };
}

function createListQuery(result: AiGenerationRequest[]) {
  return Object.assign(Promise.resolve(result), {
    where: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue(result),
  });
}

function createUpdateQuery(result = 1) {
  return Object.assign(Promise.resolve(result), {
    where: jest.fn().mockReturnThis(),
    whereIn: jest.fn().mockReturnThis(),
    patch: jest.fn().mockResolvedValue(result),
  });
}

function createMessageQuery(result: AiMessage | null) {
  return {
    findById: jest.fn().mockResolvedValue(result),
  };
}

function createRequest(
  overrides: Partial<AiGenerationRequest> = {},
): AiGenerationRequest {
  return Object.assign(new AiGenerationRequest(), {
    id: 'request-123',
    user_id: 'user-123',
    idempotency_key: 'key-123',
    request_hash: 'hash-123',
    conversation_id: 'conversation-123',
    user_message_id: 'user-message-123',
    assistant_message_id: 'assistant-message-123',
    status: 'completed',
    tool_operations_started: false,
    error_code: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  });
}

function createAssistantMessage(overrides: Partial<AiMessage> = {}): AiMessage {
  return Object.assign(new AiMessage(), {
    id: 'assistant-message-123',
    conversation_id: 'conversation-123',
    role: 'assistant',
    content: 'Generated response',
    created_at: new Date(),
    ...overrides,
  });
}

describe('AiGenerationRequestService', () => {
  let service: AiGenerationRequestService;
  const mockKnex = {};

  beforeEach(async () => {
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiGenerationRequestService,
        { provide: KNEX_CONNECTION, useValue: mockKnex },
      ],
    }).compile();

    service = module.get<AiGenerationRequestService>(
      AiGenerationRequestService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('inserts and returns a newly claimed request', async () => {
    const trx = {} as Knex.Transaction;
    const fields = {
      user_id: 'user-123',
      idempotency_key: 'key-123',
      request_hash: 'a'.repeat(64),
      conversation_id: 'conversation-123',
      user_message_id: 'message-123',
    };
    const insertedRequest = Object.assign(new AiGenerationRequest(), {
      id: 'request-123',
      ...fields,
    });
    const queryBuilder = createInsertQuery(insertedRequest);
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(service.claimRequest(trx, fields)).resolves.toBe(
      insertedRequest,
    );

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(queryBuilder.insert).toHaveBeenCalledWith({
      ...fields,
      status: 'pending',
      processing_stage: 'claimed',
    });
    expect(queryBuilder.onConflict).toHaveBeenCalledWith([
      'user_id',
      'idempotency_key',
    ]);
    expect(queryBuilder.ignore).toHaveBeenCalledTimes(1);
    expect(queryBuilder.returning).toHaveBeenCalledWith('*');
  });

  it('returns null when the idempotency key already exists', async () => {
    const trx = {} as Knex.Transaction;
    const fields = {
      user_id: 'user-123',
      idempotency_key: 'key-123',
      request_hash: 'a'.repeat(64),
      conversation_id: 'conversation-123',
      user_message_id: 'message-123',
    };
    const queryBuilder = createInsertQuery(new AiGenerationRequest());
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(service.claimRequest(trx, fields)).resolves.toBeNull();

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(queryBuilder.insert).toHaveBeenCalledWith({
      ...fields,
      status: 'pending',
      processing_stage: 'claimed',
    });
    expect(queryBuilder.onConflict).toHaveBeenCalledWith([
      'user_id',
      'idempotency_key',
    ]);
    expect(queryBuilder.ignore).toHaveBeenCalledTimes(1);
  });

  it('transitions a claimed request to provider_started', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.transitionToProviderStarted(trx, 'request-123'),
    ).resolves.toBe(true);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenNthCalledWith(1, 'id', 'request-123');
    expect(queryBuilder.where).toHaveBeenNthCalledWith(2, 'status', 'pending');
    expect(queryBuilder.where).toHaveBeenNthCalledWith(
      3,
      'processing_stage',
      'claimed',
    );
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      processing_stage: 'provider_started',
      updated_at: expect.any(Date),
    });
  });

  it('applies a stale cutoff when transitioning a claimed request', async () => {
    const trx = {} as Knex.Transaction;
    const staleCutoff = new Date('2026-12-04T00:00:00.000Z');
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.transitionToProviderStarted(trx, 'request-123', staleCutoff),
    ).resolves.toBe(true);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'created_at',
      '<=',
      staleCutoff,
    );
  });

  it('returns false when the request is no longer claimed', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery(0);
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.transitionToProviderStarted(trx, 'request-123'),
    ).resolves.toBe(false);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'processing_stage',
      'claimed',
    );
  });

  it('rejects a transition that updates more than one request', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery(2);
    jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.transitionToProviderStarted(trx, 'request-123'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('completes a request using the supplied transaction', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.completeRequest(trx, 'request-123', 'assistant-message-123'),
    ).resolves.toBe(1);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith('id', 'request-123');
    expect(queryBuilder.where).toHaveBeenCalledWith('status', 'pending');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'processing_stage',
      'provider_started',
    );
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      assistant_message_id: 'assistant-message-123',
      status: 'completed',
      processing_stage: null,
      updated_at: expect.any(Date),
    });
  });

  it('fails a request using the supplied transaction and safe error code', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.failRequest(trx, 'request-123', 'provider_error'),
    ).resolves.toBe(1);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith('id', 'request-123');
    expect(queryBuilder.where).toHaveBeenCalledWith('status', 'pending');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'processing_stage',
      'provider_started',
    );
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      status: 'failed',
      processing_stage: null,
      error_code: 'provider_error',
      updated_at: expect.any(Date),
    });
  });

  it('claims a retry only from an eligible failed request without tool operations', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(service.claimTransientRetry(trx, 'request-123')).resolves.toBe(
      1,
    );

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith('id', 'request-123');
    expect(queryBuilder.where).toHaveBeenCalledWith('status', 'failed');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'tool_operations_started',
      false,
    );
    expect(queryBuilder.whereIn).toHaveBeenCalledWith('error_code', [
      'provider_unavailable',
      'rate_limited',
    ]);
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      status: 'pending',
      processing_stage: 'claimed',
      error_code: null,
      updated_at: expect.any(Date),
    });
  });

  it('marks tool operations before they execute', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.markToolOperationsStarted(trx, 'request-123'),
    ).resolves.toBe(1);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenCalledWith('id', 'request-123');
    expect(queryBuilder.where).toHaveBeenCalledWith('status', 'pending');
    expect(queryBuilder.where).toHaveBeenCalledWith(
      'processing_stage',
      'provider_started',
    );
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      tool_operations_started: true,
      updated_at: expect.any(Date),
    });
  });

  it('fails only a claimed request and clears its processing stage', async () => {
    const trx = {} as Knex.Transaction;
    const queryBuilder = createUpdateQuery();
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.failClaimedRequest(trx, 'request-123', 'unexpected_error'),
    ).resolves.toBe(1);

    expect(querySpy).toHaveBeenCalledWith(trx);
    expect(queryBuilder.where).toHaveBeenNthCalledWith(1, 'id', 'request-123');
    expect(queryBuilder.where).toHaveBeenNthCalledWith(2, 'status', 'pending');
    expect(queryBuilder.where).toHaveBeenNthCalledWith(
      3,
      'processing_stage',
      'claimed',
    );
    expect(queryBuilder.patch).toHaveBeenCalledWith({
      status: 'failed',
      processing_stage: null,
      error_code: 'unexpected_error',
      updated_at: expect.any(Date),
    });
  });

  it('finds a generation request by ID', async () => {
    const request = createRequest({ status: 'pending' });
    const queryBuilder = createFindByIdQuery(request);
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(service.findById(request.id)).resolves.toBe(request);

    expect(querySpy).toHaveBeenCalledWith(mockKnex);
    expect(queryBuilder.findById).toHaveBeenCalledWith(request.id);
  });

  it('lists stale claimed requests in bounded oldest-first order', async () => {
    const cutoff = new Date('2026-12-07T10:00:00.000Z');
    const requests = [createRequest({ status: 'pending' })];
    const queryBuilder = createListQuery(requests);
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(service.listStaleClaimedRequests(cutoff, 5)).resolves.toBe(
      requests,
    );

    expect(querySpy).toHaveBeenCalledWith(mockKnex);
    expect(queryBuilder.where).toHaveBeenNthCalledWith(1, 'status', 'pending');
    expect(queryBuilder.where).toHaveBeenNthCalledWith(
      2,
      'processing_stage',
      'claimed',
    );
    expect(queryBuilder.where).toHaveBeenNthCalledWith(
      3,
      'created_at',
      '<=',
      cutoff,
    );
    expect(queryBuilder.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'asc',
    );
    expect(queryBuilder.orderBy).toHaveBeenNthCalledWith(2, 'id', 'asc');
    expect(queryBuilder.limit).toHaveBeenCalledWith(5);
  });

  it('returns the request matching the user and idempotency key', async () => {
    const userId = 'user-123';
    const idempotencyKey = 'key-123';
    const request = Object.assign(new AiGenerationRequest(), {
      id: 'request-123',
      user_id: userId,
      idempotency_key: idempotencyKey,
    });
    const queryBuilder = createFindOneQuery(request);
    const querySpy = jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.findByIdempotencyKey(userId, idempotencyKey),
    ).resolves.toBe(request);

    expect(querySpy).toHaveBeenCalledWith(mockKnex);
    expect(queryBuilder.findOne).toHaveBeenCalledWith({
      user_id: userId,
      idempotency_key: idempotencyKey,
    });
  });

  it('returns undefined when the user and idempotency key have no match', async () => {
    const queryBuilder = createFindOneQuery(null);
    jest
      .spyOn(AiGenerationRequest, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.findByIdempotencyKey('user-123', 'unknown-key'),
    ).resolves.toBeUndefined();
  });

  it('throws ConflictException when the request hash differs', async () => {
    await expect(
      service.evaluateExistingRequest(createRequest(), 'different-hash'),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('returns pending for a matching pending request', async () => {
    await expect(
      service.evaluateExistingRequest(
        createRequest({ status: 'pending' }),
        'hash-123',
      ),
    ).resolves.toEqual({ status: 'pending' });
  });

  it('returns the stored error code for a matching failed request', async () => {
    await expect(
      service.evaluateExistingRequest(
        createRequest({ status: 'failed', error_code: 'rate_limited' }),
        'hash-123',
      ),
    ).resolves.toEqual({ status: 'failed', error_code: 'rate_limited' });
  });

  it('returns the content of the associated assistant message', async () => {
    const request = createRequest();
    const queryBuilder = createMessageQuery(createAssistantMessage());
    const querySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReturnValue(queryBuilder as never);

    await expect(
      service.evaluateExistingRequest(request, 'hash-123'),
    ).resolves.toEqual({
      status: 'completed',
      response: 'Generated response',
    });

    expect(querySpy).toHaveBeenCalledWith(mockKnex);
    expect(queryBuilder.findById).toHaveBeenCalledWith(
      request.assistant_message_id,
    );
  });

  it('throws InternalServerErrorException when the assistant message is missing', async () => {
    const queryBuilder = createMessageQuery(null);
    jest.spyOn(AiMessage, 'query').mockReturnValue(queryBuilder as never);

    await expect(
      service.evaluateExistingRequest(createRequest(), 'hash-123'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('rejects a message belonging to a different conversation', async () => {
    const queryBuilder = createMessageQuery(
      createAssistantMessage({ conversation_id: 'another-conversation' }),
    );
    jest.spyOn(AiMessage, 'query').mockReturnValue(queryBuilder as never);

    await expect(
      service.evaluateExistingRequest(createRequest(), 'hash-123'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('rejects a message that is not from the assistant', async () => {
    const queryBuilder = createMessageQuery(
      createAssistantMessage({ role: 'user' }),
    );
    jest.spyOn(AiMessage, 'query').mockReturnValue(queryBuilder as never);

    await expect(
      service.evaluateExistingRequest(createRequest(), 'hash-123'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });

  it('rejects an assistant message with empty content', async () => {
    const queryBuilder = createMessageQuery(
      createAssistantMessage({ content: '' }),
    );
    jest.spyOn(AiMessage, 'query').mockReturnValue(queryBuilder as never);

    await expect(
      service.evaluateExistingRequest(createRequest(), 'hash-123'),
    ).rejects.toBeInstanceOf(InternalServerErrorException);
  });
});
