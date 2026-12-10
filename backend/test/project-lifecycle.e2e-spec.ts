import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import * as bcrypt from 'bcrypt';
import knex from 'knex';
import { Model } from 'objection';
import { AuthService } from '../src/auth/auth.service';
import { ProjectsService } from '../src/projects/projects.service';
import { Task } from '../src/tasks/models/task.model';
import { User } from '../src/users/models/user.model';
import { UsersService } from '../src/users/users.service';
import testKnexConfig from '../knexfile.test';

const knexConnection = knex(testKnexConfig);
const lockHolderConnection = knex({
  ...testKnexConfig,
  pool: { min: 0, max: 1 },
});
Model.knex(knexConnection);

const createdUserIds: string[] = [];
const createdProjectIds: string[] = [];
const password = 'lifecycle-test-password';
let passwordHash: string;

const projectsService = new ProjectsService(knexConnection);
const usersService = new UsersService(knexConnection);
const authService = new AuthService(
  knexConnection,
  new JwtService({ secret: 'lifecycle-test-secret' }),
);

function waitForUserLockQueries(userId: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let matchingQueries = 0;
    const timeout = setTimeout(() => {
      finish(new Error('Timed out waiting for both user row locks.'));
    }, 10_000);

    const finish = (error?: Error) => {
      clearTimeout(timeout);
      knexConnection.removeListener('query', onQuery);
      if (error) {
        reject(error);
      } else {
        resolve();
      }
    };

    const onQuery = (query: { sql: string; bindings?: unknown[] }) => {
      const sql = query.sql.toLowerCase();
      if (
        sql.includes('from "users"') &&
        sql.includes('for update') &&
        query.bindings?.includes(userId)
      ) {
        matchingQueries += 1;
        if (matchingQueries === 2) finish();
      }
    };

    knexConnection.on('query', onQuery);
  });
}

async function createUser(deactivatedAt: Date | null = null): Promise<User> {
  const user = await User.query(knexConnection).insert({
    name: 'Project lifecycle test user',
    email: `project-lifecycle-${randomUUID()}@example.test`,
    password_hash: passwordHash,
    deactivated_at: deactivatedAt,
  });
  createdUserIds.push(user.id);
  return user;
}

async function createProject(ownerId: string) {
  const project = await projectsService.create(ownerId, {
    name: 'Project lifecycle test project',
  });
  createdProjectIds.push(project.id);
  return project;
}

async function expectConsistentOwner(projectId: string) {
  const project = await knexConnection('projects')
    .where({ id: projectId })
    .first('owner_id');
  const owners = await knexConnection('project_members')
    .where({ project_id: projectId, role: 'owner' })
    .select('user_id');

  expect(owners).toEqual([{ user_id: project.owner_id }]);
}

describe('Project lifecycle PostgreSQL integration', () => {
  beforeAll(async () => {
    passwordHash = await bcrypt.hash(password, 4);
  });

  afterEach(async () => {
    const projectIds = [...createdProjectIds];
    const userIds = [...createdUserIds];

    await knexConnection.transaction(async (trx) => {
      if (projectIds.length > 0) {
        await trx('tasks').whereIn('project_id', projectIds).delete();
        await trx('project_members').whereIn('project_id', projectIds).delete();
        await trx('projects').whereIn('id', projectIds).delete();
      }

      if (userIds.length > 0) {
        await trx('personal_tasks').whereIn('user_id', userIds).delete();
        await trx('project_members').whereIn('user_id', userIds).delete();
        await trx('users').whereIn('id', userIds).delete();
      }
    });

    createdProjectIds.length = 0;
    createdUserIds.length = 0;
  });

  afterAll(async () => {
    await knexConnection.destroy();
    await lockHolderConnection.destroy();
  });

  it('does not return a profile for an inactive user', async () => {
    const inactiveUser = await createUser(new Date());

    await expect(usersService.findOne(inactiveUser.id)).rejects.toThrow(
      'not found',
    );
  });

  it('returns only active non-members to the project owner', async () => {
    const owner = await createUser();
    const existingMember = await createUser();
    const eligibleUser = await createUser();
    const inactiveUser = await createUser(new Date());
    const nonOwner = await createUser();
    const project = await createProject(owner.id);

    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: existingMember.id,
      role: 'member',
    });

    await expect(
      projectsService.findEligibleMembers(nonOwner.id, project.id),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      projectsService.findEligibleMembers(owner.id, project.id),
    ).resolves.toContainEqual({
      id: eligibleUser.id,
      name: eligibleUser.name,
      email: eligibleUser.email,
    });

    const candidates = await projectsService.findEligibleMembers(
      owner.id,
      project.id,
    );
    for (const candidate of candidates) {
      expect(Object.keys(candidate).sort()).toEqual(['email', 'id', 'name']);
    }
    expect(candidates).not.toContainEqual(
      expect.objectContaining({ id: existingMember.id }),
    );
    expect(candidates).not.toContainEqual(
      expect.objectContaining({ id: inactiveUser.id }),
    );
  });

  it('adds only active users once and rejects non-owner additions', async () => {
    const owner = await createUser();
    const nonOwner = await createUser();
    const member = await createUser();
    const inactiveMember = await createUser(new Date());
    const project = await createProject(owner.id);

    await expect(
      projectsService.addMember(owner.id, project.id, {
        user_id: member.id,
      }),
    ).resolves.toMatchObject({
      project_id: project.id,
      user_id: member.id,
      role: 'member',
    });

    await expect(
      projectsService.addMember(owner.id, project.id, {
        user_id: member.id,
      }),
    ).rejects.toBeInstanceOf(ConflictException);
    await expect(
      projectsService.addMember(owner.id, project.id, {
        user_id: inactiveMember.id,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      projectsService.addMember(nonOwner.id, project.id, {
        user_id: inactiveMember.id,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('rejects transferring ownership to an inactive project member', async () => {
    const owner = await createUser();
    const inactiveMember = await createUser(new Date());
    const project = await createProject(owner.id);
    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: inactiveMember.id,
      role: 'member',
    });

    await expect(
      projectsService.transferOwnership(owner.id, project.id, {
        new_owner_id: inactiveMember.id,
      }),
    ).rejects.toThrow(BadRequestException);

    await expectConsistentOwner(project.id);
  });

  it('serializes ownership transfer against member removal', async () => {
    const owner = await createUser();
    const member = await createUser();
    const project = await createProject(owner.id);
    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: member.id,
      role: 'member',
    });

    const results = await Promise.allSettled([
      projectsService.transferOwnership(owner.id, project.id, {
        new_owner_id: member.id,
      }),
      projectsService.removeMember(owner.id, project.id, member.id),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await expectConsistentOwner(project.id);
  });

  it('serializes ownership transfer against project deletion', async () => {
    const owner = await createUser();
    const member = await createUser();
    const project = await createProject(owner.id);
    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: member.id,
      role: 'member',
    });

    const results = await Promise.allSettled([
      projectsService.transferOwnership(owner.id, project.id, {
        new_owner_id: member.id,
      }),
      projectsService.softDelete(owner.id, project.id),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await expectConsistentOwner(project.id);

    const finalProject = await knexConnection('projects')
      .where({ id: project.id })
      .first('owner_id', 'deleted_at');

    if (finalProject.deleted_at) {
      expect(finalProject.owner_id).toBe(owner.id);
    } else {
      expect(finalProject.owner_id).toBe(member.id);
    }
  });

  it('serializes ownership transfer against target account deactivation', async () => {
    const owner = await createUser();
    const target = await createUser();
    const project = await createProject(owner.id);
    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: target.id,
      role: 'member',
    });

    const results = await Promise.allSettled([
      projectsService.transferOwnership(owner.id, project.id, {
        new_owner_id: target.id,
      }),
      authService.deactivateAccount(target.id, password),
    ]);

    expect(
      results.filter((result) => result.status === 'fulfilled'),
    ).toHaveLength(1);
    await expectConsistentOwner(project.id);

    const finalTarget = await knexConnection('users')
      .where({ id: target.id })
      .first('deactivated_at');
    const finalProject = await knexConnection('projects')
      .where({ id: project.id })
      .first('owner_id');

    if (finalProject.owner_id === target.id) {
      expect(finalTarget.deactivated_at).toBeNull();
    } else {
      expect(finalTarget.deactivated_at).not.toBeNull();
    }
  });

  it('serializes member removal with account deactivation while both contend for the user row', async () => {
    const owner = await createUser();
    const target = await createUser();
    const project = await createProject(owner.id);
    await knexConnection('project_members').insert({
      project_id: project.id,
      user_id: target.id,
      role: 'member',
    });
    await Task.query(knexConnection).insert({
      project_id: project.id,
      creator_id: owner.id,
      assignee_id: target.id,
      title: 'Assigned lifecycle test task',
      description: null,
      status: 'todo',
      priority: 'medium',
      due_date: null,
    });

    let releaseUserLock!: () => void;
    let signalLockReady!: () => void;
    const lockReleased = new Promise<void>((resolve) => {
      releaseUserLock = resolve;
    });
    const lockReady = new Promise<void>((resolve) => {
      signalLockReady = resolve;
    });
    const lockHolder = lockHolderConnection.transaction(async (trx) => {
      await trx('users').where({ id: target.id }).forUpdate().first();
      signalLockReady();
      await lockReleased;
    });
    await lockReady;

    const bothOperationsQueued = waitForUserLockQueries(target.id);
    const removal = projectsService.removeMember(
      owner.id,
      project.id,
      target.id,
    );
    const deactivation = authService.deactivateAccount(target.id, password);

    let barrierError: unknown;
    try {
      await bothOperationsQueued;
    } catch (error) {
      barrierError = error;
    } finally {
      releaseUserLock();
    }

    const results = await Promise.allSettled([removal, deactivation]);
    await lockHolder;
    if (barrierError) throw barrierError;

    expect(results[1].status).toBe('fulfilled');

    const finalUser = await knexConnection('users')
      .where({ id: target.id })
      .first('deactivated_at');
    const finalMembership = await knexConnection('project_members')
      .where({ project_id: project.id, user_id: target.id })
      .first();
    const finalTask = await knexConnection('tasks')
      .where({ project_id: project.id })
      .first('assignee_id');

    expect(finalUser.deactivated_at).not.toBeNull();
    expect(finalMembership).toBeUndefined();
    expect(finalTask.assignee_id).toBeNull();
    await expectConsistentOwner(project.id);
  });
});
