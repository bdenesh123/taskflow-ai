import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import { AiToolExecutor } from './ai-tool.executor';

describe('AiToolExecutor', () => {
  const tasksService = {
    findAiTasksForProject: jest.fn(),
  };
  const projectsService = {
    findOneForUser: jest.fn(),
  };
  let executor: AiToolExecutor;
  let testingModule: TestingModule;

  beforeEach(async () => {
    jest.clearAllMocks();
    testingModule = await Test.createTestingModule({
      providers: [
        AiToolExecutor,
        { provide: TasksService, useValue: tasksService },
        { provide: ProjectsService, useValue: projectsService },
      ],
    }).compile();
    executor = testingModule.get(AiToolExecutor);
  });

  afterEach(async () => {
    await testingModule.close();
  });

  it('executes get_tasks with the authenticated user and validated project ID', async () => {
    const tasks = [{ id: 'task-123' }];
    tasksService.findAiTasksForProject.mockResolvedValue(tasks);

    await expect(
      executor.execute('user-123', 'get_tasks', { projectId: '456' }),
    ).resolves.toBe(tasks);

    expect(tasksService.findAiTasksForProject).toHaveBeenCalledWith(
      'user-123',
      '456',
    );
    expect(projectsService.findOneForUser).not.toHaveBeenCalled();
  });

  it('executes get_project_details with the authenticated user and allowlists fields', async () => {
    projectsService.findOneForUser.mockResolvedValue({
      id: '456',
      name: 'Project name',
      description: 'Project description',
      status: 'active',
      due_date: '2026-12-31',
      owner_id: 'owner-123',
      deleted_at: null,
      created_at: new Date(),
      updated_at: new Date(),
    });

    await expect(
      executor.execute('user-123', 'get_project_details', {
        projectId: '456',
      }),
    ).resolves.toEqual({
      id: '456',
      name: 'Project name',
      description: 'Project description',
      status: 'active',
      due_date: '2026-12-31',
    });

    expect(projectsService.findOneForUser).toHaveBeenCalledWith(
      'user-123',
      '456',
    );
    expect(tasksService.findAiTasksForProject).not.toHaveBeenCalled();
  });

  it.each([
    ['missing arguments', undefined],
    ['null arguments', null],
    ['array arguments', []],
    ['missing projectId', {}],
    ['unexpected argument', { projectId: '456', userId: 'attacker' }],
    ['empty projectId', { projectId: '' }],
    ['non-digit projectId', { projectId: '45x' }],
    ['numeric projectId', { projectId: 456 }],
  ])('rejects %s', async (_description, toolArguments) => {
    await expect(
      executor.execute('user-123', 'get_tasks', toolArguments),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tasksService.findAiTasksForProject).not.toHaveBeenCalled();
    expect(projectsService.findOneForUser).not.toHaveBeenCalled();
  });

  it.each([
    ['missing arguments', undefined],
    ['null arguments', null],
    ['array arguments', []],
    ['missing projectId', {}],
    ['unexpected argument', { projectId: '456', userId: 'attacker' }],
    ['empty projectId', { projectId: '' }],
    ['non-digit projectId', { projectId: '45x' }],
    ['numeric projectId', { projectId: 456 }],
  ])(
    'rejects get_project_details with %s',
    async (_description, toolArguments) => {
      await expect(
        executor.execute('user-123', 'get_project_details', toolArguments),
      ).rejects.toBeInstanceOf(BadRequestException);

      expect(projectsService.findOneForUser).not.toHaveBeenCalled();
    },
  );

  it('rejects unknown tool names', async () => {
    await expect(
      executor.execute('user-123', 'delete_tasks', { projectId: '456' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tasksService.findAiTasksForProject).not.toHaveBeenCalled();
    expect(projectsService.findOneForUser).not.toHaveBeenCalled();
  });

  it('rejects arguments with additional symbol properties', async () => {
    const toolArguments = { projectId: '456' };
    Object.defineProperty(toolArguments, Symbol('extra'), {
      value: true,
    });

    await expect(
      executor.execute('user-123', 'get_tasks', toolArguments),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(tasksService.findAiTasksForProject).not.toHaveBeenCalled();
    expect(projectsService.findOneForUser).not.toHaveBeenCalled();
  });
});
