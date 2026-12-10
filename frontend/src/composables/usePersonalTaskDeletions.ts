import { computed, ref, type Ref } from "vue";
import {
  deleteCompletedPersonalTasks,
  deletePersonalTask,
  getPersonalTasks,
  type PersonalTask,
} from "../../api/personalTasks.js";

export function usePersonalTaskDeletions(
  tasks: Ref<PersonalTask[]>,
  pendingCompletionTaskIds: Readonly<Ref<ReadonlySet<string>>> = ref<
    ReadonlySet<string>
  >(new Set()),
  isBulkDeletionLocked: Ref<boolean> = ref(false),
) {
  const pendingDeleteTaskIds = ref<ReadonlySet<string>>(new Set());
  const deleteTaskErrors = ref<Record<string, string>>({});
  const unresolvedDeleteTaskIds = ref<ReadonlySet<string>>(new Set());
  const refreshingDeleteTaskIds = ref<ReadonlySet<string>>(new Set());
  const isClearingCompleted = ref(false);
  const isBulkDeleteUnresolved = ref(false);
  const isRefreshingBulkDelete = ref(false);
  const clearCompletedError = ref("");
  const unresolvedBulkTaskIds = ref<ReadonlySet<string>>(new Set());
  const hasPendingCompletedTaskDelete = computed(() =>
    tasks.value.some(
      (task) => task.is_completed && pendingDeleteTaskIds.value.has(task.id),
    ),
  );
  const hasUnresolvedCompletedTaskDelete = computed(() =>
    tasks.value.some(
      (task) =>
        task.is_completed && unresolvedDeleteTaskIds.value.has(task.id),
    ),
  );

  let taskSnapshotRequestId = 0;
  const confirmedDeletedTaskIds = new Set<string>();

  function addId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
    return new Set(ids).add(id);
  }

  function removeId(ids: ReadonlySet<string>, id: string): ReadonlySet<string> {
    const remainingIds = new Set(ids);
    remainingIds.delete(id);
    return remainingIds;
  }

  function applyTaskSnapshot(snapshot: PersonalTask[]) {
    taskSnapshotRequestId += 1;
    tasks.value = snapshot.filter(
      (task) => !confirmedDeletedTaskIds.has(task.id),
    );
    return tasks.value;
  }

  async function reconcileTaskList(): Promise<PersonalTask[] | null> {
    const requestId = ++taskSnapshotRequestId;

    try {
      const latestTasks = await getPersonalTasks();
      if (requestId !== taskSnapshotRequestId) return null;

      tasks.value = latestTasks.filter(
        (task) => !confirmedDeletedTaskIds.has(task.id),
      );
      return tasks.value;
    } catch (error) {
      console.error("Failed to reconcile personal tasks after deletion:", error);
      return null;
    }
  }

  async function refreshUnresolvedDelete(taskId: string): Promise<void> {
    if (
      !unresolvedDeleteTaskIds.value.has(taskId) ||
      refreshingDeleteTaskIds.value.has(taskId) ||
      pendingDeleteTaskIds.value.size > 0 ||
      pendingCompletionTaskIds.value.size > 0 ||
      isClearingCompleted.value
    ) {
      return;
    }

    refreshingDeleteTaskIds.value = addId(
      refreshingDeleteTaskIds.value,
      taskId,
    );

    try {
      const latestTasks = await reconcileTaskList();
      if (latestTasks === null) {
        deleteTaskErrors.value = {
          ...deleteTaskErrors.value,
          [taskId]:
            "Unable to confirm whether this task was deleted. Refresh failed; the delete action remains disabled.",
        };
        return;
      }

      unresolvedDeleteTaskIds.value = removeId(
        unresolvedDeleteTaskIds.value,
        taskId,
      );
      if (latestTasks.some((task) => task.id === taskId)) {
        deleteTaskErrors.value = {
          ...deleteTaskErrors.value,
          [taskId]: "Task is still available. You can retry deletion.",
        };
      } else {
        confirmedDeletedTaskIds.add(taskId);
        deleteTaskErrors.value = {
          ...deleteTaskErrors.value,
          [taskId]: "",
        };
      }
    } finally {
      refreshingDeleteTaskIds.value = removeId(
        refreshingDeleteTaskIds.value,
        taskId,
      );
    }
  }

  async function handleDeleteTask(taskId: string): Promise<void> {
    if (
      pendingDeleteTaskIds.value.has(taskId) ||
      unresolvedDeleteTaskIds.value.has(taskId) ||
      isBulkDeletionLocked.value ||
      pendingCompletionTaskIds.value.has(taskId)
    ) {
      return;
    }

    if (!tasks.value.some((task) => task.id === taskId)) return;

    if (
      !window.confirm(
        "Are you sure you want to permanently delete this task?",
      )
    ) {
      return;
    }

    if (
      pendingDeleteTaskIds.value.has(taskId) ||
      unresolvedDeleteTaskIds.value.has(taskId) ||
      isBulkDeletionLocked.value ||
      pendingCompletionTaskIds.value.has(taskId)
    ) {
      return;
    }

    pendingDeleteTaskIds.value = addId(pendingDeleteTaskIds.value, taskId);
    deleteTaskErrors.value = { ...deleteTaskErrors.value, [taskId]: "" };

    try {
      await deletePersonalTask(taskId);
      confirmedDeletedTaskIds.add(taskId);
      tasks.value = tasks.value.filter((task) => task.id !== taskId);
    } catch (error) {
      console.error("Failed to delete personal task:", error);
      const latestTasks = await reconcileTaskList();
      if (latestTasks === null) {
        unresolvedDeleteTaskIds.value = addId(
          unresolvedDeleteTaskIds.value,
          taskId,
        );
        deleteTaskErrors.value = {
          ...deleteTaskErrors.value,
          [taskId]:
            "Unable to confirm whether this task was deleted. Refresh task status before trying again.",
        };
      } else if (latestTasks.some((task) => task.id === taskId)) {
        deleteTaskErrors.value = {
          ...deleteTaskErrors.value,
          [taskId]: "Failed to delete this task. Please try again.",
        };
      } else {
        confirmedDeletedTaskIds.add(taskId);
        deleteTaskErrors.value = { ...deleteTaskErrors.value, [taskId]: "" };
      }
    } finally {
      pendingDeleteTaskIds.value = removeId(pendingDeleteTaskIds.value, taskId);
    }
  }

  async function refreshUnresolvedBulkDelete(): Promise<void> {
    if (
      !isBulkDeleteUnresolved.value ||
      isRefreshingBulkDelete.value ||
      pendingDeleteTaskIds.value.size > 0 ||
      pendingCompletionTaskIds.value.size > 0
    ) {
      return;
    }

    isRefreshingBulkDelete.value = true;
    try {
      const latestTasks = await reconcileTaskList();
      if (latestTasks === null) {
        clearCompletedError.value =
          "Unable to confirm whether completed tasks were deleted. Refresh failed; clearing completed tasks remains disabled.";
        return;
      }

      for (const taskId of unresolvedBulkTaskIds.value) {
        if (!latestTasks.some((task) => task.id === taskId)) {
          confirmedDeletedTaskIds.add(taskId);
        }
      }
      unresolvedBulkTaskIds.value = new Set();
      isBulkDeleteUnresolved.value = false;
      isBulkDeletionLocked.value = false;
      clearCompletedError.value = "";
    } finally {
      isRefreshingBulkDelete.value = false;
    }
  }

  async function handleClearCompleted(): Promise<void> {
    if (
      isClearingCompleted.value ||
      isBulkDeleteUnresolved.value ||
      isBulkDeletionLocked.value ||
      pendingCompletionTaskIds.value.size > 0 ||
      hasPendingCompletedTaskDelete.value ||
      hasUnresolvedCompletedTaskDelete.value
    ) {
      return;
    }

    const completedTaskIds = tasks.value
      .filter((task) => task.is_completed)
      .map((task) => task.id);
    if (completedTaskIds.length === 0) return;

    if (
      !window.confirm(
        `Are you sure you want to permanently delete all ${completedTaskIds.length} completed tasks?`,
      )
    ) {
      return;
    }

    if (
      isClearingCompleted.value ||
      isBulkDeleteUnresolved.value ||
      isBulkDeletionLocked.value ||
      pendingCompletionTaskIds.value.size > 0 ||
      hasPendingCompletedTaskDelete.value ||
      hasUnresolvedCompletedTaskDelete.value
    ) {
      return;
    }

    isClearingCompleted.value = true;
    isBulkDeletionLocked.value = true;
    clearCompletedError.value = "";

    try {
      try {
        await deleteCompletedPersonalTasks();
      } catch (error) {
        console.error("Failed to clear completed tasks:", error);
        const latestTasks = await reconcileTaskList();
        if (latestTasks === null) {
          unresolvedBulkTaskIds.value = new Set(completedTaskIds);
          isBulkDeleteUnresolved.value = true;
          clearCompletedError.value =
            "Unable to confirm whether completed tasks were deleted. Refresh the task list before trying again.";
          return;
        }

        const latestTaskIds = new Set(latestTasks.map((task) => task.id));
        for (const taskId of completedTaskIds) {
          if (!latestTaskIds.has(taskId)) confirmedDeletedTaskIds.add(taskId);
        }

        if (completedTaskIds.some((taskId) => latestTaskIds.has(taskId))) {
          clearCompletedError.value =
            "Some completed tasks remain. Review the refreshed list before trying again.";
        } else {
          clearCompletedError.value = "";
        }
        return;
      }

      const latestTasks = await reconcileTaskList();
      if (latestTasks === null) {
        unresolvedBulkTaskIds.value = new Set(completedTaskIds);
        isBulkDeleteUnresolved.value = true;
        clearCompletedError.value =
          "Completed tasks were deleted, but the latest task list could not be loaded. Refresh the task list before clearing completed tasks again.";
        return;
      }

      const latestTaskIds = new Set(latestTasks.map((task) => task.id));
      for (const taskId of completedTaskIds) {
        if (!latestTaskIds.has(taskId)) confirmedDeletedTaskIds.add(taskId);
      }
      const completedTasksRemain = latestTasks.some(
        (task) => task.is_completed,
      );
      clearCompletedError.value = completedTasksRemain
        ? "The task list was refreshed. Review remaining completed tasks before continuing."
        : "";
    } finally {
      isClearingCompleted.value = false;
      if (!isBulkDeleteUnresolved.value) {
        isBulkDeletionLocked.value = false;
      }
    }
  }

  return {
    pendingDeleteTaskIds,
    deleteTaskErrors,
    unresolvedDeleteTaskIds,
    refreshingDeleteTaskIds,
    isClearingCompleted,
    isBulkDeleteUnresolved,
    isRefreshingBulkDelete,
    isBulkDeletionLocked,
    clearCompletedError,
    hasPendingCompletedTaskDelete,
    hasUnresolvedCompletedTaskDelete,
    applyTaskSnapshot,
    handleDeleteTask,
    refreshUnresolvedDelete,
    handleClearCompleted,
    refreshUnresolvedBulkDelete,
  };
}
