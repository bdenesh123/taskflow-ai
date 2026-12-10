import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { DatabaseService } from './database.service';
import { KNEX_CONNECTION } from './database.constants';

describe('DatabaseService', () => {
  let service: DatabaseService;
  let raw: jest.Mock;

  beforeEach(async () => {
    raw = jest.fn().mockResolvedValue(undefined);
    const module: TestingModule = await Test.createTestingModule({
      providers: [
        DatabaseService,
        {
          provide: KNEX_CONNECTION,
          useValue: {
            raw,
            connectionString:
              'postgresql://private-user:private-password@db.example/taskflow',
          },
        },
      ],
    }).compile();

    service = module.get<DatabaseService>(DatabaseService);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('does not log connection credentials', async () => {
    const log = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);

    await service.onModuleInit();

    expect(raw).toHaveBeenCalledWith('SELECT 1');
    expect(log).toHaveBeenCalledWith(
      'PostgreSQL connection established successfully',
    );
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-user');
    expect(JSON.stringify(log.mock.calls)).not.toContain('private-password');
  });
});
