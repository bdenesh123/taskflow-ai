import { createSSRApp, effectScope, nextTick, ref } from "vue";
import { renderToString } from "vue/server-renderer";
import { createMemoryHistory, createRouter } from "vue-router";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Comment } from "../../api/comments.js";
import { deleteComment, getComments } from "../../api/comments.js";
import type { Project, ProjectMember } from "../../api/projects.js";
import {
  deleteProject,
  getProjectById,
  getProjectMembers,
} from "../../api/projects.js";
import type { Task } from "../../api/tasks.js";
import { deleteTask, getTasks } from "../../api/tasks.js";
import ProjectDeleteConfirmationDialog from "../components/projects/ProjectDeleteConfirmationDialog.vue";
import ProjectHeader from "../components/projects/ProjectHeader.vue";
import TaskComments from "../components/projects/TaskComments.vue";
import { useProjectDeletion } from "../composables/useProjectDeletion.js";
import { useProjectDetailsData } from "../composables/useProjectDetailsData.js";
import { usePendingDeletions } from "../composables/usePendingDeletions.js";

vi.mock("../../api/comments.js", () => ({
  deleteComment: vi.fn(),
  getComments: vi.fn(),
}));
vi.mock("../../api/projects.js", () => ({
  addProjectMember: vi.fn(),
  deleteProject: vi.fn(),
  getEligibleProjectMembers: vi.fn(),
  getProjectById: vi.fn(),
  getProjectMembers: vi.fn(),
  removeProjectMember: vi.fn(),
  transferProjectOwnership: vi.fn(),
  updateProject: vi.fn(),
}));
vi.mock("../../api/tasks.js", () => ({
  deleteTask: vi.fn(),
  getTasks: vi.fn(),
}));

const mockedDeleteComment = vi.mocked(deleteComment);
const mockedDeleteProject = vi.mocked(deleteProject);
const mockedGetProjectById = vi.mocked(getProjectById);
const mockedGetProjectMembers = vi.mocked(getProjectMembers);
const mockedDeleteTask = vi.mocked(deleteTask);
const mockedGetTasks = vi.mocked(getTasks);
const mockedGetComments = vi.mocked(getComments);

const projectA: Project = {
  id: "project-a",
  owner_id: "user-1",
  name: "Project A",
  description: null,
  status: "active",
  due_date: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};
const projectB: Project = {
  ...projectA,
  id: "project-b",
  name: "Project B",
};
const memberA: ProjectMember = {
  project_id: projectA.id,
  user_id: "user-a",
  name: "Member A",
  email: "a@example.com",
  role: "member",
  joined_at: "2026-01-01T00:00:00.000Z",
};
const memberB: ProjectMember = {
  ...memberA,
  project_id: projectB.id,
  user_id: "user-b",
  name: "Member B",
};
const taskA: Task = {
  id: "task-a",
  project_id: projectA.id,
  creator_id: "user-1",
  assignee_id: null,
  assignee: null,
  title: "Task A",
  description: null,
  status: "todo",
  priority: "medium",
  due_date: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};
const taskB: Task = {
  ...taskA,
  id: "task-b",
  project_id: projectB.id,
  title: "Task B",
};
const taskA2: Task = {
  ...taskA,
  id: "task-a-2",
  title: "Task A2",
};
const commentA: Comment = {
  id: "comment-a",
  task_id: taskA.id,
  author_id: "user-1",
  content: "Comment A",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
};
const commentA2: Comment = {
  ...commentA,
  id: "comment-a-2",
  task_id: taskA2.id,
  content: "Comment A2",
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

async function flushUpdates() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
    await nextTick();
  }
}

function createProjectDetailsState(initialProjectId = projectA.id) {
  const projectId = ref(initialProjectId);
  const scope = effectScope();
  const state = scope.run(() => useProjectDetailsData(projectId, vi.fn()));
  if (!state) throw new Error("Project details state did not initialize.");

  return { projectId, scope, state };
}

function createProjectDeletionState(
  initialProjectId = projectA.id,
  navigate = vi.fn(async (_path: string) => undefined),
) {
  const projectId = ref(initialProjectId);
  const scope = effectScope();
  const state = scope.run(() => useProjectDeletion(projectId, navigate));
  if (!state) throw new Error("Project deletion state did not initialize.");

  return { navigate, projectId, scope, state };
}

describe("ProjectDetailsPage project-scoped data", () => {
  beforeEach(() => {
    mockedDeleteProject.mockReset().mockResolvedValue(undefined);
    mockedGetProjectById
      .mockReset()
      .mockImplementation(async (id) =>
        id === projectA.id ? projectA : projectB,
      );
    mockedGetProjectMembers
      .mockReset()
      .mockImplementation(async (id) =>
        id === projectA.id ? [memberA] : [memberB],
      );
    mockedGetTasks
      .mockReset()
      .mockImplementation(async (id) =>
        id === projectA.id ? [taskA] : [taskB],
      );
    mockedDeleteTask.mockReset().mockResolvedValue(undefined);
    mockedDeleteComment.mockReset().mockResolvedValue(undefined);
    mockedGetComments.mockReset().mockResolvedValue([]);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("loads the initial project, members, and tasks once", async () => {
    const { state, scope } = createProjectDetailsState();

    expect(mockedGetProjectById).toHaveBeenCalledTimes(1);
    expect(mockedGetProjectById).toHaveBeenCalledWith(projectA.id);
    expect(mockedGetProjectMembers).toHaveBeenCalledWith(projectA.id);
    expect(mockedGetTasks).toHaveBeenCalledWith(projectA.id);

    await flushUpdates();

    expect(state.project.value).toEqual(projectA);
    expect(state.members.value).toEqual([memberA]);
    expect(state.tasks.value).toEqual([taskA]);
    expect(state.isLoading.value).toBe(false);
    expect(state.isLoadingMembers.value).toBe(false);
    expect(state.isLoadingTasks.value).toBe(false);
    scope.stop();
  });

  it("reloads all project data when the same state receives a new project ID", async () => {
    const { projectId, state, scope } = createProjectDetailsState();
    await flushUpdates();

    projectId.value = projectB.id;
    await flushUpdates();

    expect(mockedGetProjectById).toHaveBeenCalledTimes(2);
    expect(mockedGetProjectById).toHaveBeenLastCalledWith(projectB.id);
    expect(mockedGetProjectMembers).toHaveBeenLastCalledWith(projectB.id);
    expect(mockedGetTasks).toHaveBeenLastCalledWith(projectB.id);
    expect(state.project.value).toEqual(projectB);
    expect(state.members.value).toEqual([memberB]);
    expect(state.tasks.value).toEqual([taskB]);
    scope.stop();
  });

  it("ignores delayed responses and loading completion from the previous project", async () => {
    const projectARequest = deferred<Project>();
    const membersARequest = deferred<ProjectMember[]>();
    const tasksARequest = deferred<Task[]>();
    const projectBRequest = deferred<Project>();
    const membersBRequest = deferred<ProjectMember[]>();
    const tasksBRequest = deferred<Task[]>();
    mockedGetProjectById
      .mockReturnValueOnce(projectARequest.promise)
      .mockReturnValueOnce(projectBRequest.promise);
    mockedGetProjectMembers
      .mockReturnValueOnce(membersARequest.promise)
      .mockReturnValueOnce(membersBRequest.promise);
    mockedGetTasks
      .mockReturnValueOnce(tasksARequest.promise)
      .mockReturnValueOnce(tasksBRequest.promise);
    const { projectId, state, scope } = createProjectDetailsState();
    const oldProjectContext = state.captureProjectContext();

    projectId.value = projectB.id;
    expect(state.isCurrentProjectContext(oldProjectContext)).toBe(false);
    expect(state.isLoading.value).toBe(true);
    expect(state.isLoadingMembers.value).toBe(true);
    expect(state.isLoadingTasks.value).toBe(true);

    projectARequest.resolve(projectA);
    membersARequest.resolve([memberA]);
    tasksARequest.resolve([taskA]);
    await flushUpdates();

    expect(state.project.value).toBeNull();
    expect(state.members.value).toEqual([]);
    expect(state.tasks.value).toEqual([]);
    expect(state.isLoading.value).toBe(true);
    expect(state.isLoadingMembers.value).toBe(true);
    expect(state.isLoadingTasks.value).toBe(true);

    projectBRequest.resolve(projectB);
    membersBRequest.resolve([memberB]);
    tasksBRequest.resolve([taskB]);
    await flushUpdates();

    expect(state.project.value).toEqual(projectB);
    expect(state.members.value).toEqual([memberB]);
    expect(state.tasks.value).toEqual([taskB]);
    expect(state.isLoading.value).toBe(false);
    expect(state.isLoadingMembers.value).toBe(false);
    expect(state.isLoadingTasks.value).toBe(false);
    scope.stop();
  });

  it("clears selected-task comments and calls the page reset hook on project changes", async () => {
    const resetProjectUi = vi.fn();
    const unsavedProjectForm = ref("initial");
    const projectId = ref(projectA.id);
    const scope = effectScope();
    const state = scope.run(() =>
      useProjectDetailsData(projectId, () => {
        unsavedProjectForm.value = "";
        resetProjectUi();
      }),
    );
    if (!state) throw new Error("Project details state did not initialize.");
    await flushUpdates();

    mockedGetComments.mockResolvedValueOnce([commentA]);
    await state.loadComments(taskA.id);
    expect(state.comments.value).toEqual([commentA]);

    unsavedProjectForm.value = "unsaved project form";
    projectId.value = projectB.id;

    expect(unsavedProjectForm.value).toBe("");
    expect(state.selectedTaskId.value).toBeNull();
    expect(state.comments.value).toEqual([]);
    expect(state.isLoadingComments.value).toBe(false);
    expect(resetProjectUi).toHaveBeenCalledTimes(2);
    await flushUpdates();
    scope.stop();
  });

  it("ignores stale comments after switching tasks", async () => {
    const commentARequest = deferred<Comment[]>();
    const commentA2Request = deferred<Comment[]>();
    mockedGetComments
      .mockReturnValueOnce(commentARequest.promise)
      .mockReturnValueOnce(commentA2Request.promise);
    const { state, scope } = createProjectDetailsState();
    await flushUpdates();

    const loadingA = state.loadComments(taskA.id);
    const loadingA2 = state.loadComments(taskA2.id);
    commentA2Request.resolve([commentA2]);
    await loadingA2;
    commentARequest.resolve([commentA]);
    await loadingA;

    expect(state.selectedTaskId.value).toBe(taskA2.id);
    expect(state.comments.value).toEqual([commentA2]);
    expect(state.isLoadingComments.value).toBe(false);
    scope.stop();
  });

  it("ignores stale comments after changing projects", async () => {
    const oldCommentsRequest = deferred<Comment[]>();
    mockedGetComments.mockReturnValueOnce(oldCommentsRequest.promise);
    const { projectId, state, scope } = createProjectDetailsState();
    await flushUpdates();

    const loadingComments = state.loadComments(taskA.id);
    projectId.value = projectB.id;
    await flushUpdates();

    oldCommentsRequest.resolve([commentA]);
    await loadingComments;

    expect(state.selectedTaskId.value).toBeNull();
    expect(state.comments.value).toEqual([]);
    expect(state.isLoadingComments.value).toBe(false);
    scope.stop();
  });

  it("retries comments for the selected task and clears the error on success", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const retryRequest = deferred<Comment[]>();
    mockedGetComments
      .mockRejectedValueOnce(new Error("Comments unavailable"))
      .mockReturnValueOnce(retryRequest.promise);
    const { state, scope } = createProjectDetailsState();
    await flushUpdates();

    await state.loadComments(taskA.id);
    expect(state.selectedTaskId.value).toBe(taskA.id);
    expect(state.commentsError.value).toBe("Unable to load comments.");
    expect(state.comments.value).toEqual([]);

    const retry = state.retrySelectedTaskComments();
    const duplicateRetry = state.retrySelectedTaskComments();
    expect(state.isLoadingComments.value).toBe(true);
    expect(mockedGetComments).toHaveBeenCalledTimes(2);
    retryRequest.resolve([commentA]);
    await Promise.all([retry, duplicateRetry]);

    expect(mockedGetComments).toHaveBeenNthCalledWith(
      1,
      projectA.id,
      taskA.id,
    );
    expect(mockedGetComments).toHaveBeenNthCalledWith(
      2,
      projectA.id,
      taskA.id,
    );
    expect(state.comments.value).toEqual([commentA]);
    expect(state.commentsError.value).toBe("");
    expect(state.isLoadingComments.value).toBe(false);
    scope.stop();
  });

  it("renders accessible comment loading and retry feedback", async () => {
    const app = createSSRApp(TaskComments, {
      comments: [],
      members: [],
      isLoadingComments: false,
      commentsError: "Unable to load comments.",
      newCommentContent: "",
      isCreatingComment: false,
      createCommentError: "",
      createCommentSuccess: "",
      currentUserId: "user-1",
      editingCommentId: null,
      editCommentContent: "",
      isUpdatingComment: false,
      updateCommentError: "",
      updateCommentSuccess: "",
      deletingCommentIds: new Set<string>(),
      deleteCommentError: "",
      deleteCommentSuccess: "",
    });

    const errorHtml = await renderToString(app);
    expect(errorHtml).toContain('role="alert"');
    expect(errorHtml).toContain("Unable to load comments.");
    expect(errorHtml).toContain("Try again");

    const loadingApp = createSSRApp(TaskComments, {
      comments: [],
      members: [],
      isLoadingComments: true,
      commentsError: "",
      newCommentContent: "",
      isCreatingComment: false,
      createCommentError: "",
      createCommentSuccess: "",
      currentUserId: "user-1",
      editingCommentId: null,
      editCommentContent: "",
      isUpdatingComment: false,
      updateCommentError: "",
      updateCommentSuccess: "",
      deletingCommentIds: new Set<string>(),
      deleteCommentError: "",
      deleteCommentSuccess: "",
    });
    const loadingHtml = await renderToString(loadingApp);
    expect(loadingHtml).toContain('role="status"');
    expect(loadingHtml).toContain("Loading comments...");
  });

  it("keeps a second task deletion pending when the first finishes", async () => {
    const taskADeletion = deferred<void>();
    const taskBDeletion = deferred<void>();
    mockedDeleteTask
      .mockReturnValueOnce(taskADeletion.promise)
      .mockReturnValueOnce(taskBDeletion.promise);
    const deletions = usePendingDeletions();

    const deletingA = deletions.run(taskA.id, () =>
      deleteTask(projectA.id, taskA.id),
    );
    const deletingB = deletions.run(taskA2.id, () =>
      deleteTask(projectA.id, taskA2.id),
    );
    expect(deletions.pendingIds.value).toEqual(new Set([taskA.id, taskA2.id]));
    expect(mockedDeleteTask).toHaveBeenNthCalledWith(1, projectA.id, taskA.id);
    expect(mockedDeleteTask).toHaveBeenNthCalledWith(2, projectA.id, taskA2.id);

    taskADeletion.resolve();
    await deletingA;
    expect(deletions.pendingIds.value).toEqual(new Set([taskA2.id]));

    taskBDeletion.resolve();
    await deletingB;
    expect(deletions.pendingIds.value).toEqual(new Set());
  });

  it("keeps a second comment deletion pending when the first finishes", async () => {
    const commentADeletion = deferred<void>();
    const commentA2Deletion = deferred<void>();
    mockedDeleteComment
      .mockReturnValueOnce(commentADeletion.promise)
      .mockReturnValueOnce(commentA2Deletion.promise);
    const deletions = usePendingDeletions();

    const deletingA = deletions.run(commentA.id, () =>
      deleteComment(projectA.id, taskA.id, commentA.id),
    );
    const deletingB = deletions.run(commentA2.id, () =>
      deleteComment(projectA.id, taskA2.id, commentA2.id),
    );
    expect(deletions.pendingIds.value).toEqual(
      new Set([commentA.id, commentA2.id]),
    );
    expect(mockedDeleteComment).toHaveBeenNthCalledWith(
      1,
      projectA.id,
      taskA.id,
      commentA.id,
    );
    expect(mockedDeleteComment).toHaveBeenNthCalledWith(
      2,
      projectA.id,
      taskA2.id,
      commentA2.id,
    );

    commentADeletion.resolve();
    await deletingA;
    expect(deletions.pendingIds.value).toEqual(new Set([commentA2.id]));

    commentA2Deletion.resolve();
    await deletingB;
    expect(deletions.pendingIds.value).toEqual(new Set());
  });

  it("preserves current project error and loading behavior", async () => {
    mockedGetProjectById.mockRejectedValueOnce(
      new Error("Project unavailable"),
    );
    mockedGetProjectMembers.mockRejectedValueOnce(
      new Error("Members unavailable"),
    );
    mockedGetTasks.mockRejectedValueOnce(new Error("Tasks unavailable"));
    const { state, scope } = createProjectDetailsState();

    await flushUpdates();

    expect(state.project.value).toBeNull();
    expect(state.errorMessage.value).toContain("Unable to load this project");
    expect(state.membersError.value).toBe("Unable to load project members.");
    expect(state.tasksError.value).toBe("Unable to load project tasks.");
    expect(state.isLoading.value).toBe(false);
    expect(state.isLoadingMembers.value).toBe(false);
    expect(state.isLoadingTasks.value).toBe(false);

    mockedGetProjectById.mockResolvedValueOnce(projectA);
    await state.loadProject();
    expect(state.project.value).toEqual(projectA);
    expect(state.errorMessage.value).toBe("");
    scope.stop();
  });

  it("shows the delete action only to project owners", async () => {
    const props = {
      project: projectA,
      isEditing: false,
      isSavingProject: false,
      editName: "",
      editDescription: "",
      editStatus: "active",
      editDueDate: "",
      editProjectError: "",
      editProjectSuccess: "",
    };

    const renderHeader = async (isProjectOwner: boolean) =>
      renderToString(
        createSSRApp(ProjectHeader, { ...props, isProjectOwner }),
      );

    expect(await renderHeader(true)).toContain("Delete project");
    expect(await renderHeader(false)).not.toContain("Delete project");
  });

  it("renders a named, accessible confirmation without permanent-deletion wording", async () => {
    const context: { teleports?: Record<string, string> } = {};
    await renderToString(
      createSSRApp(ProjectDeleteConfirmationDialog, {
        open: true,
        projectName: projectA.name,
        isDeleting: false,
        error: null,
      }),
      context,
    );

    const dialog = context.teleports?.body ?? "";
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain(projectA.name);
    expect(dialog).toContain("removed from your normal project views");
    expect(dialog).toContain("Cancel");
    expect(dialog).toContain("Delete project");
    expect(dialog).not.toContain("permanently deleted");
  });

  it("disables confirmation and cancellation while project deletion is pending", async () => {
    const context: { teleports?: Record<string, string> } = {};
    await renderToString(
      createSSRApp(ProjectDeleteConfirmationDialog, {
        open: true,
        projectName: projectA.name,
        isDeleting: true,
        error: null,
      }),
      context,
    );

    const dialog = context.teleports?.body ?? "";
    expect(dialog).toMatch(
      /<button[^>]*\sdisabled(?:=""|(?=[\s/>]))[^>]*>\s*Cancel\s*<\/button>/,
    );
    expect(dialog).toMatch(
      /<button[^>]*\sdisabled(?:=""|(?=[\s/>]))[^>]*>\s*Deleting\.\.\.\s*<\/button>/,
    );
  });

  it("opens and cancels confirmation without deleting the project", () => {
    const { scope, state } = createProjectDeletionState();

    state.openDialog();
    expect(state.isDialogOpen.value).toBe(true);

    state.closeDialog();
    expect(state.isDialogOpen.value).toBe(false);
    expect(mockedDeleteProject).not.toHaveBeenCalled();

    scope.stop();
  });

  it("deletes the project and navigates to the project list after confirmation", async () => {
    const { navigate, scope, state } = createProjectDeletionState();

    state.openDialog();
    await state.confirmDeletion();

    expect(mockedDeleteProject).toHaveBeenCalledOnce();
    expect(mockedDeleteProject).toHaveBeenCalledWith(projectA.id);
    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/projects");
    expect(state.isDialogOpen.value).toBe(false);
    expect(state.isDeleting.value).toBe(false);

    scope.stop();
  });

  it("keeps the dialog open after failure and allows retry", async () => {
    const { navigate, scope, state } = createProjectDeletionState();
    mockedDeleteProject
      .mockRejectedValueOnce(new Error("Delete failed"))
      .mockResolvedValueOnce(undefined);
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    state.openDialog();
    await state.confirmDeletion();

    expect(state.isDialogOpen.value).toBe(true);
    expect(state.error.value).toBe(
      "Unable to delete this project. Please try again.",
    );
    expect(state.isDeleting.value).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    await state.confirmDeletion();

    expect(mockedDeleteProject).toHaveBeenCalledTimes(2);
    expect(state.isDialogOpen.value).toBe(false);
    expect(navigate).toHaveBeenCalledOnce();

    consoleError.mockRestore();
    scope.stop();
  });

  it("ignores duplicate confirmation while deletion is pending", async () => {
    const deletionRequest = deferred<void>();
    mockedDeleteProject.mockReturnValueOnce(deletionRequest.promise);
    const { navigate, scope, state } = createProjectDeletionState();

    state.openDialog();
    const firstConfirmation = state.confirmDeletion();
    const duplicateConfirmation = state.confirmDeletion();

    expect(state.isDeleting.value).toBe(true);
    expect(mockedDeleteProject).toHaveBeenCalledOnce();

    state.closeDialog();
    expect(state.isDialogOpen.value).toBe(true);

    deletionRequest.resolve();
    await Promise.all([firstConfirmation, duplicateConfirmation]);

    expect(navigate).toHaveBeenCalledOnce();
    expect(navigate).toHaveBeenCalledWith("/projects");
    expect(state.isDialogOpen.value).toBe(false);
    expect(state.isDeleting.value).toBe(false);

    scope.stop();
  });

  it("does not navigate away from a new project when the previous deletion succeeds", async () => {
    const deletionRequest = deferred<void>();
    mockedDeleteProject.mockReturnValueOnce(deletionRequest.promise);
    const { navigate, projectId, scope, state } = createProjectDeletionState();

    state.openDialog();
    const confirmation = state.confirmDeletion();

    projectId.value = projectB.id;
    expect(state.isDialogOpen.value).toBe(false);
    expect(state.error.value).toBe("");
    expect(state.isDeleting.value).toBe(false);

    deletionRequest.resolve();
    await confirmation;

    expect(mockedDeleteProject).toHaveBeenCalledWith(projectA.id);
    expect(navigate).not.toHaveBeenCalled();
    expect(state.isDialogOpen.value).toBe(false);
    expect(state.error.value).toBe("");

    scope.stop();
  });

  it("does not expose a failed previous-project request in the new context", async () => {
    const deletionRequest = deferred<void>();
    mockedDeleteProject.mockReturnValueOnce(deletionRequest.promise);
    const { navigate, projectId, scope, state } = createProjectDeletionState();
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

    state.openDialog();
    const confirmation = state.confirmDeletion();
    projectId.value = projectB.id;

    deletionRequest.reject(new Error("Delete failed"));
    await confirmation;

    expect(state.isDialogOpen.value).toBe(false);
    expect(state.error.value).toBe("");
    expect(state.isDeleting.value).toBe(false);
    expect(navigate).not.toHaveBeenCalled();

    consoleError.mockRestore();
    scope.stop();
  });

  it("allows the new project deletion after an earlier request settles", async () => {
    const previousDeletionRequest = deferred<void>();
    mockedDeleteProject
      .mockReturnValueOnce(previousDeletionRequest.promise)
      .mockResolvedValueOnce(undefined);
    const { navigate, projectId, scope, state } = createProjectDeletionState();

    state.openDialog();
    const previousConfirmation = state.confirmDeletion();
    projectId.value = projectB.id;

    state.openDialog();
    expect(state.isDialogOpen.value).toBe(true);
    expect(state.isDeleting.value).toBe(false);

    previousDeletionRequest.resolve();
    await previousConfirmation;

    expect(state.isDialogOpen.value).toBe(true);
    expect(navigate).not.toHaveBeenCalled();

    await state.confirmDeletion();

    expect(mockedDeleteProject).toHaveBeenNthCalledWith(1, projectA.id);
    expect(mockedDeleteProject).toHaveBeenNthCalledWith(2, projectB.id);
    expect(navigate).toHaveBeenCalledWith("/projects");
    expect(state.isDialogOpen.value).toBe(false);

    scope.stop();
  });

  it("shows a Back to Projects link when project loading fails", async () => {
    const projectDetailsState = {
      project: ref<Project | null>(null),
      isLoading: ref(false),
      errorMessage: ref(
        "Unable to load this project. It may not exist or you may not have access.",
      ),
      members: ref<ProjectMember[]>([]),
      isLoadingMembers: ref(false),
      membersError: ref(""),
      tasks: ref<Task[]>([]),
      isLoadingTasks: ref(false),
      tasksError: ref(""),
      selectedTaskId: ref<string | null>(null),
      comments: ref<Comment[]>([]),
      isLoadingComments: ref(false),
      commentsError: ref(""),
      loadProject: vi.fn(),
      loadMembers: vi.fn(),
      loadTasks: vi.fn(),
      loadComments: vi.fn(),
      captureProjectContext: vi.fn(),
      isCurrentProjectContext: vi.fn(),
    };

    vi.doMock("../composables/useProjectDetailsData.js", () => ({
      useProjectDetailsData: () => projectDetailsState,
    }));
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
    });

    try {
      const { default: ProjectDetailsPage } = await import(
        "./ProjectDetailsPage.vue"
      );
      const router = createRouter({
        history: createMemoryHistory(),
        routes: [
          { path: "/projects", component: { render: () => null } },
        ],
      });
      const app = createSSRApp(ProjectDetailsPage, {
        projectId: "unavailable-project",
      });
      app.use(router);

      const html = await renderToString(app);
      expect(html).toContain('href="/projects"');
      expect(html).toContain("Back to Projects");
      expect(html).toContain("may not exist or you may not have access");
    } finally {
      vi.doUnmock("../composables/useProjectDetailsData.js");
      vi.unstubAllGlobals();
    }
  });
});
