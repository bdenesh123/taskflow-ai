import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import type { AiConversation } from "../../../api/ai.js";
import AiConversationHistory from "./AiConversationHistory.vue";

const conversations: AiConversation[] = [
  {
    id: "9007199254740993",
    title: "Planning",
    project_id: null,
    updated_at: "2026-12-08T10:00:00.000Z",
  },
  {
    id: "9007199254740994",
    title: null,
    project_id: "123",
    updated_at: "2026-12-08T09:00:00.000Z",
  },
];

type HistoryProps = {
  conversations: AiConversation[];
  activeConversationId: string | null;
  isLoading: boolean;
  isChatBusy: boolean;
  canRetry: boolean;
  deletingConversationId: string | null;
  error: string | null;
};

const baseProps: HistoryProps = {
  conversations,
  activeConversationId: "9007199254740993",
  isLoading: false,
  isChatBusy: false,
  canRetry: false,
  deletingConversationId: null,
  error: null,
};

async function renderHistory(
  props: Partial<HistoryProps> = {},
): Promise<string> {
  return renderToString(
    createSSRApp(AiConversationHistory, { ...baseProps, ...props }),
  );
}

describe("AiConversationHistory", () => {
  it("renders a new chat action, selected conversation, and title fallback", async () => {
    const html = await renderHistory();

    expect(html).toContain("New Chat");
    expect(html).toContain("Planning");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("New conversation");
    expect(html).toContain('aria-label="Delete Planning"');
  });

  it("renders a loading state instead of the empty state", async () => {
    const html = await renderHistory({
      conversations: [],
      isLoading: true,
    });

    expect(html).toContain("Loading conversations");
    expect(html).not.toContain("No previous conversations");
  });

  it("renders an empty state when history has no conversations", async () => {
    const html = await renderHistory({ conversations: [] });

    expect(html).toContain("No previous conversations.");
  });

  it("renders history errors with a reload action", async () => {
    const html = await renderHistory({ error: "History unavailable." });

    expect(html).toContain('role="alert"');
    expect(html).toContain("History unavailable.");
    expect(html).toContain("Reload history");
  });
});
