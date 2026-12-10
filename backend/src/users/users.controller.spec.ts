import { Test, TestingModule } from '@nestjs/testing';
import { ForbiddenException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { UsersController } from './users.controller';
import { UsersService } from './users.service';

describe('UsersController', () => {
  let controller: UsersController;
  const usersService = { findOne: jest.fn() };

  beforeEach(async () => {
    jest.clearAllMocks();

    const module: TestingModule = await Test.createTestingModule({
      controllers: [UsersController],
      providers: [
        {
          provide: UsersService,
          useValue: usersService,
        },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useValue({ canActivate: () => true })
      .compile();

    controller = module.get<UsersController>(UsersController);
  });

  it('should be defined', () => {
    expect(controller).toBeDefined();
  });

  it('requires authentication and limits profile access to the current user', async () => {
    const findOneMethod = Object.getOwnPropertyDescriptor(
      UsersController.prototype,
      'findOne',
    )?.value;
    expect(Reflect.getMetadata(GUARDS_METADATA, findOneMethod)).toContain(
      JwtAuthGuard,
    );
    expect(() =>
      controller.findOne({ sub: 'user-1', email: 'one@test' }, 'user-2'),
    ).toThrow(ForbiddenException);
    expect(usersService.findOne).not.toHaveBeenCalled();

    usersService.findOne.mockResolvedValueOnce({ id: 'user-1' });
    await expect(
      controller.findOne({ sub: 'user-1', email: 'one@test' }, 'user-1'),
    ).resolves.toEqual({ id: 'user-1' });
    expect(usersService.findOne).toHaveBeenCalledWith('user-1');
  });

  it('does not expose public account creation or global user listing', () => {
    const methods = Object.getOwnPropertyNames(UsersController.prototype);
    expect(methods).not.toContain('create');
    expect(methods).not.toContain('findAll');
  });
});
