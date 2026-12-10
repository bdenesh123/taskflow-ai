import { Test, TestingModule } from '@nestjs/testing';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { ProjectsService } from './projects.service';
import { KNEX_CONNECTION } from '../database/database.constants';
import { Project } from './models/project.model';

interface FakeQuery {
  where: jest.Mock;
  whereNull: jest.Mock;
  select: jest.Mock;
  forUpdate: jest.Mock;
  forShare: jest.Mock;
  first: jest.Mock;
  insert: jest.Mock;
  onConflict: jest.Mock;
  ignore: jest.Mock;
  returning: jest.Mock;
}

function createQuery(firstResult?: unknown, returnedRows: unknown[] = []) {
  const query = {
    where: jest.fn(),
    whereNull: jest.fn(),
    select: jest.fn(),
    forUpdate: jest.fn(),
    forShare: jest.fn(),
    first: jest.fn(),
    insert: jest.fn(),
    onConflict: jest.fn(),
    ignore: jest.fn(),
    returning: jest.fn(),
  };

  for (const method of [
    'where',
    'whereNull',
    'select',
    'forUpdate',
    'forShare',
    'insert',
    'onConflict',
    'ignore',
  ] as const) {
    query[method].mockReturnValue(query);
  }
  query.first.mockResolvedValue(firstResult);
  query.returning.mockResolvedValue(returnedRows);

  return query;
}

function configureTransaction(
  transaction: jest.Mock,
  tableQueries: Record<string, FakeQuery[]>,
) {
  const trx = jest.fn((table: string) => tableQueries[table]?.shift());
  transaction.mockImplementation((callback) => callback(trx));
}

describe('ProjectsService', () => {
  let service: ProjectsService;
  let transaction: jest.Mock;

  beforeEach(async () => {
    const knexConnection = { transaction: jest.fn() };
    transaction = knexConnection.transaction;

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        ProjectsService,
        {
          provide: KNEX_CONNECTION,
          useValue: knexConnection,
        },
      ],
    }).compile();

    service = module.get<ProjectsService>(ProjectsService);
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('lists only non-deleted projects the user is a member of', async () => {
    const projects = [
      {
        id: 'project-1',
        owner_id: 'owner-1',
        name: 'Shared project',
        deleted_at: null,
      },
    ];
    const query = Object.assign(Promise.resolve(projects), {
      join: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      whereNull: jest.fn().mockReturnThis(),
      select: jest.fn().mockReturnThis(),
      orderBy: jest.fn().mockReturnThis(),
    });
    const querySpy = jest
      .spyOn(Project, 'query')
      .mockReturnValue(query as never);

    await expect(service.findAllForUser('member-1')).resolves.toBe(projects);

    expect(querySpy).toHaveBeenCalledTimes(1);
    expect(query.join).toHaveBeenCalledWith(
      'project_members',
      'projects.id',
      'project_members.project_id',
    );
    expect(query.where).toHaveBeenCalledWith(
      'project_members.user_id',
      'member-1',
    );
    expect(query.whereNull).toHaveBeenCalledWith('projects.deleted_at');
    expect(query.select).toHaveBeenCalledWith('projects.*');
    querySpy.mockRestore();
  });

  it('adds an active user only after locking and authorizing the project', async () => {
    const project = { id: 'project-1', owner_id: 'owner-1' };
    const targetUser = { id: 'user-1', deactivated_at: null };
    const member = {
      project_id: project.id,
      user_id: targetUser.id,
      role: 'member',
    };
    const projectQuery = createQuery(project);
    const userQuery = createQuery(targetUser);
    const existingMembershipQuery = createQuery(undefined);
    const insertQuery = createQuery(undefined, [member]);
    configureTransaction(transaction, {
      projects: [projectQuery],
      users: [userQuery],
      project_members: [existingMembershipQuery, insertQuery],
    });

    await expect(
      service.addMember('owner-1', 'project-1', { user_id: 'user-1' }),
    ).resolves.toEqual(member);

    expect(projectQuery.forUpdate).toHaveBeenCalled();
    expect(userQuery.forUpdate).toHaveBeenCalled();
    expect(projectQuery.forUpdate.mock.invocationCallOrder[0]).toBeLessThan(
      userQuery.forUpdate.mock.invocationCallOrder[0],
    );
    expect(insertQuery.insert).toHaveBeenCalledWith({
      project_id: 'project-1',
      user_id: 'user-1',
      role: 'member',
    });
    expect(insertQuery.onConflict).toHaveBeenCalledWith([
      'project_id',
      'user_id',
    ]);
  });

  it('rejects non-owners, inactive targets, and duplicate memberships', async () => {
    const notOwnedProjectQuery = createQuery({
      id: 'project-1',
      owner_id: 'another-owner',
    });
    configureTransaction(transaction, { projects: [notOwnedProjectQuery] });
    await expect(
      service.addMember('owner-1', 'project-1', { user_id: 'user-1' }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    const projectQuery = createQuery({
      id: 'project-1',
      owner_id: 'owner-1',
    });
    const inactiveUserQuery = createQuery({
      id: 'user-1',
      deactivated_at: new Date(),
    });
    configureTransaction(transaction, {
      projects: [projectQuery],
      users: [inactiveUserQuery],
    });
    await expect(
      service.addMember('owner-1', 'project-1', { user_id: 'user-1' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    const duplicateProjectQuery = createQuery({
      id: 'project-1',
      owner_id: 'owner-1',
    });
    const activeUserQuery = createQuery({
      id: 'user-1',
      deactivated_at: null,
    });
    const duplicateMembershipQuery = createQuery({ user_id: 'user-1' });
    configureTransaction(transaction, {
      projects: [duplicateProjectQuery],
      users: [activeUserQuery],
      project_members: [duplicateMembershipQuery],
    });
    await expect(
      service.addMember('owner-1', 'project-1', { user_id: 'user-1' }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not discover eligible users for a non-owner', async () => {
    const projectQuery = createQuery({
      id: 'project-1',
      owner_id: 'another-owner',
    });
    configureTransaction(transaction, { projects: [projectQuery] });

    await expect(
      service.findEligibleMembers('owner-1', 'project-1'),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });
});
