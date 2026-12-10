import { BadRequestException, Injectable } from '@nestjs/common';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';
import {
  getProjectDetailsDeclaration,
  listMyProjectsDeclaration,
} from './tools/project-tools';
import { getTasksDeclaration } from './tools/task-tools';

function isArgumentObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

@Injectable()
export class AiToolExecutor {
  constructor(
    private readonly tasksService: TasksService,
    private readonly projectsService: ProjectsService,
  ) {}

  async execute(userId: string, toolName: string, toolArguments: unknown) {
    if (
      toolName !== getTasksDeclaration.name &&
      toolName !== getProjectDetailsDeclaration.name &&
      toolName !== listMyProjectsDeclaration.name
    ) {
      throw new BadRequestException(`Unsupported AI tool: ${toolName}`);
    }

    if (!isArgumentObject(toolArguments)) {
      throw new BadRequestException(
        `The ${toolName} tool requires an object of arguments.`,
      );
    }

    const argumentNames = Reflect.ownKeys(toolArguments);
    if (toolName === listMyProjectsDeclaration.name) {
      if (argumentNames.length !== 0) {
        throw new BadRequestException(
          `The ${toolName} tool does not accept arguments.`,
        );
      }

      const projects = await this.projectsService.findAllForUser(userId);
      return projects.map((project) => ({
        id: project.id,
        name: project.name,
        description: project.description,
        status: project.status,
        due_date: project.due_date,
      }));
    }

    if (argumentNames.length !== 1 || argumentNames[0] !== 'projectId') {
      throw new BadRequestException(
        `The ${toolName} tool requires exactly one projectId argument.`,
      );
    }

    const { projectId } = toolArguments;
    if (typeof projectId !== 'string' || !/^\d+$/.test(projectId)) {
      throw new BadRequestException(
        'The projectId argument must be a non-empty digit-only string.',
      );
    }

    if (toolName === getTasksDeclaration.name) {
      return this.tasksService.findAiTasksForProject(userId, projectId);
    }

    const project = await this.projectsService.findOneForUser(
      userId,
      projectId,
    );
    return {
      id: project.id,
      name: project.name,
      description: project.description,
      status: project.status,
      due_date: project.due_date,
    };
  }
}
