import { HttpException, HttpStatus, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Knex } from 'knex';
import { AiContextService } from './ai-context.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiService } from './ai.service';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';

const mockGenerateContent = jest.fn();

jest.mock('@google/genai', () => {
  const actual = jest.requireActual('@google/genai');

  return {
    ...actual,
    GoogleGenAI: jest.fn().mockImplementation(() => ({
      models: {
        generateContent: (...args: unknown[]) => mockGenerateContent(...args),
      },
    })),
  };
});

function createQuery<T>(result: T) {
  return Object.assign(Promise.resolve(result), {
    findById: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    whereNull: jest.fn().mockReturnThis(),
    whereRaw: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    insert: jest.fn().mockResolvedValue(result),
    patch: jest.fn().mockResolvedValue(1),
  });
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
    getOrThrow: jest.fn().mockReturnValue('test-api-key'),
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
    historyLookup = createQuery(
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
      .mockReturnValueOnce(conversationUpdate as never);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(targetMessageLookup as never)
      .mockReturnValueOnce(historyLookup as never)
      .mockReturnValueOnce(assistantInsert as never);
  }

  beforeEach(() => {
    jest.clearAllMocks();
    mockGenerateContent.mockReset();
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
    contextService.getProjectContext.mockReset();
    setupRecoveryQueries();

    service = new AiService(
      config as unknown as ConfigService,
      knex as unknown as Knex,
      contextService as unknown as AiContextService,
      generationRequestService as unknown as AiGenerationRequestService,
    );
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('reconstructs history through the original user message and generates after transition commit', async () => {
    const cutoff = new Date('2026-01-02T00:00:00.000Z');
    mockGenerateContent.mockImplementationOnce(async () => {
      expect(transactionCommitCount).toBe(1);
      return { text: 'Recovered response' };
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
      'asc',
    );
    expect(historyLookup.orderBy).toHaveBeenNthCalledWith(2, 'id', 'asc');
    expect(
      generationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(trx, 'request-123', cutoff);
    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: [{ role: 'user', parts: [{ text: 'Original request' }] }],
      }),
    );
    expect(generationRequestService.completeRequest).toHaveBeenCalledWith(
      trx,
      'request-123',
      'assistant-message-123',
    );
  });

  it('does not call Gemini when the transition loses', async () => {
    generationRequestService.transitionToProviderStarted.mockResolvedValueOnce(
      false,
    );

    await service.recoverClaimedRequest(
      'request-123',
      new Date('2026-01-02T00:00:00.000Z'),
    );

    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(generationRequestService.completeRequest).not.toHaveBeenCalled();
    expect(generationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('does not call Gemini when the transition transaction fails', async () => {
    const commitError = new Error('Transition commit outcome uncertain');
    knex.transaction.mockRejectedValueOnce(commitError);

    await expect(
      service.recoverClaimedRequest(
        'request-123',
        new Date('2026-01-02T00:00:00.000Z'),
      ),
    ).rejects.toBe(commitError);

    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(generationRequestService.completeRequest).not.toHaveBeenCalled();
    expect(generationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('marks permanently missing conversation data failed without calling Gemini', async () => {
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
    expect(mockGenerateContent).not.toHaveBeenCalled();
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
    expect(mockGenerateContent).not.toHaveBeenCalled();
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
      expect(mockGenerateContent).not.toHaveBeenCalled();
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
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });
});
