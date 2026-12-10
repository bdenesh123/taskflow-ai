import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import PersonalTaskCompletionToggle from "./PersonalTaskCompletionToggle.vue";

async function renderToggle(props: {
  taskTitle: string;
  isCompleted: boolean;
  isPending: boolean;
  error: string | null;
}): Promise<string> {
  return renderToString(createSSRApp(PersonalTaskCompletionToggle, props));
}

describe("PersonalTaskCompletionToggle", () => {
  it("disables only the pending task checkbox and keeps its label descriptive", async () => {
    const html = await renderToggle({
      taskTitle: "Task A",
      isCompleted: false,
      isPending: true,
      error: null,
    });

    expect(html).toContain('aria-label="Mark Task A as completed"');
    expect(html).toMatch(/<input[^>]*\sdisabled(?:=""|(?=[\s/>]))/);
  });

  it("announces task-specific failures accessibly", async () => {
    const html = await renderToggle({
      taskTitle: "Task A",
      isCompleted: true,
      isPending: false,
      error: "Failed to update completion status. Please try again.",
    });

    expect(html).toContain('aria-label="Mark Task A as incomplete"');
    expect(html).toContain('role="alert"');
    expect(html).toContain(
      "Failed to update completion status. Please try again.",
    );
    expect(html).not.toMatch(/<input[^>]*\sdisabled(?:=""|(?=[\s/>]))/);
  });
});
