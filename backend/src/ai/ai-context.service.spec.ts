import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import { AiContextService } from './ai-context.service';

describe('AiContextService', () => {
  let service: AiContextService;

  const projectsService = {
    findOneForUser: jest.fn(),
  };
  const tasksService = {
    findAiTasksForProject: jest.fn(),
    findAllForProject: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AiContextService,
        { provide: ProjectsService, useValue: projectsService },
        { provide: TasksService, useValue: tasksService },
      ],
    }).compile();

    service = module.get<AiContextService>(AiContextService);
  });

  it('retrieves and projects the project context', async () => {
    projectsService.findOneForUser.mockResolvedValue({
      id: 'project-123',
      owner_id: 'owner-123',
      name: 'Website redesign',
      description: 'Refresh the marketing site',
      status: 'active',
      due_date: '2026-12-31',
      created_at: new Date('2026-01-01'),
      updated_at: new Date('2026-01-02'),
      deleted_at: null,
    });
    tasksService.findAiTasksForProject.mockResolvedValue({
      totalCount: 2,
      countsByStatus: { todo: 1, in_progress: 1, done: 0 },
      returnedCount: 2,
      truncated: false,
      tasks: [
        {
          id: 'task-456',
          title: 'Create wireframes',
          description: 'Prepare the first pass',
          status: 'in_progress',
          priority: 'high',
          due_date: '2026-12-15',
          assignee_name: 'Alex',
        },
        {
          id: 'task-789',
          title: 'Review copy',
          description: null,
          status: 'todo',
          priority: 'medium',
          due_date: null,
          assignee_name: null,
        },
      ],
    });

    await expect(
      service.getProjectContext('user-123', 'project-123'),
    ).resolves.toEqual({
      id: 'project-123',
      name: 'Website redesign',
      description: 'Refresh the marketing site',
      status: 'active',
      due_date: '2026-12-31',
      tasks: [
        {
          id: 'task-456',
          title: 'Create wireframes',
          description: 'Prepare the first pass',
          status: 'in_progress',
          priority: 'high',
          due_date: '2026-12-15',
          assignee_name: 'Alex',
        },
        {
          id: 'task-789',
          title: 'Review copy',
          description: null,
          status: 'todo',
          priority: 'medium',
          due_date: null,
          assignee_name: null,
        },
      ],
    });

    expect(projectsService.findOneForUser).toHaveBeenCalledWith(
      'user-123',
      'project-123',
    );
    expect(tasksService.findAiTasksForProject).toHaveBeenCalledWith(
      'user-123',
      'project-123',
    );
    expect(tasksService.findAllForProject).not.toHaveBeenCalled();
  });

  it('propagates project not-found errors', async () => {
    projectsService.findOneForUser.mockRejectedValue(
      new NotFoundException('Project not found'),
    );

    await expect(
      service.getProjectContext('user-123', 'missing-project'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tasksService.findAiTasksForProject).not.toHaveBeenCalled();
  });

  it('propagates project authorization errors from task retrieval', async () => {
    projectsService.findOneForUser.mockResolvedValue({
      id: 'project-123',
      name: 'Website redesign',
      description: null,
      status: 'active',
      due_date: null,
    });
    tasksService.findAiTasksForProject.mockRejectedValue(
      new ForbiddenException('Project not found'),
    );

    await expect(
      service.getProjectContext('user-123', 'project-123'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
