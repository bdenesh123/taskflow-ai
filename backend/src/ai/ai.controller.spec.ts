import { Test, TestingModule } from '@nestjs/testing';
import { AiController } from './ai.controller';
import { AiService } from './ai.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';

const idempotencyKey = 'test-idempotency-key';

describe('AiController', () => {
  let controller: AiController;

  const mockAiService = {
    generateResponse: jest.fn(),
  };

  beforeEach(async () => {
    mockAiService.generateResponse.mockReset();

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
});
