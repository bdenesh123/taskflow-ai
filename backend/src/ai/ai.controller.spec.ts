import { Test, TestingModule } from '@nestjs/testing';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

const idempotencyKey = 'test-idempotency-key';

describe('AiController', () => {
  let controller: AiController;

  const mockAiService = {
    generateResponse: jest.fn(),
    retryFailedResponse: jest.fn(),
    listConversations: jest.fn(),
    getConversation: jest.fn(),
    deleteConversation: jest.fn(),
  };

  beforeEach(async () => {
    mockAiService.generateResponse.mockReset();
    mockAiService.retryFailedResponse.mockReset();
    mockAiService.listConversations.mockReset();
    mockAiService.getConversation.mockReset();
    mockAiService.deleteConversation.mockReset();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [AiController],
      providers: [{ provide: AiService, useValue: mockAiService }],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: jest.fn(() => true) })
      .compile();

    controller = module.get<AiController>(AiController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('passes the authenticated user ID, supplied DTO, and idempotency key', async () => {
    mockAiService.generateResponse.mockResolvedValue({
      conversation_id: 'conversation-123',
      response: 'Test response',
    });

    await controller.chat(
      'user-123',
      { message: 'Hello Gemini' },
      idempotencyKey,
    );

    expect(mockAiService.generateResponse).toHaveBeenCalledWith(
      'user-123',
      { message: 'Hello Gemini' },
      idempotencyKey,
    );
  });

  it('returns the generated response and conversation ID', async () => {
    mockAiService.generateResponse.mockResolvedValue({
      conversation_id: 'conversation-123',
      response: 'Test response',
    });

    await expect(
      controller.chat('user-123', { message: 'Hello Gemini' }, idempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-123',
      response: 'Test response',
    });
  });

  it('retries a generation for the authenticated user and original key', async () => {
    mockAiService.retryFailedResponse.mockResolvedValue({
      conversation_id: 'conversation-123',
      response: 'Retried response',
    });

    await expect(
      controller.retryChat('user-123', idempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-123',
      response: 'Retried response',
    });
    expect(mockAiService.retryFailedResponse).toHaveBeenCalledWith(
      'user-123',
      idempotencyKey,
    );
  });

  it('lists conversations for the authenticated user', async () => {
    const conversations = [{ id: '123', title: 'Planning', project_id: null }];
    mockAiService.listConversations.mockResolvedValue(conversations);

    await expect(controller.listConversations('user-123')).resolves.toBe(
      conversations,
    );
    expect(mockAiService.listConversations).toHaveBeenCalledWith('user-123');
  });

  it('retrieves a conversation for the authenticated user', async () => {
    const conversation = { id: '123', messages: [] };
    mockAiService.getConversation.mockResolvedValue(conversation);

    await expect(controller.getConversation('user-123', '123')).resolves.toBe(
      conversation,
    );
    expect(mockAiService.getConversation).toHaveBeenCalledWith(
      'user-123',
      '123',
    );
  });

  it('permanently deletes a conversation for the authenticated user', async () => {
    await controller.deleteConversation('user-123', '123');

    expect(mockAiService.deleteConversation).toHaveBeenCalledWith(
      'user-123',
      '123',
    );
  });
});
