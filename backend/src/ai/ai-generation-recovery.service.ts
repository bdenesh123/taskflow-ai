import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { AiService } from './ai.service';
import { AiGenerationRequestService } from './ai-generation-request.service';

const DEFAULT_STALE_AGE_SECONDS = 300;
const DEFAULT_BATCH_SIZE = 5;
const MAX_BATCH_SIZE = 5;

@Injectable()
export class AiGenerationRecoveryService {
  private readonly logger = new Logger(AiGenerationRecoveryService.name);
  private isRunning = false;

  constructor(
    private readonly config: ConfigService,
    private readonly aiGenerationRequestService: AiGenerationRequestService,
    private readonly aiService: AiService,
  ) {}

  @Cron(CronExpression.EVERY_MINUTE)
  async recoverStaleRequests(): Promise<void> {
    if (this.isRunning) {
      return;
    }

    this.isRunning = true;
    try {
      const staleAgeSeconds = this.getPositiveInteger(
        'AI_GENERATION_RECOVERY_STALE_SECONDS',
        DEFAULT_STALE_AGE_SECONDS,
      );
      const configuredBatchSize = this.getPositiveInteger(
        'AI_GENERATION_RECOVERY_BATCH_SIZE',
        DEFAULT_BATCH_SIZE,
      );
      const batchSize = Math.min(configuredBatchSize, MAX_BATCH_SIZE);
      const cutoff = new Date(Date.now() - staleAgeSeconds * 1000);
      const candidates =
        await this.aiGenerationRequestService.listStaleClaimedRequests(
          cutoff,
          batchSize,
        );

      for (const candidate of candidates) {
        try {
          await this.aiService.recoverClaimedRequest(candidate.id, cutoff);
        } catch (error) {
          this.logger.error(
            `Stale AI generation recovery failed for request ${candidate.id}: ${this.errorName(error)}`,
          );
        }
      }
    } catch (error) {
      this.logger.error(
        `Stale AI generation recovery batch failed: ${this.errorName(error)}`,
      );
    } finally {
      this.isRunning = false;
    }
  }

  private getPositiveInteger(name: string, defaultValue: number): number {
    const configuredValue = this.config.get<string | number>(name);
    if (configuredValue === undefined) {
      return defaultValue;
    }

    const value =
      typeof configuredValue === 'number'
        ? configuredValue
        : Number(configuredValue);
    if (!Number.isSafeInteger(value) || value <= 0) {
      throw new Error(`${name} must be a positive integer.`);
    }

    return value;
  }

  private errorName(error: unknown): string {
    return error instanceof Error ? error.name : 'UnknownError';
  }
}
