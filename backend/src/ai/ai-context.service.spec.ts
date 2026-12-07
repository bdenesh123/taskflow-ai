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
    tasksService.findAllForProject.mockResolvedValue([
      {
        id: 'task-456',
        project_id: 'project-123',
        creator_id: 'owner-123',
        assignee_id: 'user-456',
        title: 'Create wireframes',
        description: 'Prepare the first pass',
        status: 'in_progress',
        priority: 'high',
        due_date: '2026-12-15',
        created_at: new Date('2026-01-03'),
        updated_at: new Date('2026-01-04'),
        deleted_at: null,
        assignee: {
          id: 'user-456',
          name: 'Alex',
          email: 'alex@example.com',
          password_hash: 'secret',
          avatar_url: 'https://example.com/alex.png',
        },
      },
      {
        id: 'task-789',
        project_id: 'project-123',
        creator_id: 'owner-123',
        assignee_id: null,
        title: 'Review copy',
        description: null,
        status: 'todo',
        priority: 'medium',
        due_date: null,
        created_at: new Date('2026-01-05'),
        updated_at: new Date('2026-01-06'),
        deleted_at: null,
        assignee: undefined,
      },
    ]);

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
    expect(tasksService.findAllForProject).toHaveBeenCalledWith(
      'user-123',
      'project-123',
    );
  });

  it('propagates project not-found errors', async () => {
    projectsService.findOneForUser.mockRejectedValue(
      new NotFoundException('Project not found'),
    );

    await expect(
      service.getProjectContext('user-123', 'missing-project'),
    ).rejects.toBeInstanceOf(NotFoundException);
    expect(tasksService.findAllForProject).not.toHaveBeenCalled();
  });

  it('propagates project authorization errors from task retrieval', async () => {
    projectsService.findOneForUser.mockResolvedValue({
      id: 'project-123',
      name: 'Website redesign',
      description: null,
      status: 'active',
      due_date: null,
    });
    tasksService.findAllForProject.mockRejectedValue(
      new ForbiddenException('Project not found'),
    );

    await expect(
      service.getProjectContext('user-123', 'project-123'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
