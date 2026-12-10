import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Knex } from 'knex';
import { AiContextService } from './ai-context.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiToolExecutor } from './ai-tool.executor';
import { AiService } from './ai.service';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';

const mockResponsesCreate = jest.fn();
const mockOpenAiClient = {
  responses: {
    create: (...args: unknown[]) => mockResponsesCreate(...args),
  },
};

function createTextResponse(output_text: string) {
  return { output: [], output_text };
}

function createQuery<T>(result: T) {
  return Object.assign(Promise.resolve(result), {
    findById: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    whereNull: jest.fn().mockReturnThis(),
    whereRaw: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    forUpdate: jest.fn().mockReturnThis(),
    insert: jest.fn().mockResolvedValue(result),
    patch: jest.fn().mockResolvedValue(1),
  });
}

function createFilteredHistoryQuery(
  rows: Array<{
    id: string;
    role: string;
    content: string;
    created_at: Date;
  }>,
) {
  let selectedRows = rows;
  const query = {
    where: jest.fn().mockReturnThis(),
    whereRaw: jest.fn(
      (_predicate: string, values: [Date, Date, string]) => {
        const [beforeDate, equalDate, throughId] = values;
        selectedRows = selectedRows.filter((row) => {
          const createdAt = row.created_at.getTime();
          return (
            createdAt < beforeDate.getTime() ||
            (createdAt === equalDate.getTime() &&
              BigInt(row.id) <= BigInt(throughId))
          );
        });
        return query;
      },
    ),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn((limit: number) =>
      Promise.resolve(selectedRows.slice(0, limit)),
    ),
  };
  return query;
}

function createClaimedRequest(): AiGenerationRequest {
  return Object.assign(new AiGenerationRequest(), {
    id: 'request-123',
    user_id: 'user-123',
    idempotency_key: 'key-123',
    request_hash: 'hash-123',
    conversation_id: 'conversation-123',
    user_message_id: 'user-message-123',
    assistant_message_id: null,
    status: 'pending',
    processing_stage: 'claimed',
    error_code: null,
    created_at: new Date('2026-01-01T00:00:00.000Z'),
    updated_at: new Date('2026-01-01T00:00:00.000Z'),
  });
}

describe('AiService stale request recovery', () => {
  const trx = {};
  const config = {
    get: jest.fn().mockReturnValue(undefined),
  };
  const contextService = {
    getProjectContext: jest.fn(),
  };
  const generationRequestService = {
    findById: jest.fn(),
    transitionToProviderStarted: jest.fn(),
    completeRequest: jest.fn(),
    failRequest: jest.fn(),
    failClaimedRequest: jest.fn(),
  };
  const toolExecutor = {
    execute: jest.fn(),
  };
  let transactionCommitCount: number;
  let knex: { transaction: jest.Mock };
  let service: AiService;
  let conversationLookup: ReturnType<typeof createQuery<unknown>>;
  let conversationUpdate: ReturnType<typeof createQuery<unknown>>;
  let targetMessageLookup: ReturnType<typeof createQuery<unknown>>;
  let historyLookup: ReturnType<typeof createQuery<unknown>>;
  let assistantInsert: ReturnType<typeof createQuery<unknown>>;

  function setupRecoveryQueries(options?: {
    conversation?: unknown;
    targetMessage?: unknown;
    history?: unknown[];
    historyQuery?: ReturnType<typeof createQuery<unknown>>;
  }): void {
    const conversationResult =
      options && 'conversation' in options
        ? options.conversation
        : {
            id: 'conversation-123',
            user_id: 'user-123',
            project_id: null,
            deleted_at: null,
          };
    conversationLookup = createQuery(conversationResult);
    conversationUpdate = createQuery(1);
    targetMessageLookup = createQuery(
      options?.targetMessage ?? {
        id: 'user-message-123',
        conversation_id: 'conversation-123',
        role: 'user',
        content: 'Original request',
        created_at: new Date('2026-01-01T00:00:01.000Z'),
      },
    );
    historyLookup =
      options?.historyQuery ??
      createQuery(
        options?.history ?? [
          {
            id: 'user-message-123',
            role: 'user',
            content: 'Original request',
          },
        ],
      );
    assistantInsert = createQuery({
      id: 'assistant-message-123',
    });

    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookup as never)
      .mockReturnValue(conversationUpdate as never);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(targetMessageLookup as never)
      .mockReturnValueOnce(historyLookup as never)
      .mockReturnValueOnce(assistantInsert as never);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockResponsesCreate.mockReset();
    transactionCommitCount = 0;
    knex = {
      transaction: jest.fn(async (callback) => {
        const result = await callback(trx);
        transactionCommitCount += 1;
        return result;
      }),
    };
    generationRequestService.findById.mockResolvedValue(createClaimedRequest());
    generationRequestService.transitionToProviderStarted.mockResolvedValue(
      true,
    );
    generationRequestService.completeRequest.mockResolvedValue(1);
    generationRequestService.failRequest.mockResolvedValue(1);
    generationRequestService.failClaimedRequest.mockResolvedValue(1);
    toolExecutor.execute.mockReset().mockResolvedValue([]);
    contextService.getProjectContext.mockReset();
    setupRecoveryQueries();

    service = new AiService(
      config as unknown as ConfigService,
      knex as unknown as Knex,
      contextService as unknown as AiContextService,
      generationRequestService as unknown as AiGenerationRequestService,
      toolExecutor as unknown as AiToolExecutor,
      mockOpenAiClient as never,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reconstructs history through the original user message and generates after transition commit', async () => {
    const cutoff = new Date('2026-01-02T00:00:00.000Z');
    mockResponsesCreate.mockImplementationOnce(async () => {
      expect(transactionCommitCount).toBe(1);
      return createTextResponse('Recovered response');
    });

    await service.recoverClaimedRequest('request-123', cutoff);

    expect(historyLookup.whereRaw).toHaveBeenCalledWith(
      '(created_at < ? OR (created_at = ? AND id <= ?))',
      [
        new Date('2026-01-01T00:00:01.000Z'),
        new Date('2026-01-01T00:00:01.000Z'),
        'user-message-123',
      ],
    );
    expect(historyLookup.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'desc',
    );
    expect(historyLookup.orderBy).toHaveBeenNthCalledWith(2, 'id', 'desc');
    expect(historyLookup.limit).toHaveBeenCalledWith(20);
    expect(
      generationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(trx, 'request-123', cutoff);
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [{ role: 'user', content: 'Original request' }],
      }),
    );
    expect(generationRequestService.completeRequest).toHaveBeenCalledWith(
      trx,
      'request-123',
      'assistant-message-123',
    );
  });

  it('limits recovered history and excludes messages after the original request', async () => {
    const originalMessageDate = new Date('2026-01-01T00:00:25.000Z');
    const laterMessage = {
      id: '26',
      role: 'assistant',
      content: 'Message after the original request',
      created_at: new Date('2026-01-01T00:00:26.000Z'),
    };
    const newestMessages = Array.from({ length: 20 }, (_, index) => {
      const sequence = 25 - index;
      return {
        id: String(sequence),
        role: sequence === 25 || sequence % 2 === 1 ? 'user' : 'assistant',
        content: sequence === 25 ? 'Original request' : `Message ${sequence}`,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)),
      };
    });
    setupRecoveryQueries({
      targetMessage: {
        id: '25',
        conversation_id: 'conversation-123',
        role: 'user',
        content: 'Original request',
        created_at: originalMessageDate,
      },
      historyQuery: createFilteredHistoryQuery([
        laterMessage,
        ...newestMessages,
      ]) as never,
    });
    generationRequestService.findById.mockResolvedValue(
      Object.assign(createClaimedRequest(), { user_message_id: '25' }),
    );
    mockResponsesCreate.mockResolvedValue(
      createTextResponse('Recovered response'),
    );

    await service.recoverClaimedRequest(
      'request-123',
      new Date('2026-01-02T00:00:00.000Z'),
    );

    expect(historyLookup.whereRaw).toHaveBeenCalledWith(
      '(created_at < ? OR (created_at = ? AND id <= ?))',
      [originalMessageDate, originalMessageDate, '25'],
    );
    expect(historyLookup.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'desc',
    );
    expect(historyLookup.orderBy).toHaveBeenNthCalledWith(2, 'id', 'desc');
    expect(historyLookup.limit).toHaveBeenCalledWith(20);
    const providerInput = mockResponsesCreate.mock.calls[0][0]
      .input as Array<{ role: string; content: string }>;
    expect(providerInput).toHaveLength(19);
    expect(providerInput[0].content).toBe('Message 7');
    expect(providerInput.at(-1)).toEqual({
      role: 'user',
      content: 'Original request',
    });
    expect(
      providerInput.some((item) => item.content === laterMessage.content),
    ).toBe(false);
    expect(providerInput.map((item) => item.content)).toEqual(
      Array.from({ length: 19 }, (_, index) =>
        index === 18 ? 'Original request' : `Message ${index + 7}`,
      ),
    );
  });

  it('does not call OpenAI when the transition loses', async () => {
    generationRequestService.transitionToProviderStarted.mockResolvedValueOnce(
      false,
    );

    await service.recoverClaimedRequest(
      'request-123',
      new Date('2026-01-02T00:00:00.000Z'),
    );

    expect(mockResponsesCreate).not.toHaveBeenCalled();
    expect(generationRequestService.completeRequest).not.toHaveBeenCalled();
    expect(generationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('does not call OpenAI when the transition transaction fails', async () => {
    const commitError = new Error('Transition commit outcome uncertain');
    knex.transaction.mockRejectedValueOnce(commitError);

    await expect(
      service.recoverClaimedRequest(
        'request-123',
        new Date('2026-01-02T00:00:00.000Z'),
      ),
    ).rejects.toBe(commitError);

    expect(mockResponsesCreate).not.toHaveBeenCalled();
    expect(generationRequestService.completeRequest).not.toHaveBeenCalled();
    expect(generationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('marks permanently missing conversation data failed without calling OpenAI', async () => {
    setupRecoveryQueries({ conversation: null });

    await service.recoverClaimedRequest(
      'request-123',
      new Date('2026-01-02T00:00:00.000Z'),
    );

    expect(generationRequestService.failClaimedRequest).toHaveBeenCalledWith(
      trx,
      'request-123',
      'unexpected_error',
    );
    expect(
      generationRequestService.transitionToProviderStarted,
    ).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('leaves transient preparation errors retryable', async () => {
    const databaseError = new Error('Database temporarily unavailable');
    setupRecoveryQueries({
      conversation: {
        id: 'conversation-123',
        user_id: 'user-123',
        project_id: 'project-123',
        deleted_at: null,
      },
    });
    contextService.getProjectContext.mockRejectedValue(databaseError);

    await expect(
      service.recoverClaimedRequest(
        'request-123',
        new Date('2026-01-02T00:00:00.000Z'),
      ),
    ).rejects.toBe(databaseError);

    expect(generationRequestService.failClaimedRequest).not.toHaveBeenCalled();
    expect(
      generationRequestService.transitionToProviderStarted,
    ).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it.each([HttpStatus.REQUEST_TIMEOUT, HttpStatus.TOO_MANY_REQUESTS])(
    'leaves transient HTTP %i preparation errors retryable',
    async (status) => {
      setupRecoveryQueries({
        conversation: {
          id: 'conversation-123',
          user_id: 'user-123',
          project_id: 'project-123',
          deleted_at: null,
        },
      });
      contextService.getProjectContext.mockRejectedValue(
        new HttpException('Temporary preparation failure', status),
      );

      await expect(
        service.recoverClaimedRequest(
          'request-123',
          new Date('2026-01-02T00:00:00.000Z'),
        ),
      ).rejects.toBeInstanceOf(HttpException);

      expect(
        generationRequestService.failClaimedRequest,
      ).not.toHaveBeenCalled();
      expect(
        generationRequestService.transitionToProviderStarted,
      ).not.toHaveBeenCalled();
      expect(mockResponsesCreate).not.toHaveBeenCalled();
    },
  );

  it('marks project access errors failed before transitioning', async () => {
    setupRecoveryQueries({
      conversation: {
        id: 'conversation-123',
        user_id: 'user-123',
        project_id: 'project-123',
        deleted_at: null,
      },
    });
    contextService.getProjectContext.mockRejectedValue(
      new NotFoundException('Project not found'),
    );

    await service.recoverClaimedRequest(
      'request-123',
      new Date('2026-01-02T00:00:00.000Z'),
    );

    expect(generationRequestService.failClaimedRequest).toHaveBeenCalledWith(
      trx,
      'request-123',
      'unexpected_error',
    );
    expect(
      generationRequestService.transitionToProviderStarted,
    ).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });
});
