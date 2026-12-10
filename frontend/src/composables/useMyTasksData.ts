import { computed, onScopeDispose, ref } from "vue";
import { getProjects, type Project } from "../../api/projects.js";
import { getTasks, type Task } from "../../api/tasks.js";

export function useMyTasksData() {
  const projects = ref<Project[]>([]);
  const tasksByProject = ref<Record<string, Task[]>>({});
  const isLoadingProjects = ref(true);
  const isLoadingTasks = ref(false);
  const projectsError = ref("");
  const failedTaskProjects = ref<Project[]>([]);
  const retryingTaskProjects = ref(false);
  const isLoading = computed(
    () => isLoadingProjects.value || isLoadingTasks.value,
  );
  const tasks = computed(() =>
    projects.value.flatMap(
      (project) => tasksByProject.value[project.id] ?? [],
    ),
  );
  const hasTaskLoadErrors = computed(() => failedTaskProjects.value.length > 0);
  const isAllTaskRequestsFailed = computed(
    () =>
      projects.value.length > 0 &&
      failedTaskProjects.value.length === projects.value.length,
  );

  let loadGeneration = 0;
  let projectsRequestInFlight = false;
  let taskRetryInFlight = false;

  async function loadTaskRequests(
    targetProjects: Project[],
    generation: number,
  ): Promise<void> {
    const results = await Promise.allSettled(
      targetProjects.map((project) => getTasks(project.id)),
    );
    if (generation !== loadGeneration) return;

    const nextTasksByProject = { ...tasksByProject.value };
    const failures = new Map(
      failedTaskProjects.value.map((project) => [project.id, project]),
    );

    results.forEach((result, index) => {
      const project = targetProjects[index];
      if (result.status === "fulfilled") {
        nextTasksByProject[project.id] = result.value;
        failures.delete(project.id);
      } else {
        console.error(
          `Failed to load tasks for project ${project.id}:`,
          result.reason,
        );
        failures.set(project.id, project);
      }
    });

    tasksByProject.value = nextTasksByProject;
    failedTaskProjects.value = projects.value.filter((project) =>
      failures.has(project.id),
    );
  }

  async function loadMyTasks(): Promise<void> {
    if (projectsRequestInFlight || taskRetryInFlight) return;
    projectsRequestInFlight = true;
    const generation = ++loadGeneration;
    isLoadingProjects.value = true;
    isLoadingTasks.value = false;
    projectsError.value = "";
    projects.value = [];
    tasksByProject.value = {};
    failedTaskProjects.value = [];

    try {
      try {
        projects.value = await getProjects();
      } catch (error) {
        if (generation === loadGeneration) {
          console.error("Failed to load projects for My Tasks:", error);
          projectsError.value = "Unable to load your projects.";
        }
        return;
      }

      if (generation !== loadGeneration || projects.value.length === 0) return;

      isLoadingTasks.value = true;
      await loadTaskRequests(projects.value, generation);
    } finally {
      projectsRequestInFlight = false;
      if (generation === loadGeneration) {
        isLoadingProjects.value = false;
        isLoadingTasks.value = false;
      }
    }
  }

  async function retryFailedTaskProjects(): Promise<void> {
    if (
      taskRetryInFlight ||
      failedTaskProjects.value.length === 0 ||
      isLoadingProjects.value ||
      isLoadingTasks.value
    ) {
      return;
    }

    taskRetryInFlight = true;
    retryingTaskProjects.value = true;
    const generation = loadGeneration;
    const targets = [...failedTaskProjects.value];

    try {
      await loadTaskRequests(targets, generation);
    } finally {
      taskRetryInFlight = false;
      if (generation === loadGeneration) {
        retryingTaskProjects.value = false;
      }
    }
  }

  onScopeDispose(() => {
    loadGeneration += 1;
  });

  return {
    projects,
    tasks,
    isLoadingProjects,
    isLoadingTasks,
    projectsError,
    failedTaskProjects,
    retryingTaskProjects,
    isLoading,
    hasTaskLoadErrors,
    isAllTaskRequestsFailed,
    loadMyTasks,
    retryFailedTaskProjects,
  };
}
