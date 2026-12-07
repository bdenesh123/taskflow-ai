import { Injectable } from '@nestjs/common';
import { ProjectsService } from '../projects/projects.service';
import { TasksService } from '../tasks/tasks.service';

export interface AiProjectContext {
  id: string;
  name: string;
  description: string | null;
  status: 'active' | 'on_hold' | 'completed';
  due_date: string | null;
  tasks: Array<{
    id: string;
    title: string;
    description: string | null;
    status: 'todo' | 'in_progress' | 'done';
    priority: 'low' | 'medium' | 'high';
    due_date: string | null;
    assignee_name: string | null;
  }>;
}

@Injectable()
export class AiContextService {
  constructor(
    private readonly projectsService: ProjectsService,
    private readonly tasksService: TasksService,
  ) {}

  async getProjectContext(
    userId: string,
    projectId: string,
  ): Promise<AiProjectContext> {
    const project = await this.projectsService.findOneForUser(
      userId,
      projectId,
    );
    const tasks = await this.tasksService.findAllForProject(userId, projectId);

    return {
      id: project.id,
      name: project.name,
      description: project.description,
      status: project.status,
      due_date: project.due_date,
      tasks: tasks.map((task) => ({
        id: task.id,
        title: task.title,
        description: task.description,
        status: task.status,
        priority: task.priority,
        due_date: task.due_date,
        assignee_name:
          (
            task as typeof task & {
              assignee?: { name?: string };
            }
          ).assignee?.name ?? null,
      })),
    };
  }
}
