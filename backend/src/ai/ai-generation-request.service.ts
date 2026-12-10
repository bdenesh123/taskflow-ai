import {
  ConflictException,
  Inject,
  Injectable,
  InternalServerErrorException,
} from '@nestjs/common';
import { Knex } from 'knex';
import { KNEX_CONNECTION } from '../database/database.constants';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';

export type ExistingRequestResult =
  | { status: 'pending' }
  | { status: 'completed'; response: string }
  | { status: 'failed'; error_code: AiGenerationErrorCode | null };

export type AiGenerationErrorCode =
  | 'provider_unavailable'
  | 'gemini_unavailable'
  | 'rate_limited'
  | 'quota_exhausted'
  | 'provider_error'
  | 'unexpected_error'
  | 'empty_response';

const SAFE_ERROR_CODES = new Set<string>([
  'provider_unavailable',
  'gemini_unavailable',
  'rate_limited',
  'quota_exhausted',
  'provider_error',
  'unexpected_error',
  'empty_response',
]);

function isAiGenerationErrorCode(
  errorCode: string,
): errorCode is AiGenerationErrorCode {
  return SAFE_ERROR_CODES.has(errorCode);
}

export interface ClaimAiGenerationRequestFields {
  user_id: string;
  idempotency_key: string;
  request_hash: string;
  conversation_id: string;
  user_message_id: string;
}

@Injectable()
export class AiGenerationRequestService {
  constructor(
    @Inject(KNEX_CONNECTION)
    private readonly knex: Knex,
  ) {}

  async claimRequest(
    trx: Knex.Transaction,
    fields: ClaimAiGenerationRequestFields,
  ): Promise<AiGenerationRequest | null> {
    const request = await AiGenerationRequest.query(trx)
      .insert({
        ...fields,
        status: 'pending',
        processing_stage: 'claimed',
      })
      .onConflict(['user_id', 'idempotency_key'])
      .ignore()
      .returning('*');

    return request?.id ? request : null;
  }

  async transitionToProviderStarted(
    trx: Knex.Transaction,
    requestId: string,
    staleCutoff?: Date,
  ): Promise<boolean> {
    let query = AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'pending')
      .where('processing_stage', 'claimed');

    if (staleCutoff) {
      query = query.where('created_at', '<=', staleCutoff);
    }

    const updatedRows = await query.patch({
      processing_stage: 'provider_started',
      updated_at: new Date(),
    });

    if (updatedRows > 1) {
      throw new InternalServerErrorException(
        'The AI generation request transition updated multiple rows.',
      );
    }

    return updatedRows === 1;
  }

  async completeRequest(
    trx: Knex.Transaction,
    requestId: string,
    assistantMessageId: string,
  ): Promise<number> {
    return AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'pending')
      .where('processing_stage', 'provider_started')
      .patch({
        assistant_message_id: assistantMessageId,
        status: 'completed',
        processing_stage: null,
        updated_at: new Date(),
      });
  }

  async failRequest(
    trx: Knex.Transaction,
    requestId: string,
    errorCode: AiGenerationErrorCode,
  ): Promise<number> {
    return AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'pending')
      .where('processing_stage', 'provider_started')
      .patch({
        status: 'failed',
        processing_stage: null,
        error_code: errorCode,
        updated_at: new Date(),
      });
  }

  async claimTransientRetry(
    trx: Knex.Transaction,
    requestId: string,
  ): Promise<number> {
    return AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'failed')
      .where('tool_operations_started', false)
      .whereIn('error_code', ['provider_unavailable', 'rate_limited'])
      .patch({
        status: 'pending',
        processing_stage: 'claimed',
        error_code: null,
        updated_at: new Date(),
      });
  }

  async markToolOperationsStarted(
    trx: Knex.Transaction,
    requestId: string,
  ): Promise<number> {
    return AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'pending')
      .where('processing_stage', 'provider_started')
      .patch({
        tool_operations_started: true,
        updated_at: new Date(),
      });
  }

  async failClaimedRequest(
    trx: Knex.Transaction,
    requestId: string,
    errorCode: AiGenerationErrorCode,
  ): Promise<number> {
    return AiGenerationRequest.query(trx)
      .where('id', requestId)
      .where('status', 'pending')
      .where('processing_stage', 'claimed')
      .patch({
        status: 'failed',
        processing_stage: null,
        error_code: errorCode,
        updated_at: new Date(),
      });
  }

  async findById(requestId: string): Promise<AiGenerationRequest | undefined> {
    const request = await AiGenerationRequest.query(this.knex).findById(
      requestId,
    );

    return request ?? undefined;
  }

  async listStaleClaimedRequests(
    cutoff: Date,
    limit: number,
  ): Promise<AiGenerationRequest[]> {
    return AiGenerationRequest.query(this.knex)
      .where('status', 'pending')
      .where('processing_stage', 'claimed')
      .where('created_at', '<=', cutoff)
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc')
      .limit(limit);
  }

  async findByIdempotencyKey(
    userId: string,
    idempotencyKey: string,
  ): Promise<AiGenerationRequest | undefined> {
    const request = await AiGenerationRequest.query(this.knex).findOne({
      user_id: userId,
      idempotency_key: idempotencyKey,
    });

    return request ?? undefined;
  }

  async evaluateExistingRequest(
    request: AiGenerationRequest,
    requestHash: string,
  ): Promise<ExistingRequestResult> {
    if (request.request_hash !== requestHash) {
      throw new ConflictException(
        'Idempotency key was already used with a different request.',
      );
    }

    switch (request.status) {
      case 'pending':
        return { status: 'pending' };
      case 'failed': {
        const errorCode = request.error_code;
        if (errorCode !== null && !isAiGenerationErrorCode(errorCode)) {
          throw new InternalServerErrorException(
            'The existing generation request has an invalid error code.',
          );
        }

        return { status: 'failed', error_code: errorCode };
      }
      case 'completed':
        break;
      default:
        throw new InternalServerErrorException(
          'The existing generation request has an invalid status.',
        );
    }

    if (!request.assistant_message_id) {
      throw new InternalServerErrorException(
        'The completed generation request has no assistant message.',
      );
    }

    const message = await AiMessage.query(this.knex).findById(
      request.assistant_message_id,
    );

    if (
      !message ||
      message.conversation_id !== request.conversation_id ||
      message.role !== 'assistant' ||
      typeof message.content !== 'string' ||
      !message.content.trim()
    ) {
      throw new InternalServerErrorException(
        'The completed generation request has an invalid assistant message.',
      );
    }

    return { status: 'completed', response: message.content };
  }
}
