import type { LocationQuery, LocationQueryRaw, Router } from "vue-router";

export interface AiAssistantRouteState {
  conversationId: string | null;
  projectId: string | null;
}

export function readAiAssistantRoute(
  query: LocationQuery,
): AiAssistantRouteState {
  const conversationId =
    typeof query.conversationId === "string" && query.conversationId.length > 0
      ? query.conversationId
      : null;
  const projectId =
    typeof query.projectId === "string" && /^\d+$/.test(query.projectId)
      ? query.projectId
      : null;

  return { conversationId, projectId };
}

export function createAiAssistantQuery({
  conversationId,
  projectId,
}: AiAssistantRouteState): LocationQueryRaw {
  if (conversationId !== null) {
    return { conversationId };
  }

  return projectId === null ? {} : { projectId };
}

export async function replaceAiAssistantRoute(
  router: Router,
  state: AiAssistantRouteState,
): Promise<void> {
  const location = {
    name: "ai-assistant",
    query: createAiAssistantQuery(state),
  };
  const resolvedLocation = router.resolve(location);

  if (router.currentRoute.value.fullPath !== resolvedLocation.fullPath) {
    await router.replace(location);
  }
}
