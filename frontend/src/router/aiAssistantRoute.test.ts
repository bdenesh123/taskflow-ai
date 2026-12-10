import { defineComponent } from "vue";
import {
  createMemoryHistory,
  createRouter,
  type LocationQuery,
} from "vue-router";
import { describe, expect, it } from "vitest";
import {
  createAiAssistantQuery,
  readAiAssistantRoute,
  replaceAiAssistantRoute,
} from "./aiAssistantRoute.js";

function createTestRouter() {
  return createRouter({
    history: createMemoryHistory(),
    routes: [
      {
        path: "/ai",
        name: "ai-assistant",
        component: defineComponent({ render: () => null }),
      },
    ],
  });
}

describe("AI assistant route synchronization", () => {
  it("preserves PostgreSQL IDs as strings in conversation URLs", async () => {
    const router = createTestRouter();
    await router.push("/ai");

    await replaceAiAssistantRoute(router, {
      conversationId: "9007199254740993",
      projectId: null,
    });

    expect(router.currentRoute.value.fullPath).toBe(
      "/ai?conversationId=9007199254740993",
    );
    expect(
      readAiAssistantRoute(router.currentRoute.value.query).conversationId,
    ).toBe("9007199254740993");
  });

  it("uses projectId for a new project chat and removes conversationId", async () => {
    const router = createTestRouter();
    await router.push("/ai?conversationId=456");

    await replaceAiAssistantRoute(router, {
      conversationId: null,
      projectId: "123",
    });

    expect(router.currentRoute.value.fullPath).toBe("/ai?projectId=123");
    expect(
      createAiAssistantQuery({
        conversationId: null,
        projectId: null,
      }),
    ).toEqual({});
  });

  it("ignores malformed project query values without coercing IDs", () => {
    const query: LocationQuery = {
      conversationId: "456",
      projectId: ["123", "124"],
    };

    expect(readAiAssistantRoute(query)).toEqual({
      conversationId: "456",
      projectId: null,
    });
  });
});
