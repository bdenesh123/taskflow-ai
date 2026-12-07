import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { ApiError, GoogleGenAI } from '@google/genai';
import { KNEX_CONNECTION } from '../database/database.constants';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';
import { AiContextService } from './ai-context.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { createAiRequestFingerprint } from './ai-request-fingerprint';
import { AiService } from './ai.service';

const mockGenerateContent = jest.fn();
const generalSystemInstruction =
  'You are Taskflow AI. Give concise, practical responses. Prefer short paragraphs and bullet points. Avoid unnecessary introductions, repetition, and lengthy explanations. Provide detailed explanations only when requested.';
const testIdempotencyKey = 'test-idempotency-key';

function createQueryBuilder(result: unknown) {
  return Object.assign(Promise.resolve(result), {
    insert: jest.fn().mockResolvedValue(result),
    findById: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    whereNull: jest.fn().mockReturnThis(),
    whereRaw: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    patch: jest.fn().mockResolvedValue(1),
  });
}

function createExistingRequest(
  overrides: Partial<AiGenerationRequest> = {},
): AiGenerationRequest {
  return Object.assign(new AiGenerationRequest(), {
    id: 'generation-request-123',
    user_id: 'user-123',
    idempotency_key: testIdempotencyKey,
    request_hash: createAiRequestFingerprint({
      message: 'Hello Gemini',
      conversation_id: 'conversation-replay',
    }),
    conversation_id: 'conversation-replay',
    user_message_id: 'user-message-replay',
    assistant_message_id: 'assistant-message-replay',
    status: 'completed',
    error_code: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  });
}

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

describe('AiService', () => {
  let service: AiService;
  let transactionCompleted: boolean;
  let transactionInProgress: boolean;
  let transactionCommitCount: number;
  let transactionRollbackCount: number;
  let defaultConversationUpdateQuery: ReturnType<typeof createQueryBuilder>;
  let defaultAssistantMessageInsertQuery: ReturnType<typeof createQueryBuilder>;
  const mockConfigService = {
    getOrThrow: jest.fn().mockReturnValue('test-api-key'),
  };
  const mockAiContextService = {
    getProjectContext: jest.fn(),
  };
  const mockAiGenerationRequestService = {
    claimRequest: jest.fn(),
    transitionToProviderStarted: jest.fn(),
    completeRequest: jest.fn(),
    failRequest: jest.fn(),
    findByIdempotencyKey: jest.fn(),
    evaluateExistingRequest: jest.fn(),
  };
  const mockTrx = {};
  const transactionRunner = async (
    callback: (trx: typeof mockTrx) => Promise<unknown>,
  ) => {
    transactionInProgress = true;
    try {
      const result = await callback(mockTrx);
      transactionCompleted = true;
      transactionCommitCount += 1;
      return result;
    } catch (error) {
      transactionRollbackCount += 1;
      throw error;
    } finally {
      transactionInProgress = false;
    }
  };
  const mockKnex = {
    transaction: jest.fn(transactionRunner),
  };

  beforeEach(async () => {
    jest.clearAllMocks();
    mockGenerateContent.mockReset();
    transactionCompleted = false;
    transactionInProgress = false;
    transactionCommitCount = 0;
    transactionRollbackCount = 0;
    mockKnex.transaction.mockReset().mockImplementation(transactionRunner);
    mockConfigService.getOrThrow.mockReturnValue('test-api-key');
    mockAiContextService.getProjectContext.mockReset();
    mockAiGenerationRequestService.findByIdempotencyKey
      .mockReset()
      .mockResolvedValue(undefined);
    mockAiGenerationRequestService.claimRequest
      .mockReset()
      .mockResolvedValue({ id: 'generation-request-123' });
    mockAiGenerationRequestService.transitionToProviderStarted
      .mockReset()
      .mockResolvedValue(true);
    mockAiGenerationRequestService.completeRequest
      .mockReset()
      .mockResolvedValue(1);
    mockAiGenerationRequestService.failRequest.mockReset().mockResolvedValue(1);
    mockAiGenerationRequestService.evaluateExistingRequest.mockReset();

    defaultConversationUpdateQuery = createQueryBuilder(1);
    jest
      .spyOn(AiConversation, 'query')
      .mockReturnValueOnce(
        createQueryBuilder({
          id: 'conversation-123',
          project_id: null,
        }) as never,
      )
      .mockReturnValue(defaultConversationUpdateQuery as never);

    defaultAssistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-123',
    });
    jest
      .spyOn(AiMessage, 'query')
      .mockReturnValueOnce(
        createQueryBuilder({ id: 'user-message-123' }) as never,
      )
      .mockReturnValueOnce(
        createQueryBuilder([
          { role: 'user', content: 'Hello Gemini' },
        ]) as never,
      )
      .mockReturnValueOnce(defaultAssistantMessageInsertQuery as never)
      .mockReturnValue(createQueryBuilder(undefined) as never);

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiService,
        { provide: ConfigService, useValue: mockConfigService },
        { provide: KNEX_CONNECTION, useValue: mockKnex },
        { provide: AiContextService, useValue: mockAiContextService },
        {
          provide: AiGenerationRequestService,
          useValue: mockAiGenerationRequestService,
        },
      ],
    }).compile();

    service = module.get<AiService>(AiService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should generate a response with Gemini', async () => {
    mockGenerateContent.mockImplementationOnce(async () => {
      expect(transactionCompleted).toBe(true);
      expect(transactionInProgress).toBe(false);
      expect(transactionCommitCount).toBe(2);
      expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
      expect(
        mockAiGenerationRequestService.transitionToProviderStarted.mock
          .invocationCallOrder[0],
      ).toBeLessThan(mockGenerateContent.mock.invocationCallOrder[0]);
      return { text: 'Gemini response' };
    });

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).resolves.toEqual({
      conversation_id: 'conversation-123',
      response: 'Gemini response',
    });

    expect(mockConfigService.getOrThrow).toHaveBeenCalledWith('GEMINI_API_KEY');
    expect(GoogleGenAI).toHaveBeenCalledTimes(1);
    expect(GoogleGenAI).toHaveBeenCalledWith({ apiKey: 'test-api-key' });
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: [{ role: 'user', parts: [{ text: 'Hello Gemini' }] }],
      config: {
        systemInstruction: generalSystemInstruction,
        maxOutputTokens: 300,
      },
    });
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(defaultAssistantMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-123',
      role: 'assistant',
      content: 'Gemini response',
      created_at: expect.any(Date),
    });
    expect(defaultConversationUpdateQuery.where).toHaveBeenCalledWith({
      id: 'conversation-123',
      user_id: 'user-123',
    });
    expect(defaultConversationUpdateQuery.patch).toHaveBeenCalledWith({
      updated_at: expect.any(Date),
    });
    expect(mockAiGenerationRequestService.completeRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'assistant-message-123',
    );
    expect(
      mockAiGenerationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123');
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('does not call Gemini when the provider transition loses and the request is pending', async () => {
    const message = 'Hello Gemini';
    const request = createExistingRequest({
      conversation_id: 'conversation-123',
      request_hash: createAiRequestFingerprint({ message }),
      status: 'pending',
      assistant_message_id: null,
    });
    const conversationInsertQuery = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsertQuery as never)
      .mockReturnValueOnce(conversationLookupQuery as never);
    mockAiGenerationRequestService.findByIdempotencyKey
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(request);
    mockAiGenerationRequestService.transitionToProviderStarted.mockResolvedValueOnce(
      false,
    );
    mockAiGenerationRequestService.evaluateExistingRequest.mockResolvedValue({
      status: 'pending',
    });

    await expect(
      service.generateResponse('user-123', { message }, testIdempotencyKey),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
    expect(
      mockAiGenerationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123');
    expect(
      mockAiGenerationRequestService.findByIdempotencyKey,
    ).toHaveBeenNthCalledWith(2, 'user-123', testIdempotencyKey);
    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).toHaveBeenCalledWith(request, createAiRequestFingerprint({ message }));
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('does not call Gemini when the provider transition transaction fails', async () => {
    const transitionError = new Error('Transition commit failed');
    mockKnex.transaction
      .mockImplementationOnce(transactionRunner)
      .mockImplementationOnce(async (callback) => {
        await callback(mockTrx);
        throw transitionError;
      });

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toBe(transitionError);

    expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
    expect(
      mockAiGenerationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123');
    expect(mockGenerateContent).not.toHaveBeenCalled();
    expect(
      mockAiGenerationRequestService.completeRequest,
    ).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('replays a completed request without calling Gemini', async () => {
    const dto = {
      conversation_id: 'conversation-replay',
      message: 'Hello Gemini',
    };
    const request = createExistingRequest();
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-replay',
      project_id: null,
    });
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);
    mockAiGenerationRequestService.findByIdempotencyKey.mockResolvedValue(
      request,
    );
    mockAiGenerationRequestService.evaluateExistingRequest.mockResolvedValue({
      status: 'completed',
      response: 'Stored response',
    });

    await expect(
      service.generateResponse('user-123', dto, testIdempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-replay',
      response: 'Stored response',
    });

    expect(
      mockAiGenerationRequestService.findByIdempotencyKey,
    ).toHaveBeenCalledWith('user-123', testIdempotencyKey);
    expect(conversationQuerySpy).toHaveBeenCalledWith(mockKnex);
    expect(conversationLookupQuery.where).toHaveBeenCalledWith(
      'user_id',
      'user-123',
    );
    expect(conversationLookupQuery.whereNull).toHaveBeenCalledWith(
      'deleted_at',
    );
    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).toHaveBeenCalledWith(request, createAiRequestFingerprint(dto));
    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('conflicts when an idempotency key is reused with a different payload', async () => {
    const request = createExistingRequest({
      request_hash: createAiRequestFingerprint({
        message: 'Original request',
        conversation_id: 'conversation-replay',
      }),
    });
    const dto = {
      conversation_id: 'conversation-replay',
      message: 'Different request',
    };
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(
        createQueryBuilder({
          id: 'conversation-replay',
          project_id: null,
        }) as never,
      );
    mockAiGenerationRequestService.findByIdempotencyKey.mockResolvedValue(
      request,
    );
    mockAiGenerationRequestService.evaluateExistingRequest.mockImplementation(
      async (existingRequest, requestHash) => {
        if (existingRequest.request_hash !== requestHash) {
          throw new ConflictException(
            'Idempotency key was already used with a different request.',
          );
        }

        return { status: 'pending' };
      },
    );

    await expect(
      service.generateResponse('user-123', dto, testIdempotencyKey),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).toHaveBeenCalledWith(request, createAiRequestFingerprint(dto));
    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('returns a conflict for a pending request without calling Gemini', async () => {
    const request = createExistingRequest({ status: 'pending' });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(
        createQueryBuilder({
          id: 'conversation-replay',
          project_id: null,
        }) as never,
      );
    mockAiGenerationRequestService.findByIdempotencyKey.mockResolvedValue(
      request,
    );
    mockAiGenerationRequestService.evaluateExistingRequest.mockResolvedValue({
      status: 'pending',
    });

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-replay',
          message: 'Hello Gemini',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('maps a stored failed request code to its HTTP exception', async () => {
    const request = createExistingRequest({
      status: 'failed',
      error_code: 'rate_limited',
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(
        createQueryBuilder({
          id: 'conversation-replay',
          project_id: null,
        }) as never,
      );
    mockAiGenerationRequestService.findByIdempotencyKey.mockResolvedValue(
      request,
    );
    mockAiGenerationRequestService.evaluateExistingRequest.mockResolvedValue({
      status: 'failed',
      error_code: 'rate_limited',
    });

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-replay',
          message: 'Hello Gemini',
        },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: 'AI service rate limit exceeded. Please try again later.',
    });

    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('creates a conversation and persists the incoming user message', async () => {
    const message = '0123456789'.repeat(8);
    const conversationInsertQuery = createQueryBuilder({
      id: 'conversation-456',
      project_id: null,
    });
    const conversationUpdateQuery = createQueryBuilder(1);
    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-456',
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: message },
    ]);
    const assistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-456',
    });

    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsertQuery as never)
      .mockReturnValue(conversationUpdateQuery as never);

    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(assistantMessageInsertQuery as never);

    mockGenerateContent.mockImplementationOnce(async () => {
      expect(transactionCompleted).toBe(true);
      expect(transactionInProgress).toBe(false);
      expect(transactionCommitCount).toBe(2);
      expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
      return { text: 'Gemini response' };
    });

    await expect(
      service.generateResponse('user-123', { message }, testIdempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-456',
      response: 'Gemini response',
    });

    expect(conversationQuerySpy).toHaveBeenNthCalledWith(1, mockTrx);
    expect(conversationQuerySpy).toHaveBeenNthCalledWith(2, mockTrx);
    expect(conversationInsertQuery.insert).toHaveBeenCalledWith({
      user_id: 'user-123',
      project_id: null,
      title: message.slice(0, 60),
      created_at: expect.any(Date),
      updated_at: expect.any(Date),
      deleted_at: null,
    });
    expect(messageQuerySpy).toHaveBeenNthCalledWith(1, mockTrx);
    expect(messageQuerySpy).toHaveBeenNthCalledWith(3, mockTrx);
    expect(userMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-456',
      role: 'user',
      content: message,
      created_at: expect.any(Date),
    });
    expect(assistantMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-456',
      role: 'assistant',
      content: 'Gemini response',
      created_at: expect.any(Date),
    });
    expect(conversationUpdateQuery.where).toHaveBeenCalledWith({
      id: 'conversation-456',
      user_id: 'user-123',
    });
    expect(conversationUpdateQuery.patch).toHaveBeenCalledWith({
      updated_at: expect.any(Date),
    });
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: [{ role: 'user', parts: [{ text: message }] }],
      config: {
        systemInstruction: generalSystemInstruction,
        maxOutputTokens: 300,
      },
    });
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.claimRequest).toHaveBeenCalledWith(
      mockTrx,
      {
        user_id: 'user-123',
        idempotency_key: testIdempotencyKey,
        request_hash: createAiRequestFingerprint({ message }),
        conversation_id: 'conversation-456',
        user_message_id: 'user-message-456',
      },
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
    expect(mockAiGenerationRequestService.completeRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'assistant-message-456',
    );
    expect(
      assistantMessageInsertQuery.insert.mock.invocationCallOrder[0],
    ).toBeLessThan(conversationUpdateQuery.patch.mock.invocationCallOrder[0]);
    expect(
      conversationUpdateQuery.patch.mock.invocationCallOrder[0],
    ).toBeLessThan(
      mockAiGenerationRequestService.completeRequest.mock
        .invocationCallOrder[0],
    );
    expect(historyQuery.where).toHaveBeenCalledWith(
      'conversation_id',
      'conversation-456',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'asc',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(2, 'id', 'asc');
    expect(transactionCompleted).toBe(true);
  });

  it('rolls back a failed claim and evaluates the winning request', async () => {
    const message = 'Race-winning request';
    const conversationInsertQuery = createQueryBuilder({
      id: 'conversation-winner',
      project_id: null,
    });
    const winningConversationQuery = createQueryBuilder({
      id: 'conversation-winner',
      project_id: null,
    });
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsertQuery as never)
      .mockReturnValueOnce(winningConversationQuery as never);
    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-loser',
    });
    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never);
    const winningRequest = createExistingRequest({
      conversation_id: 'conversation-winner',
      request_hash: createAiRequestFingerprint({ message }),
    });
    mockAiGenerationRequestService.findByIdempotencyKey
      .mockResolvedValueOnce(undefined)
      .mockResolvedValueOnce(winningRequest);
    mockAiGenerationRequestService.claimRequest.mockResolvedValueOnce(null);
    mockAiGenerationRequestService.evaluateExistingRequest.mockResolvedValue({
      status: 'completed',
      response: 'Winning response',
    });

    await expect(
      service.generateResponse('user-123', { message }, testIdempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-winner',
      response: 'Winning response',
    });

    expect(mockKnex.transaction).toHaveBeenCalledTimes(1);
    expect(transactionRollbackCount).toBe(1);
    expect(transactionCompleted).toBe(false);
    expect(conversationQuerySpy).toHaveBeenNthCalledWith(1, mockTrx);
    expect(conversationQuerySpy).toHaveBeenNthCalledWith(2, mockKnex);
    expect(messageQuerySpy).toHaveBeenCalledTimes(1);
    expect(mockAiGenerationRequestService.claimRequest).toHaveBeenCalledWith(
      mockTrx,
      {
        user_id: 'user-123',
        idempotency_key: testIdempotencyKey,
        request_hash: createAiRequestFingerprint({ message }),
        conversation_id: 'conversation-winner',
        user_message_id: 'user-message-loser',
      },
    );
    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).toHaveBeenCalledWith(
      winningRequest,
      createAiRequestFingerprint({ message }),
    );
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('propagates unexpected transaction errors without evaluating a winner', async () => {
    const transactionError = new Error('transaction failed');
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);
    const userMessageInsertQuery = createQueryBuilder(undefined);
    userMessageInsertQuery.insert.mockRejectedValue(transactionError);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never);

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-123',
          message: 'A new message',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBe(transactionError);

    expect(transactionRollbackCount).toBe(1);
    expect(
      mockAiGenerationRequestService.findByIdempotencyKey,
    ).toHaveBeenCalledTimes(1);
    expect(mockAiGenerationRequestService.claimRequest).not.toHaveBeenCalled();
    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('continues an existing conversation with its ordered history', async () => {
    const message = 'Continue our discussion';
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-456',
      project_id: null,
    });
    const conversationUpdateQuery = createQueryBuilder(1);
    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-continued',
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: 'Previous question' },
      { role: 'assistant', content: 'Previous answer' },
      { role: 'user', content: message },
    ]);
    const assistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-continued',
    });

    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never)
      .mockReturnValue(conversationUpdateQuery as never);

    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(assistantMessageInsertQuery as never);

    mockGenerateContent.mockResolvedValue({ text: 'Continued response' });

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-456',
          message,
        },
        testIdempotencyKey,
      ),
    ).resolves.toEqual({
      conversation_id: 'conversation-456',
      response: 'Continued response',
    });

    expect(conversationQuerySpy).toHaveBeenNthCalledWith(1, mockKnex);
    expect(conversationLookupQuery.findById).toHaveBeenCalledWith(
      'conversation-456',
    );
    expect(conversationLookupQuery.where).toHaveBeenCalledWith(
      'user_id',
      'user-123',
    );
    expect(conversationLookupQuery.whereNull).toHaveBeenCalledWith(
      'deleted_at',
    );
    expect(conversationLookupQuery.insert).not.toHaveBeenCalled();

    expect(messageQuerySpy).toHaveBeenNthCalledWith(1, mockTrx);
    expect(userMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-456',
      role: 'user',
      content: message,
      created_at: expect.any(Date),
    });
    expect(historyQuery.where).toHaveBeenCalledWith(
      'conversation_id',
      'conversation-456',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'asc',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(2, 'id', 'asc');
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: [
        { role: 'user', parts: [{ text: 'Previous question' }] },
        { role: 'model', parts: [{ text: 'Previous answer' }] },
        { role: 'user', parts: [{ text: message }] },
      ],
      config: {
        systemInstruction: generalSystemInstruction,
        maxOutputTokens: 300,
      },
    });
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(assistantMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-456',
      role: 'assistant',
      content: 'Continued response',
      created_at: expect.any(Date),
    });
    expect(conversationUpdateQuery.where).toHaveBeenCalledWith({
      id: 'conversation-456',
      user_id: 'user-123',
    });
    expect(conversationUpdateQuery.patch).toHaveBeenCalledWith({
      updated_at: expect.any(Date),
    });
  });

  it('creates a project-bound conversation with runtime-only project context', async () => {
    const projectId = '789';
    const projectContext = {
      id: projectId,
      name: 'Website redesign',
      description: 'Refresh the marketing site',
      status: 'active',
      due_date: '2026-12-31',
      tasks: [],
    };
    const conversationInsertQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const conversationUpdateQuery = createQueryBuilder(1);
    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-project',
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: 'Summarize this project' },
    ]);
    const assistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-project',
    });

    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsertQuery as never)
      .mockReturnValue(conversationUpdateQuery as never);
    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(assistantMessageInsertQuery as never);

    mockAiContextService.getProjectContext.mockResolvedValue(projectContext);
    mockGenerateContent.mockResolvedValue({ text: 'Project summary' });

    await expect(
      service.generateResponse(
        'user-123',
        {
          message: 'Summarize this project',
          project_id: projectId,
        },
        testIdempotencyKey,
      ),
    ).resolves.toEqual({
      conversation_id: 'conversation-project',
      response: 'Project summary',
    });

    expect(mockAiContextService.getProjectContext).toHaveBeenCalledWith(
      'user-123',
      projectId,
    );
    expect(
      mockAiContextService.getProjectContext.mock.invocationCallOrder[0],
    ).toBeLessThan(conversationQuerySpy.mock.invocationCallOrder[0]);
    expect(conversationInsertQuery.insert).toHaveBeenCalledWith({
      user_id: 'user-123',
      project_id: projectId,
      title: 'Summarize this project',
      created_at: expect.any(Date),
      updated_at: expect.any(Date),
      deleted_at: null,
    });
    expect(userMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-project',
      role: 'user',
      content: 'Summarize this project',
      created_at: expect.any(Date),
    });
    expect(messageQuerySpy).toHaveBeenCalledTimes(3);
    expect(mockGenerateContent).toHaveBeenCalledWith({
      model: 'gemini-3.8-flash',
      contents: [
        {
          role: 'user',
          parts: [{ text: 'Summarize this project' }],
        },
      ],
      config: {
        systemInstruction: `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(projectContext)}`,
        maxOutputTokens: 300,
      },
    });
    expect(assistantMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-project',
      role: 'assistant',
      content: 'Project summary',
      created_at: expect.any(Date),
    });
    expect(userMessageInsertQuery.insert.mock.calls[0][0]).not.toHaveProperty(
      'project_context',
    );
    expect(userMessageInsertQuery.insert.mock.calls[0][0]).not.toHaveProperty(
      'systemInstruction',
    );
  });

  it('rejects attaching a project to an existing general conversation', async () => {
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-general',
      project_id: null,
    });
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);
    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-general',
          message: 'Attach this project',
          project_id: '789',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(conversationQuerySpy).toHaveBeenCalledTimes(1);
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('rejects continuing a project conversation without project_id', async () => {
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: '789',
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);
    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-project',
          message: 'Continue',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('rejects changing the project bound to an existing conversation', async () => {
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: '789',
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);
    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-project',
          message: 'Switch projects',
          project_id: '999',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('retrieves fresh context for every matching project-bound request', async () => {
    const projectId = '789';
    const firstContext = {
      id: projectId,
      name: 'Project name before update',
      description: null,
      status: 'active',
      due_date: null,
      tasks: [],
    };
    const secondContext = {
      ...firstContext,
      name: 'Project name after update',
    };
    const firstLookupQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const firstUpdateQuery = createQueryBuilder(1);
    const secondLookupQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const secondUpdateQuery = createQueryBuilder(1);
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(firstLookupQuery as never)
      .mockReturnValueOnce(firstUpdateQuery as never)
      .mockReturnValueOnce(secondLookupQuery as never)
      .mockReturnValueOnce(secondUpdateQuery as never);

    const firstUserInsertQuery = createQueryBuilder({
      id: 'first-user-message',
    });
    const firstHistoryQuery = createQueryBuilder([
      { role: 'user', content: 'First request' },
    ]);
    const firstAssistantInsertQuery = createQueryBuilder({
      id: 'first-assistant-message',
    });
    const secondUserInsertQuery = createQueryBuilder({
      id: 'second-user-message',
    });
    const secondHistoryQuery = createQueryBuilder([
      { role: 'user', content: 'Second request' },
    ]);
    const secondAssistantInsertQuery = createQueryBuilder({
      id: 'second-assistant-message',
    });
    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(firstUserInsertQuery as never)
      .mockReturnValueOnce(firstHistoryQuery as never)
      .mockReturnValueOnce(firstAssistantInsertQuery as never)
      .mockReturnValueOnce(secondUserInsertQuery as never)
      .mockReturnValueOnce(secondHistoryQuery as never)
      .mockReturnValueOnce(secondAssistantInsertQuery as never);

    mockAiContextService.getProjectContext
      .mockResolvedValueOnce(firstContext)
      .mockResolvedValueOnce(secondContext);
    mockGenerateContent
      .mockResolvedValueOnce({ text: 'First response' })
      .mockResolvedValueOnce({ text: 'Second response' });

    await service.generateResponse(
      'user-123',
      {
        conversation_id: 'conversation-project',
        message: 'First request',
        project_id: projectId,
      },
      testIdempotencyKey,
    );
    await service.generateResponse(
      'user-123',
      {
        conversation_id: 'conversation-project',
        message: 'Second request',
        project_id: projectId,
      },
      testIdempotencyKey,
    );

    expect(mockAiContextService.getProjectContext).toHaveBeenNthCalledWith(
      1,
      'user-123',
      projectId,
    );
    expect(mockAiContextService.getProjectContext).toHaveBeenNthCalledWith(
      2,
      'user-123',
      projectId,
    );
    expect(conversationQuerySpy).toHaveBeenCalledTimes(4);
    expect(messageQuerySpy).toHaveBeenCalledTimes(6);
    expect(mockGenerateContent).toHaveBeenNthCalledWith(1, {
      model: 'gemini-3.8-flash',
      contents: [{ role: 'user', parts: [{ text: 'First request' }] }],
      config: {
        systemInstruction: `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(firstContext)}`,
        maxOutputTokens: 300,
      },
    });
    expect(mockGenerateContent).toHaveBeenNthCalledWith(2, {
      model: 'gemini-3.8-flash',
      contents: [{ role: 'user', parts: [{ text: 'Second request' }] }],
      config: {
        systemInstruction: `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(secondContext)}`,
        maxOutputTokens: 300,
      },
    });
  });

  it('does not create or persist a message when project authorization fails', async () => {
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset();
    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();
    mockAiContextService.getProjectContext.mockRejectedValue(
      new NotFoundException('Project not found'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        {
          message: 'Summarize this project',
          project_id: '789',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mockAiContextService.getProjectContext).toHaveBeenCalledWith(
      'user-123',
      '789',
    );
    expect(conversationQuerySpy).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it.each([
    {
      scenario: 'the conversation ID does not exist',
      conversationId: 'missing-conversation',
    },
    {
      scenario: 'the conversation belongs to another user',
      conversationId: 'foreign-conversation',
    },
    {
      scenario: 'the conversation is soft-deleted',
      conversationId: 'deleted-conversation',
    },
  ])('rejects access when $scenario', async ({ conversationId }) => {
    const conversationLookupQuery = createQueryBuilder(undefined);

    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never);

    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: conversationId,
          message: 'Continue our discussion',
        },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(conversationQuerySpy).toHaveBeenCalledWith(mockKnex);
    expect(conversationLookupQuery.findById).toHaveBeenCalledWith(
      conversationId,
    );
    expect(conversationLookupQuery.where).toHaveBeenCalledWith(
      'user_id',
      'user-123',
    );
    expect(conversationLookupQuery.whereNull).toHaveBeenCalledWith(
      'deleted_at',
    );
    expect(conversationLookupQuery.insert).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockGenerateContent).not.toHaveBeenCalled();
  });

  it('should throw when Gemini returns empty text', async () => {
    mockGenerateContent.mockResolvedValue({ text: '' });

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toThrow('Gemini returned an empty response');

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'empty_response',
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('should throw when Gemini returns no response', async () => {
    mockGenerateContent.mockResolvedValue(undefined);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toThrow('Gemini returned an empty response');

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'empty_response',
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('maps Gemini 503 errors to service unavailable', async () => {
    mockGenerateContent.mockRejectedValue(
      new ApiError({ message: 'Provider internal details', status: 503 }),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 503,
      message: 'AI service is temporarily unavailable. Please try again later.',
    });

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'gemini_unavailable',
    );
  });

  it('maps Gemini 429 errors to too many requests', async () => {
    mockGenerateContent.mockRejectedValue(
      new ApiError({ message: 'Provider internal details', status: 429 }),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: 'AI service rate limit exceeded. Please try again later.',
    });
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'rate_limited',
    );
  });

  it('maps other Gemini API errors to a generic internal server error', async () => {
    mockGenerateContent.mockRejectedValue(
      new ApiError({ message: 'Provider internal details', status: 400 }),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'provider_error',
    );
  });

  it('persists unexpected Gemini failures with a safe error code', async () => {
    mockGenerateContent.mockRejectedValue(
      new Error('Unexpected provider details'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });

    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'unexpected_error',
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('does not replace the Gemini exception if failure persistence fails', async () => {
    const persistenceError = new Error('Database persistence failed');
    mockGenerateContent.mockRejectedValue(
      new ApiError({ message: 'Provider internal details', status: 503 }),
    );
    mockAiGenerationRequestService.failRequest.mockRejectedValueOnce(
      persistenceError,
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 503,
      message: 'AI service is temporarily unavailable. Please try again later.',
    });

    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'gemini_unavailable',
    );
    expect(transactionRollbackCount).toBe(1);
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('requires exactly one pending request to persist a failure', async () => {
    mockGenerateContent.mockRejectedValue(
      new ApiError({ message: 'Provider internal details', status: 429 }),
    );
    mockAiGenerationRequestService.failRequest.mockResolvedValueOnce(0);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: 'AI service rate limit exceeded. Please try again later.',
    });

    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'rate_limited',
    );
    expect(transactionRollbackCount).toBe(1);
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('rolls back assistant insertion when it fails during completion', async () => {
    const completionError = new Error('Assistant message insert failed');
    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-123',
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: 'Hello Gemini' },
    ]);
    const assistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-123',
    });
    assistantMessageInsertQuery.insert.mockRejectedValueOnce(completionError);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(assistantMessageInsertQuery as never);
    mockGenerateContent.mockResolvedValue({ text: 'Gemini response' });

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toBe(completionError);

    expect(transactionRollbackCount).toBe(1);
    expect(
      mockAiGenerationRequestService.completeRequest,
    ).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('rolls back completion when the request update affects no rows', async () => {
    mockGenerateContent.mockResolvedValue({ text: 'Gemini response' });
    mockAiGenerationRequestService.completeRequest.mockResolvedValueOnce(0);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(mockAiGenerationRequestService.completeRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'assistant-message-123',
    );
    expect(transactionRollbackCount).toBe(1);
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('maps unexpected errors to a generic internal server error', async () => {
    mockGenerateContent.mockRejectedValue(
      new Error('Unexpected internal details'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello Gemini' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });
  });
});
