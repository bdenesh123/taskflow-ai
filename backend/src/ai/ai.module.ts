import { Module } from '@nestjs/common';
import { AiService } from './ai.service';
import { AiController } from './ai.controller';
import { JwtAuthModule } from '../auth/jwt-auth/jwt-auth.module';
import { DatabaseModule } from '../database/database.module';
import { ProjectsModule } from '../projects/projects.module';
import { TasksModule } from '../tasks/tasks.module';
import { AiContextService } from './ai-context.service';
import { AiGenerationRequestService } from './ai-generation-request.service';
import { AiGenerationRecoveryService } from './ai-generation-recovery.service';

@Module({
  imports: [JwtAuthModule, DatabaseModule, ProjectsModule, TasksModule],
  providers: [
    AiService,
    AiContextService,
    AiGenerationRequestService,
    AiGenerationRecoveryService,
  ],
  controllers: [AiController],
})
export class AiModule {}
