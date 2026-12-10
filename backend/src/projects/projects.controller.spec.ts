import { Test, TestingModule } from '@nestjs/testing';
import { ProjectsController } from './projects.controller';
import { ProjectsService } from './projects.service';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { RequestMethod } from '@nestjs/common';

describe('ProjectsController', () => {
  let controller: ProjectsController;
  const projectsService = {
    findEligibleMembers: jest.fn(),
    addMember: jest.fn(),
  };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [ProjectsController],
      providers: [
        {
          provide: ProjectsService,
          useValue: projectsService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({
        canActivate: jest.fn(() => true),
      })
      .compile();

    controller = module.get<ProjectsController>(ProjectsController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('exposes project-scoped member discovery and addition routes', () => {
    const findEligibleMembers = Object.getOwnPropertyDescriptor(
      ProjectsController.prototype,
      'findEligibleMembers',
    )?.value;
    const addMember = Object.getOwnPropertyDescriptor(
      ProjectsController.prototype,
      'addMember',
    )?.value;

    expect(Reflect.getMetadata(PATH_METADATA, findEligibleMembers)).toBe(
      ':id/eligible-members',
    );
    expect(Reflect.getMetadata(METHOD_METADATA, findEligibleMembers)).toBe(
      RequestMethod.GET,
    );
    expect(Reflect.getMetadata(PATH_METADATA, addMember)).toBe(':id/members');
    expect(Reflect.getMetadata(METHOD_METADATA, addMember)).toBe(
      RequestMethod.POST,
    );
  });

  it('passes the authenticated owner and project scope to the service', async () => {
    const dto = { user_id: 'target-user' };
    const user = { sub: 'project-owner', email: 'owner@example.test' };
    await controller.findEligibleMembers(user, 'project-1');
    await controller.addMember(user, 'project-1', dto);

    expect(projectsService.findEligibleMembers).toHaveBeenCalledWith(
      'project-owner',
      'project-1',
    );
    expect(projectsService.addMember).toHaveBeenCalledWith(
      'project-owner',
      'project-1',
      dto,
    );
  });
});
