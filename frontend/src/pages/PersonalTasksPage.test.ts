import {
  computed,
  createSSRApp,
  ref,
} from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PersonalTask } from "../../api/personalTasks.js";
import {
  createPersonalTask,
  deleteCompletedPersonalTasks,
  deletePersonalTask,
  getPersonalTasks,
  updatePersonalTask,
} from "../../api/personalTasks.js";
import { usePersonalTaskCompletion } from "../composables/usePersonalTaskCompletion.js";
import { usePersonalTaskDeletions } from "../composables/usePersonalTaskDeletions.js";
import { usePersonalTaskForm } from "../composables/usePersonalTaskForm.js";

vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal<typeof import("vue")>();
  return {
    ...vue,
    onMounted: (hook: () => void | Promise<void>) =>
      vue.onServerPrefetch(async () => {
        await Promise.resolve(hook());
      }),
  };
});

vi.mock("../../api/personalTasks.js", () => ({
  createPersonalTask: vi.fn(),
  deleteCompletedPersonalTasks: vi.fn(),
  deletePersonalTask: vi.fn(),
  getPersonalTasks: vi.fn(),
  updatePersonalTask: vi.fn(),
}));

const mockedCreatePersonalTask = vi.mocked(createPersonalTask);
const mockedDeleteCompletedPersonalTasks = vi.mocked(
  deleteCompletedPersonalTasks,
);
const mockedDeletePersonalTask = vi.mocked(deletePersonalTask);
const mockedGetPersonalTasks = vi.mocked(getPersonalTasks);
const mockedUpdatePersonalTask = vi.mocked(updatePersonalTask);

const taskA: PersonalTask = {
  id: "task-a",
  user_id: "user-1",
  title: "Task A",
  description: null,
  priority: "medium",
  due_date: null,
  is_completed: false,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};

const taskB: PersonalTask = {
  ...taskA,
  id: "task-b",
  title: "Task B",
  is_completed: true,
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

async function renderPersonalTasksPage(): Promise<string> {
  const { default: PersonalTasksPage } = await import(
    "./PersonalTasksPage.vue"
  );
  const app = createSSRApp(PersonalTasksPage);
  return renderToString(app);
}

describe("PersonalTasksPage completion updates", () => {
  beforeEach(() => {
    mockedUpdatePersonalTask.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("updates completion optimistically and sends the requested value", async () => {
    const request = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(request.promise);
    const tasks = ref([{ ...taskA }]);
    const completion = usePersonalTaskCompletion(tasks);

    const update = completion.handleToggleComplete(tasks.value[0]);

    expect(tasks.value[0].is_completed).toBe(true);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(true);
    expect(mockedUpdatePersonalTask).toHaveBeenCalledWith(taskA.id, {
      is_completed: true,
    });

    request.resolve({ ...taskA, is_completed: true });
    await update;

    expect(tasks.value[0].is_completed).toBe(true);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(false);
  });

  it("prevents a duplicate request for the same pending task", async () => {
    const request = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(request.promise);
    const tasks = ref([{ ...taskA }]);
    const completion = usePersonalTaskCompletion(tasks);

    const firstUpdate = completion.handleToggleComplete(tasks.value[0]);
    await completion.handleToggleComplete(tasks.value[0]);

    expect(mockedUpdatePersonalTask).toHaveBeenCalledTimes(1);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(true);

    request.resolve({ ...taskA, is_completed: true });
    await firstUpdate;
  });

  it("allows another task to update independently while one is pending", async () => {
    const taskARequest = deferred<PersonalTask>();
    const taskBRequest = deferred<PersonalTask>();
    mockedUpdatePersonalTask
      .mockReturnValueOnce(taskARequest.promise)
      .mockReturnValueOnce(taskBRequest.promise);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const completion = usePersonalTaskCompletion(tasks);

    const updateA = completion.handleToggleComplete(tasks.value[0]);
    const updateB = completion.handleToggleComplete(tasks.value[1]);

    expect(completion.pendingTaskIds.value).toEqual(
      new Set([taskA.id, taskB.id]),
    );
    expect(mockedUpdatePersonalTask).toHaveBeenCalledTimes(2);

    taskARequest.resolve({ ...taskA, is_completed: true });
    await updateA;
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(false);
    expect(completion.pendingTaskIds.value.has(taskB.id)).toBe(true);

    taskBRequest.resolve({ ...taskB, is_completed: false });
    await updateB;
    expect(completion.pendingTaskIds.value.size).toBe(0);
  });

  it("rolls back a failed update and exposes a task-specific error", async () => {
    const request = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(request.promise);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }]);
    const completion = usePersonalTaskCompletion(tasks);

    const update = completion.handleToggleComplete(tasks.value[0]);
    expect(tasks.value[0].is_completed).toBe(true);

    request.reject(new Error("Request failed"));
    await update;

    expect(tasks.value[0].is_completed).toBe(false);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(false);
    expect(completion.errors.value.get(taskA.id)).toBe(
      "Failed to update completion status. Please try again.",
    );
  });

  it("clears the error and allows a successful retry", async () => {
    mockedUpdatePersonalTask
      .mockRejectedValueOnce(new Error("Request failed"))
      .mockResolvedValueOnce({ ...taskA, is_completed: true });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }]);
    const completion = usePersonalTaskCompletion(tasks);

    await completion.handleToggleComplete(tasks.value[0]);
    expect(completion.errors.value.has(taskA.id)).toBe(true);

    const retry = completion.handleToggleComplete(tasks.value[0]);
    expect(completion.errors.value.has(taskA.id)).toBe(false);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(true);
    await retry;

    expect(tasks.value[0].is_completed).toBe(true);
    expect(completion.errors.value.has(taskA.id)).toBe(false);
    expect(completion.pendingTaskIds.value.has(taskA.id)).toBe(false);
  });

  it("merges only the completion field into the latest task entry", async () => {
    const request = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(request.promise);
    const tasks = ref([{ ...taskA }]);
    const completion = usePersonalTaskCompletion(tasks);

    const update = completion.handleToggleComplete(tasks.value[0]);
    tasks.value[0] = { ...tasks.value[0], title: "Edited while pending" };
    request.resolve({
      ...taskA,
      title: "Stale response title",
      is_completed: true,
    });
    await update;

    expect(tasks.value[0]).toMatchObject({
      title: "Edited while pending",
      is_completed: true,
    });
  });
});

describe("Personal task form lifecycle", () => {
  beforeEach(() => {
    mockedCreatePersonalTask.mockReset();
    mockedUpdatePersonalTask.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("starts a clean create form after dismissing an edit", async () => {
    const createdTask = { ...taskA, id: "task-new", title: "New task" };
    mockedCreatePersonalTask.mockResolvedValueOnce(createdTask);
    const tasks = ref([{ ...taskA }]);
    const form = usePersonalTaskForm(tasks);

    form.openEditForm(tasks.value[0]);
    form.taskForm.value.title = "Unsaved edit";
    form.dismiss();

    expect(form.isOpen.value).toBe(false);
    expect(form.editingTaskId.value).toBeNull();
    expect(form.taskForm.value).toEqual({
      title: "",
      description: "",
      priority: "medium",
      due_date: null,
    });

    form.openCreateForm();
    form.taskForm.value.title = "New task";
    await form.submit();

    expect(mockedCreatePersonalTask).toHaveBeenCalledWith({
      title: "New task",
      description: null,
      priority: "medium",
      due_date: null,
    });
    expect(mockedUpdatePersonalTask).not.toHaveBeenCalled();
    expect(tasks.value).toContainEqual(createdTask);
  });

  it("keeps the original edit identity and blocks form changes while saving", async () => {
    const request = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(request.promise);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const form = usePersonalTaskForm(tasks);

    form.openEditForm(tasks.value[0]);
    form.taskForm.value.title = "Updated Task A";
    const saving = form.submit();

    expect(form.isSaving.value).toBe(true);
    expect(mockedUpdatePersonalTask).toHaveBeenCalledWith(taskA.id, {
      title: "Updated Task A",
      description: null,
      priority: taskA.priority,
      due_date: taskA.due_date,
    });

    form.dismiss();
    form.openEditForm(tasks.value[1]);
    await form.submit();

    expect(form.editingTaskId.value).toBe(taskA.id);
    expect(mockedUpdatePersonalTask).toHaveBeenCalledTimes(1);

    request.resolve({ ...taskA, title: "Updated Task A" });
    await saving;

    expect(tasks.value).toEqual([{ ...taskA, title: "Updated Task A" }, taskB]);
    expect(form.isSaving.value).toBe(false);
    expect(form.isOpen.value).toBe(false);
  });

  it("preserves the form and reports an error when an update fails", async () => {
    mockedUpdatePersonalTask.mockRejectedValueOnce(new Error("Request failed"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }]);
    const form = usePersonalTaskForm(tasks);

    form.openEditForm(tasks.value[0]);
    form.taskForm.value.title = "Updated Task A";
    await form.submit();

    expect(form.isOpen.value).toBe(true);
    expect(form.editingTaskId.value).toBe(taskA.id);
    expect(form.taskForm.value.title).toBe("Updated Task A");
    expect(form.error.value).toBe(
      "Failed to update your task. Please try again.",
    );
    expect(form.isSaving.value).toBe(false);
    expect(tasks.value).toEqual([{ ...taskA }]);
  });
});

describe("Personal task deletion operations", () => {
  beforeEach(() => {
    mockedGetPersonalTasks.mockReset().mockResolvedValue([
      { ...taskA },
      { ...taskB },
    ]);
    mockedDeletePersonalTask.mockReset().mockResolvedValue(undefined);
    mockedUpdatePersonalTask.mockReset();
    mockedDeleteCompletedPersonalTasks.mockReset().mockResolvedValue({
      message: "Completed tasks deleted",
      deletedCount: 1,
    });
    vi.stubGlobal("window", { confirm: vi.fn(() => true) });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("keeps the task list visible and reconciles after a failed delete", async () => {
    mockedDeletePersonalTask.mockRejectedValueOnce(new Error("Delete failed"));
    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskA }, { ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleDeleteTask(taskA.id);

    expect(tasks.value).toEqual([{ ...taskA }, { ...taskB }]);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toBe(
      "Failed to delete this task. Please try again.",
    );
    expect(mockedGetPersonalTasks).toHaveBeenCalledTimes(1);
    expect(deletions.pendingDeleteTaskIds.value.has(taskA.id)).toBe(false);
  });

  it("prevents duplicate single deletes and clears pending state after success", async () => {
    const request = deferred<void>();
    mockedDeletePersonalTask.mockReturnValueOnce(request.promise);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    const firstDelete = deletions.handleDeleteTask(taskA.id);
    await deletions.handleDeleteTask(taskA.id);
    expect(deletions.pendingDeleteTaskIds.value.has(taskA.id)).toBe(true);
    expect(mockedDeletePersonalTask).toHaveBeenCalledTimes(1);

    request.resolve();
    await firstDelete;

    expect(tasks.value).toEqual([{ ...taskB }]);
    expect(deletions.pendingDeleteTaskIds.value.has(taskA.id)).toBe(false);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toBe("");
  });

  it("treats a failed delete as complete when reconciliation confirms the task is gone", async () => {
    mockedDeletePersonalTask.mockRejectedValueOnce(new Error("Response lost"));
    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleDeleteTask(taskA.id);

    expect(tasks.value).toEqual([{ ...taskB }]);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toBe("");
  });

  it("keeps tasks visible and reports a bulk-delete failure", async () => {
    mockedDeleteCompletedPersonalTasks.mockRejectedValueOnce(
      new Error("Bulk delete failed"),
    );
    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskA }, { ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleClearCompleted();

    expect(tasks.value).toEqual([{ ...taskA }, { ...taskB }]);
    expect(deletions.clearCompletedError.value).toBe(
      "Some completed tasks remain. Review the refreshed list before trying again.",
    );
    expect(mockedGetPersonalTasks).toHaveBeenCalledTimes(1);
    expect(deletions.isClearingCompleted.value).toBe(false);
  });

  it("prevents overlapping bulk deletes and clears pending state after success", async () => {
    const request = deferred<{
      message: string;
      deletedCount: number;
    }>();
    mockedDeleteCompletedPersonalTasks.mockReturnValueOnce(request.promise);
    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskA }]);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    const firstClear = deletions.handleClearCompleted();
    await deletions.handleClearCompleted();
    expect(deletions.isClearingCompleted.value).toBe(true);
    expect(mockedDeleteCompletedPersonalTasks).toHaveBeenCalledTimes(1);

    request.resolve({ message: "Completed tasks deleted", deletedCount: 1 });
    await firstClear;

    expect(tasks.value).toEqual([{ ...taskA }]);
    expect(deletions.isClearingCompleted.value).toBe(false);
    expect(deletions.clearCompletedError.value).toBe("");
    expect(mockedGetPersonalTasks).toHaveBeenCalledTimes(1);
  });

  it("keeps a single delete unresolved when the refresh fails and requires explicit refresh", async () => {
    mockedDeletePersonalTask.mockRejectedValueOnce(new Error("Delete failed"));
    mockedGetPersonalTasks
      .mockRejectedValueOnce(new Error("Refresh unavailable"))
      .mockRejectedValueOnce(new Error("Refresh still unavailable"))
      .mockResolvedValueOnce([{ ...taskA }, { ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleDeleteTask(taskA.id);

    expect(deletions.unresolvedDeleteTaskIds.value.has(taskA.id)).toBe(true);
    expect(deletions.pendingDeleteTaskIds.value.has(taskA.id)).toBe(false);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toContain(
      "Refresh task status before trying again.",
    );

    await deletions.handleDeleteTask(taskA.id);
    expect(mockedDeletePersonalTask).toHaveBeenCalledTimes(1);

    await deletions.refreshUnresolvedDelete(taskA.id);
    expect(deletions.unresolvedDeleteTaskIds.value.has(taskA.id)).toBe(true);
    expect(tasks.value).toEqual([{ ...taskA }, { ...taskB }]);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toContain(
      "Refresh failed",
    );
    await deletions.handleDeleteTask(taskA.id);
    expect(mockedDeletePersonalTask).toHaveBeenCalledTimes(1);

    await deletions.refreshUnresolvedDelete(taskA.id);
    expect(deletions.unresolvedDeleteTaskIds.value.has(taskA.id)).toBe(false);
    expect(tasks.value).toEqual([{ ...taskA }, { ...taskB }]);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toContain(
      "Task is still available",
    );

    await deletions.handleDeleteTask(taskA.id);
    expect(mockedDeletePersonalTask).toHaveBeenCalledTimes(2);
    expect(tasks.value).toEqual([{ ...taskB }]);
  });

  it("resolves an uncertain single delete when explicit refresh confirms it is absent", async () => {
    mockedDeletePersonalTask.mockRejectedValueOnce(new Error("Delete failed"));
    mockedGetPersonalTasks
      .mockRejectedValueOnce(new Error("Refresh unavailable"))
      .mockResolvedValueOnce([{ ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleDeleteTask(taskA.id);
    await deletions.refreshUnresolvedDelete(taskA.id);

    expect(deletions.unresolvedDeleteTaskIds.value.has(taskA.id)).toBe(false);
    expect(tasks.value).toEqual([{ ...taskB }]);
    expect(deletions.deleteTaskErrors.value[taskA.id]).toBe("");
  });

  it("keeps a bulk delete unresolved until an explicit refresh succeeds", async () => {
    mockedDeleteCompletedPersonalTasks.mockRejectedValueOnce(
      new Error("Bulk delete response lost"),
    );
    mockedGetPersonalTasks
      .mockRejectedValueOnce(new Error("Refresh unavailable"))
      .mockRejectedValueOnce(new Error("Refresh still unavailable"))
      .mockResolvedValueOnce([{ ...taskA }, { ...taskB }]);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleClearCompleted();
    expect(deletions.isBulkDeleteUnresolved.value).toBe(true);
    expect(deletions.isBulkDeletionLocked.value).toBe(true);
    expect(deletions.isClearingCompleted.value).toBe(false);

    await deletions.handleClearCompleted();
    expect(mockedDeleteCompletedPersonalTasks).toHaveBeenCalledTimes(1);

    await deletions.refreshUnresolvedBulkDelete();
    expect(deletions.isBulkDeleteUnresolved.value).toBe(true);
    expect(deletions.isBulkDeletionLocked.value).toBe(true);
    await deletions.handleClearCompleted();
    expect(mockedDeleteCompletedPersonalTasks).toHaveBeenCalledTimes(1);

    await deletions.refreshUnresolvedBulkDelete();
    expect(deletions.isBulkDeleteUnresolved.value).toBe(false);
    expect(deletions.isBulkDeletionLocked.value).toBe(false);
    expect(deletions.clearCompletedError.value).toBe("");

    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskA }]);
    await deletions.handleClearCompleted();
    expect(mockedDeleteCompletedPersonalTasks).toHaveBeenCalledTimes(2);
  });

  it("reconciles successful bulk deletion from the server instead of filtering local completion state", async () => {
    const request = deferred<{ message: string; deletedCount: number }>();
    const newlyCompletedTask = { ...taskA, id: "task-c", is_completed: true };
    mockedDeleteCompletedPersonalTasks.mockReturnValueOnce(request.promise);
    mockedGetPersonalTasks.mockResolvedValueOnce([
      { ...taskA },
      newlyCompletedTask,
    ]);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    const clearing = deletions.handleClearCompleted();
    tasks.value = [...tasks.value, newlyCompletedTask];
    request.resolve({ message: "Completed tasks deleted", deletedCount: 1 });
    await clearing;

    expect(tasks.value).toEqual([{ ...taskA }, newlyCompletedTask]);
    expect(deletions.isBulkDeleteUnresolved.value).toBe(false);
    expect(deletions.isBulkDeletionLocked.value).toBe(false);
  });

  it("requires explicit refresh after a successful bulk endpoint if reconciliation fails", async () => {
    mockedGetPersonalTasks
      .mockRejectedValueOnce(new Error("Refresh unavailable"))
      .mockResolvedValueOnce([{ ...taskA }]);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const deletions = usePersonalTaskDeletions(tasks);

    await deletions.handleClearCompleted();

    expect(deletions.isBulkDeleteUnresolved.value).toBe(true);
    expect(deletions.isBulkDeletionLocked.value).toBe(true);
    expect(tasks.value).toEqual([{ ...taskA }, { ...taskB }]);
    expect(deletions.clearCompletedError.value).toContain(
      "latest task list could not be loaded",
    );

    await deletions.refreshUnresolvedBulkDelete();

    expect(deletions.isBulkDeleteUnresolved.value).toBe(false);
    expect(deletions.isBulkDeletionLocked.value).toBe(false);
    expect(tasks.value).toEqual([{ ...taskA }]);
  });

  it("blocks bulk deletion while completion is pending and blocks completion during bulk deletion", async () => {
    const bulkLock = ref(false);
    const tasks = ref([{ ...taskA }, { ...taskB }]);
    const completion = usePersonalTaskCompletion(tasks, bulkLock);
    const deletions = usePersonalTaskDeletions(
      tasks,
      completion.pendingTaskIds,
      bulkLock,
    );
    const completionRequest = deferred<PersonalTask>();
    mockedUpdatePersonalTask.mockReturnValueOnce(completionRequest.promise);

    const updating = completion.handleToggleComplete(tasks.value[0]);
    await deletions.handleClearCompleted();
    expect(mockedDeleteCompletedPersonalTasks).not.toHaveBeenCalled();

    completionRequest.resolve({ ...taskA, is_completed: true });
    await updating;

    const bulkRequest = deferred<{ message: string; deletedCount: number }>();
    mockedDeleteCompletedPersonalTasks.mockReturnValueOnce(bulkRequest.promise);
    mockedGetPersonalTasks.mockResolvedValueOnce([{ ...taskA, is_completed: true }]);
    const clearing = deletions.handleClearCompleted();
    expect(bulkLock.value).toBe(true);

    await completion.handleToggleComplete(tasks.value[0]);
    expect(mockedUpdatePersonalTask).toHaveBeenCalledTimes(1);
    expect(tasks.value[0].is_completed).toBe(true);

    bulkRequest.resolve({ message: "Completed tasks deleted", deletedCount: 1 });
    await clearing;
    expect(bulkLock.value).toBe(false);
  });

  it("renders unresolved deletion feedback, disabled actions, and refresh controls", async () => {
    mockedGetPersonalTasks.mockResolvedValue([{ ...taskA }, { ...taskB }]);
    const bulkLock = ref(false);
    const pageDeletionState = {
      pendingDeleteTaskIds: ref<ReadonlySet<string>>(new Set()),
      deleteTaskErrors: ref<Record<string, string>>({
        [taskA.id]:
          "Unable to confirm whether this task was deleted. Refresh task status before trying again.",
      }),
      unresolvedDeleteTaskIds: ref<ReadonlySet<string>>(
        new Set([taskA.id]),
      ),
      refreshingDeleteTaskIds: ref<ReadonlySet<string>>(new Set()),
      isClearingCompleted: ref(false),
      isBulkDeleteUnresolved: ref(false),
      isRefreshingBulkDelete: ref(false),
      clearCompletedError: ref(""),
      hasPendingCompletedTaskDelete: computed(() => false),
      hasUnresolvedCompletedTaskDelete: computed(() => false),
      applyTaskSnapshot: vi.fn(),
      handleDeleteTask: vi.fn(),
      refreshUnresolvedDelete: vi.fn(),
      handleClearCompleted: vi.fn(),
      refreshUnresolvedBulkDelete: vi.fn(),
    };

    vi.doMock("../composables/usePersonalTaskDeletions.js", () => ({
      usePersonalTaskDeletions: (
        tasks: { value: PersonalTask[] },
        _pendingCompletionTaskIds: unknown,
        bulkDeletionLock: { value: boolean },
      ) => {
        bulkDeletionLock.value = bulkLock.value;
        return {
          ...pageDeletionState,
          applyTaskSnapshot: (snapshot: PersonalTask[]) => {
            tasks.value = snapshot;
          },
        };
      },
    }));
    vi.doMock("../composables/useOverlayFocus.js", () => ({
      useOverlayFocus: vi.fn(),
    }));

    try {
      const singleDeleteHtml = await renderPersonalTasksPage();
      expect(mockedGetPersonalTasks).toHaveBeenCalled();
      expect(singleDeleteHtml).toContain("Task A");
      expect(singleDeleteHtml).toContain("Task B");
      expect(singleDeleteHtml).toContain(
        "Refresh task status before trying again.",
      );
      expect(singleDeleteHtml).toContain("Refresh task status");
      expect(singleDeleteHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Delete<\/button>/,
      );

      pageDeletionState.unresolvedDeleteTaskIds.value = new Set();
      pageDeletionState.pendingDeleteTaskIds.value = new Set([taskA.id]);
      pageDeletionState.deleteTaskErrors.value = {};
      const pendingSingleDeleteHtml = await renderPersonalTasksPage();
      expect(pendingSingleDeleteHtml).toContain("Deleting...");
      expect(pendingSingleDeleteHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Deleting\.\.\.<\/button>/,
      );

      pageDeletionState.pendingDeleteTaskIds.value = new Set();
      pageDeletionState.unresolvedDeleteTaskIds.value = new Set([taskA.id]);
      pageDeletionState.deleteTaskErrors.value = {
        [taskA.id]: "Unable to confirm whether this task was deleted.",
      };
      pageDeletionState.refreshingDeleteTaskIds.value = new Set([taskA.id]);
      const refreshingSingleDeleteHtml = await renderPersonalTasksPage();
      expect(refreshingSingleDeleteHtml).toContain(
        "Checking deletion status...",
      );
      expect(refreshingSingleDeleteHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Refreshing task status\.\.\.<\/button>/,
      );

      bulkLock.value = true;
      pageDeletionState.refreshingDeleteTaskIds.value = new Set();
      pageDeletionState.isClearingCompleted.value = true;
      pageDeletionState.isBulkDeleteUnresolved.value = false;
      const pendingBulkDeleteHtml = await renderPersonalTasksPage();
      expect(pendingBulkDeleteHtml).toContain("Clearing...");
      expect(pendingBulkDeleteHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Clearing\.\.\.<\/button>/,
      );
      expect(pendingBulkDeleteHtml).toMatch(
        /<input[^>]*\sdisabled(?:=""|\s|>)/,
      );

      pageDeletionState.isClearingCompleted.value = false;
      pageDeletionState.isBulkDeleteUnresolved.value = true;
      pageDeletionState.clearCompletedError.value =
        "Unable to confirm whether completed tasks were deleted. Refresh the task list before trying again.";
      const bulkDeleteReadyHtml = await renderPersonalTasksPage();
      expect(bulkDeleteReadyHtml).toContain("Refresh task list");
      expect(bulkDeleteReadyHtml).toContain(
        "Refresh the task list before trying again.",
      );
      expect(bulkDeleteReadyHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Clear completed<\/button>/,
      );

      pageDeletionState.isRefreshingBulkDelete.value = true;
      const bulkDeleteHtml = await renderPersonalTasksPage();
      expect(bulkDeleteHtml).toContain("Task A");
      expect(bulkDeleteHtml).toContain("Task B");
      expect(bulkDeleteHtml).toContain("Refreshing your task list...");
      expect(bulkDeleteHtml).toMatch(
        /<button[^>]*\sdisabled(?:=""|\s|>)[^>]*>Refreshing task list\.\.\.<\/button>/,
      );
      expect(bulkDeleteHtml).toContain('role="alert"');
    } finally {
      vi.doUnmock("../composables/usePersonalTaskDeletions.js");
      vi.doUnmock("../composables/useOverlayFocus.js");
    }
  });
});
