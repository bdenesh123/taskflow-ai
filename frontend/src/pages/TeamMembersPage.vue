<script setup lang="ts">
import { onMounted, ref, computed } from "vue";

import { useTeamMembersData } from "../composables/useTeamMembersData";

const {
  projects,
  teamMembers,
  isLoadingProjects,
  isLoading,
  projectsError,
  failedMemberProjects,
  retryingMemberProjects,
  hasMemberLoadErrors,
  isAllMemberRequestsFailed,
  loadTeamMembers,
  retryFailedMemberProjects,
} = useTeamMembersData();

// Summary statistics
const totalMembers = computed(() => teamMembers.value.length);
const searchQuery = ref("");
const selectedProject = ref("all");

const filteredMembers = computed(() => {
  const query = searchQuery.value.trim().toLowerCase();

  return teamMembers.value.filter((member) => {
    // Search by name or email
    const matchesSearch =
      !query ||
      member.name.toLowerCase().includes(query) ||
      member.email.toLowerCase().includes(query);

    // Filter by project
    const matchesProject =
      selectedProject.value === "all" ||
      member.projects.some((project) => project.id === selectedProject.value);

    return matchesSearch && matchesProject;
  });
});

onMounted(loadTeamMembers);
</script>

<template>
  <div
    class="mx-auto w-full max-w-7xl px-4 py-6 sm:px-6 lg:px-8 lg:py-8"
  >
    <!-- Team Summary -->
    <section class="grid grid-cols-1 gap-4 sm:grid-cols-3">
      <article class="rounded-2xl border border-border bg-surface p-5">
        <p class="text-sm text-muted">Total team members</p>

        <p class="mt-4 text-3xl font-semibold">
          {{
            isLoading || projectsError || isAllMemberRequestsFailed
              ? "—"
              : totalMembers
          }}
        </p>

        <p class="mt-2 text-xs text-muted">
          {{
            projectsError || isAllMemberRequestsFailed
              ? "Unavailable"
              : hasMemberLoadErrors
                ? "Partial count from loaded projects"
                : "Unique members across your projects"
          }}
        </p>
      </article>
    </section>
    <!-- Team Members Directory -->
    <section class="mt-8">
      <div
        class="mb-4 flex flex-col justify-between gap-4 sm:flex-row sm:items-center"
      >
        <div>
          <h2 class="text-lg font-semibold">All Members</h2>
          <p class="mt-1 text-sm text-muted">
            People you're collaborating with across your projects.
          </p>
        </div>

        <div class="flex w-full flex-col gap-3 sm:w-auto sm:flex-row">
          <!-- Search -->
          <div class="relative w-full sm:max-w-xs">
            <input
              v-model="searchQuery"
              type="text"
              placeholder="Search by name or email..."
              class="w-full rounded-xl border border-border bg-background px-4 py-2.5 pr-16 text-sm text-foreground outline-none transition-colors placeholder:text-muted focus:ring-2 focus:ring-muted"
            />

            <button
              v-if="searchQuery"
              type="button"
              @click="searchQuery = ''"
              class="absolute right-3 top-1/2 -translate-y-1/2 cursor-pointer text-xs font-medium text-muted transition hover:text-foreground"
            >
              Clear
            </button>
          </div>

          <!-- Project filter -->
          <select
            v-model="selectedProject"
            class="w-full rounded-xl border border-border bg-background px-4 py-2.5 text-sm text-foreground outline-none focus:ring-2 focus:ring-muted sm:w-48"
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
      </div>

      <div
        v-if="hasMemberLoadErrors && !isLoading"
        role="alert"
        class="mb-4 rounded-2xl border border-amber-500/30 bg-amber-500/5 p-5 text-sm"
      >
        <p class="font-medium">
          {{
            isAllMemberRequestsFailed
              ? "Members could not be loaded for any project."
              : "Member data is incomplete. Some project members are unavailable."
          }}
        </p>
        <p class="mt-2 text-muted">Could not load:</p>
        <ul class="mt-1 list-inside list-disc text-muted">
          <li v-for="project in failedMemberProjects" :key="project.id">
            {{ project.name }}
          </li>
        </ul>
        <button
          type="button"
          class="mt-3 rounded-lg border border-border px-3 py-2 font-medium transition hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
          :disabled="retryingMemberProjects"
          @click="retryFailedMemberProjects"
        >
          {{
            retryingMemberProjects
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
        Loading team members...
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
          @click="loadTeamMembers"
        >
          {{ isLoadingProjects ? "Loading projects..." : "Retry loading projects" }}
        </button>
      </div>

      <div
        v-else-if="isAllMemberRequestsFailed"
        class="rounded-2xl border border-border bg-surface p-10 text-center text-sm text-red-500"
      >
        No member data is available until a project request succeeds.
      </div>

      <!-- Empty state -->
      <div
        v-else-if="teamMembers.length === 0"
        class="rounded-2xl border border-border bg-surface p-10 text-center"
      >
        <h3 class="font-semibold">
          {{
            hasMemberLoadErrors
              ? "No team members found in the projects that loaded"
              : "No team members found"
          }}
        </h3>
        <p class="mt-2 text-sm text-muted">
          {{
            hasMemberLoadErrors
              ? "Other project member data could not be loaded."
              : "Members from your projects will appear here."
          }}
        </p>
      </div>

      <div
        v-else-if="filteredMembers.length === 0"
        class="rounded-2xl border border-border bg-surface p-10 text-center"
      >
        <h3 class="font-semibold">No members found</h3>
        <p class="mt-2 text-sm text-muted">
          Try searching with a different name or email address.
        </p>
      </div>

      <!-- Member cards -->
      <div v-else class="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <article
          v-for="member in filteredMembers"
          :key="member.user_id"
          class="flex min-h-48 flex-col rounded-xl border border-border bg-surface p-5 transition-colors hover:border-muted"
        >
          <div class="flex items-center gap-3">
            <div
              class="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-surface-secondary text-sm font-semibold"
            >
              {{ member.name.charAt(0).toUpperCase() }}
            </div>

            <div class="min-w-0">
              <h3 class="truncate font-semibold">
                {{ member.name }}
              </h3>
              <p class="truncate text-sm text-muted">
                {{ member.email }}
              </p>
            </div>
          </div>

          <div class="mt-5 border-t border-border pt-4">
            <p class="text-xs text-muted">
              {{ member.projects.length }}
              {{ member.projects.length === 1 ? "project" : "projects" }}
            </p>

            <div class="mt-4 flex flex-wrap gap-2">
              <span
                v-for="project in member.projects"
                :key="project.id"
                class="rounded-lg border border-border bg-background px-3 py-1.5 text-xs text-foreground"
              >
                {{ project.name }}

                <span class="ml-1 text-muted">
                  · {{ project.role === "owner" ? "Owner" : "Member" }}
                </span>
              </span>
            </div>
          </div>
        </article>
      </div>
    </section>
  </div>
</template>
