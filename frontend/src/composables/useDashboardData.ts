import { computed, onScopeDispose, ref } from "vue";
import { getProjects, type Project } from "../../api/projects.js";
import { getTasks, type Task } from "../../api/tasks.js";

type TaskDataAvailability = "loading" | "complete" | "partial" | "unavailable";
const MAX_CONCURRENT_TASK_REQUESTS = 3;

export function useDashboardData() {
  const projects = ref<Project[]>([]);
  const tasksByProject = ref<Record<string, Task[]>>({});
  const tasks = computed(() =>
    projects.value.flatMap(
      (project) => tasksByProject.value[project.id] ?? [],
    ),
  );
  const isLoading = ref(true);
  const projectsError = ref("");
  const taskDataAvailability = ref<TaskDataAvailability>("loading");
  const failedTaskProjects = ref<Project[]>([]);
  const retryingTaskProjects = ref(false);

  let dashboardGeneration = 0;
  let dashboardLoadInFlight = false;
  let taskRetryInFlight = false;

  async function loadProjectTasks(
    targetProjects: Project[],
    generation: number,
  ): Promise<void> {
    const taskResults = await Promise.allSettled(
      targetProjects.map((project) => getTasks(project.id)),
    );
    if (generation !== dashboardGeneration) return;

    const nextTasksByProject = { ...tasksByProject.value };
    const failedProjectIds = new Set(
      failedTaskProjects.value.map((project) => project.id),
    );

    taskResults.forEach((result, index) => {
      const project = targetProjects[index];
      if (!project) return;

      if (result.status === "fulfilled") {
        nextTasksByProject[project.id] = result.value;
        failedProjectIds.delete(project.id);
      } else {
        console.error(
          `Failed to load tasks for project ${project.id}:`,
          result.reason,
        );
        failedProjectIds.add(project.id);
      }
    });

    tasksByProject.value = nextTasksByProject;
    failedTaskProjects.value = projects.value.filter((project) =>
      failedProjectIds.has(project.id),
    );
  }

  function updateTaskDataAvailability() {
    if (failedTaskProjects.value.length === 0) {
      taskDataAvailability.value = "complete";
    } else if (failedTaskProjects.value.length === projects.value.length) {
      taskDataAvailability.value = "unavailable";
    } else {
      taskDataAvailability.value = "partial";
    }
  }

  async function loadDashboard(): Promise<void> {
    if (dashboardLoadInFlight || taskRetryInFlight) return;

    dashboardLoadInFlight = true;
    const generation = ++dashboardGeneration;
    isLoading.value = true;
    projectsError.value = "";
    taskDataAvailability.value = "loading";
    failedTaskProjects.value = [];
    projects.value = [];
    tasksByProject.value = {};

    try {
      try {
        const loadedProjects = await getProjects();
        if (generation !== dashboardGeneration) return;
        projects.value = loadedProjects;
      } catch (error) {
        if (generation === dashboardGeneration) {
          console.error("Failed to load dashboard projects:", error);
          projectsError.value = "Unable to load projects.";
          taskDataAvailability.value = "unavailable";
        }
        return;
      }

      if (generation !== dashboardGeneration) return;
      for (
        let start = 0;
        start < projects.value.length;
        start += MAX_CONCURRENT_TASK_REQUESTS
      ) {
        const batch = projects.value.slice(
          start,
          start + MAX_CONCURRENT_TASK_REQUESTS,
        );
        await loadProjectTasks(batch, generation);
        if (generation !== dashboardGeneration) return;
      }

      if (generation === dashboardGeneration) {
        updateTaskDataAvailability();
      }
    } finally {
      dashboardLoadInFlight = false;
      if (generation === dashboardGeneration) {
        isLoading.value = false;
      }
    }
  }

  async function retryFailedTaskProjects(): Promise<void> {
    if (
      taskRetryInFlight ||
      dashboardLoadInFlight ||
      failedTaskProjects.value.length === 0
    ) {
      return;
    }

    taskRetryInFlight = true;
    retryingTaskProjects.value = true;
    const generation = dashboardGeneration;
    const targets = [...failedTaskProjects.value];

    try {
      await loadProjectTasks(targets, generation);
      if (generation === dashboardGeneration) {
        updateTaskDataAvailability();
      }
    } finally {
      taskRetryInFlight = false;
      if (generation === dashboardGeneration) {
        retryingTaskProjects.value = false;
      }
    }
  }

  onScopeDispose(() => {
    dashboardGeneration += 1;
  });

  return {
    projects,
    tasks,
    isLoading,
    projectsError,
    taskDataAvailability,
    failedTaskProjects,
    retryingTaskProjects,
    loadDashboard,
    retryFailedTaskProjects,
  };
}
