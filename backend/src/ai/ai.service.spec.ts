import { Test, TestingModule } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import {
  BadRequestException,
  ConflictException,
  HttpException,
  InternalServerErrorException,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import OpenAI, { APIError } from 'openai';
import { KNEX_CONNECTION } from '../database/database.constants';
import { OPENAI_CLIENT } from './ai-client.provider';
import { AiConversation } from './models/ai-conversation.model';
import { AiGenerationRequest } from './models/ai-generation-request.model';
import { AiMessage } from './models/ai-message.model';
import { AiContextService } from './ai-context.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiToolExecutor } from './ai-tool.executor';
import { createAiRequestFingerprint } from './ai-request-fingerprint';
import { AiService } from './ai.service';
import {
  getProjectDetailsDeclaration,
  listMyProjectsDeclaration,
} from './tools/project-tools';
import { getTasksDeclaration } from './tools/task-tools';

const mockResponsesCreate = jest.fn();
const generalSystemInstruction = [
  'You are Taskflow AI. Give concise, practical responses. Prefer short paragraphs and bullet points. Avoid unnecessary introductions, repetition, and lengthy explanations. Provide detailed explanations only when requested.',
  'When a user asks what projects they have, asks to list or show projects, or asks about active projects, call list_my_projects instead of asking for a project ID. Present project names and relevant details naturally, say clearly if no projects are returned, and filter by status when active projects are requested. Use the returned list to identify a project by name; if multiple projects are plausible matches, ask the user to clarify. For project-specific operations, use the existing project-specific tools after identifying the project.',
].join('\n\n');
const testIdempotencyKey = 'test-idempotency-key';
const aiTools = [
  listMyProjectsDeclaration,
  getTasksDeclaration,
  getProjectDetailsDeclaration,
];
const mockOpenAiClient = {
  responses: {
    create: (...args: unknown[]) => mockResponsesCreate(...args),
  },
};

function createFunctionCallResponse(
  functionCalls: Array<{
    id?: string;
    name?: string;
    args?: Record<string, unknown>;
    arguments?: string;
  }>,
) {
  return {
    output: functionCalls.map((functionCall) => ({
      id: 'function-call-item',
      type: 'function_call',
      call_id: functionCall.id,
      name: functionCall.name,
      arguments: functionCall.arguments ?? JSON.stringify(functionCall.args),
    })),
  };
}

function createTextResponse(output_text: string) {
  return { output: [], output_text };
}

function createRequest(
  input: OpenAI.Responses.ResponseInput,
  instructions = generalSystemInstruction,
) {
  return {
    model: 'gpt-6-luna',
    input,
    instructions,
    max_output_tokens: 200,
    tools: aiTools,
  };
}

function createQueryBuilder(result: unknown) {
  return Object.assign(Promise.resolve(result), {
    select: jest.fn().mockReturnThis(),
    insert: jest.fn().mockResolvedValue(result),
    findById: jest.fn().mockReturnThis(),
    where: jest.fn().mockReturnThis(),
    whereNull: jest.fn().mockReturnThis(),
    whereRaw: jest.fn().mockReturnThis(),
    orderBy: jest.fn().mockReturnThis(),
    limit: jest.fn().mockReturnThis(),
    forUpdate: jest.fn().mockReturnThis(),
    delete: jest.fn().mockReturnThis(),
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
      message: 'Hello OpenAI',
      conversation_id: 'conversation-replay',
    }),
    conversation_id: 'conversation-replay',
    user_message_id: 'user-message-replay',
    assistant_message_id: 'assistant-message-replay',
    status: 'completed',
    tool_operations_started: false,
    error_code: null,
    created_at: new Date(),
    updated_at: new Date(),
    ...overrides,
  });
}

describe('AiService', () => {
  let service: AiService;
  let transactionCompleted: boolean;
  let transactionInProgress: boolean;
  let transactionCommitCount: number;
  let transactionRollbackCount: number;
  let defaultConversationUpdateQuery: ReturnType<typeof createQueryBuilder>;
  let defaultAssistantMessageInsertQuery: ReturnType<typeof createQueryBuilder>;
  const mockConfigService = {
    get: jest.fn().mockReturnValue(undefined),
  };
  const mockAiContextService = {
    getProjectContext: jest.fn(),
  };
  const mockAiGenerationRequestService = {
    claimRequest: jest.fn(),
    claimTransientRetry: jest.fn(),
    transitionToProviderStarted: jest.fn(),
    markToolOperationsStarted: jest.fn(),
    completeRequest: jest.fn(),
    failRequest: jest.fn(),
    findByIdempotencyKey: jest.fn(),
    findById: jest.fn(),
    evaluateExistingRequest: jest.fn(),
  };
  const mockAiToolExecutor = {
    execute: jest.fn(),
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
    mockResponsesCreate.mockReset();
    transactionCompleted = false;
    transactionInProgress = false;
    transactionCommitCount = 0;
    transactionRollbackCount = 0;
    mockKnex.transaction.mockReset().mockImplementation(transactionRunner);
    mockConfigService.get.mockReturnValue(undefined);
    mockAiContextService.getProjectContext.mockReset();
    mockAiGenerationRequestService.findByIdempotencyKey
      .mockReset()
      .mockResolvedValue(undefined);
    mockAiGenerationRequestService.findById.mockReset();
    mockAiGenerationRequestService.claimRequest
      .mockReset()
      .mockResolvedValue({ id: 'generation-request-123' });
    mockAiGenerationRequestService.claimTransientRetry
      .mockReset()
      .mockResolvedValue(1);
    mockAiGenerationRequestService.transitionToProviderStarted
      .mockReset()
      .mockResolvedValue(true);
    mockAiGenerationRequestService.markToolOperationsStarted
      .mockReset()
      .mockResolvedValue(1);
    mockAiGenerationRequestService.completeRequest
      .mockReset()
      .mockResolvedValue(1);
    mockAiGenerationRequestService.failRequest.mockReset().mockResolvedValue(1);
    mockAiGenerationRequestService.evaluateExistingRequest.mockReset();
    mockAiToolExecutor.execute.mockReset().mockResolvedValue([]);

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
          { role: 'user', content: 'Hello OpenAI' },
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
        { provide: AiToolExecutor, useValue: mockAiToolExecutor },
        { provide: OPENAI_CLIENT, useValue: mockOpenAiClient },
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

  it("lists only the authenticated user's active conversations in update order", async () => {
    const conversations = [
      {
        id: '9007199254740993',
        title: 'Recent',
        project_id: '9007199254740994',
        updated_at: new Date('2026-12-08T10:00:00.000Z'),
      },
      {
        id: '9007199254740992',
        title: 'Older',
        project_id: null,
        updated_at: new Date('2026-12-07T10:00:00.000Z'),
      },
    ];
    const query = createQueryBuilder(conversations);
    const querySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValue(query as never);

    await expect(service.listConversations('user-123')).resolves.toBe(
      conversations,
    );

    expect(querySpy).toHaveBeenCalledWith(mockKnex);
    expect(query.select).toHaveBeenCalledWith(
      'id',
      'title',
      'project_id',
      'updated_at',
    );
    expect(query.where).toHaveBeenCalledWith('user_id', 'user-123');
    expect(query.whereNull).toHaveBeenCalledWith('deleted_at');
    expect(query.orderBy).toHaveBeenCalledWith('updated_at', 'desc');
    expect(conversations[0].id).toBe('9007199254740993');
  });

  it('retrieves a conversation with messages in chronological order', async () => {
    const conversation = Object.assign(new AiConversation(), {
      id: '9007199254740993',
      title: 'History',
      project_id: '9007199254740994',
      created_at: new Date('2026-12-07T10:00:00.000Z'),
      updated_at: new Date('2026-12-08T10:00:00.000Z'),
    });
    const messages = [
      Object.assign(new AiMessage(), {
        id: '9007199254740995',
        role: 'user',
        content: 'Hello',
        created_at: new Date('2026-12-08T10:00:00.000Z'),
      }),
    ];
    const conversationQuery = createQueryBuilder(conversation);
    const messageQuery = createQueryBuilder(messages);
    const querySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationQuery as never);
    const messageQuerySpy = jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(messageQuery as never);

    await expect(
      service.getConversation('user-123', '9007199254740993'),
    ).resolves.toEqual({
      id: '9007199254740993',
      title: 'History',
      project_id: '9007199254740994',
      created_at: conversation.created_at,
      updated_at: conversation.updated_at,
      messages,
    });

    expect(querySpy).toHaveBeenCalledWith(mockTrx);
    expect(conversationQuery.findById).toHaveBeenCalledWith('9007199254740993');
    expect(conversationQuery.where).toHaveBeenCalledWith('user_id', 'user-123');
    expect(conversationQuery.whereNull).toHaveBeenCalledWith('deleted_at');
    expect(conversationQuery.forUpdate).toHaveBeenCalledTimes(1);
    expect(messageQuerySpy).toHaveBeenCalledWith(mockTrx);
    expect(messageQuery.select).toHaveBeenCalledWith(
      'id',
      'role',
      'content',
      'created_at',
    );
    expect(messageQuery.where).toHaveBeenCalledWith(
      'conversation_id',
      '9007199254740993',
    );
    expect(messageQuery.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'asc',
    );
    expect(messageQuery.orderBy).toHaveBeenNthCalledWith(2, 'id', 'asc');
  });

  it('returns not found when there is no active conversation owned by the user', async () => {
    const query = createQueryBuilder(undefined);
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(query as never);

    await expect(
      service.getConversation('user-123', '123'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(query.where).toHaveBeenCalledWith('user_id', 'user-123');
    expect(query.whereNull).toHaveBeenCalledWith('deleted_at');
  });

  it('rechecks and row-locks an existing conversation before claiming a request', async () => {
    const initialLookup = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    const lockedLookup = createQueryBuilder(undefined);
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(initialLookup as never)
      .mockReturnValueOnce(lockedLookup as never);
    const messageQuerySpy = jest.spyOn(AiMessage, 'query').mockReset();

    await expect(
      service.generateResponse(
        'user-123',
        { conversation_id: 'conversation-123', message: 'Continue' },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(lockedLookup.forUpdate).toHaveBeenCalledTimes(1);
    expect(lockedLookup.where).toHaveBeenCalledWith('user_id', 'user-123');
    expect(mockAiGenerationRequestService.claimRequest).not.toHaveBeenCalled();
    expect(messageQuerySpy).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('does not start a provider request when the conversation is deleted before transition', async () => {
    const conversationInsert = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    const deletedConversationLookup = createQueryBuilder(undefined);
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsert as never)
      .mockReturnValueOnce(deletedConversationLookup as never);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(
        createQueryBuilder({ id: 'user-message-123' }) as never,
      )
      .mockReturnValueOnce(
        createQueryBuilder([
          { role: 'user', content: 'Start a request' },
        ]) as never,
      );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Start a request' },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(deletedConversationLookup.forUpdate).toHaveBeenCalledTimes(1);
    expect(mockAiGenerationRequestService.claimRequest).toHaveBeenCalledTimes(
      1,
    );
    expect(
      mockAiGenerationRequestService.transitionToProviderStarted,
    ).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('rejects non-numeric conversation IDs without querying the database', async () => {
    const querySpy = jest.spyOn(AiConversation, 'query').mockReset();

    await expect(
      service.getConversation('user-123', 'not-a-number'),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(querySpy).not.toHaveBeenCalled();
  });

  it('permanently deletes an owned conversation in a row-locked transaction', async () => {
    const conversation = Object.assign(new AiConversation(), {
      id: '123',
      user_id: 'user-123',
      deleted_at: null,
    });
    const lockQuery = createQueryBuilder(conversation);
    const deleteQuery = createQueryBuilder(1);
    const querySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(lockQuery as never)
      .mockReturnValueOnce(deleteQuery as never);

    await expect(service.deleteConversation('user-123', '123')).resolves.toBe(
      undefined,
    );

    expect(mockKnex.transaction).toHaveBeenCalledTimes(1);
    expect(querySpy).toHaveBeenNthCalledWith(1, mockTrx);
    expect(lockQuery.where).toHaveBeenCalledWith('user_id', 'user-123');
    expect(lockQuery.whereNull).toHaveBeenCalledWith('deleted_at');
    expect(lockQuery.forUpdate).toHaveBeenCalledTimes(1);
    expect(deleteQuery.delete).toHaveBeenCalledTimes(1);
    expect(deleteQuery.where).toHaveBeenCalledWith('id', '123');
    expect(deleteQuery.where).toHaveBeenCalledWith('user_id', 'user-123');
  });

  it('should generate a response with OpenAI', async () => {
    mockResponsesCreate.mockImplementationOnce(async () => {
      expect(transactionCompleted).toBe(true);
      expect(transactionInProgress).toBe(false);
      expect(transactionCommitCount).toBe(2);
      expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
      expect(
        mockAiGenerationRequestService.transitionToProviderStarted.mock
          .invocationCallOrder[0],
      ).toBeLessThan(mockResponsesCreate.mock.invocationCallOrder[0]);
      return createTextResponse('OpenAI response');
    });

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).resolves.toEqual({
      conversation_id: 'conversation-123',
      response: 'OpenAI response',
    });

    expect(mockConfigService.get).toHaveBeenCalledWith('OPENAI_MODEL');
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      createRequest([{ role: 'user', content: 'Hello OpenAI' }]),
    );
    expect(mockAiContextService.getProjectContext).not.toHaveBeenCalled();
    expect(defaultAssistantMessageInsertQuery.insert).toHaveBeenCalledWith({
      conversation_id: 'conversation-123',
      role: 'assistant',
      content: 'OpenAI response',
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
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123', undefined);
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('executes a function call and sends its result before persisting final text', async () => {
    const functionCall = {
      id: 'call-1',
      name: 'get_tasks',
      args: { projectId: '789' },
    };
    const tasks = [{ id: 'task-123', title: 'Review release' }];
    mockResponsesCreate
      .mockResolvedValueOnce(createFunctionCallResponse([functionCall]))
      .mockResolvedValueOnce(createTextResponse('There is one active task.'));
    mockAiToolExecutor.execute.mockResolvedValueOnce(tasks);

    await expect(
      service.generateResponse(
        'authenticated-user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).resolves.toEqual({
      conversation_id: 'conversation-123',
      response: 'There is one active task.',
    });

    expect(mockAiToolExecutor.execute).toHaveBeenCalledWith(
      'authenticated-user-123',
      'get_tasks',
      { projectId: '789' },
    );
    expect(mockResponsesCreate).toHaveBeenNthCalledWith(
      2,
      createRequest([
        {
          role: 'user',
          content: 'Hello OpenAI',
        },
        {
          id: 'function-call-item',
          type: 'function_call',
          call_id: 'call-1',
          name: 'get_tasks',
          arguments: JSON.stringify({ projectId: '789' }),
        },
        {
          type: 'function_call_output',
          call_id: 'call-1',
          output: JSON.stringify(tasks),
        },
      ]),
    );
    expect(defaultAssistantMessageInsertQuery.insert).toHaveBeenCalledWith(
      expect.objectContaining({
        content: 'There is one active task.',
      }),
    );
  });

  it('executes get_project_details through the tool executor', async () => {
    const project = {
      id: '789',
      name: 'Website redesign',
      description: 'Refresh the marketing site',
      status: 'active',
      due_date: '2026-12-31',
    };
    mockResponsesCreate
      .mockResolvedValueOnce(
        createFunctionCallResponse([
          {
            id: 'project-call',
            name: 'get_project_details',
            args: { projectId: '789' },
          },
        ]),
      )
      .mockResolvedValueOnce(createTextResponse('The project is active.'));
    mockAiToolExecutor.execute.mockResolvedValueOnce(project);

    await expect(
      service.generateResponse(
        'authenticated-user-789',
        { message: 'Tell me about project 789' },
        testIdempotencyKey,
      ),
    ).resolves.toMatchObject({ response: 'The project is active.' });

    expect(mockAiToolExecutor.execute).toHaveBeenCalledWith(
      'authenticated-user-789',
      'get_project_details',
      { projectId: '789' },
    );
    expect(mockResponsesCreate.mock.calls[1][0].input).toContainEqual({
      type: 'function_call_output',
      call_id: 'project-call',
      output: JSON.stringify(project),
    });
  });

  it('offers project discovery for a natural-language request without a project ID', async () => {
    const userMessage = 'What projects do I have?';
    const projects = [
      {
        id: '789',
        name: 'Website redesign',
        description: 'Refresh the marketing site',
        status: 'active',
        due_date: '2026-12-31',
      },
    ];
    mockResponsesCreate
      .mockResolvedValueOnce(
        createFunctionCallResponse([
          {
            id: 'list-projects-call',
            name: 'list_my_projects',
            args: {},
          },
        ]),
      )
      .mockResolvedValueOnce(
        createTextResponse('You have one project: Website redesign.'),
      );
    mockAiToolExecutor.execute.mockResolvedValueOnce(projects);

    const userMessageInsertQuery = createQueryBuilder({
      id: 'user-message-123',
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: userMessage },
    ]);
    defaultAssistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-123',
    });
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(defaultAssistantMessageInsertQuery as never)
      .mockReturnValue(createQueryBuilder(undefined) as never);

    await expect(
      service.generateResponse(
        'authenticated-user-123',
        { message: userMessage },
        testIdempotencyKey,
      ),
    ).resolves.toMatchObject({
      response: 'You have one project: Website redesign.',
    });

    expect(mockResponsesCreate).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        instructions: expect.stringContaining(
          'call list_my_projects instead of asking for a project ID',
        ),
        tools: expect.arrayContaining([listMyProjectsDeclaration]),
      }),
    );
    expect(mockAiToolExecutor.execute).toHaveBeenCalledWith(
      'authenticated-user-123',
      'list_my_projects',
      {},
    );

    expect(mockResponsesCreate).toHaveBeenNthCalledWith(
      2,
      createRequest([
        { role: 'user', content: userMessage },
        {
          id: 'function-call-item',
          type: 'function_call',
          call_id: 'list-projects-call',
          name: 'list_my_projects',
          arguments: '{}',
        },
        {
          type: 'function_call_output',
          call_id: 'list-projects-call',
          output: JSON.stringify(projects),
        },
      ]),
    );
  });

  it('executes multiple function calls sequentially in one model response', async () => {
    const functionCalls = [
      {
        id: 'call-1',
        name: 'get_tasks',
        args: { projectId: '123' },
      },
      {
        id: 'call-2',
        name: 'get_tasks',
        args: { projectId: '456' },
      },
    ];
    const executionOrder: string[] = [];
    mockResponsesCreate
      .mockResolvedValueOnce(createFunctionCallResponse(functionCalls))
      .mockResolvedValueOnce(createTextResponse('I checked both projects.'));
    mockAiToolExecutor.execute.mockImplementation(
      async (
        _userId: string,
        _toolName: string,
        args: { projectId: string },
      ) => {
        executionOrder.push(args.projectId);
        return { projectId: args.projectId };
      },
    );

    await service.generateResponse(
      'user-123',
      { message: 'Check projects 123 and 456' },
      testIdempotencyKey,
    );

    expect(executionOrder).toEqual(['123', '456']);
    expect(mockAiToolExecutor.execute).toHaveBeenNthCalledWith(
      1,
      'user-123',
      'get_tasks',
      { projectId: '123' },
    );
    expect(mockAiToolExecutor.execute).toHaveBeenNthCalledWith(
      2,
      'user-123',
      'get_tasks',
      { projectId: '456' },
    );
    expect(mockResponsesCreate.mock.calls[1][0].input.slice(1)).toEqual([
      ...createFunctionCallResponse(functionCalls).output,
      {
        type: 'function_call_output',
        call_id: 'call-1',
        output: JSON.stringify({ projectId: '123' }),
      },
      {
        type: 'function_call_output',
        call_id: 'call-2',
        output: JSON.stringify({ projectId: '456' }),
      },
    ]);
  });

  it('normalizes and persists tool execution failures', async () => {
    mockResponsesCreate.mockResolvedValueOnce(
      createFunctionCallResponse([
        {
          id: 'tool-error-call',
          name: 'get_tasks',
          args: { projectId: '789' },
        },
      ]),
    );
    mockAiToolExecutor.execute.mockRejectedValueOnce(
      new NotFoundException('Project not found'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'List project tasks' },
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
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
  });

  it('fails malformed function calls instead of treating them as a final response', async () => {
    mockResponsesCreate.mockResolvedValueOnce(
      createFunctionCallResponse([{ name: 'get_tasks' }]),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'List my project tasks' },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(mockAiToolExecutor.execute).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'unexpected_error',
    );
    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
  });

  it('fails function calls whose JSON arguments cannot be parsed', async () => {
    mockResponsesCreate.mockResolvedValueOnce(
      createFunctionCallResponse([
        {
          id: 'invalid-json-call',
          name: 'get_tasks',
          arguments: '{not-json',
        },
      ]),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'List my project tasks' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'OpenAI returned invalid JSON function arguments.',
    });

    expect(mockAiToolExecutor.execute).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'unexpected_error',
    );
  });

  it('persists unknown tool failures without exposing executor errors', async () => {
    mockResponsesCreate.mockResolvedValueOnce(
      createFunctionCallResponse([
        {
          id: 'unknown-tool-call',
          name: 'unknown_tool',
          args: {},
        },
      ]),
    );
    mockAiToolExecutor.execute.mockRejectedValueOnce(
      new Error('Unsupported tool details'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Run an unsupported tool' },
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
    expect(mockResponsesCreate).toHaveBeenCalledTimes(1);
  });

  it('limits OpenAI to three function-calling rounds', async () => {
    const responseWithFunctionCall = createFunctionCallResponse([
      {
        id: 'limit-test-call',
        name: 'get_tasks',
        args: { projectId: '789' },
      },
    ]);
    mockResponsesCreate.mockResolvedValue(responseWithFunctionCall);
    mockAiToolExecutor.execute.mockResolvedValue([]);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Keep checking tasks' },
        testIdempotencyKey,
      ),
    ).rejects.toBeInstanceOf(InternalServerErrorException);

    expect(mockResponsesCreate).toHaveBeenCalledTimes(4);
    expect(mockAiToolExecutor.execute).toHaveBeenCalledTimes(3);
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'unexpected_error',
    );
    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
  });

  it('does not call OpenAI when the provider transition loses and the request is pending', async () => {
    const message = 'Hello OpenAI';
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
    const replayConversationQuery = createQueryBuilder({
      id: 'conversation-123',
      project_id: null,
    });
    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationInsertQuery as never)
      .mockReturnValueOnce(conversationLookupQuery as never)
      .mockReturnValueOnce(replayConversationQuery as never);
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
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123', undefined);
    expect(
      mockAiGenerationRequestService.findByIdempotencyKey,
    ).toHaveBeenNthCalledWith(2, 'user-123', testIdempotencyKey);
    expect(
      mockAiGenerationRequestService.evaluateExistingRequest,
    ).toHaveBeenCalledWith(request, createAiRequestFingerprint({ message }));
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('does not call OpenAI when the provider transition transaction fails', async () => {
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
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });

    expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
    expect(
      mockAiGenerationRequestService.transitionToProviderStarted,
    ).toHaveBeenCalledWith(mockTrx, 'generation-request-123', undefined);
    expect(mockResponsesCreate).not.toHaveBeenCalled();
    expect(
      mockAiGenerationRequestService.completeRequest,
    ).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).not.toHaveBeenCalled();
  });

  it('replays a completed request without calling OpenAI', async () => {
    const dto = {
      conversation_id: 'conversation-replay',
      message: 'Hello OpenAI',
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('returns a conflict for a pending request without calling OpenAI', async () => {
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

    const pendingResponse = service.generateResponse(
      'user-123',
      {
        conversation_id: 'conversation-replay',
        message: 'Hello OpenAI',
      },
      testIdempotencyKey,
    );
    const failure = await pendingResponse.then(
      () => {
        throw new Error('Expected the pending request to conflict.');
      },
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(ConflictException);
    if (!(failure instanceof HttpException)) {
      throw new Error(
        'Expected the pending request to return an HTTP exception.',
      );
    }
    expect(failure.getResponse()).toMatchObject({
      message: 'A request with this idempotency key is still pending',
      accepted: true,
      conversation_id: 'conversation-replay',
    });
    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
          message: 'Hello OpenAI',
        },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: 'AI service rate limit exceeded. Please try again later.',
    });

    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('replays unexpected errors as the same generic HTTP 500 without OpenAI', async () => {
    const request = createExistingRequest({
      status: 'failed',
      error_code: 'unexpected_error',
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
      error_code: 'unexpected_error',
    });

    await expect(
      service.generateResponse(
        'user-123',
        {
          conversation_id: 'conversation-replay',
          message: 'Hello OpenAI',
        },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });

    expect(mockKnex.transaction).not.toHaveBeenCalled();
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
      created_at: new Date('2026-01-03T00:00:00.000Z'),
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

    mockResponsesCreate.mockImplementationOnce(async () => {
      expect(transactionCompleted).toBe(true);
      expect(transactionInProgress).toBe(false);
      expect(transactionCommitCount).toBe(2);
      expect(mockKnex.transaction).toHaveBeenCalledTimes(2);
      return createTextResponse('OpenAI response');
    });

    await expect(
      service.generateResponse('user-123', { message }, testIdempotencyKey),
    ).resolves.toEqual({
      conversation_id: 'conversation-456',
      response: 'OpenAI response',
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
      content: 'OpenAI response',
      created_at: expect.any(Date),
    });
    expect(conversationUpdateQuery.where).toHaveBeenCalledWith({
      id: 'conversation-456',
      user_id: 'user-123',
    });
    expect(conversationUpdateQuery.patch).toHaveBeenCalledWith({
      updated_at: expect.any(Date),
    });
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      createRequest([{ role: 'user', content: message }]),
    );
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
    expect(historyQuery.whereRaw).toHaveBeenCalledWith(
      '(created_at < ? OR (created_at = ? AND id <= ?))',
      [
        new Date('2026-01-03T00:00:00.000Z'),
        new Date('2026-01-03T00:00:00.000Z'),
        'user-message-456',
      ],
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(
      1,
      'created_at',
      'desc',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(2, 'id', 'desc');
    expect(historyQuery.limit).toHaveBeenCalledWith(20);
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
      .mockReturnValueOnce(conversationLookupQuery as never)
      .mockReturnValueOnce(
        createQueryBuilder({ id: 'conversation-123' }) as never,
      );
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
      created_at: new Date('2026-01-03T00:00:00.000Z'),
    });
    const historyQuery = createQueryBuilder([
      { role: 'user', content: message },
      { role: 'assistant', content: 'Previous answer' },
      { role: 'user', content: 'Previous question' },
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

    mockResponsesCreate.mockResolvedValue(
      createTextResponse('Continued response'),
    );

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
      'desc',
    );
    expect(historyQuery.orderBy).toHaveBeenNthCalledWith(2, 'id', 'desc');
    expect(historyQuery.limit).toHaveBeenCalledWith(20);
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      createRequest([
        { role: 'user', content: 'Previous question' },
        { role: 'assistant', content: 'Previous answer' },
        { role: 'user', content: message },
      ]),
    );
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

  it('limits provider history to the newest messages and retains the current user message', async () => {
    const message = 'Current request';
    const currentMessageDate = new Date('2026-01-01T00:00:25.000Z');
    const conversationLookupQuery = createQueryBuilder({
      id: 'conversation-456',
      project_id: null,
    });
    const conversationUpdateQuery = createQueryBuilder(1);
    const userMessageInsertQuery = createQueryBuilder({
      id: '25',
      created_at: currentMessageDate,
    });
    const newestMessages = Array.from({ length: 20 }, (_, index) => {
      const sequence = 25 - index;
      return {
        id: String(sequence),
        role: sequence === 25 || sequence % 2 === 1 ? 'user' : 'assistant',
        content: sequence === 25 ? message : `Message ${sequence}`,
        created_at: new Date(Date.UTC(2026, 0, 1, 0, 0, sequence)),
      };
    });
    const historyQuery = createQueryBuilder(newestMessages);
    const assistantMessageInsertQuery = createQueryBuilder({
      id: 'assistant-message-continued',
    });

    jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(conversationLookupQuery as never)
      .mockReturnValue(conversationUpdateQuery as never);
    jest
      .spyOn(AiMessage, 'query')
      .mockReset()
      .mockReturnValueOnce(userMessageInsertQuery as never)
      .mockReturnValueOnce(historyQuery as never)
      .mockReturnValueOnce(assistantMessageInsertQuery as never);
    mockResponsesCreate.mockResolvedValue(
      createTextResponse('Continued response'),
    );

    await service.generateResponse(
      'user-123',
      { conversation_id: 'conversation-456', message },
      testIdempotencyKey,
    );

    expect(historyQuery.limit).toHaveBeenCalledWith(20);
    const providerInput = mockResponsesCreate.mock.calls[0][0].input as Array<{
      role: string;
      content: string;
    }>;
    expect(providerInput).toHaveLength(19);
    expect(providerInput[0].content).toBe('Message 7');
    expect(providerInput.at(-1)).toEqual({ role: 'user', content: message });
    expect(providerInput.map((item) => item.content)).toEqual(
      Array.from({ length: 19 }, (_, index) =>
        index === 18 ? message : `Message ${index + 7}`,
      ),
    );
    expect(providerInput.some((item) => item.content === 'Message 6')).toBe(
      false,
    );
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
    mockResponsesCreate.mockResolvedValue(
      createTextResponse('Project summary'),
    );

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
    expect(mockResponsesCreate).toHaveBeenCalledWith(
      createRequest(
        [{ role: 'user', content: 'Summarize this project' }],
        `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(projectContext)}`,
      ),
    );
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
    const firstLockQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const firstUpdateQuery = createQueryBuilder(1);
    const secondLookupQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const secondLockQuery = createQueryBuilder({
      id: 'conversation-project',
      project_id: projectId,
    });
    const secondUpdateQuery = createQueryBuilder(1);
    const conversationQuerySpy = jest
      .spyOn(AiConversation, 'query')
      .mockReset()
      .mockReturnValueOnce(firstLookupQuery as never)
      .mockReturnValueOnce(firstLockQuery as never)
      .mockReturnValueOnce(firstLockQuery as never)
      .mockReturnValueOnce(firstLockQuery as never)
      .mockReturnValueOnce(firstUpdateQuery as never)
      .mockReturnValueOnce(secondLookupQuery as never)
      .mockReturnValueOnce(secondLockQuery as never)
      .mockReturnValueOnce(secondLockQuery as never)
      .mockReturnValueOnce(secondLockQuery as never)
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
    mockResponsesCreate
      .mockResolvedValueOnce(createTextResponse('First response'))
      .mockResolvedValueOnce(createTextResponse('Second response'));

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
    expect(conversationQuerySpy).toHaveBeenCalledTimes(10);
    expect(messageQuerySpy).toHaveBeenCalledTimes(6);
    expect(mockResponsesCreate).toHaveBeenNthCalledWith(
      1,
      createRequest(
        [{ role: 'user', content: 'First request' }],
        `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(firstContext)}`,
      ),
    );
    expect(mockResponsesCreate).toHaveBeenNthCalledWith(
      2,
      createRequest(
        [{ role: 'user', content: 'Second request' }],
        `${generalSystemInstruction}\n\nProject context: ${JSON.stringify(secondContext)}`,
      ),
    );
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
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
    expect(mockResponsesCreate).not.toHaveBeenCalled();
  });

  it('should throw when OpenAI returns empty text', async () => {
    mockResponsesCreate.mockResolvedValue(createTextResponse(''));

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toThrow('OpenAI returned an empty response');

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'empty_response',
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('should throw when OpenAI returns no response', async () => {
    mockResponsesCreate.mockResolvedValue(undefined);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toThrow('OpenAI returned an empty response');

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'empty_response',
    );
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('maps OpenAI 503 errors to service unavailable', async () => {
    mockResponsesCreate.mockRejectedValue(
      new APIError(503, undefined, 'Provider internal details', undefined),
    );

    const providerRequest = service.generateResponse(
      'user-123',
      { message: 'Hello OpenAI' },
      testIdempotencyKey,
    );
    const failure = await providerRequest.then(
      () => {
        throw new Error('Expected the provider request to fail.');
      },
      (error: unknown) => error,
    );

    expect(failure).toBeInstanceOf(HttpException);
    expect(failure).toMatchObject({
      status: 503,
      message: 'AI service is temporarily unavailable. Please try again later.',
    });
    if (!(failure instanceof HttpException)) {
      throw new Error(
        'Expected the provider error to remain an HTTP exception.',
      );
    }
    expect(failure.getResponse()).toMatchObject({
      accepted: true,
      conversation_id: 'conversation-123',
      retryable: true,
    });
    expect(JSON.stringify(failure.getResponse())).not.toContain(
      'Provider internal details',
    );

    expect(defaultAssistantMessageInsertQuery.insert).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'provider_unavailable',
    );
  });

  it('maps OpenAI 429 errors to too many requests', async () => {
    const requestId = 'req_123456789';
    const apiKey = 'sk-test-redaction-placeholder';
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    mockResponsesCreate.mockRejectedValue(
      new APIError(
        429,
        {
          code: 'rate_limit_exceeded',
          type: 'rate_limit_error',
          message: `Rate limit exceeded; Authorization: Bearer ${apiKey}; OPENAI_API_KEY=${apiKey}`,
        },
        undefined,
        new Headers({ 'x-request-id': requestId }),
      ),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 429,
      message: 'AI service rate limit exceeded. Please try again later.',
      response: {
        message: 'AI service rate limit exceeded. Please try again later.',
        retryable: true,
      },
    });
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'rate_limited',
    );
    const loggedDiagnostics = loggerError.mock.calls
      .map(([message]) => String(message))
      .join('\n');
    expect(loggedDiagnostics).toContain('"status":429');
    expect(loggedDiagnostics).toContain('"code":"rate_limit_exceeded"');
    expect(loggedDiagnostics).toContain('"type":"rate_limit_error"');
    expect(loggedDiagnostics).toContain(`"request_id":"${requestId}"`);
    expect(loggedDiagnostics).toContain('Rate limit exceeded');
    expect(loggedDiagnostics).not.toContain(apiKey);
    expect(loggedDiagnostics).not.toContain('Authorization: Bearer');
    expect(loggedDiagnostics).toContain('Authorization=[REDACTED]');
  });

  it('marks exhausted OpenAI quota as non-retryable', async () => {
    mockResponsesCreate.mockRejectedValue(
      new APIError(
        429,
        {
          code: 'insufficient_quota',
          message: 'Quota is exhausted',
        },
        undefined,
        undefined,
      ),
    );

    const failure = await service
      .generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      )
      .then(
        () => {
          throw new Error('Expected the quota failure to be returned.');
        },
        (error: unknown) => error,
      );

    expect(failure).toMatchObject({
      status: 429,
      message:
        'AI usage quota has been reached. Please check the AI service account.',
      response: {
        message:
          'AI usage quota has been reached. Please check the AI service account.',
        retryable: false,
      },
    });
    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'quota_exhausted',
    );
  });

  it('maps other OpenAI API errors to a generic internal server error', async () => {
    mockResponsesCreate.mockRejectedValue(
      new APIError(400, undefined, 'Provider internal details', undefined),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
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

  it('persists unexpected OpenAI failures with a safe error code', async () => {
    mockResponsesCreate.mockRejectedValue(
      new Error('Unexpected provider details'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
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

  it('does not replace the OpenAI exception if failure persistence fails', async () => {
    const persistenceError = new Error('Database persistence failed');
    mockResponsesCreate.mockRejectedValue(
      new APIError(503, undefined, 'Provider internal details', undefined),
    );
    mockAiGenerationRequestService.failRequest.mockRejectedValueOnce(
      persistenceError,
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 503,
      message: 'AI service is temporarily unavailable. Please try again later.',
    });

    expect(mockAiGenerationRequestService.failRequest).toHaveBeenCalledWith(
      mockTrx,
      'generation-request-123',
      'provider_unavailable',
    );
    expect(transactionRollbackCount).toBe(1);
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('requires exactly one pending request to persist a failure', async () => {
    mockResponsesCreate.mockRejectedValue(
      new APIError(429, undefined, 'Provider internal details', undefined),
    );
    mockAiGenerationRequestService.failRequest.mockResolvedValueOnce(0);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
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
      { role: 'user', content: 'Hello OpenAI' },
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
    mockResponsesCreate.mockResolvedValue(
      createTextResponse('OpenAI response'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });

    expect(transactionRollbackCount).toBe(1);
    expect(
      mockAiGenerationRequestService.completeRequest,
    ).not.toHaveBeenCalled();
    expect(defaultConversationUpdateQuery.patch).not.toHaveBeenCalled();
    expect(mockKnex.transaction).toHaveBeenCalledTimes(3);
  });

  it('rolls back completion when the request update affects no rows', async () => {
    mockResponsesCreate.mockResolvedValue(
      createTextResponse('OpenAI response'),
    );
    mockAiGenerationRequestService.completeRequest.mockResolvedValueOnce(0);

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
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
    mockResponsesCreate.mockRejectedValue(
      new Error('Unexpected internal details'),
    );

    await expect(
      service.generateResponse(
        'user-123',
        { message: 'Hello OpenAI' },
        testIdempotencyKey,
      ),
    ).rejects.toMatchObject({
      status: 500,
      message: 'An error occurred while generating the AI response.',
    });
  });
});
