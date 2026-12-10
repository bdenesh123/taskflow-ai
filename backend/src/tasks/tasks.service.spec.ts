import { NotFoundException } from '@nestjs/common';
import { Knex } from 'knex';
import { Project } from '../projects/models/project.model';
import { Task } from './models/task.model';
import { TasksService } from './tasks.service';

type MockQueryBuilder = Record<string, jest.Mock>;

function createBuilder(methodNames: string[]): MockQueryBuilder {
  const builder: MockQueryBuilder = {};
  for (const methodName of methodNames) {
    builder[methodName] = jest.fn().mockReturnThis();
  }
  return builder;
}

describe('TasksService', () => {
  let service: TasksService;
  let knex: jest.Mock;
  let projectQuery: ReturnType<typeof createBuilder>;
  let projectQuerySpy: jest.SpyInstance;

  beforeEach(() => {
    projectQuery = createBuilder(['findById']);
    projectQuery.whereNull = jest.fn().mockResolvedValue({ id: 'project-123' });
    projectQuerySpy = jest
      .spyOn(Project, 'query')
      .mockReturnValue(projectQuery as never);

    knex = jest.fn();
    service = new TasksService(knex as unknown as Knex);
  });

  afterEach(() => {
    projectQuerySpy.mockRestore();
    jest.restoreAllMocks();
  });

  it('returns a bounded AI-safe task summary with full-set counts', async () => {
    const membershipQuery = createBuilder(['where']);
    membershipQuery.first = jest
      .fn()
      .mockResolvedValue({ user_id: 'user-123' });

    const statusQuery = createBuilder([
      'where',
      'whereNull',
      'select',
      'count',
    ]);
    statusQuery.groupBy = jest.fn().mockResolvedValue([
      { status: 'todo', count: '30' },
      { status: 'in_progress', count: '20' },
      { status: 'done', count: '10' },
    ]);

    const taskQuery = createBuilder([
      'leftJoin',
      'where',
      'whereNull',
      'select',
      'orderBy',
    ]);
    const taskRows = Array.from({ length: 50 }, (_, index) => ({
      id: `${index + 1}`,
      title: `Task ${index + 1}`,
      status: index < 30 ? 'todo' : 'in_progress',
      priority: 'medium',
      due_date: null,
      assignee_name: index === 0 ? 'Alex' : null,
      description: index === 0 ? `${'x'.repeat(500)}🙂tail` : null,
      project_id: 'project-123',
      creator_id: 'creator-123',
      assignee_id: 'assignee-123',
      assignee_email: 'private@example.com',
      avatar_url: 'https://example.test/avatar.png',
      created_at: new Date(),
      updated_at: new Date(),
    }));
    taskQuery.limit = jest.fn((limit: number) =>
      Promise.resolve(taskRows.slice(0, limit)),
    );

    knex.mockImplementation((table: string) => {
      if (table === 'project_members') {
        return membershipQuery;
      }
      if (table === 'tasks') {
        return statusQuery;
      }
      if (table === 'tasks as task') {
        return taskQuery;
      }
      throw new Error(`Unexpected table: ${table}`);
    });

    const result = await service.findAiTasksForProject(
      'user-123',
      'project-123',
    );

    expect(result).toMatchObject({
      totalCount: 60,
      countsByStatus: { todo: 30, in_progress: 20, done: 10 },
      returnedCount: 20,
      truncated: true,
    });
    expect(result.tasks).toHaveLength(20);
    expect(result.tasks[0]).toEqual({
      id: '1',
      title: 'Task 1',
      status: 'todo',
      priority: 'medium',
      due_date: null,
      assignee_name: 'Alex',
      description: `${'x'.repeat(500)}`,
    });
    expect(result.tasks[0]).not.toHaveProperty('project_id');
    expect(result.tasks[0]).not.toHaveProperty('creator_id');
    expect(result.tasks[0]).not.toHaveProperty('assignee_id');
    expect(result.tasks[0]).not.toHaveProperty('assignee_email');
    expect(result.tasks[0]).not.toHaveProperty('avatar_url');
    expect(result.tasks[0]).not.toHaveProperty('created_at');
    expect(result.tasks[0]).not.toHaveProperty('updated_at');
    expect(taskQuery.limit).toHaveBeenCalledWith(20);
    expect(taskQuery.orderBy).toHaveBeenCalledWith('task.created_at', 'desc');
    expect(taskQuery.select).toHaveBeenCalledWith(
      'task.id',
      'task.title',
      'task.status',
      'task.priority',
      'task.due_date',
      'assignee.name as assignee_name',
      'task.description',
    );
    expect(membershipQuery.where).toHaveBeenCalledWith({
      project_id: 'project-123',
      user_id: 'user-123',
    });
  });

  it('preserves null descriptions and reports an untruncated result', async () => {
    const membershipQuery = createBuilder(['where']);
    membershipQuery.first = jest
      .fn()
      .mockResolvedValue({ user_id: 'user-123' });
    const statusQuery = createBuilder([
      'where',
      'whereNull',
      'select',
      'count',
    ]);
    statusQuery.groupBy = jest.fn().mockResolvedValue([
      { status: 'todo', count: 1 },
      { status: 'done', count: 1 },
    ]);
    const taskQuery = createBuilder([
      'leftJoin',
      'where',
      'whereNull',
      'select',
      'orderBy',
    ]);
    taskQuery.limit = jest.fn().mockResolvedValue([
      {
        id: '1',
        title: 'Task 1',
        status: 'todo',
        priority: 'high',
        due_date: null,
        assignee_name: null,
        description: null,
      },
    ]);
    knex.mockImplementation((table: string) => {
      if (table === 'project_members') return membershipQuery;
      if (table === 'tasks') return statusQuery;
      if (table === 'tasks as task') return taskQuery;
      throw new Error(`Unexpected table: ${table}`);
    });

    const result = await service.findAiTasksForProject(
      'user-123',
      'project-123',
    );

    expect(result).toEqual({
      totalCount: 2,
      countsByStatus: { todo: 1, in_progress: 0, done: 1 },
      returnedCount: 1,
      truncated: false,
      tasks: [
        {
          id: '1',
          title: 'Task 1',
          status: 'todo',
          priority: 'high',
          due_date: null,
          assignee_name: null,
          description: null,
        },
      ],
    });
  });

  it('does not return tasks when the requester is not a project member', async () => {
    const membershipQuery = createBuilder(['where']);
    membershipQuery.first = jest.fn().mockResolvedValue(undefined);
    knex.mockReturnValue(membershipQuery);

    await expect(
      service.findAiTasksForProject('unauthorized-user', 'project-123'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(projectQuery.whereNull).toHaveBeenCalledWith('deleted_at');
    expect(membershipQuery.where).toHaveBeenCalledWith({
      project_id: 'project-123',
      user_id: 'unauthorized-user',
    });
    expect(knex).toHaveBeenCalledTimes(1);
  });

  it('does not query tasks for a missing or deleted project', async () => {
    projectQuery.whereNull = jest.fn().mockResolvedValue(undefined);

    await expect(
      service.findAiTasksForProject('user-123', 'project-123'),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(projectQuery.whereNull).toHaveBeenCalledWith('deleted_at');
    expect(knex).not.toHaveBeenCalled();
  });

  it('preserves the existing findAllForProject response behavior', async () => {
    const tasks = [
      {
        id: 'task-123',
        project_id: 'project-123',
        creator_id: 'creator-123',
        assignee_id: 'assignee-123',
        title: 'Task',
        description: null,
        status: 'todo',
        priority: 'medium',
        due_date: null,
        created_at: new Date(),
        updated_at: new Date(),
        deleted_at: null,
        assignee: {
          id: 'assignee-123',
          name: 'Alex',
          email: 'alex@example.com',
          avatar_url: null,
        },
      },
    ];
    const taskQuery = createBuilder([
      'where',
      'whereNull',
      'withGraphFetched',
      'modifyGraph',
    ]);
    taskQuery.orderBy = jest.fn().mockResolvedValue(tasks);
    jest.spyOn(Task, 'query').mockReturnValue(taskQuery as never);
    const membershipQuery = createBuilder(['where']);
    membershipQuery.first = jest
      .fn()
      .mockResolvedValue({ user_id: 'user-123' });
    knex.mockReturnValue(membershipQuery);

    await expect(
      service.findAllForProject('user-123', 'project-123'),
    ).resolves.toBe(tasks);

    expect(taskQuery.withGraphFetched).toHaveBeenCalledWith('assignee');
    expect(taskQuery.modifyGraph).toHaveBeenCalled();
    expect(taskQuery.orderBy).toHaveBeenCalledWith('created_at', 'desc');
  });
});
