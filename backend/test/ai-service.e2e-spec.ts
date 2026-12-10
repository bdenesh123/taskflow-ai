import { randomUUID } from 'node:crypto';
import {
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { APIError } from 'openai';
import knex from 'knex';
import { Model } from 'objection';
import { AiContextService } from '../src/ai/ai-context.service';
import { AiGenerationRequestService } from '../src/ai/ai-generation-request.service';
import { AiToolExecutor } from '../src/ai/ai-tool.executor';
import { AiService } from '../src/ai/ai.service';
import { OPENAI_CLIENT } from '../src/ai/ai-client.provider';
import { AiConversation } from '../src/ai/models/ai-conversation.model';
import { AiGenerationRequest } from '../src/ai/models/ai-generation-request.model';
import { AiMessage } from '../src/ai/models/ai-message.model';
import { KNEX_CONNECTION } from '../src/database/database.constants';
import { User } from '../src/users/models/user.model';
import { getTasksDeclaration } from '../src/ai/tools/task-tools';
import testKnexConfig from '../knexfile.test';

const mockResponsesCreate = jest.fn();
const mockOpenAiClient = {
  responses: {
    create: (...args: unknown[]) => mockResponsesCreate(...args),
  },
};
const mockConfigService = {
  get: jest.fn().mockReturnValue(undefined),
};
const mockAiContextService = {
  getProjectContext: jest.fn(),
};
const mockAiToolExecutor = {
  execute: jest.fn(),
};

function createTextResponse(output_text: string) {
  return { output: [], output_text };
}

function createFunctionCallResponse() {
  return {
    output: [
      {
        id: 'function-call-item',
        type: 'function_call',
        call_id: 'tool-call-1',
        name: getTasksDeclaration.name,
        arguments: JSON.stringify({ projectId: '123' }),
      },
    ],
  };
}

const knexConnection = knex(testKnexConfig);
Model.knex(knexConnection);
const createdUserIds: string[] = [];

let testingModule: TestingModule | undefined;
let aiService: AiService;

async function createTestUser(): Promise<User> {
  const user = await User.query(knexConnection).insert({
    name: 'AI service integration test',
    email: `ai-service-${randomUUID()}@example.test`,
    password_hash: randomUUID(),
  });
  createdUserIds.push(user.id);

  return user;
}

describe('AiService PostgreSQL integration', () => {
  beforeAll(async () => {
    testingModule = await Test.createTestingModule({
      providers: [
        AiService,
        AiGenerationRequestService,
        {
          provide: ConfigService,
          useValue: mockConfigService,
        },
        {
          provide: KNEX_CONNECTION,
          useValue: knexConnection,
        },
        {
          provide: AiContextService,
          useValue: mockAiContextService,
        },
        {
          provide: AiToolExecutor,
          useValue: mockAiToolExecutor,
        },
        {
          provide: OPENAI_CLIENT,
          useValue: mockOpenAiClient,
        },
      ],
    }).compile();

    aiService = testingModule.get<AiService>(AiService);
  });

  beforeEach(() => {
    mockResponsesCreate.mockReset();
    mockAiContextService.getProjectContext.mockReset();
    mockAiToolExecutor.execute.mockReset();
  });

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
      try {
        await testingModule?.close();
      } finally {
        await knexConnection.destroy();
      }
    }
  });

  it('generates a response and persists the completed request', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `success-${randomUUID()}`;
    mockResponsesCreate.mockResolvedValueOnce(
      createTextResponse('Here is your task summary.'),
    );

    const response = await aiService.generateResponse(
      user.id,
      { message },
      idempotencyKey,
    );

    expect(response).toMatchObject({
      response: 'Here is your task summary.',
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();

    const conversations = await AiConversation.query(knexConnection).where(
      'user_id',
      user.id,
    );
    expect(conversations).toHaveLength(1);

    const conversation = conversations[0];
    expect(response.conversation_id).toBe(conversation.id);

    const messages = await AiMessage.query(knexConnection).where(
      'conversation_id',
      conversation.id,
    );
    const userMessages = messages.filter((item) => item.role === 'user');
    const assistantMessages = messages.filter(
      (item) => item.role === 'assistant',
    );

    expect(userMessages).toHaveLength(1);
    expect(userMessages[0].content).toBe(message);
    expect(assistantMessages).toHaveLength(1);
    expect(assistantMessages[0].content).toBe('Here is your task summary.');

    const requests = await AiGenerationRequest.query(knexConnection).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });

    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      status: 'completed',
      conversation_id: conversation.id,
      user_message_id: userMessages[0].id,
      assistant_message_id: assistantMessages[0].id,
    });
  });

  it('replays a completed request without creating duplicate records', async () => {
    const user = await createTestUser();
    const dto = { message: 'Summarize my current tasks' };
    const idempotencyKey = `replay-${randomUUID()}`;
    mockResponsesCreate.mockResolvedValueOnce(
      createTextResponse('Here is your task summary.'),
    );

    const firstResponse = await aiService.generateResponse(
      user.id,
      dto,
      idempotencyKey,
    );
    const replayedResponse = await aiService.generateResponse(
      user.id,
      dto,
      idempotencyKey,
    );

    expect(replayedResponse).toEqual(firstResponse);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);

    const conversations = await AiConversation.query(knexConnection).where(
      'user_id',
      user.id,
    );
    expect(conversations).toHaveLength(1);

    const messages = await AiMessage.query(knexConnection).where(
      'conversation_id',
      firstResponse.conversation_id,
    );
    expect(messages).toHaveLength(2);
    expect(messages.filter((item) => item.role === 'user')).toHaveLength(1);
    expect(messages.filter((item) => item.role === 'assistant')).toHaveLength(
      1,
    );

    const requests = await AiGenerationRequest.query(knexConnection).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });
    expect(requests).toHaveLength(1);
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
  });

  it('lists only active conversations owned by the user in updated order', async () => {
    const user = await createTestUser();
    const anotherUser = await createTestUser();
    const older = await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      title: 'Older',
      updated_at: new Date('2026-12-01T10:00:00.000Z'),
      deleted_at: null,
    });
    const newer = await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      title: 'Newer',
      updated_at: new Date('2026-12-02T10:00:00.000Z'),
      deleted_at: null,
    });
    await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      title: 'Deleted',
      updated_at: new Date('2026-12-03T10:00:00.000Z'),
      deleted_at: new Date('2026-12-04T10:00:00.000Z'),
    });
    await AiConversation.query(knexConnection).insert({
      user_id: anotherUser.id,
      title: 'Other user',
      updated_at: new Date('2026-12-05T10:00:00.000Z'),
      deleted_at: null,
    });

    await expect(aiService.listConversations(user.id)).resolves.toMatchObject([
      { id: newer.id, title: 'Newer', project_id: null },
      { id: older.id, title: 'Older', project_id: null },
    ]);
  });

  it('retrieves an owned conversation with ordered messages and hides unavailable conversations', async () => {
    const user = await createTestUser();
    const anotherUser = await createTestUser();
    const conversation = await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      title: 'Conversation history',
      deleted_at: null,
    });
    const otherConversation = await AiConversation.query(knexConnection).insert(
      {
        user_id: anotherUser.id,
        title: 'Private history',
        deleted_at: null,
      },
    );
    const deletedConversation = await AiConversation.query(
      knexConnection,
    ).insert({
      user_id: user.id,
      title: 'Deleted history',
      deleted_at: new Date(),
    });
    const sameTimestamp = new Date('2026-12-08T10:00:00.000Z');
    const firstMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'user',
      content: 'First',
      created_at: sameTimestamp,
    });
    const secondMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'assistant',
      content: 'Second',
      created_at: sameTimestamp,
    });

    const result = await aiService.getConversation(user.id, conversation.id);

    expect(result.id).toBe(conversation.id);
    expect(result.messages.map((message) => message.id)).toEqual([
      firstMessage.id,
      secondMessage.id,
    ]);
    await expect(
      aiService.getConversation(user.id, otherConversation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      aiService.getConversation(user.id, deletedConversation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      aiService.getConversation(user.id, '999999999999999999'),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      aiService.getConversation(user.id, 'not-numeric'),
    ).rejects.toThrow('Conversation ID must contain only digits');
  });

  it('permanently deletes a conversation and relies on database cascades', async () => {
    const user = await createTestUser();
    const anotherUser = await createTestUser();
    const conversation = await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      title: 'Delete with cascades',
      deleted_at: null,
    });
    const userMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'user',
      content: 'Delete me',
    });
    const assistantMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'assistant',
      content: 'Also delete me',
    });
    const generationRequest = await AiGenerationRequest.query(
      knexConnection,
    ).insert({
      user_id: user.id,
      idempotency_key: `delete-${randomUUID()}`,
      request_hash: 'a'.repeat(64),
      conversation_id: conversation.id,
      user_message_id: userMessage.id,
      assistant_message_id: assistantMessage.id,
      status: 'completed',
      processing_stage: null,
    });

    await expect(
      aiService.deleteConversation(anotherUser.id, conversation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await aiService.deleteConversation(user.id, conversation.id);

    await expect(
      AiConversation.query(knexConnection).findById(conversation.id),
    ).resolves.toBeUndefined();
    await expect(
      AiMessage.query(knexConnection).where('conversation_id', conversation.id),
    ).resolves.toHaveLength(0);
    await expect(
      AiGenerationRequest.query(knexConnection).findById(generationRequest.id),
    ).resolves.toBeUndefined();
    await expect(
      aiService.getConversation(user.id, conversation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      aiService.deleteConversation(user.id, conversation.id),
    ).rejects.toBeInstanceOf(NotFoundException);
    await expect(
      aiService.generateResponse(
        user.id,
        { conversation_id: conversation.id, message: 'Cannot continue' },
        `after-delete-${randomUUID()}`,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('does not persist an in-flight response after its conversation is deleted', async () => {
    const user = await createTestUser();
    const idempotencyKey = `delete-in-flight-${randomUUID()}`;
    let markProviderStarted!: () => void;
    let completeProvider!: (
      value: ReturnType<typeof createTextResponse>,
    ) => void;
    const providerStarted = new Promise<void>((resolve) => {
      markProviderStarted = resolve;
    });
    const providerResponse = new Promise<ReturnType<typeof createTextResponse>>(
      (resolve) => {
        completeProvider = resolve;
      },
    );
    mockResponsesCreate.mockImplementationOnce(async () => {
      markProviderStarted();
      return providerResponse;
    });

    const generation = aiService.generateResponse(
      user.id,
      { message: 'This will complete after deletion' },
      idempotencyKey,
    );
    await providerStarted;

    const conversation = await AiConversation.query(knexConnection).findOne({
      user_id: user.id,
    });
    if (!conversation) {
      throw new Error(
        'Expected the generation transaction to create a conversation.',
      );
    }

    await aiService.deleteConversation(user.id, conversation.id);
    completeProvider(createTextResponse('Do not persist this response'));

    await expect(generation).rejects.toBeInstanceOf(NotFoundException);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
    await expect(
      AiMessage.query(knexConnection).where('conversation_id', conversation.id),
    ).resolves.toHaveLength(0);
    await expect(
      AiGenerationRequest.query(knexConnection).where({
        user_id: user.id,
        idempotency_key: idempotencyKey,
      }),
    ).resolves.toHaveLength(0);
  });

  it('recovers a claimed request using history only through its original user message', async () => {
    const user = await createTestUser();
    const conversation = await AiConversation.query(knexConnection).insert({
      user_id: user.id,
      project_id: null,
      title: 'Recovery history boundary test',
      deleted_at: null,
    });
    await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'user',
      content: 'Earlier conversation message',
      created_at: new Date('2026-01-01T10:00:00.000Z'),
    });
    const originalUserMessage = await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'user',
      content: 'Original request to recover',
      created_at: new Date('2026-01-01T10:01:00.000Z'),
    });
    await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'assistant',
      content: 'A later assistant response',
      created_at: new Date('2026-01-01T10:02:00.000Z'),
    });
    await AiMessage.query(knexConnection).insert({
      conversation_id: conversation.id,
      role: 'user',
      content: 'A later user request',
      created_at: new Date('2026-01-01T10:03:00.000Z'),
    });

    const request = await knexConnection.transaction((trx) =>
      testingModule!
        .get<AiGenerationRequestService>(AiGenerationRequestService)
        .claimRequest(trx, {
          user_id: user.id,
          idempotency_key: `recovery-history-${randomUUID()}`,
          request_hash: 'b'.repeat(64),
          conversation_id: conversation.id,
          user_message_id: originalUserMessage.id,
        }),
    );
    if (!request) {
      throw new Error('Expected the recovery request claim to be inserted.');
    }

    await AiGenerationRequest.query(knexConnection)
      .where('id', request.id)
      .patch({ created_at: new Date('2000-01-01T00:00:00.000Z') });
    mockResponsesCreate.mockResolvedValueOnce(
      createTextResponse('Recovered response'),
    );

    await aiService.recoverClaimedRequest(
      request.id,
      new Date('2001-01-01T00:00:00.000Z'),
    );

    expect(mockResponsesCreate).toHaveBeenCalledWith(
      expect.objectContaining({
        input: [
          { role: 'user', content: 'Earlier conversation message' },
          { role: 'user', content: 'Original request to recover' },
        ],
      }),
    );
    expect(mockResponsesCreate.mock.calls[0][0].input).toHaveLength(2);

    const persistedRequest = await AiGenerationRequest.query(
      knexConnection,
    ).findById(request.id);
    expect(persistedRequest).toMatchObject({
      status: 'completed',
      processing_stage: null,
    });

    if (!persistedRequest?.assistant_message_id) {
      throw new Error(
        'Expected the completed request to reference a response.',
      );
    }
    const recoveredAssistantMessage = await AiMessage.query(
      knexConnection,
    ).findById(persistedRequest.assistant_message_id);
    expect(recoveredAssistantMessage).toMatchObject({
      conversation_id: conversation.id,
      role: 'assistant',
      content: 'Recovered response',
    });
    expect(recoveredAssistantMessage?.id).toBe(
      persistedRequest.assistant_message_id,
    );
  });

  it('persists a failed request when OpenAI returns HTTP 503', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `openai-failure-${randomUUID()}`;
    mockResponsesCreate.mockRejectedValueOnce(
      new APIError(503, undefined, 'Provider internal details', undefined),
    );

    let failure: unknown;
    try {
      await aiService.generateResponse(user.id, { message }, idempotencyKey);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(ServiceUnavailableException);

    const conversations = await AiConversation.query(knexConnection).where(
      'user_id',
      user.id,
    );
    expect(conversations).toHaveLength(1);

    const messages = await AiMessage.query(knexConnection).where(
      'conversation_id',
      conversations[0].id,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      role: 'user',
      content: message,
    });

    const requests = await AiGenerationRequest.query(knexConnection).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      status: 'failed',
      processing_stage: null,
      error_code: 'provider_unavailable',
      conversation_id: conversations[0].id,
      assistant_message_id: null,
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);

    if (!(failure instanceof ServiceUnavailableException)) {
      throw new Error(
        'Expected the provider error to remain service unavailable.',
      );
    }
    expect(failure.getResponse()).toMatchObject({
      message: 'AI service is temporarily unavailable. Please try again later.',
      accepted: true,
      conversation_id: conversations[0].id,
    });
    expect(JSON.stringify(failure.getResponse())).not.toContain(
      'Provider internal details',
    );

    let replayFailure: unknown;
    try {
      await aiService.generateResponse(user.id, { message }, idempotencyKey);
    } catch (error) {
      replayFailure = error;
    }

    expect(replayFailure).toBeInstanceOf(ServiceUnavailableException);
    if (!(replayFailure instanceof ServiceUnavailableException)) {
      throw new Error(
        'Expected the replayed provider error to remain service unavailable.',
      );
    }
    expect(replayFailure.getResponse()).toMatchObject({
      accepted: true,
      conversation_id: conversations[0].id,
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
  });

  it('retries a persisted 503 request without inserting another user message', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `retry-503-${randomUUID()}`;
    mockResponsesCreate
      .mockRejectedValueOnce(
        new APIError(503, undefined, 'Provider internal details', undefined),
      )
      .mockResolvedValueOnce(createTextResponse('Recovered response'));

    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toMatchObject({ status: 503 });

    const [conversation] = await AiConversation.query(knexConnection).where({
      user_id: user.id,
    });
    const [originalMessage] = await AiMessage.query(knexConnection).where({
      conversation_id: conversation.id,
    });
    const [originalRequest] = await AiGenerationRequest.query(
      knexConnection,
    ).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });

    const response = await aiService.retryFailedResponse(
      user.id,
      idempotencyKey,
    );

    expect(response).toEqual({
      conversation_id: conversation.id,
      response: 'Recovered response',
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
    await expect(
      AiConversation.query(knexConnection).where({ user_id: user.id }),
    ).resolves.toHaveLength(1);
    const messages = await AiMessage.query(knexConnection).where({
      conversation_id: conversation.id,
    });
    expect(
      messages.map(({ id, role, content }) => ({ id, role, content })),
    ).toEqual([
      {
        id: originalMessage.id,
        role: 'user',
        content: message,
      },
      {
        id: expect.any(String),
        role: 'assistant',
        content: 'Recovered response',
      },
    ]);
    const [retriedRequest] = await AiGenerationRequest.query(
      knexConnection,
    ).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });
    expect(retriedRequest).toMatchObject({
      id: originalRequest.id,
      user_message_id: originalMessage.id,
      conversation_id: conversation.id,
      status: 'completed',
      tool_operations_started: false,
    });
  });

  it('retries a temporary 429 request using the original user message', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `retry-429-${randomUUID()}`;
    mockResponsesCreate
      .mockRejectedValueOnce(
        new APIError(
          429,
          { code: 'rate_limit_exceeded' },
          undefined,
          undefined,
        ),
      )
      .mockResolvedValueOnce(createTextResponse('Recovered after rate limit'));

    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toMatchObject({ status: 429 });
    const [conversation] = await AiConversation.query(knexConnection).where({
      user_id: user.id,
    });
    const [originalMessage] = await AiMessage.query(knexConnection).where({
      conversation_id: conversation.id,
    });

    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).resolves.toEqual({
      conversation_id: conversation.id,
      response: 'Recovered after rate limit',
    });

    const messages = await AiMessage.query(knexConnection).where({
      conversation_id: conversation.id,
    });
    expect(messages).toHaveLength(2);
    expect(messages[0].id).toBe(originalMessage.id);
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant']);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
  });

  it('allows another explicit retry after a transient retry fails', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `retry-again-${randomUUID()}`;
    mockResponsesCreate
      .mockRejectedValueOnce(
        new APIError(503, undefined, 'Provider unavailable', undefined),
      )
      .mockRejectedValueOnce(
        new APIError(
          429,
          { code: 'rate_limit_exceeded' },
          undefined,
          undefined,
        ),
      )
      .mockResolvedValueOnce(createTextResponse('Recovered on second retry'));

    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toMatchObject({ status: 503 });
    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).rejects.toMatchObject({ status: 429 });
    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).resolves.toMatchObject({ response: 'Recovered on second retry' });

    const [conversation] = await AiConversation.query(knexConnection).where({
      user_id: user.id,
    });
    const messages = await AiMessage.query(knexConnection).where({
      conversation_id: conversation.id,
    });
    expect(messages.map(({ role }) => role)).toEqual(['user', 'assistant']);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(3);
  });

  it('does not retry a generation after a newer conversation message exists', async () => {
    const user = await createTestUser();
    const idempotencyKey = `older-retry-${randomUUID()}`;
    mockResponsesCreate
      .mockRejectedValueOnce(
        new APIError(503, undefined, 'Provider unavailable', undefined),
      )
      .mockResolvedValueOnce(createTextResponse('Newer response'));

    await expect(
      aiService.generateResponse(
        user.id,
        { message: 'First message' },
        idempotencyKey,
      ),
    ).rejects.toMatchObject({ status: 503 });
    const [conversation] = await AiConversation.query(knexConnection).where({
      user_id: user.id,
    });

    await aiService.generateResponse(
      user.id,
      { conversation_id: conversation.id, message: 'A newer message' },
      `newer-${randomUUID()}`,
    );

    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).rejects.toMatchObject({
      status: 409,
      message: expect.stringContaining('conversation has changed'),
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
    await expect(
      AiMessage.query(knexConnection).where({
        conversation_id: conversation.id,
      }),
    ).resolves.toHaveLength(3);
  });

  it('allows only one concurrent retry claim', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `concurrent-retry-${randomUUID()}`;
    mockResponsesCreate.mockRejectedValueOnce(
      new APIError(503, undefined, 'Provider unavailable', undefined),
    );
    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toMatchObject({ status: 503 });

    let providerStarted!: () => void;
    let finishProvider!: (
      response: ReturnType<typeof createTextResponse>,
    ) => void;
    const providerStartedPromise = new Promise<void>((resolve) => {
      providerStarted = resolve;
    });
    const providerResponse = new Promise<ReturnType<typeof createTextResponse>>(
      (resolve) => {
        finishProvider = resolve;
      },
    );
    mockResponsesCreate.mockImplementationOnce(() => {
      providerStarted();
      return providerResponse;
    });

    const retryPromise = aiService.retryFailedResponse(user.id, idempotencyKey);
    await providerStartedPromise;

    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).rejects.toMatchObject({ status: 409 });

    finishProvider(createTextResponse('Only one retry response'));
    await expect(retryPromise).resolves.toMatchObject({
      response: 'Only one retry response',
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
    const [conversation] = await AiConversation.query(knexConnection).where({
      user_id: user.id,
    });
    await expect(
      AiMessage.query(knexConnection).where({
        conversation_id: conversation.id,
      }),
    ).resolves.toHaveLength(2);
  });

  it('does not retry a failed request after a tool operation has started', async () => {
    const user = await createTestUser();
    const idempotencyKey = `tool-retry-${randomUUID()}`;
    mockAiToolExecutor.execute.mockResolvedValueOnce({ tasks: [] });
    mockResponsesCreate
      .mockResolvedValueOnce(createFunctionCallResponse())
      .mockRejectedValueOnce(
        new APIError(503, undefined, 'Provider unavailable', undefined),
      );

    let failure: unknown;
    try {
      await aiService.generateResponse(
        user.id,
        { message: 'Summarize my project tasks' },
        idempotencyKey,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({ status: 503 });
    expect(
      JSON.stringify((failure as Error & { response?: unknown }).response),
    ).toContain('"retryable":false');
    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).rejects.toMatchObject({ status: 409 });
    expect(mockAiToolExecutor.execute).toHaveBeenCalledTimes(1);
    expect(mockResponsesCreate).toHaveBeenCalledTimes(2);
  });

  it('does not retry an exhausted provider quota', async () => {
    const user = await createTestUser();
    const idempotencyKey = `quota-retry-${randomUUID()}`;
    mockResponsesCreate.mockRejectedValueOnce(
      new APIError(429, { code: 'insufficient_quota' }, undefined, undefined),
    );

    let failure: unknown;
    try {
      await aiService.generateResponse(
        user.id,
        { message: 'Summarize my project tasks' },
        idempotencyKey,
      );
    } catch (error) {
      failure = error;
    }

    expect(failure).toMatchObject({
      status: 429,
      message:
        'AI usage quota has been reached. Please check the AI service account.',
    });
    await expect(
      aiService.retryFailedResponse(user.id, idempotencyKey),
    ).rejects.toMatchObject({ status: 409 });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
  });

  it('rolls back assistant message and conversation update when completion loses the pending request', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `completion-rollback-${randomUUID()}`;
    let originalConversationUpdatedAt: Date | undefined;
    mockResponsesCreate.mockImplementationOnce(async () => {
      const conversation = await AiConversation.query(knexConnection).findOne({
        user_id: user.id,
      });
      if (!conversation) {
        throw new Error('Expected the initial request transaction to commit.');
      }

      originalConversationUpdatedAt = new Date(conversation.updated_at);
      const request = await AiGenerationRequest.query(knexConnection).findOne({
        user_id: user.id,
        idempotency_key: idempotencyKey,
      });
      if (!request || request.status !== 'pending') {
        throw new Error('Expected a committed pending generation request.');
      }

      await knexConnection.transaction(async (trx) => {
        const updatedRows = await AiGenerationRequest.query(trx)
          .where({ id: request.id, status: 'pending' })
          .patch({
            status: 'failed',
            processing_stage: null,
            error_code: 'provider_error',
            updated_at: new Date(),
          });
        if (updatedRows !== 1) {
          throw new Error('Expected to assign the request failure state.');
        }
      });

      return createTextResponse('This response must not be persisted.');
    });

    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    const conversations = await AiConversation.query(knexConnection).where(
      'user_id',
      user.id,
    );
    expect(conversations).toHaveLength(1);
    expect(originalConversationUpdatedAt).toBeDefined();
    expect(conversations[0].updated_at.getTime()).toBe(
      originalConversationUpdatedAt?.getTime(),
    );

    const messages = await AiMessage.query(knexConnection).where(
      'conversation_id',
      conversations[0].id,
    );
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatchObject({
      role: 'user',
      content: message,
    });

    const requests = await AiGenerationRequest.query(knexConnection).where({
      user_id: user.id,
      idempotency_key: idempotencyKey,
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      status: 'failed',
      error_code: 'provider_error',
      conversation_id: conversations[0].id,
      assistant_message_id: null,
    });
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
  });
});
