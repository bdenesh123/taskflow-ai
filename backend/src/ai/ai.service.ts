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
import OpenAI, { APIConnectionError, APIError } from 'openai';
import { toResponseInputItems } from 'openai/lib/responses/ResponseInputItems';
import { Knex } from 'knex';
import { KNEX_CONNECTION } from '../database/database.constants';
import { ChatDto } from './dto/chat.dto';
import { OPENAI_CLIENT } from './ai-client.provider';
import { AiContextService, type AiProjectContext } from './ai-context.service';
import {
  AiGenerationRequestService,
  type AiGenerationErrorCode,
} from './ai-generation-request.service';
import { AiToolExecutor } from './ai-tool.executor';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';
import { createAiRequestFingerprint } from './ai-request-fingerprint';
import {
  getProjectDetailsDeclaration,
  listMyProjectsDeclaration,
} from './tools/project-tools';
import { getTasksDeclaration } from './tools/task-tools';

const MAX_FUNCTION_CALLING_ROUNDS = 3;
const MAX_CONVERSATION_HISTORY_MESSAGES = 20;
const DEFAULT_OPENAI_MODEL = 'gpt-6-luna';
const TRANSIENT_RETRY_ERROR_CODES = new Set<string>([
  'provider_unavailable',
  'rate_limited',
]);
const OPENAI_TOOLS: OpenAI.Responses.Tool[] = [
  listMyProjectsDeclaration,
  getTasksDeclaration,
  getProjectDetailsDeclaration,
];

function redactProviderDiagnostic(
  value: string | null | undefined,
): string | null {
  if (value === undefined || value === null) {
    return null;
  }

  return value
    .replace(
      /\bauthorization\s*[:=]\s*(?:bearer\s+)?[^\s,;]+/gi,
      'Authorization=[REDACTED]',
    )
    .replace(/\bbearer\s+[^\s,;]+/gi, 'Bearer [REDACTED]')
    .replace(/\bsk-[A-Za-z0-9_-]{8,}\b/gi, '[REDACTED]')
    .replace(
      /\b((?:openai[_-])?(?:api[_-]?key|client[_-]?secret|access[_-]?token|refresh[_-]?token|credential|password|secret)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
      '$1[REDACTED]',
    )
    .replace(/[\r\n]/g, ' ');
}

interface GenerationInputs {
  requestId: string;
  userId: string;
  conversationId: string;
  messages: AiMessage[];
  projectContext?: AiProjectContext;
}

class PermanentRecoveryPreparationError extends Error {}

type RetryClaimResult =
  | { kind: 'claimed'; request: AiGenerationRequest }
  | { kind: 'pending' }
  | { kind: 'completed'; conversationId: string; response: string };

export interface AiConversationSummary {
  id: string;
  title: string | null;
  project_id: string | null;
  updated_at: Date;
}

export interface AiConversationDetails extends AiConversationSummary {
  created_at: Date;
  messages: Array<Pick<AiMessage, 'id' | 'role' | 'content' | 'created_at'>>;
}

@Injectable()
export class AiService {
  private readonly logger = new Logger(AiService.name);
  private readonly model: string;

  constructor(
    config: ConfigService,
    @Inject(KNEX_CONNECTION) private readonly knex: Knex,
    private readonly aiContextService: AiContextService,
    private readonly aiGenerationRequestService: AiGenerationRequestService,
    private readonly aiToolExecutor: AiToolExecutor,
    @Inject(OPENAI_CLIENT) private readonly openai: OpenAI,
  ) {
    this.model =
      config.get<string>('OPENAI_MODEL')?.trim() || DEFAULT_OPENAI_MODEL;
  }

  async listConversations(userId: string): Promise<AiConversationSummary[]> {
    return AiConversation.query(this.knex)
      .select('id', 'title', 'project_id', 'updated_at')
      .where('user_id', userId)
      .whereNull('deleted_at')
      .orderBy('updated_at', 'desc');
  }

  async getConversation(
    userId: string,
    conversationId: string,
  ): Promise<AiConversationDetails> {
    this.validateConversationId(conversationId);

    return this.knex.transaction(async (trx) => {
      const conversation = await AiConversation.query(trx)
        .findById(conversationId)
        .where('user_id', userId)
        .whereNull('deleted_at')
        .forUpdate();

      if (!conversation) {
        throw new NotFoundException('Conversation not found');
      }

      const messages = await AiMessage.query(trx)
        .select('id', 'role', 'content', 'created_at')
        .where('conversation_id', conversationId)
        .orderBy('created_at', 'asc')
        .orderBy('id', 'asc');

      return {
        id: conversation.id,
        title: conversation.title,
        project_id: conversation.project_id,
        created_at: conversation.created_at,
        updated_at: conversation.updated_at,
        messages,
      };
    });
  }

  async deleteConversation(
    userId: string,
    conversationId: string,
  ): Promise<void> {
    this.validateConversationId(conversationId);

    await this.knex.transaction(async (trx) => {
      const conversation = await AiConversation.query(trx)
        .findById(conversationId)
        .where('user_id', userId)
        .whereNull('deleted_at')
        .forUpdate();

      if (!conversation) {
        throw new NotFoundException('Conversation not found');
      }

      const deletedRows = await AiConversation.query(trx)
        .delete()
        .where('id', conversationId)
        .where('user_id', userId)
        .whereNull('deleted_at');

      if (deletedRows !== 1) {
        throw new NotFoundException('Conversation not found');
      }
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
        } else {
          const conversation = await AiConversation.query(trx)
            .findById(transactionConversationId)
            .where('user_id', userId)
            .whereNull('deleted_at')
            .forUpdate();

          if (!conversation) {
            throw new NotFoundException('Conversation not found');
          }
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

        const messages = await this.loadConversationHistory(
          transactionConversationId,
          userMessage,
          trx,
        );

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

    try {
      const transition = await this.transitionToProviderStarted(
        acceptedRequest.requestId,
        userId,
        acceptedRequest.conversationId,
      );

      if (!transition.conversationExists) {
        throw new NotFoundException('Conversation not found');
      }

      if (!transition.transitioned) {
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

        return await this.replayExistingRequest(
          userId,
          dto,
          currentRequest,
          requestHash,
        );
      }

      return await this.generateAndPersistResponse({
        requestId: acceptedRequest.requestId,
        userId,
        conversationId: acceptedRequest.conversationId,
        messages: acceptedRequest.messages,
        projectContext,
      });
    } catch (error) {
      throw this.withAcceptedRequestMetadata(
        error,
        acceptedRequest.conversationId,
      );
    }
  }

  async retryFailedResponse(
    userId: string,
    idempotencyKey: string,
  ): Promise<{ conversation_id: string; response: string }> {
    const existingRequest =
      await this.aiGenerationRequestService.findByIdempotencyKey(
        userId,
        idempotencyKey,
      );
    if (!existingRequest) {
      throw new NotFoundException('Retryable generation request not found');
    }

    let claimResult: RetryClaimResult;
    try {
      claimResult = await this.knex.transaction(async (trx) => {
        const conversation = await AiConversation.query(trx)
          .findById(existingRequest.conversation_id)
          .where('user_id', userId)
          .whereNull('deleted_at')
          .forUpdate();
        if (!conversation) {
          throw new NotFoundException('Conversation not found');
        }

        const request = await AiGenerationRequest.query(trx)
          .findById(existingRequest.id)
          .where('user_id', userId)
          .forUpdate();
        if (!request) {
          throw new NotFoundException('Retryable generation request not found');
        }

        if (request.status === 'completed') {
          const result =
            await this.aiGenerationRequestService.evaluateExistingRequest(
              request,
              request.request_hash,
            );
          if (result.status === 'completed') {
            return {
              kind: 'completed',
              conversationId: request.conversation_id,
              response: result.response,
            };
          }
        }

        if (request.status === 'pending') {
          return { kind: 'pending' };
        }

        if (
          request.status !== 'failed' ||
          request.error_code === null ||
          !TRANSIENT_RETRY_ERROR_CODES.has(request.error_code) ||
          request.tool_operations_started
        ) {
          throw new ConflictException(
            'This AI generation is not eligible for retry.',
          );
        }

        const latestMessage = await AiMessage.query(trx)
          .select('id')
          .where('conversation_id', request.conversation_id)
          .orderBy('created_at', 'desc')
          .orderBy('id', 'desc')
          .first();
        if (latestMessage?.id !== request.user_message_id) {
          throw new ConflictException(
            'This AI generation can no longer be retried because the conversation has changed.',
          );
        }

        const claimed =
          await this.aiGenerationRequestService.claimTransientRetry(
            trx,
            request.id,
          );
        if (claimed !== 1) {
          return { kind: 'pending' };
        }

        request.status = 'pending';
        request.processing_stage = 'claimed';
        request.error_code = null;
        request.updated_at = new Date();
        return { kind: 'claimed', request };
      });
    } catch (error) {
      throw this.withAcceptedRequestMetadata(
        error,
        existingRequest.conversation_id,
        false,
      );
    }

    if (claimResult.kind === 'completed') {
      return {
        conversation_id: claimResult.conversationId,
        response: claimResult.response,
      };
    }

    if (claimResult.kind === 'pending') {
      throw this.withAcceptedRequestMetadata(
        new ConflictException(
          'A request with this idempotency key is still pending',
        ),
        existingRequest.conversation_id,
        true,
      );
    }

    try {
      const inputs = await this.prepareRecoveryInputs(claimResult.request);
      const transition = await this.transitionToProviderStarted(
        claimResult.request.id,
        userId,
        claimResult.request.conversation_id,
      );
      if (!transition.transitioned) {
        throw this.withAcceptedRequestMetadata(
          new ConflictException(
            'A request with this idempotency key is still pending',
          ),
          claimResult.request.conversation_id,
          true,
        );
      }

      return await this.generateAndPersistResponse({
        requestId: claimResult.request.id,
        ...inputs,
      });
    } catch (error) {
      throw this.withAcceptedRequestMetadata(
        error,
        claimResult.request.conversation_id,
      );
    }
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

    const transition = await this.transitionToProviderStarted(
      request.id,
      request.user_id,
      request.conversation_id,
      staleCutoff,
    );

    if (!transition.transitioned) {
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

    const messages = await this.loadConversationHistory(
      request.conversation_id,
      userMessage,
    );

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

  private async loadConversationHistory(
    conversationId: string,
    throughMessage: Pick<AiMessage, 'created_at' | 'id'>,
    trx?: Knex.Transaction,
  ): Promise<AiMessage[]> {
    const messages = await AiMessage.query(trx ?? this.knex)
      .where('conversation_id', conversationId)
      .whereRaw('(created_at < ? OR (created_at = ? AND id <= ?))', [
        throughMessage.created_at,
        throughMessage.created_at,
        throughMessage.id,
      ])
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .limit(MAX_CONVERSATION_HISTORY_MESSAGES);

    messages.reverse();
    if (messages[0]?.role === 'assistant') {
      messages.shift();
    }

    return messages;
  }

  private async transitionToProviderStarted(
    requestId: string,
    userId: string,
    conversationId: string,
    staleCutoff?: Date,
  ): Promise<{ conversationExists: boolean; transitioned: boolean }> {
    return this.knex.transaction(async (trx) => {
      const conversation = await AiConversation.query(trx)
        .findById(conversationId)
        .where('user_id', userId)
        .whereNull('deleted_at')
        .forUpdate();

      if (!conversation) {
        return { conversationExists: false, transitioned: false };
      }

      const transitioned =
        await this.aiGenerationRequestService.transitionToProviderStarted(
          trx,
          requestId,
          staleCutoff,
        );

      return { conversationExists: true, transitioned };
    });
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
    const input: OpenAI.Responses.ResponseInput = messages.map((message) => ({
      role: message.role === 'assistant' ? 'assistant' : 'user',
      content: message.content,
    }));

    const instructions = [
      'You are Taskflow AI. Give concise, practical responses. Prefer short paragraphs and bullet points. Avoid unnecessary introductions, repetition, and lengthy explanations. Provide detailed explanations only when requested.',
      'When a user asks what projects they have, asks to list or show projects, or asks about active projects, call list_my_projects instead of asking for a project ID. Present project names and relevant details naturally, say clearly if no projects are returned, and filter by status when active projects are requested. Use the returned list to identify a project by name; if multiple projects are plausible matches, ask the user to clarify. For project-specific operations, use the existing project-specific tools after identifying the project.',
      ...(projectContext
        ? [`Project context: ${JSON.stringify(projectContext)}`]
        : []),
    ].join('\n\n');

    let toolOperationsStarted = false;
    const requestModel = async (): Promise<OpenAI.Responses.Response> => {
      try {
        return await this.openai.responses.create({
          model: this.model,
          input,
          instructions,
          max_output_tokens: 200,
          tools: OPENAI_TOOLS,
        });
      } catch (error) {
        const failure = this.mapOpenAiError(error);
        const failurePersisted = await this.persistFailureState(
          requestId,
          failure.errorCode,
        );
        throw this.withRetryableMetadata(
          failure.exception,
          failure.retryable && failurePersisted && !toolOperationsStarted,
        );
      }
    };

    const failFunctionCallingRequest = async (
      message: string,
    ): Promise<InternalServerErrorException> => {
      const error = new InternalServerErrorException(message);
      await this.persistFailureState(requestId, 'unexpected_error');
      return error;
    };

    let response: OpenAI.Responses.Response | undefined = await requestModel();
    let functionCallingRounds = 0;

    while (true) {
      if (!response) {
        break;
      }

      if (!Array.isArray(response.output)) {
        throw await failFunctionCallingRequest(
          'OpenAI returned a malformed response.',
        );
      }

      const functionCalls = response.output.filter(
        (item): item is OpenAI.Responses.ResponseFunctionToolCall =>
          Boolean(item) &&
          typeof item === 'object' &&
          item.type === 'function_call',
      );

      if (functionCalls.length === 0) {
        break;
      }

      if (functionCallingRounds >= MAX_FUNCTION_CALLING_ROUNDS) {
        throw await failFunctionCallingRequest(
          'OpenAI exceeded the maximum number of function-calling rounds.',
        );
      }

      try {
        input.push(...toResponseInputItems(response.output));
      } catch {
        throw await failFunctionCallingRequest(
          'OpenAI returned unsupported function-call content.',
        );
      }

      const functionOutputs: OpenAI.Responses.ResponseInputItem[] = [];
      for (const functionCall of functionCalls) {
        if (
          typeof functionCall.call_id !== 'string' ||
          functionCall.call_id.trim().length === 0 ||
          typeof functionCall.name !== 'string' ||
          functionCall.name.trim().length === 0 ||
          typeof functionCall.arguments !== 'string'
        ) {
          throw await failFunctionCallingRequest(
            'OpenAI returned a function call with invalid name, ID, or arguments.',
          );
        }

        let argumentsValue: unknown;
        try {
          argumentsValue = JSON.parse(functionCall.arguments) as unknown;
        } catch {
          throw await failFunctionCallingRequest(
            'OpenAI returned invalid JSON function arguments.',
          );
        }

        try {
          const updatedRows = await this.knex.transaction((trx) =>
            this.aiGenerationRequestService.markToolOperationsStarted(
              trx,
              requestId,
            ),
          );
          if (updatedRows !== 1) {
            throw new InternalServerErrorException(
              'The AI tool operation could not be recorded.',
            );
          }
          toolOperationsStarted = true;

          const result = await this.aiToolExecutor.execute(
            userId,
            functionCall.name,
            argumentsValue,
          );
          const output = JSON.stringify(result);
          if (typeof output !== 'string') {
            throw new Error('The AI tool result could not be serialized.');
          }
          functionOutputs.push({
            type: 'function_call_output',
            call_id: functionCall.call_id,
            output,
          });
        } catch {
          await this.persistFailureState(requestId, 'unexpected_error');
          this.throwStoredGenerationError('unexpected_error');
        }
      }

      input.push(...functionOutputs);

      functionCallingRounds += 1;
      response = await requestModel();
    }

    const text = response?.output_text;
    if (typeof text !== 'string' || !text.trim()) {
      const error = new InternalServerErrorException(
        'OpenAI returned an empty response',
      );
      await this.persistFailureState(requestId, 'empty_response');
      throw error;
    }

    const now = new Date();
    await this.knex.transaction(async (trx) => {
      const conversation = await AiConversation.query(trx)
        .findById(conversationId)
        .where('user_id', userId)
        .whereNull('deleted_at')
        .forUpdate();

      if (!conversation) {
        throw new NotFoundException('Conversation not found');
      }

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

  private validateConversationId(conversationId: string): void {
    if (!/^\d+$/.test(conversationId)) {
      throw new BadRequestException('Conversation ID must contain only digits');
    }
  }

  private async replayExistingRequest(
    userId: string,
    dto: ChatDto,
    request: AiGenerationRequest,
    requestHash: string,
  ): Promise<{ conversation_id: string; response: string }> {
    try {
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
          this.throwStoredGenerationError(
            result.error_code,
            this.isRetryableFailedRequest(request),
          );
      }
    } catch (error) {
      if (request.request_hash !== requestHash) {
        throw error;
      }

      throw this.withAcceptedRequestMetadata(error, request.conversation_id);
    }
  }

  private withAcceptedRequestMetadata(
    error: unknown,
    conversationId: string,
    retryableOverride?: boolean,
  ): HttpException {
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const errorResponse =
      error instanceof HttpException ? error.getResponse() : undefined;
    const responseObject =
      typeof errorResponse === 'object' && errorResponse !== null
        ? errorResponse
        : undefined;
    const responseMessage =
      typeof errorResponse === 'string'
        ? errorResponse
        : responseObject && 'message' in responseObject
          ? responseObject.message
          : undefined;
    const message =
      typeof responseMessage === 'string' ||
      (Array.isArray(responseMessage) &&
        responseMessage.every(
          (item): item is string => typeof item === 'string',
        ))
        ? responseMessage
        : 'An error occurred while generating the AI response.';
    const errorName =
      responseObject && 'error' in responseObject
        ? responseObject.error
        : undefined;
    const retryable =
      retryableOverride ??
      (responseObject &&
      'retryable' in responseObject &&
      typeof responseObject.retryable === 'boolean'
        ? responseObject.retryable
        : undefined);
    const responseBody = {
      statusCode: status,
      message,
      ...(typeof errorName === 'string' ? { error: errorName } : {}),
      accepted: true,
      conversation_id: conversationId,
      ...(retryable === undefined ? {} : { retryable }),
    };

    if (error instanceof BadRequestException) {
      return new BadRequestException(responseBody);
    }
    if (error instanceof ConflictException) {
      return new ConflictException(responseBody);
    }
    if (error instanceof InternalServerErrorException) {
      return new InternalServerErrorException(responseBody);
    }
    if (error instanceof NotFoundException) {
      return new NotFoundException(responseBody);
    }
    if (error instanceof ServiceUnavailableException) {
      return new ServiceUnavailableException(responseBody);
    }

    return new HttpException(responseBody, status);
  }

  private withRetryableMetadata(
    error: Error,
    retryable: boolean,
  ): HttpException {
    const status =
      error instanceof HttpException
        ? error.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const errorResponse =
      error instanceof HttpException ? error.getResponse() : undefined;
    const responseObject =
      typeof errorResponse === 'object' && errorResponse !== null
        ? errorResponse
        : undefined;
    const responseBody = {
      ...responseObject,
      ...(typeof errorResponse === 'string' ? { message: errorResponse } : {}),
      retryable,
    };

    if (error instanceof ServiceUnavailableException) {
      return new ServiceUnavailableException(responseBody);
    }

    return new HttpException(responseBody, status);
  }

  private isRetryableFailedRequest(request: AiGenerationRequest): boolean {
    return (
      request.status === 'failed' &&
      request.error_code !== null &&
      TRANSIENT_RETRY_ERROR_CODES.has(request.error_code) &&
      !request.tool_operations_started
    );
  }

  private throwStoredGenerationError(
    errorCode: AiGenerationErrorCode | null,
    retryable = false,
  ): never {
    switch (errorCode) {
      case 'provider_unavailable':
      case 'gemini_unavailable':
        throw this.withRetryableMetadata(
          new ServiceUnavailableException(
            'AI service is temporarily unavailable. Please try again later.',
          ),
          retryable && errorCode === 'provider_unavailable',
        );
      case 'rate_limited':
        throw this.withRetryableMetadata(
          new HttpException(
            'AI service rate limit exceeded. Please try again later.',
            HttpStatus.TOO_MANY_REQUESTS,
          ),
          retryable,
        );
      case 'quota_exhausted':
        throw this.withRetryableMetadata(
          new HttpException(
            'AI usage quota has been reached. Please check the AI service account.',
            HttpStatus.TOO_MANY_REQUESTS,
          ),
          false,
        );
      case 'empty_response':
        throw new InternalServerErrorException(
          'OpenAI returned an empty response',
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

  private mapOpenAiError(error: unknown): {
    errorCode: AiGenerationErrorCode;
    retryable: boolean;
    exception: Error;
  } {
    if (error instanceof APIError) {
      const requestId = error.headers?.get('x-request-id') ?? error.requestID;
      const diagnostics = {
        status: error.status ?? 'unknown',
        code: redactProviderDiagnostic(error.code),
        type: redactProviderDiagnostic(error.type),
        request_id: redactProviderDiagnostic(requestId),
        message: redactProviderDiagnostic(error.message),
      };
      this.logger.error(
        `OpenAI API request failed: ${JSON.stringify(diagnostics)}`,
      );

      if (
        error instanceof APIConnectionError ||
        error.status === 408 ||
        (error.status !== undefined && error.status >= 500)
      ) {
        return {
          errorCode: 'provider_unavailable',
          retryable: true,
          exception: new ServiceUnavailableException(
            'AI service is temporarily unavailable. Please try again later.',
          ),
        };
      }

      if (error.status === 429) {
        const quotaExhausted = error.code === 'insufficient_quota';
        return {
          errorCode: quotaExhausted ? 'quota_exhausted' : 'rate_limited',
          retryable: !quotaExhausted,
          exception: new HttpException(
            quotaExhausted
              ? 'AI usage quota has been reached. Please check the AI service account.'
              : 'AI service rate limit exceeded. Please try again later.',
            HttpStatus.TOO_MANY_REQUESTS,
          ),
        };
      }

      return {
        errorCode: 'provider_error',
        retryable: false,
        exception: new InternalServerErrorException(
          'An error occurred while generating the AI response.',
        ),
      };
    }

    this.logger.error('OpenAI request failed due to an unexpected error');
    return {
      errorCode: 'unexpected_error',
      retryable: false,
      exception: new InternalServerErrorException(
        'An error occurred while generating the AI response.',
      ),
    };
  }

  private async persistFailureState(
    requestId: string,
    errorCode: AiGenerationErrorCode,
  ): Promise<boolean> {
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
      return true;
    } catch {
      this.logger.error(
        `Failed to persist failure status for AI generation request ${requestId}`,
      );
      return false;
    }
  }
}
