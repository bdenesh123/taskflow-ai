<script setup lang="ts">
import { onMounted, ref, computed } from "vue";

import type { Task } from "../../api/tasks";
import type { AuthUser } from "../../api/auth";
import { formatDate } from "../utils/date";
import { useMyTasksData } from "../composables/useMyTasksData";

const currentUser = ref<AuthUser | null>(
  JSON.parse(sessionStorage.getItem("taskflow_user") || "null"),
);

const {
  projects,
  tasks,
  isLoadingProjects,
  projectsError,
  failedTaskProjects,
  retryingTaskProjects,
  isLoading,
  hasTaskLoadErrors,
  isAllTaskRequestsFailed,
  loadMyTasks,
  retryFailedTaskProjects,
} = useMyTasksData();

const selectedStatus = ref("all");
const selectedPriority = ref("all");
const selectedProject = ref("all");
const selectedSort = ref("due_date_asc");

const myTasks = computed(() =>
  tasks.value.filter(
    (task) => task.assignee_id === currentUser.value?.id && !task.deleted_at,
  ),
);

const totalTasks = computed(() => myTasks.value.length);

const todoTasks = computed(() =>
  myTasks.value.filter((task) => task.status === "todo"),
);

const inProgressTasks = computed(() =>
  myTasks.value.filter((task) => task.status === "in_progress"),
);

const completedTasks = computed(() =>
  myTasks.value.filter((task) => task.status === "done"),
);

const filteredTasks = computed(() => {
  return myTasks.value.filter((task) => {
    const matchesStatus =
      selectedStatus.value === "all" || task.status === selectedStatus.value;

    const matchesPriority =
      selectedPriority.value === "all" ||
      task.priority === selectedPriority.value;

    const matchesProject =
      selectedProject.value === "all" ||
      task.project_id === selectedProject.value;

    return matchesStatus && matchesPriority && matchesProject;
  });
});

const sortedTasks = computed(() => {
  const result = [...filteredTasks.value];

  return result.sort((a, b) => {
    switch (selectedSort.value) {
      case "due_date_asc": {
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;

        return a.due_date.localeCompare(b.due_date);
      }

      case "due_date_desc": {
        if (!a.due_date) return 1;
        if (!b.due_date) return -1;

        return b.due_date.localeCompare(a.due_date);
      }

      case "priority_desc": {
        const priorityOrder = {
          high: 3,
          medium: 2,
          low: 1,
        };

        return priorityOrder[b.priority] - priorityOrder[a.priority];
      }

      case "updated_desc":
        return (
          new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime()
        );

      default:
        return 0;
    }
  });
});

function isOverdue(task: Task): boolean {
  if (!task.due_date || task.status === "done") {
    return false;
  }

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const dueDate = new Date(`${task.due_date}T00:00:00`);

  return dueDate < today;
}

onMounted(loadMyTasks);
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
  >
    <div class="mb-8">
      <p class="mb-2 text-sm text-muted">YOUR WORKSPACE</p>
      <h1 class="text-3xl font-semibold tracking-tight">My Tasks</h1>
      <p class="mt-2 text-sm text-muted">
        View and manage all tasks assigned to you.
      </p>
    </div>
    <!-- Task Summary -->
    <section class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
      <article class="rounded-2xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">Total tasks</p>
        <p class="mt-4 text-3xl font-semibold">
          {{
            isLoading || projectsError || isAllTaskRequestsFailed
              ? "—"
              : totalTasks
          }}
        </p>
        <p class="mt-2 text-xs text-muted">
          {{
            projectsError || isAllTaskRequestsFailed
              ? "Unavailable"
              : hasTaskLoadErrors
                ? "Partial data"
                : "All your assigned tasks"
          }}
        </p>
      </article>

      <article class="rounded-2xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">To Do</p>
        <p class="mt-4 text-3xl font-semibold">
          {{
            isLoading || projectsError || isAllTaskRequestsFailed
              ? "—"
              : todoTasks.length
          }}
        </p>
        <p class="mt-2 text-xs text-muted">
          {{
            projectsError || isAllTaskRequestsFailed
              ? "Unavailable"
              : hasTaskLoadErrors
                ? "Partial data"
                : "Tasks waiting to be started"
          }}
        </p>
      </article>

      <article class="rounded-2xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">In Progress</p>
        <p class="mt-4 text-3xl font-semibold">
          {{
            isLoading || projectsError || isAllTaskRequestsFailed
              ? "—"
              : inProgressTasks.length
          }}
        </p>
        <p class="mt-2 text-xs text-muted">
          {{
            projectsError || isAllTaskRequestsFailed
              ? "Unavailable"
              : hasTaskLoadErrors
                ? "Partial data"
                : "Tasks currently in progress"
          }}
        </p>
      </article>

      <article class="rounded-2xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">Completed</p>
        <p class="mt-4 text-3xl font-semibold">
          {{
            isLoading || projectsError || isAllTaskRequestsFailed
              ? "—"
              : completedTasks.length
          }}
        </p>
        <p class="mt-2 text-xs text-muted">
          {{
            projectsError || isAllTaskRequestsFailed
              ? "Unavailable"
              : hasTaskLoadErrors
                ? "Partial data"
                : "Tasks you've completed"
          }}
        </p>
      </article>
    </section>
    <!-- Status Filters -->
    <section class="mt-8">
      <div class="flex flex-wrap items-center gap-2">
        <button
          v-for="filter in [
            { label: 'All tasks', value: 'all' },
            { label: 'To Do', value: 'todo' },
            { label: 'In Progress', value: 'in_progress' },
            { label: 'Completed', value: 'done' },
          ]"
          :key="filter.value"
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="
            selectedStatus === filter.value
              ? 'bg-primary text-primary-foreground'
              : 'border border-border bg-surface text-muted hover:text-foreground'
          "
          @click="selectedStatus = filter.value"
        >
          {{ filter.label }}
        </button>
      </div>

      <!-- Priority Filters -->
      <div class="mt-4 flex flex-wrap items-center gap-2">
        <span class="mr-1 text-sm text-muted">Priority:</span>

        <button
          v-for="filter in [
            { label: 'All', value: 'all' },
            { label: 'Low', value: 'low' },
            { label: 'Medium', value: 'medium' },
            { label: 'High', value: 'high' },
          ]"
          :key="filter.value"
          type="button"
          class="cursor-pointer rounded-xl px-4 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :class="
            selectedPriority === filter.value
              ? 'bg-primary text-primary-foreground'
              : 'border border-border bg-surface text-muted hover:text-foreground'
          "
          @click="selectedPriority = filter.value"
        >
          {{ filter.label }}
        </button>
      </div>

      <!-- Project Filter -->
      <div class="mt-4 flex flex-wrap items-center gap-3">
        <label for="project-filter" class="text-sm text-muted">
          Project:
        </label>

        <select
          id="project-filter"
          v-model="selectedProject"
          class="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-muted"
        >
          <option value="all">All projects</option>

          <option
            v-for="project in projects"
            :key="project.id"
            :value="project.id"
          >
            {{ project.name }}
          </option>
        </select>
      </div>
      <!-- Sorting -->
      <div class="mt-4 flex flex-wrap items-center gap-3">
        <label for="task-sort" class="text-sm text-muted"> Sort by: </label>

        <select
          id="task-sort"
          v-model="selectedSort"
          class="rounded-xl border border-border bg-background px-3 py-2 text-sm text-foreground outline-none focus:ring-2 focus:ring-muted"
        >
          <option value="due_date_asc">Due date (earliest first)</option>
          <option value="due_date_desc">Due date (latest first)</option>
          <option value="priority_desc">Priority (highest first)</option>
          <option value="updated_desc">Recently updated</option>
        </select>
      </div>

      <!-- Reset Filters -->
      <div class="mt-4">
        <button
          type="button"
          class="text-sm font-medium text-muted transition hover:text-foreground"
          @click="
            selectedStatus = 'all';
            selectedPriority = 'all';
            selectedProject = 'all';
            selectedSort = 'due_date_asc';
          "
        >
          Reset filters
        </button>
      </div>
    </section>
    <!-- Task List -->
    <section class="mt-8">
      <div
        v-if="hasTaskLoadErrors && !isLoading"
        role="alert"
        class="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 text-sm"
      >
        <p class="font-medium">
          {{
            isAllTaskRequestsFailed
              ? "Tasks could not be loaded for any project."
              : "Task data is incomplete. Tasks from some projects are unavailable."
          }}
        </p>
        <p class="mt-2 text-muted">Could not load:</p>
        <ul class="mt-1 list-inside list-disc text-muted">
          <li v-for="project in failedTaskProjects" :key="project.id">
            {{ project.name }}
          </li>
        </ul>
        <button
          type="button"
          class="mt-3 rounded-lg border border-border px-3 py-2 font-medium transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="retryingTaskProjects"
          @click="retryFailedTaskProjects"
        >
          {{
            retryingTaskProjects
              ? "Retrying failed projects..."
              : "Retry failed projects"
          }}
        </button>
      </div>

      <!-- Loading state -->
      <div
        v-if="isLoading"
        class="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-muted"
      >
        Loading your tasks...
      </div>

      <!-- Project-list error state -->
      <div
        v-else-if="projectsError"
        class="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-red-500"
      >
        <p>{{ projectsError }}</p>
        <button
          type="button"
          class="mt-4 rounded-lg border border-border px-4 py-2 font-medium transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="isLoadingProjects"
          @click="loadMyTasks"
        >
          {{ isLoadingProjects ? "Loading projects..." : "Retry loading projects" }}
        </button>
      </div>

      <div
        v-else-if="isAllTaskRequestsFailed"
        class="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-red-500"
      >
        No task data is available until a project request succeeds.
      </div>

      <!-- Empty state -->
      <div
        v-else-if="myTasks.length === 0"
        class="rounded-2xl border border-border bg-surface p-10 text-center"
      >
        <h3 class="font-semibold">
          {{
            hasTaskLoadErrors
              ? "No tasks found in the projects that loaded"
              : "No tasks assigned to you"
          }}
        </h3>
        <p class="mt-2 text-sm text-muted">
          {{
            hasTaskLoadErrors
              ? "Other project task data could not be loaded."
              : "Tasks assigned to you across your projects will appear here."
          }}
        </p>
      </div>

      <!-- No matching tasks -->
      <div
        v-else-if="filteredTasks.length === 0"
        class="rounded-2xl border border-border bg-surface p-10 text-center"
      >
        <h3 class="font-semibold">No tasks found</h3>
        <p class="mt-2 text-sm text-muted">
          There are no tasks matching the selected status.
        </p>
      </div>

      <!-- Task cards -->
      <div v-else class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">
        <RouterLink
          v-for="task in sortedTasks"
          :key="task.id"
          :to="`/projects/${task.project_id}`"
          class="flex min-h-44 flex-col justify-between rounded-xl border border-border bg-surface p-5 transition-colors hover:border-muted"
        >
          <div class="flex h-full flex-col justify-between gap-4">
            <!-- Task information -->
            <div class="min-w-0">
              <h3 class="font-semibold">
                {{ task.title }}
              </h3>

              <p class="mt-1 text-sm text-muted">
                {{
                  projects.find((project) => project.id === task.project_id)
                    ?.name
                }}
              </p>
            </div>

            <!-- Task data -->
            <div class="flex flex-wrap items-center gap-2">
              <span
                class="rounded-full bg-surface-secondary px-3 py-1 text-xs font-medium capitalize text-muted"
              >
                {{ task.status.replace("_", " ") }}
              </span>

              <span
                class="rounded-full bg-surface-secondary px-3 py-1 text-xs font-medium capitalize text-muted"
              >
                {{ task.priority }} priority
              </span>

              <div class="flex items-center gap-2">
                <span
                  v-if="isOverdue(task)"
                  class="rounded-full bg-red-500/10 px-2.5 py-1 text-xs font-medium text-red-500"
                >
                  Overdue
                </span>

                <span class="text-xs text-muted">
                  {{
                    task.due_date
                      ? `Due ${formatDate(task.due_date)}`
                      : "No due date"
                  }}
                </span>
              </div>
            </div>
          </div>
        </RouterLink>
      </div>
    </section>
  </div>
</template>
