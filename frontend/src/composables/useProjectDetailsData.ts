import { onScopeDispose, ref, watch, type Ref } from "vue";
import {
  getProjectById,
  getProjectMembers,
  type Project,
  type ProjectMember,
} from "../../api/projects.js";
import { getTasks, type Task } from "../../api/tasks.js";
import { getComments, type Comment } from "../../api/comments.js";

export interface ProjectRequestContext {
  projectId: string;
  generation: number;
}

export function useProjectDetailsData(
  projectId: Readonly<Ref<string>>,
  onProjectChange: () => void,
) {
  const project = ref<Project | null>(null);
  const isLoading = ref(true);
  const errorMessage = ref("");
  const members = ref<ProjectMember[]>([]);
  const isLoadingMembers = ref(true);
  const membersError = ref("");
  const tasks = ref<Task[]>([]);
  const isLoadingTasks = ref(true);
  const tasksError = ref("");
  const selectedTaskId = ref<string | null>(null);
  const comments = ref<Comment[]>([]);
  const isLoadingComments = ref(false);
  const commentsError = ref("");

  let projectGeneration = 0;
  let projectRequestId = 0;
  let membersRequestId = 0;
  let tasksRequestId = 0;
  let commentsRequestId = 0;

  function isCurrentProjectRequest(id: string, generation: number): boolean {
    return projectId.value === id && projectGeneration === generation;
  }

  function captureProjectContext(): ProjectRequestContext {
    return { projectId: projectId.value, generation: projectGeneration };
  }

  function isCurrentProjectContext(context: ProjectRequestContext): boolean {
    return isCurrentProjectRequest(context.projectId, context.generation);
  }

  async function fetchProject(id: string, generation: number): Promise<void> {
    const requestId = ++projectRequestId;
    isLoading.value = true;
    errorMessage.value = "";

    try {
      const loadedProject = await getProjectById(id);
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === projectRequestId
      ) {
        project.value = loadedProject;
      }
    } catch (error) {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === projectRequestId
      ) {
        console.error("Failed to load project:", error);
        errorMessage.value =
          "Unable to load this project. It may not exist or you may not have access.";
      }
    } finally {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === projectRequestId
      ) {
        isLoading.value = false;
      }
    }
  }

  async function fetchMembers(id: string, generation: number): Promise<void> {
    const requestId = ++membersRequestId;
    isLoadingMembers.value = true;
    membersError.value = "";

    try {
      const loadedMembers = await getProjectMembers(id);
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === membersRequestId
      ) {
        members.value = loadedMembers;
      }
    } catch (error) {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === membersRequestId
      ) {
        console.error("Failed to load project members:", error);
        membersError.value = "Unable to load project members.";
      }
    } finally {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === membersRequestId
      ) {
        isLoadingMembers.value = false;
      }
    }
  }

  async function fetchTasks(id: string, generation: number): Promise<void> {
    const requestId = ++tasksRequestId;
    isLoadingTasks.value = true;
    tasksError.value = "";

    try {
      const loadedTasks = await getTasks(id);
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === tasksRequestId
      ) {
        tasks.value = loadedTasks;
      }
    } catch (error) {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === tasksRequestId
      ) {
        console.error("Failed to load project tasks:", error);
        tasksError.value = "Unable to load project tasks.";
      }
    } finally {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === tasksRequestId
      ) {
        isLoadingTasks.value = false;
      }
    }
  }

  function loadProject(): Promise<void> {
    return fetchProject(projectId.value, projectGeneration);
  }

  function loadMembers(): Promise<void> {
    return fetchMembers(projectId.value, projectGeneration);
  }

  function loadTasks(): Promise<void> {
    return fetchTasks(projectId.value, projectGeneration);
  }

  async function loadComments(taskId: string): Promise<void> {
    const id = projectId.value;
    const generation = projectGeneration;
    const requestId = ++commentsRequestId;
    selectedTaskId.value = taskId;
    comments.value = [];
    isLoadingComments.value = true;
    commentsError.value = "";

    try {
      const loadedComments = await getComments(id, taskId);
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === commentsRequestId &&
        selectedTaskId.value === taskId
      ) {
        comments.value = loadedComments;
      }
    } catch (error) {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === commentsRequestId &&
        selectedTaskId.value === taskId
      ) {
        console.error("Failed to load task comments:", error);
        commentsError.value = "Unable to load comments.";
      }
    } finally {
      if (
        isCurrentProjectRequest(id, generation) &&
        requestId === commentsRequestId &&
        selectedTaskId.value === taskId
      ) {
        isLoadingComments.value = false;
      }
    }
  }

  function retrySelectedTaskComments(): Promise<void> {
    const taskId = selectedTaskId.value;
    if (!taskId || isLoadingComments.value) return Promise.resolve();

    return loadComments(taskId);
  }

  watch(
    projectId,
    (id) => {
      const generation = ++projectGeneration;
      commentsRequestId += 1;
      onProjectChange();

      project.value = null;
      isLoading.value = true;
      errorMessage.value = "";
      members.value = [];
      isLoadingMembers.value = true;
      membersError.value = "";
      tasks.value = [];
      isLoadingTasks.value = true;
      tasksError.value = "";
      selectedTaskId.value = null;
      comments.value = [];
      isLoadingComments.value = false;
      commentsError.value = "";

      void fetchProject(id, generation);
      void fetchMembers(id, generation);
      void fetchTasks(id, generation);
    },
    { immediate: true, flush: "sync" },
  );

  onScopeDispose(() => {
    projectGeneration += 1;
    commentsRequestId += 1;
  });

  return {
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
  };
}
