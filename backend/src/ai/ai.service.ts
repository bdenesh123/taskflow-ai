import {
  BadRequestException,
  ConflictException,
  Injectable,
  HttpException,
  HttpStatus,
  Inject,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApiError, Content, GoogleGenAI } from '@google/genai';
import { Knex } from 'knex';
import { KNEX_CONNECTION } from '../database/database.constants';
import { ChatDto } from './dto/chat.dto';
import { AiContextService, type AiProjectContext } from './ai-context.service';
import {
  AiGenerationRequestService,
  type AiGenerationErrorCode,
} from './ai-generation-request.service';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';
import { createAiRequestFingerprint } from './ai-request-fingerprint';

interface GenerationInputs {
  requestId: string;
  userId: string;
  conversationId: string;
  messages: AiMessage[];
  projectContext?: AiProjectContext;
}

class PermanentRecoveryPreparationError extends Error {}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly ai: GoogleGenAI;

  constructor(
    config: ConfigService,
    @Inject(KNEX_CONNECTION) private readonly knex: Knex,
    private readonly aiContextService: AiContextService,
    private readonly aiGenerationRequestService: AiGenerationRequestService,
  ) {
    this.ai = new GoogleGenAI({
      apiKey: config.getOrThrow<string>('GEMINI_API_KEY'),
    });
  }

  async generateResponse(
    userId: string,
    dto: ChatDto,
    idempotencyKey: string,
  ): Promise<{ conversation_id: string; response: string }> {
    const requestHash = createAiRequestFingerprint({
      message: dto.message,
      conversation_id: dto.conversation_id,
      project_id: dto.project_id,
    });

    const existingRequest =
      await this.aiGenerationRequestService.findByIdempotencyKey(
        userId,
        idempotencyKey,
      );
    if (existingRequest) {
      return this.replayExistingRequest(
        userId,
        dto,
        existingRequest,
        requestHash,
      );
    }

    let projectContext: AiProjectContext | undefined;
    let conversationId = dto.conversation_id;

    if (conversationId === undefined) {
      if (dto.project_id !== undefined) {
        projectContext = await this.aiContextService.getProjectContext(
          userId,
          dto.project_id,
        );
      }
    } else {
      projectContext = await this.validateConversationAndGetProjectContext(
        userId,
        dto,
        conversationId,
      );
    }

    const claimConflict = new Error('Idempotency request claim already exists');
    let acceptedRequest: {
      conversationId: string;
      requestId: string;
      messages: AiMessage[];
    };

    try {
      acceptedRequest = await this.knex.transaction(async (trx) => {
        let transactionConversationId = conversationId;

        if (transactionConversationId === undefined) {
          const now = new Date();
          const conversation = await AiConversation.query(trx).insert({
            user_id: userId,
            project_id: dto.project_id ?? null,
            title: dto.message.slice(0, 60),
            created_at: now,
            updated_at: now,
            deleted_at: null,
          });
          transactionConversationId = conversation.id;
        }

        const userMessage = await AiMessage.query(trx).insert({
          conversation_id: transactionConversationId,
          role: 'user',
          content: dto.message,
          created_at: new Date(),
        });

        const request = await this.aiGenerationRequestService.claimRequest(
          trx,
          {
            user_id: userId,
            idempotency_key: idempotencyKey,
            request_hash: requestHash,
            conversation_id: transactionConversationId,
            user_message_id: userMessage.id,
          },
        );

        if (!request) {
          throw claimConflict;
        }

        const messages = await AiMessage.query(trx)
          .where('conversation_id', transactionConversationId)
          .whereRaw('(created_at < ? OR (created_at = ? AND id <= ?))', [
            userMessage.created_at,
            userMessage.created_at,
            userMessage.id,
          ])
          .orderBy('created_at', 'asc')
          .orderBy('id', 'asc');

        return {
          conversationId: transactionConversationId,
          requestId: request.id,
          messages,
        };
      });
    } catch (error) {
      if (error !== claimConflict) {
        throw error;
      }

      const winningRequest =
        await this.aiGenerationRequestService.findByIdempotencyKey(
          userId,
          idempotencyKey,
        );
      if (!winningRequest) {
        throw new InternalServerErrorException(
          'The idempotency request claim conflicted, but no request was found.',
        );
      }

      return this.replayExistingRequest(
        userId,
        dto,
        winningRequest,
        requestHash,
      );
    }

    const transitionedToProviderStarted = await this.knex.transaction((trx) =>
      this.aiGenerationRequestService.transitionToProviderStarted(
        trx,
        acceptedRequest.requestId,
      ),
    );

    if (!transitionedToProviderStarted) {
      const currentRequest =
        await this.aiGenerationRequestService.findByIdempotencyKey(
          userId,
          idempotencyKey,
        );
      if (!currentRequest) {
        throw new InternalServerErrorException(
          'The AI generation request could not be found after its processing transition failed.',
        );
      }

      return this.replayExistingRequest(
        userId,
        dto,
        currentRequest,
        requestHash,
      );
    }

    return this.generateAndPersistResponse({
      requestId: acceptedRequest.requestId,
      userId,
      conversationId: acceptedRequest.conversationId,
      messages: acceptedRequest.messages,
      projectContext,
    });
  }

  async recoverClaimedRequest(
    requestId: string,
    staleCutoff: Date,
  ): Promise<void> {
    const request = await this.aiGenerationRequestService.findById(requestId);
    if (
      !request ||
      request.status !== 'pending' ||
      request.processing_stage !== 'claimed' ||
      new Date(request.created_at).getTime() > staleCutoff.getTime()
    ) {
      return;
    }

    let inputs: Omit<GenerationInputs, 'requestId'>;
    try {
      inputs = await this.prepareRecoveryInputs(request);
    } catch (error) {
      if (!this.isPermanentRecoveryPreparationError(error)) {
        throw error;
      }

      await this.persistClaimedPreparationFailure(request.id);
      return;
    }

    const transitionedToProviderStarted = await this.knex.transaction((trx) =>
      this.aiGenerationRequestService.transitionToProviderStarted(
        trx,
        request.id,
        staleCutoff,
      ),
    );

    if (!transitionedToProviderStarted) {
      return;
    }

    await this.generateAndPersistResponse({
      requestId: request.id,
      ...inputs,
    });
  }

  private async prepareRecoveryInputs(
    request: AiGenerationRequest,
  ): Promise<Omit<GenerationInputs, 'requestId'>> {
    const conversation = await AiConversation.query(this.knex)
      .findById(request.conversation_id)
      .where('user_id', request.user_id)
      .whereNull('deleted_at');
    if (!conversation) {
      throw new PermanentRecoveryPreparationError(
        'The request conversation is missing or unavailable.',
      );
    }

    const userMessage = await AiMessage.query(this.knex).findById(
      request.user_message_id,
    );
    if (
      !userMessage ||
      userMessage.role !== 'user' ||
      userMessage.conversation_id !== request.conversation_id
    ) {
      throw new PermanentRecoveryPreparationError(
        'The request user message is missing or invalid.',
      );
    }

    const messages = await AiMessage.query(this.knex)
      .where('conversation_id', request.conversation_id)
      .whereRaw('(created_at < ? OR (created_at = ? AND id <= ?))', [
        userMessage.created_at,
        userMessage.created_at,
        userMessage.id,
      ])
      .orderBy('created_at', 'asc')
      .orderBy('id', 'asc');

    if (!messages.some((message) => message.id === userMessage.id)) {
      throw new PermanentRecoveryPreparationError(
        'The request user message is not present in the conversation history.',
      );
    }

    const projectContext =
      conversation.project_id === null
        ? undefined
        : await this.aiContextService.getProjectContext(
            request.user_id,
            conversation.project_id,
          );

    return {
      userId: request.user_id,
      conversationId: request.conversation_id,
      messages,
      projectContext,
    };
  }

  private isPermanentRecoveryPreparationError(error: unknown): boolean {
    if (error instanceof PermanentRecoveryPreparationError) {
      return true;
    }

    if (!(error instanceof HttpException)) {
      return false;
    }

    const status = error.getStatus();
    return status >= 400 && status < 500 && status !== 408 && status !== 429;
  }

  private async persistClaimedPreparationFailure(
    requestId: string,
  ): Promise<void> {
    const updatedRequests = await this.knex.transaction(async (trx) => {
      const updatedRequests =
        await this.aiGenerationRequestService.failClaimedRequest(
          trx,
          requestId,
          'unexpected_error',
        );
      if (updatedRequests > 1) {
        throw new InternalServerErrorException(
          'The AI generation preparation failure updated multiple requests.',
        );
      }
      return updatedRequests;
    });

    if (updatedRequests === 1) {
      this.logger.error(
        `Permanently failed AI generation request ${requestId} during recovery preparation`,
      );
    }
  }

  private async generateAndPersistResponse({
    requestId,
    userId,
    conversationId,
    messages,
    projectContext,
  }: GenerationInputs): Promise<{ conversation_id: string; response: string }> {
    const contents: Content[] = messages.map((message) => ({
      role: message.role === 'assistant' ? 'model' : 'user',
      parts: [{ text: message.content }],
    }));

    const systemInstruction = [
      'You are Taskflow AI. Give concise, practical responses. Prefer short paragraphs and bullet points. Avoid unnecessary introductions, repetition, and lengthy explanations. Provide detailed explanations only when requested.',
      ...(projectContext
        ? [`Project context: ${JSON.stringify(projectContext)}`]
        : []),
    ].join('\n\n');

    let response;
    try {
      response = await this.ai.models.generateContent({
        model: 'gemini-3.8-flash',
        contents,
        config: {
          systemInstruction,
          maxOutputTokens: 300,
        },
      });
    } catch (error) {
      const failure = this.mapGeminiError(error);
      await this.persistFailureState(requestId, failure.errorCode);
      throw failure.exception;
    }

    const text = response?.text;
    if (!text?.trim()) {
      const error = new InternalServerErrorException(
        'Gemini returned an empty response',
      );
      await this.persistFailureState(requestId, 'empty_response');
      throw error;
    }

    const now = new Date();
    await this.knex.transaction(async (trx) => {
      const assistantMessage = await AiMessage.query(trx).insert({
        conversation_id: conversationId,
        role: 'assistant',
        content: text,
        created_at: now,
      });

      if (!assistantMessage.id) {
        throw new InternalServerErrorException(
          'The assistant message insert returned no ID.',
        );
      }

      const updatedConversations = await AiConversation.query(trx)
        .where({
          id: conversationId,
          user_id: userId,
        })
        .patch({ updated_at: now });
      if (updatedConversations !== 1) {
        throw new InternalServerErrorException(
          'The conversation timestamp could not be updated.',
        );
      }

      const updatedRequests =
        await this.aiGenerationRequestService.completeRequest(
          trx,
          requestId,
          assistantMessage.id,
        );
      if (updatedRequests !== 1) {
        throw new InternalServerErrorException(
          'The AI generation request could not be completed.',
        );
      }
    });

    return {
      conversation_id: conversationId,
      response: text,
    };
  }

  private async validateConversationAndGetProjectContext(
    userId: string,
    dto: ChatDto,
    conversationId: string,
  ): Promise<AiProjectContext | undefined> {
    const conversation = await AiConversation.query(this.knex)
      .findById(conversationId)
      .where('user_id', userId)
      .whereNull('deleted_at');

    if (!conversation) {
      throw new NotFoundException('Conversation not found');
    }

    if (conversation.project_id === null) {
      if (dto.project_id !== undefined) {
        throw new ConflictException(
          'A project cannot be added to a general conversation',
        );
      }

      return undefined;
    }

    if (dto.project_id === undefined) {
      throw new BadRequestException(
        'project_id is required for this conversation',
      );
    }

    if (dto.project_id !== conversation.project_id) {
      throw new ConflictException(
        'A conversation cannot be moved to another project',
      );
    }

    return this.aiContextService.getProjectContext(
      userId,
      conversation.project_id,
    );
  }

  private async replayExistingRequest(
    userId: string,
    dto: ChatDto,
    request: AiGenerationRequest,
    requestHash: string,
  ): Promise<{ conversation_id: string; response: string }> {
    await this.validateConversationAndGetProjectContext(
      userId,
      dto,
      request.conversation_id,
    );

    const result =
      await this.aiGenerationRequestService.evaluateExistingRequest(
        request,
        requestHash,
      );

    switch (result.status) {
      case 'completed':
        return {
          conversation_id: request.conversation_id,
          response: result.response,
        };
      case 'pending':
        throw new ConflictException(
          'A request with this idempotency key is still pending',
        );
      case 'failed':
        this.throwStoredGenerationError(result.error_code);
    }
  }

  private throwStoredGenerationError(
    errorCode: AiGenerationErrorCode | null,
  ): never {
    switch (errorCode) {
      case 'gemini_unavailable':
        throw new ServiceUnavailableException(
          'AI service is temporarily unavailable. Please try again later.',
        );
      case 'rate_limited':
        throw new HttpException(
          'AI service rate limit exceeded. Please try again later.',
          HttpStatus.TOO_MANY_REQUESTS,
        );
      case 'empty_response':
        throw new InternalServerErrorException(
          'Gemini returned an empty response',
        );
      case 'provider_error':
      case 'unexpected_error':
      case null:
      default:
        throw new InternalServerErrorException(
          'An error occurred while generating the AI response.',
        );
    }
  }

  private mapGeminiError(error: unknown): {
    errorCode: AiGenerationErrorCode;
    exception: Error;
  } {
    if (error instanceof ApiError) {
      this.logger.error(
        `Gemini API request failed with status ${error.status}: ${error.message}`,
      );

      if (error.status === 503) {
        return {
          errorCode: 'gemini_unavailable',
          exception: new ServiceUnavailableException(
            'AI service is temporarily unavailable. Please try again later.',
          ),
        };
      }

      if (error.status === 429) {
        return {
          errorCode: 'rate_limited',
          exception: new HttpException(
            'AI service rate limit exceeded. Please try again later.',
            HttpStatus.TOO_MANY_REQUESTS,
          ),
        };
      }

      return {
        errorCode: 'provider_error',
        exception: new InternalServerErrorException(
          'An error occurred while generating the AI response.',
        ),
      };
    }

    this.logger.error('Gemini request failed due to an unexpected error');
    return {
      errorCode: 'unexpected_error',
      exception: new InternalServerErrorException(
        'An error occurred while generating the AI response.',
      ),
    };
  }

  private async persistFailureState(
    requestId: string,
    errorCode: AiGenerationErrorCode,
  ): Promise<void> {
    try {
      await this.knex.transaction(async (trx) => {
        const updatedRequests =
          await this.aiGenerationRequestService.failRequest(
            trx,
            requestId,
            errorCode,
          );
        if (updatedRequests !== 1) {
          throw new Error('Expected to fail exactly one pending request');
        }
      });
    } catch {
      this.logger.error(
        `Failed to persist failure status for AI generation request ${requestId}`,
      );
    }
  }
}
