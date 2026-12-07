import { randomUUID } from 'node:crypto';
import {
  InternalServerErrorException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import { ApiError } from '@google/genai';
import knex from 'knex';
import { Model } from 'objection';
import { AiContextService } from '../src/ai/ai-context.service';
import { AiGenerationRequestService } from '../src/ai/ai-generation-request.service';
import { AiService } from '../src/ai/ai.service';
import { AiConversation } from '../src/ai/models/ai-conversation.model';
import { AiGenerationRequest } from '../src/ai/models/ai-generation-request.model';
import { AiMessage } from '../src/ai/models/ai-message.model';
import { KNEX_CONNECTION } from '../src/database/database.constants';
import { User } from '../src/users/models/user.model';
import testKnexConfig from '../knexfile.test';

const mockGenerateContent = jest.fn();
const mockConfigService = {
  getOrThrow: jest.fn().mockReturnValue('test-api-key'),
};
const mockAiContextService = {
  getProjectContext: jest.fn(),
};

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
      ],
    }).compile();

    aiService = testingModule.get<AiService>(AiService);
  });

  beforeEach(() => {
    mockGenerateContent.mockReset();
    mockAiContextService.getProjectContext.mockReset();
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
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Here is your task summary.',
    });

    const response = await aiService.generateResponse(
      user.id,
      { message },
      idempotencyKey,
    );

    expect(response).toMatchObject({
      response: 'Here is your task summary.',
    });
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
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
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Here is your task summary.',
    });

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
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);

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
    mockGenerateContent.mockResolvedValueOnce({
      text: 'Recovered response',
    });

    await aiService.recoverClaimedRequest(
      request.id,
      new Date('2001-01-01T00:00:00.000Z'),
    );

    expect(mockGenerateContent).toHaveBeenCalledWith(
      expect.objectContaining({
        contents: [
          {
            role: 'user',
            parts: [{ text: 'Earlier conversation message' }],
          },
          {
            role: 'user',
            parts: [{ text: 'Original request to recover' }],
          },
        ],
      }),
    );
    expect(mockGenerateContent.mock.calls[0][0].contents).toHaveLength(2);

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

  it('persists a failed request when Gemini returns HTTP 503', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `gemini-failure-${randomUUID()}`;
    mockGenerateContent.mockRejectedValueOnce(
      new ApiError({
        message: 'Provider internal details',
        status: 503,
      }),
    );

    await expect(
      aiService.generateResponse(user.id, { message }, idempotencyKey),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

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
      error_code: 'gemini_unavailable',
      conversation_id: conversations[0].id,
      assistant_message_id: null,
    });
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });

  it('rolls back assistant message and conversation update when completion loses the pending request', async () => {
    const user = await createTestUser();
    const message = 'Summarize my current tasks';
    const idempotencyKey = `completion-rollback-${randomUUID()}`;
    let originalConversationUpdatedAt: Date | undefined;
    mockGenerateContent.mockImplementationOnce(async () => {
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

      return { text: 'This response must not be persisted.' };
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
    expect(mockGenerateContent).toHaveBeenCalledTimes(1);
  });
});
