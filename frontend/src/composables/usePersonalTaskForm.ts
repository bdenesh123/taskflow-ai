import { ref, type Ref } from "vue";
import {
  createPersonalTask,
  updatePersonalTask,
  type CreatePersonalTaskDto,
  type PersonalTask,
} from "../../api/personalTasks.js";

function createEmptyTask(): CreatePersonalTaskDto {
  return {
    title: "",
    description: "",
    priority: "medium",
    due_date: null,
  };
}

export function usePersonalTaskForm(tasks: Ref<PersonalTask[]>) {
  const isOpen = ref(false);
  const isSaving = ref(false);
  const error = ref("");
  const editingTaskId = ref<string | null>(null);
  const taskForm = ref<CreatePersonalTaskDto>(createEmptyTask());

  function resetForm() {
    taskForm.value = createEmptyTask();
    editingTaskId.value = null;
    error.value = "";
  }

  function dismiss() {
    if (isSaving.value) return;

    resetForm();
    isOpen.value = false;
  }

  function openCreateForm() {
    if (isSaving.value) return;

    resetForm();
    isOpen.value = true;
  }

  function openEditForm(task: PersonalTask) {
    if (isSaving.value) return;

    resetForm();
    editingTaskId.value = task.id;
    taskForm.value = {
      title: task.title,
      description: task.description,
      priority: task.priority,
      due_date: task.due_date,
    };
    isOpen.value = true;
  }

  async function submit(): Promise<void> {
    if (isSaving.value) return;

    if (!taskForm.value.title.trim()) {
      error.value = "Task title is required.";
      return;
    }

    const taskId = editingTaskId.value;
    const isEditing = taskId !== null;
    const taskData = {
      ...taskForm.value,
      title: taskForm.value.title.trim(),
      description: taskForm.value.description?.trim() || null,
    };

    isSaving.value = true;
    error.value = "";

    try {
      if (taskId !== null) {
        const updatedTask = await updatePersonalTask(taskId, taskData);
        const index = tasks.value.findIndex((task) => task.id === taskId);

        if (index !== -1) {
          tasks.value[index] = updatedTask;
        }
      } else {
        const createdTask = await createPersonalTask(taskData);
        tasks.value.unshift(createdTask);
      }

      resetForm();
      isOpen.value = false;
    } catch (requestError) {
      console.error("Failed to save personal task:", requestError);
      error.value = isEditing
        ? "Failed to update your task. Please try again."
        : "Failed to create your task. Please try again.";
    } finally {
      isSaving.value = false;
    }
  }

  return {
    isOpen,
    isSaving,
    error,
    editingTaskId,
    taskForm,
    dismiss,
    openCreateForm,
    openEditForm,
    submit,
  };
}
