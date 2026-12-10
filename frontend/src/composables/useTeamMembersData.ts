import { computed, onScopeDispose, ref } from "vue";
import {
  getProjectMembers,
  getProjects,
  type Project,
  type ProjectMember,
} from "../../api/projects.js";

export interface TeamMemberSummary {
  user_id: string;
  name: string;
  email: string;
  projects: {
    id: string;
    name: string;
    role: string;
    joined_at: string;
  }[];
}

export function useTeamMembersData() {
  const projects = ref<Project[]>([]);
  const membersByProject = ref<Record<string, ProjectMember[]>>({});
  const isLoadingProjects = ref(true);
  const isLoadingMembers = ref(false);
  const projectsError = ref("");
  const failedMemberProjects = ref<Project[]>([]);
  const retryingMemberProjects = ref(false);
  const isLoading = computed(
    () => isLoadingProjects.value || isLoadingMembers.value,
  );
  const hasMemberLoadErrors = computed(
    () => failedMemberProjects.value.length > 0,
  );
  const isAllMemberRequestsFailed = computed(
    () =>
      projects.value.length > 0 &&
      failedMemberProjects.value.length === projects.value.length,
  );

  let loadGeneration = 0;
  let projectsRequestInFlight = false;
  let memberRetryInFlight = false;

  async function loadMemberRequests(
    targetProjects: Project[],
    generation: number,
  ): Promise<void> {
    const results = await Promise.allSettled(
      targetProjects.map((project) => getProjectMembers(project.id)),
    );
    if (generation !== loadGeneration) return;

    const nextMembersByProject = { ...membersByProject.value };
    const failures = new Map(
      failedMemberProjects.value.map((project) => [project.id, project]),
    );

    results.forEach((result, index) => {
      const project = targetProjects[index];
      if (result.status === "fulfilled") {
        nextMembersByProject[project.id] = result.value;
        failures.delete(project.id);
      } else {
        console.error(
          `Failed to load members for project ${project.id}:`,
          result.reason,
        );
        failures.set(project.id, project);
      }
    });

    membersByProject.value = nextMembersByProject;
    failedMemberProjects.value = projects.value.filter((project) =>
      failures.has(project.id),
    );
  }

  async function loadTeamMembers(): Promise<void> {
    if (projectsRequestInFlight || memberRetryInFlight) return;
    projectsRequestInFlight = true;
    const generation = ++loadGeneration;
    isLoadingProjects.value = true;
    isLoadingMembers.value = false;
    projectsError.value = "";
    projects.value = [];
    membersByProject.value = {};
    failedMemberProjects.value = [];

    try {
      try {
        projects.value = await getProjects();
      } catch (error) {
        if (generation === loadGeneration) {
          console.error("Failed to load projects for Team Members:", error);
          projectsError.value = "Unable to load your projects.";
        }
        return;
      }

      if (generation !== loadGeneration || projects.value.length === 0) return;

      isLoadingMembers.value = true;
      await loadMemberRequests(projects.value, generation);
    } finally {
      projectsRequestInFlight = false;
      if (generation === loadGeneration) {
        isLoadingProjects.value = false;
        isLoadingMembers.value = false;
      }
    }
  }

  async function retryFailedMemberProjects(): Promise<void> {
    if (
      memberRetryInFlight ||
      failedMemberProjects.value.length === 0 ||
      isLoadingProjects.value ||
      isLoadingMembers.value
    ) {
      return;
    }

    memberRetryInFlight = true;
    retryingMemberProjects.value = true;
    const generation = loadGeneration;
    const targets = [...failedMemberProjects.value];

    try {
      await loadMemberRequests(targets, generation);
    } finally {
      memberRetryInFlight = false;
      if (generation === loadGeneration) {
        retryingMemberProjects.value = false;
      }
    }
  }

  const teamMembers = computed<TeamMemberSummary[]>(() => {
    const membersMap = new Map<string, TeamMemberSummary>();

    projects.value.forEach((project) => {
      (membersByProject.value[project.id] ?? []).forEach((member) => {
        if (!membersMap.has(member.user_id)) {
          membersMap.set(member.user_id, {
            user_id: member.user_id,
            name: member.name,
            email: member.email,
            projects: [],
          });
        }

        const summary = membersMap.get(member.user_id)!;
        if (
          !summary.projects.some(
            (memberProject) => memberProject.id === project.id,
          )
        ) {
          summary.projects.push({
            id: project.id,
            name: project.name,
            role: member.role,
            joined_at: member.joined_at,
          });
        }
      });
    });

    return Array.from(membersMap.values());
  });

  onScopeDispose(() => {
    loadGeneration += 1;
  });

  return {
    projects,
    teamMembers,
    isLoadingProjects,
    isLoadingMembers,
    projectsError,
    failedMemberProjects,
    retryingMemberProjects,
    isLoading,
    hasMemberLoadErrors,
    isAllMemberRequestsFailed,
    loadTeamMembers,
    retryFailedMemberProjects,
  };
}
