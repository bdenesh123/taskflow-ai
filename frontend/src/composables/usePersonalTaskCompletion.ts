import { ref, shallowRef, type Ref } from "vue";
import {
  updatePersonalTask,
  type PersonalTask,
} from "../../api/personalTasks.js";

const COMPLETION_ERROR_MESSAGE =
  "Failed to update completion status. Please try again.";

export function usePersonalTaskCompletion(
  tasks: Ref<PersonalTask[]>,
  isBulkDeletionLocked: Readonly<Ref<boolean>> = ref(false),
) {
  const pendingTaskIds = shallowRef<ReadonlySet<string>>(new Set());
  const errors = shallowRef<ReadonlyMap<string, string>>(new Map());

  function clearError(taskId: string) {
    const nextErrors = new Map(errors.value);
    nextErrors.delete(taskId);
    errors.value = nextErrors;
  }

  async function handleToggleComplete(task: PersonalTask): Promise<void> {
    const taskId = task.id;
    if (pendingTaskIds.value.has(taskId) || isBulkDeletionLocked.value) return;

    const currentTask = tasks.value.find((item) => item.id === taskId);
    if (!currentTask) return;

    const previousValue = currentTask.is_completed;
    const nextValue = !previousValue;
    currentTask.is_completed = nextValue;
    pendingTaskIds.value = new Set(pendingTaskIds.value).add(taskId);
    clearError(taskId);

    try {
      const updatedTask = await updatePersonalTask(taskId, {
        is_completed: nextValue,
      });

      const latestTask = tasks.value.find((item) => item.id === taskId);
      if (latestTask) {
        latestTask.is_completed = updatedTask.is_completed;
      }

      clearError(taskId);
    } catch (error) {
      console.error("Failed to update task:", error);

      const latestTask = tasks.value.find((item) => item.id === taskId);
      if (latestTask) {
        latestTask.is_completed = previousValue;
      }

      errors.value = new Map(errors.value).set(
        taskId,
        COMPLETION_ERROR_MESSAGE,
      );
    } finally {
      const remainingTaskIds = new Set(pendingTaskIds.value);
      remainingTaskIds.delete(taskId);
      pendingTaskIds.value = remainingTaskIds;
    }
  }

  return { pendingTaskIds, errors, handleToggleComplete };
}
