import { computed, ref, watch, type Ref } from "vue";
import { deleteProject } from "../../api/projects.js";

export function useProjectDeletion(
  projectId: Readonly<Ref<string>>,
  navigate: (path: string) => Promise<unknown>,
) {
  const isDialogOpen = ref(false);
  const pendingProjectIds = ref(new Set<string>());
  const isDeleting = computed(() => pendingProjectIds.value.has(projectId.value));
  const error = ref("");
  let contextGeneration = 0;

  watch(
    projectId,
    () => {
      contextGeneration += 1;
      isDialogOpen.value = false;
      error.value = "";
    },
    { flush: "sync" },
  );

  function openDialog() {
    if (isDeleting.value) return;

    error.value = "";
    isDialogOpen.value = true;
  }

  function closeDialog() {
    if (isDeleting.value) return;

    isDialogOpen.value = false;
    error.value = "";
  }

  async function confirmDeletion() {
    if (!isDialogOpen.value || isDeleting.value) return;

    const requestProjectId = projectId.value;
    const requestGeneration = contextGeneration;
    const isCurrentContext = () =>
      projectId.value === requestProjectId &&
      contextGeneration === requestGeneration;

    pendingProjectIds.value = new Set(pendingProjectIds.value).add(
      requestProjectId,
    );
    error.value = "";

    try {
      await deleteProject(requestProjectId);
    } catch (requestError) {
      console.error("Failed to delete project:", requestError);
      if (isCurrentContext()) {
        error.value = "Unable to delete this project. Please try again.";
      }
      return;
    } finally {
      const pendingProjectIdsAfterRequest = new Set(pendingProjectIds.value);
      pendingProjectIdsAfterRequest.delete(requestProjectId);
      pendingProjectIds.value = pendingProjectIdsAfterRequest;
    }

    if (!isCurrentContext()) return;

    isDialogOpen.value = false;
    await navigate("/projects");
  }

  return {
    isDialogOpen,
    isDeleting,
    error,
    openDialog,
    closeDialog,
    confirmDeletion,
  };
}
