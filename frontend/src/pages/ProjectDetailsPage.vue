<script setup lang="ts">
import { ref, computed, toRef } from "vue";
import { useRouter } from "vue-router";
import ProjectMembers from "../components/projects/ProjectMembers.vue";
import ProjectHeader from "../components/projects/ProjectHeader.vue";
import ProjectDeleteConfirmationDialog from "../components/projects/ProjectDeleteConfirmationDialog.vue";
import ProjectTasks from "../components/projects/ProjectTasks.vue";
import TaskComments from "../components/projects/TaskComments.vue";
import type { AuthUser } from "../../api/auth";
import {
  addProjectMember,
  getEligibleProjectMembers,
  removeProjectMember,
  transferProjectOwnership,
  updateProject,
  type EligibleProjectMember,
} from "../../api/projects";

import {
  createTask,
  updateTask,
  deleteTask,
  type Task,
  type CreateTaskData,
  type UpdateTaskData,
} from "../../api/tasks";

import {
  updateComment,
  createComment,
  type Comment,
  deleteComment,
} from "../../api/comments";
import { useProjectDetailsData } from "../composables/useProjectDetailsData";
import { usePendingDeletions } from "../composables/usePendingDeletions";
import { useProjectDeletion } from "../composables/useProjectDeletion";

const props = defineProps<{
  projectId: string;
}>();

const router = useRouter();
const projectDeletion = useProjectDeletion(
  toRef(props, "projectId"),
  (path) => router.push(path),
);

const currentUser = ref<AuthUser | null>(
  JSON.parse(sessionStorage.getItem("taskflow_user") || "null"),
);

const availableUsers = ref<EligibleProjectMember[]>([]);
const isLoadingUsers = ref(false);
const usersError = ref("");

const showAddMember = ref(false);
const selectedUserId = ref("");
const isAddingMember = ref(false);
const addMemberError = ref("");
const addMemberSuccess = ref("");

const removingUserId = ref("");
const removeMemberError = ref("");
const transferringUserId = ref("");
const transferOwnershipError = ref("");
const transferOwnershipSuccess = ref("");

const isEditing = ref(false);
const isSavingProject = ref(false);
const editProjectError = ref("");
const editProjectSuccess = ref("");

const editName = ref("");
const editDescription = ref("");
const editStatus = ref("active");
const editDueDate = ref("");

const showCreateTaskForm = ref(false);
const isCreatingTask = ref(false);
const createTaskError = ref("");
const createTaskSuccess = ref("");

const newTaskTitle = ref("");
const newTaskDescription = ref("");
const newTaskAssigneeId = ref("");
const newTaskStatus = ref<CreateTaskData["status"]>("todo");
const newTaskPriority = ref<CreateTaskData["priority"]>("medium");
const newTaskDueDate = ref("");

const editingTaskId = ref<string | null>(null);
const isUpdatingTask = ref(false);
const updateTaskError = ref("");
const updateTaskSuccess = ref("");

const editTaskTitle = ref("");
const editTaskDescription = ref("");
const editTaskAssigneeId = ref("");
const editTaskStatus = ref<NonNullable<UpdateTaskData["status"]>>("todo");
const editTaskPriority = ref<NonNullable<UpdateTaskData["priority"]>>("medium");
const editTaskDueDate = ref("");

const taskDeletions = usePendingDeletions();
const deletingTaskIds = taskDeletions.pendingIds;
const deleteTaskError = ref("");
const deleteTaskSuccess = ref("");

const newCommentContent = ref("");
const isCreatingComment = ref(false);
const createCommentError = ref("");
const createCommentSuccess = ref("");

const editingCommentId = ref<string | null>(null);
const editCommentContent = ref("");
const isUpdatingComment = ref(false);
const updateCommentError = ref("");
const updateCommentSuccess = ref("");

const commentDeletions = usePendingDeletions();
const deletingCommentIds = commentDeletions.pendingIds;
const deleteCommentError = ref("");
const deleteCommentSuccess = ref("");

function resetProjectScopedUi() {
  showAddMember.value = false;
  selectedUserId.value = "";
  isAddingMember.value = false;
  addMemberError.value = "";
  addMemberSuccess.value = "";
  availableUsers.value = [];
  isLoadingUsers.value = false;
  usersError.value = "";
  removingUserId.value = "";
  removeMemberError.value = "";
  transferringUserId.value = "";
  transferOwnershipError.value = "";
  transferOwnershipSuccess.value = "";

  isEditing.value = false;
  isSavingProject.value = false;
  editProjectError.value = "";
  editProjectSuccess.value = "";
  editName.value = "";
  editDescription.value = "";
  editStatus.value = "active";
  editDueDate.value = "";

  showCreateTaskForm.value = false;
  isCreatingTask.value = false;
  createTaskError.value = "";
  createTaskSuccess.value = "";
  newTaskTitle.value = "";
  newTaskDescription.value = "";
  newTaskAssigneeId.value = "";
  newTaskStatus.value = "todo";
  newTaskPriority.value = "medium";
  newTaskDueDate.value = "";

  editingTaskId.value = null;
  isUpdatingTask.value = false;
  updateTaskError.value = "";
  updateTaskSuccess.value = "";
  editTaskTitle.value = "";
  editTaskDescription.value = "";
  editTaskAssigneeId.value = "";
  editTaskStatus.value = "todo";
  editTaskPriority.value = "medium";
  editTaskDueDate.value = "";
  taskDeletions.clear();
  deleteTaskError.value = "";
  deleteTaskSuccess.value = "";

  newCommentContent.value = "";
  isCreatingComment.value = false;
  createCommentError.value = "";
  createCommentSuccess.value = "";
  editingCommentId.value = null;
  editCommentContent.value = "";
  isUpdatingComment.value = false;
  updateCommentError.value = "";
  updateCommentSuccess.value = "";
  commentDeletions.clear();
  deleteCommentError.value = "";
  deleteCommentSuccess.value = "";
}

const {
  project,
  isLoading,
  errorMessage,
  members,
  isLoadingMembers,
  membersError,
  tasks,
  isLoadingTasks,
  tasksError,
  selectedTaskId,
  comments,
  isLoadingComments,
  commentsError,
  loadProject,
  loadMembers,
  loadTasks,
  loadComments,
  retrySelectedTaskComments,
  captureProjectContext,
  isCurrentProjectContext,
} = useProjectDetailsData(toRef(props, "projectId"), resetProjectScopedUi);

const isProjectOwner = computed(
  () => project.value?.owner_id === currentUser.value?.id,
);

function openProjectDeletionDialog() {
  if (!isProjectOwner.value || !project.value) return;

  projectDeletion.openDialog();
}

function confirmProjectDeletion() {
  if (!isProjectOwner.value) return;

  return projectDeletion.confirmDeletion();
}

function openEditForm() {
  if (!project.value) return;

  editName.value = project.value.name;
  editDescription.value = project.value.description ?? "";
  editStatus.value = project.value.status;
  editDueDate.value = project.value.due_date ?? "";

  editProjectError.value = "";
  editProjectSuccess.value = "";
  isEditing.value = true;
}

function openCreateTaskForm() {
  newTaskTitle.value = "";
  newTaskDescription.value = "";
  newTaskAssigneeId.value = "";
  newTaskStatus.value = "todo";
  newTaskPriority.value = "medium";
  newTaskDueDate.value = "";

  createTaskError.value = "";
  createTaskSuccess.value = "";

  showCreateTaskForm.value = true;
}

function openEditTaskForm(task: Task) {
  editingTaskId.value = task.id;

  editTaskTitle.value = task.title;
  editTaskDescription.value = task.description ?? "";
  editTaskAssigneeId.value = task.assignee_id ?? "";
  editTaskStatus.value = task.status;
  editTaskPriority.value = task.priority;
  editTaskDueDate.value = task.due_date ?? "";

  updateTaskError.value = "";
  updateTaskSuccess.value = "";
}

function openEditCommentForm(comment: Comment) {
  editingCommentId.value = comment.id;
  editCommentContent.value = comment.content;
  updateCommentError.value = "";
  updateCommentSuccess.value = "";
}

async function loadUsers() {
  const context = captureProjectContext();
  isLoadingUsers.value = true;
  usersError.value = "";

  try {
    const candidates = await getEligibleProjectMembers(context.projectId);
    if (!isCurrentProjectContext(context)) return;
    availableUsers.value = candidates;
  } catch (error) {
    console.error("Failed to load users:", error);
    if (isCurrentProjectContext(context)) {
      usersError.value = "Unable to load eligible project members.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isLoadingUsers.value = false;
    }
  }
}

async function openAddMemberForm() {
  showAddMember.value = true;
  addMemberError.value = "";
  addMemberSuccess.value = "";
  selectedUserId.value = "";

  await loadUsers();
}

async function handleAddMember() {
  if (!selectedUserId.value) {
    addMemberError.value = "Please select a user.";
    return;
  }

  const context = captureProjectContext();
  const userId = selectedUserId.value;
  isAddingMember.value = true;
  addMemberError.value = "";
  addMemberSuccess.value = "";

  try {
    await addProjectMember(context.projectId, userId);
    if (!isCurrentProjectContext(context)) return;

    await loadMembers();
    if (!isCurrentProjectContext(context)) return;

    showAddMember.value = false;
    selectedUserId.value = "";
    addMemberSuccess.value = "Member added successfully.";
  } catch (error) {
    console.error("Failed to add project member:", error);
    if (isCurrentProjectContext(context)) {
      addMemberError.value =
        "Unable to add member. They may already belong to this project, or you may not have permission.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isAddingMember.value = false;
    }
  }
}

async function handleRemoveMember(userId: string) {
  const member = members.value.find((item) => item.user_id === userId);

  if (!member) return;

  const confirmed = window.confirm(
    `Are you sure you want to remove ${member.name} from this project?`,
  );

  if (!confirmed) return;

  const context = captureProjectContext();
  removingUserId.value = userId;
  removeMemberError.value = "";

  try {
    await removeProjectMember(context.projectId, userId);
    if (!isCurrentProjectContext(context)) return;

    await loadMembers();
  } catch (error) {
    console.error("Failed to remove project member:", error);
    if (isCurrentProjectContext(context)) {
      removeMemberError.value =
        "Unable to remove this member. Please try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      removingUserId.value = "";
    }
  }
}

async function handleTransferOwnership(userId: string) {
  if (transferringUserId.value) return;

  const member = members.value.find((item) => item.user_id === userId);

  if (
    !project.value ||
    !isProjectOwner.value ||
    !member ||
    member.role === "owner"
  ) {
    return;
  }

  const confirmed = window.confirm(
    `Transfer project ownership to ${member.name}? You will remain a project member.`,
  );

  if (!confirmed) return;

  const context = captureProjectContext();
  transferringUserId.value = userId;
  transferOwnershipError.value = "";
  transferOwnershipSuccess.value = "";

  try {
    await transferProjectOwnership(context.projectId, userId);
    if (!isCurrentProjectContext(context)) return;

    showAddMember.value = false;
    isEditing.value = false;
    await Promise.all([loadProject(), loadMembers()]);
    if (!isCurrentProjectContext(context)) return;

    transferOwnershipSuccess.value = `Ownership transferred to ${member.name}.`;
  } catch (error) {
    console.error("Failed to transfer project ownership:", error);
    if (isCurrentProjectContext(context)) {
      transferOwnershipError.value =
        "Unable to transfer ownership. Please refresh the project and try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      transferringUserId.value = "";
    }
  }
}

async function handleUpdateProject() {
  if (!editName.value.trim()) {
    editProjectError.value = "Project name is required.";
    return;
  }

  const context = captureProjectContext();
  isSavingProject.value = true;
  editProjectError.value = "";
  editProjectSuccess.value = "";

  try {
    const updatedProject = await updateProject(context.projectId, {
      name: editName.value.trim(),
      description: editDescription.value.trim() || null,
      status: editStatus.value,
      due_date: editDueDate.value || null,
    });

    if (!isCurrentProjectContext(context)) return;

    project.value = updatedProject;
    editProjectSuccess.value = "Project updated successfully.";
    isEditing.value = false;
  } catch (error) {
    console.error("Failed to update project:", error);
    if (isCurrentProjectContext(context)) {
      editProjectError.value =
        "Unable to update this project. Please check your changes and try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isSavingProject.value = false;
    }
  }
}

async function handleCreateTask() {
  if (!newTaskTitle.value.trim()) {
    createTaskError.value = "Task title is required.";
    return;
  }

  const context = captureProjectContext();
  isCreatingTask.value = true;
  createTaskError.value = "";
  createTaskSuccess.value = "";

  const taskData: CreateTaskData = {
    title: newTaskTitle.value.trim(),
    description: newTaskDescription.value.trim() || null,
    assignee_id: newTaskAssigneeId.value || null,
    status: newTaskStatus.value,
    priority: newTaskPriority.value,
    due_date: newTaskDueDate.value || null,
  };

  try {
    await createTask(context.projectId, taskData);
    if (!isCurrentProjectContext(context)) return;

    await loadTasks();
    if (!isCurrentProjectContext(context)) return;

    showCreateTaskForm.value = false;

    createTaskSuccess.value = "Task created successfully.";
  } catch (error) {
    console.error("Failed to create task:", error);
    if (isCurrentProjectContext(context)) {
      createTaskError.value =
        "Unable to create this task. Please check your information and try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isCreatingTask.value = false;
    }
  }
}

async function handleUpdateTask() {
  if (!editingTaskId.value) return;

  if (!editTaskTitle.value.trim()) {
    updateTaskError.value = "Task title is required.";
    return;
  }

  const context = captureProjectContext();
  const taskId = editingTaskId.value;
  isUpdatingTask.value = true;
  updateTaskError.value = "";

  const taskData: UpdateTaskData = {
    title: editTaskTitle.value.trim(),
    description: editTaskDescription.value.trim() || null,
    assignee_id: editTaskAssigneeId.value || null,
    status: editTaskStatus.value,
    priority: editTaskPriority.value,
    due_date: editTaskDueDate.value || null,
  };

  try {
    await updateTask(context.projectId, taskId, taskData);
    if (!isCurrentProjectContext(context)) return;

    await loadTasks();
    if (!isCurrentProjectContext(context)) return;

    editingTaskId.value = null;
    updateTaskSuccess.value = "Task updated successfully.";
  } catch (error) {
    console.error("Failed to update task:", error);
    if (isCurrentProjectContext(context)) {
      updateTaskError.value =
        "Unable to update this task. Please check your changes and try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isUpdatingTask.value = false;
    }
  }
}

async function handleDeleteTask(taskId: string) {
  const confirmed = window.confirm(
    "Are you sure you want to delete this task?",
  );

  if (!confirmed) return;

  const context = captureProjectContext();
  deleteTaskError.value = "";
  deleteTaskSuccess.value = "";

  try {
    await taskDeletions.run(
      taskId,
      async () => {
        await deleteTask(context.projectId, taskId);
        if (!isCurrentProjectContext(context)) return;

        await loadTasks();
        if (!isCurrentProjectContext(context)) return;

        deleteTaskSuccess.value = "Task deleted successfully.";
      },
      () => isCurrentProjectContext(context),
    );
  } catch (error) {
    console.error("Failed to delete task:", error);
    if (isCurrentProjectContext(context)) {
      deleteTaskError.value = "Unable to delete this task. Please try again.";
    }
  }
}

async function handleCreateComment() {
  if (!selectedTaskId.value) return;

  const content = newCommentContent.value.trim();

  if (!content) {
    createCommentError.value = "Comment cannot be empty.";
    return;
  }

  if (content.length > 5000) {
    createCommentError.value = "Comment cannot exceed 5000 characters.";
    return;
  }

  const context = captureProjectContext();
  const taskId = selectedTaskId.value;
  isCreatingComment.value = true;
  createCommentError.value = "";
  createCommentSuccess.value = "";

  try {
    await createComment(context.projectId, taskId, content);
    if (!isCurrentProjectContext(context) || selectedTaskId.value !== taskId) {
      return;
    }

    await loadComments(taskId);
    if (!isCurrentProjectContext(context) || selectedTaskId.value !== taskId) {
      return;
    }

    newCommentContent.value = "";
    createCommentSuccess.value = "Comment added successfully.";
  } catch (error) {
    console.error("Failed to create comment:", error);
    if (isCurrentProjectContext(context) && selectedTaskId.value === taskId) {
      createCommentError.value = "Unable to add comment. Please try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isCreatingComment.value = false;
    }
  }
}

async function handleUpdateComment() {
  if (!selectedTaskId.value || !editingCommentId.value) return;

  const content = editCommentContent.value.trim();

  if (!content) {
    updateCommentError.value = "Comment cannot be empty.";
    return;
  }

  if (content.length > 5000) {
    updateCommentError.value = "Comment cannot exceed 5000 characters.";
    return;
  }

  const context = captureProjectContext();
  const taskId = selectedTaskId.value;
  const commentId = editingCommentId.value;
  isUpdatingComment.value = true;
  updateCommentError.value = "";
  updateCommentSuccess.value = "";

  try {
    await updateComment(context.projectId, taskId, commentId, content);
    if (!isCurrentProjectContext(context) || selectedTaskId.value !== taskId) {
      return;
    }

    await loadComments(taskId);
    if (!isCurrentProjectContext(context) || selectedTaskId.value !== taskId) {
      return;
    }

    editingCommentId.value = null;
    editCommentContent.value = "";
    updateCommentSuccess.value = "Comment updated successfully.";
  } catch (error) {
    console.error("Failed to update comment:", error);
    if (isCurrentProjectContext(context) && selectedTaskId.value === taskId) {
      updateCommentError.value = "Unable to update comment. Please try again.";
    }
  } finally {
    if (isCurrentProjectContext(context)) {
      isUpdatingComment.value = false;
    }
  }
}

async function handleDeleteComment(commentId: string) {
  if (!selectedTaskId.value) return;

  const confirmed = window.confirm(
    "Are you sure you want to delete this comment?",
  );

  if (!confirmed) return;

  const context = captureProjectContext();
  const taskId = selectedTaskId.value;
  deleteCommentError.value = "";
  deleteCommentSuccess.value = "";

  try {
    await commentDeletions.run(
      commentId,
      async () => {
        await deleteComment(context.projectId, taskId, commentId);
        if (
          !isCurrentProjectContext(context) ||
          selectedTaskId.value !== taskId
        ) {
          return;
        }

        await loadComments(taskId);
        if (
          !isCurrentProjectContext(context) ||
          selectedTaskId.value !== taskId
        ) {
          return;
        }

        deleteCommentSuccess.value = "Comment deleted successfully.";
      },
      () => isCurrentProjectContext(context),
    );
  } catch (error) {
    console.error("Failed to delete comment:", error);
    if (isCurrentProjectContext(context) && selectedTaskId.value === taskId) {
      deleteCommentError.value = "Unable to delete comment. Please try again.";
    }
  }
}
</script>

<template>
  <main class="p-8">
    <div v-if="isLoading" class="py-16 text-center text-sm text-muted">
      Loading project...
    </div>

    <div
      v-else-if="errorMessage"
      class="rounded-xl border border-border p-8 text-center"
    >
      <p class="text-sm text-muted">{{ errorMessage }}</p>

      <RouterLink
        to="/projects"
        class="mt-4 inline-flex rounded-lg border border-border px-4 py-2 text-sm font-medium text-foreground transition-colors hover:bg-background"
      >
        Back to Projects
      </RouterLink>

      <button
        class="ml-3 mt-4 rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground"
        @click="loadProject"
      >
        Try again
      </button>
    </div>

    <div v-else-if="project">
      <RouterLink
        to="/projects"
        class="mb-6 inline-flex items-center text-sm text-muted transition-colors hover:text-foreground"
      >
        ← Back to projects
      </RouterLink>

      <ProjectHeader
        :project="project"
        :is-project-owner="isProjectOwner"
        :is-editing="isEditing"
        :is-saving-project="isSavingProject"
        :edit-project-error="editProjectError"
        :edit-project-success="editProjectSuccess"
        v-model:edit-name="editName"
        v-model:edit-description="editDescription"
        v-model:edit-status="editStatus"
        v-model:edit-due-date="editDueDate"
        @open-edit-form="openEditForm"
        @delete-project="openProjectDeletionDialog"
        @submit-update="handleUpdateProject"
        @cancel-edit="isEditing = false"
      />

      <ProjectDeleteConfirmationDialog
        v-if="isProjectOwner"
        :open="projectDeletion.isDialogOpen.value"
        :project-name="project.name"
        :is-deleting="projectDeletion.isDeleting.value"
        :error="projectDeletion.error.value || null"
        @cancel="projectDeletion.closeDialog"
        @confirm="confirmProjectDeletion"
      />

      <ProjectMembers
        :members="members"
        :is-loading-members="isLoadingMembers"
        :members-error="membersError"
        :is-project-owner="isProjectOwner"
        :show-add-member="showAddMember"
        :is-loading-users="isLoadingUsers"
        :users-error="usersError"
        :available-users="availableUsers"
        :selected-user-id="selectedUserId"
        :is-adding-member="isAddingMember"
        :add-member-error="addMemberError"
        :add-member-success="addMemberSuccess"
        :removing-user-id="removingUserId"
        :remove-member-error="removeMemberError"
        :transferring-user-id="transferringUserId"
        :transfer-ownership-error="transferOwnershipError"
        :transfer-ownership-success="transferOwnershipSuccess"
        @add-member="openAddMemberForm"
        @remove-member="handleRemoveMember"
        @transfer-ownership="handleTransferOwnership"
        @load-members="loadMembers"
        @load-users="loadUsers"
        @submit-add-member="handleAddMember"
        @cancel-add-member="showAddMember = false"
        @update-selected-user-id="selectedUserId = $event"
      />

      <ProjectTasks
        :tasks="tasks"
        :members="members"
        :is-loading-tasks="isLoadingTasks"
        :tasks-error="tasksError"
        :show-create-task-form="showCreateTaskForm"
        :is-creating-task="isCreatingTask"
        :create-task-error="createTaskError"
        :create-task-success="createTaskSuccess"
        v-model:new-task-title="newTaskTitle"
        v-model:new-task-description="newTaskDescription"
        v-model:new-task-assignee-id="newTaskAssigneeId"
        v-model:new-task-status="newTaskStatus"
        v-model:new-task-priority="newTaskPriority"
        v-model:new-task-due-date="newTaskDueDate"
        :editing-task-id="editingTaskId"
        :is-updating-task="isUpdatingTask"
        :update-task-error="updateTaskError"
        :update-task-success="updateTaskSuccess"
        :deleting-task-ids="deletingTaskIds"
        :delete-task-error="deleteTaskError"
        :delete-task-success="deleteTaskSuccess"
        v-model:edit-task-title="editTaskTitle"
        v-model:edit-task-description="editTaskDescription"
        v-model:edit-task-assignee-id="editTaskAssigneeId"
        v-model:edit-task-status="editTaskStatus"
        v-model:edit-task-priority="editTaskPriority"
        v-model:edit-task-due-date="editTaskDueDate"
        @open-create-task-form="openCreateTaskForm"
        @submit-create-task="handleCreateTask"
        @cancel-create-task="showCreateTaskForm = false"
        @open-edit-task-form="openEditTaskForm"
        @submit-update-task="handleUpdateTask"
        @cancel-edit-task="editingTaskId = null"
        @delete-task="handleDeleteTask"
        @view-task-comments="loadComments"
        @load-tasks="loadTasks"
      />

      <TaskComments
        v-if="selectedTaskId"
        :comments="comments"
        :members="members"
        :is-loading-comments="isLoadingComments"
        :comments-error="commentsError"
        @retry-load-comments="retrySelectedTaskComments"
        :new-comment-content="newCommentContent"
        :is-creating-comment="isCreatingComment"
        :create-comment-error="createCommentError"
        :create-comment-success="createCommentSuccess"
        @submit-comment="handleCreateComment"
        @update:new-comment-content="newCommentContent = $event"
        :current-user-id="currentUser?.id ?? ''"
        @edit-comment="openEditCommentForm"
        :editing-comment-id="editingCommentId"
        :edit-comment-content="editCommentContent"
        :is-updating-comment="isUpdatingComment"
        :update-comment-error="updateCommentError"
        :update-comment-success="updateCommentSuccess"
        @submit-update-comment="handleUpdateComment"
        @cancel-edit-comment="editingCommentId = null"
        @update:edit-comment-content="editCommentContent = $event"
        :deleting-comment-ids="deletingCommentIds"
        :delete-comment-error="deleteCommentError"
        :delete-comment-success="deleteCommentSuccess"
        @delete-comment="handleDeleteComment"
      />
    </div>
  </main>
</template>
