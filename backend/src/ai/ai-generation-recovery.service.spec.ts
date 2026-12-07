import { ConfigService } from '@nestjs/config';
import { AiService } from './ai.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiGenerationRecoveryService } from './ai-generation-recovery.service';
import { AiGenerationRequest } from './models/ai-generation-request.model';

describe('AiGenerationRecoveryService', () => {
  const config = {
    get: jest.fn(),
  };
  const requestService = {
    listStaleClaimedRequests: jest.fn(),
  };
  const aiService = {
    recoverClaimedRequest: jest.fn(),
  };
  let service: AiGenerationRecoveryService;

  beforeEach(() => {
    jest.clearAllMocks();
    config.get.mockReturnValue(undefined);
    requestService.listStaleClaimedRequests.mockResolvedValue([]);
    aiService.recoverClaimedRequest.mockResolvedValue(undefined);
    service = new AiGenerationRecoveryService(
      config as unknown as ConfigService,
      requestService as unknown as AiGenerationRequestService,
      aiService as unknown as AiService,
    );
  });

  it('uses the five-minute cutoff, caps the batch at five, and processes candidates sequentially', async () => {
    const candidates = Array.from({ length: 5 }, (_, index) =>
      Object.assign(new AiGenerationRequest(), {
        id: `request-${index + 1}`,
      }),
    );
    requestService.listStaleClaimedRequests.mockResolvedValue(candidates);
    config.get.mockImplementation((key: string) => {
      if (key === 'AI_GENERATION_RECOVERY_STALE_SECONDS') {
        return '300';
      }
      if (key === 'AI_GENERATION_RECOVERY_BATCH_SIZE') {
        return '25';
      }
      return undefined;
    });

    const order: string[] = [];
    aiService.recoverClaimedRequest.mockImplementation(
      async (requestId: string) => {
        order.push(`start-${requestId}`);
        if (requestId === 'request-1') {
          await Promise.resolve();
          order.push(`end-${requestId}`);
          throw new Error('Candidate failure');
        }
        order.push(`end-${requestId}`);
      },
    );

    await service.recoverStaleRequests();

    expect(requestService.listStaleClaimedRequests).toHaveBeenCalledWith(
      expect.any(Date),
      5,
    );
    const cutoff = requestService.listStaleClaimedRequests.mock.calls[0][0];
    expect(Date.now() - cutoff.getTime()).toBeGreaterThanOrEqual(300_000);
    expect(Date.now() - cutoff.getTime()).toBeLessThan(301_000);
    expect(order).toEqual([
      'start-request-1',
      'end-request-1',
      'start-request-2',
      'end-request-2',
      'start-request-3',
      'end-request-3',
      'start-request-4',
      'end-request-4',
      'start-request-5',
      'end-request-5',
    ]);
  });

  it('uses a local overlap guard while a batch is running', async () => {
    let releaseCandidates!: (requests: AiGenerationRequest[]) => void;
    requestService.listStaleClaimedRequests.mockReturnValueOnce(
      new Promise<AiGenerationRequest[]>((resolve) => {
        releaseCandidates = resolve;
      }),
    );

    const firstRun = service.recoverStaleRequests();
    await Promise.resolve();
    await service.recoverStaleRequests();

    expect(requestService.listStaleClaimedRequests).toHaveBeenCalledTimes(1);

    releaseCandidates([]);
    await firstRun;
  });

  it('continues the batch after a candidate throws', async () => {
    const candidates = [
      Object.assign(new AiGenerationRequest(), { id: 'request-1' }),
      Object.assign(new AiGenerationRequest(), { id: 'request-2' }),
    ];
    requestService.listStaleClaimedRequests.mockResolvedValue(candidates);
    aiService.recoverClaimedRequest
      .mockRejectedValueOnce(new Error('Candidate failure'))
      .mockResolvedValueOnce(undefined);

    await expect(service.recoverStaleRequests()).resolves.toBeUndefined();

    expect(aiService.recoverClaimedRequest).toHaveBeenNthCalledWith(
      1,
      'request-1',
      expect.any(Date),
    );
    expect(aiService.recoverClaimedRequest).toHaveBeenNthCalledWith(
      2,
      'request-2',
      expect.any(Date),
    );
  });

  it('rejects invalid recovery configuration without leaving the overlap guard set', async () => {
    config.get.mockImplementation((key: string) =>
      key === 'AI_GENERATION_RECOVERY_STALE_SECONDS' ? '0' : undefined,
    );

    await expect(service.recoverStaleRequests()).resolves.toBeUndefined();
    expect(requestService.listStaleClaimedRequests).not.toHaveBeenCalled();

    config.get.mockReturnValue(undefined);
    await service.recoverStaleRequests();
    expect(requestService.listStaleClaimedRequests).toHaveBeenCalledTimes(1);
  });
});
