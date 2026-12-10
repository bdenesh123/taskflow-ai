import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { describe, expect, it } from "vitest";
import AiConversationDeleteDialog from "./AiConversationDeleteDialog.vue";

describe("AiConversationDeleteDialog", () => {
  it("explains permanent deletion and exposes accessible dialog actions", async () => {
    const context: { teleports?: Record<string, string> } = {};
    await renderToString(
      createSSRApp(AiConversationDeleteDialog, {
        open: true,
        conversationTitle: "Planning",
        isDeleting: false,
        error: null,
      }),
      context,
    );

    const dialog = context.teleports?.body ?? "";
    expect(dialog).toContain('role="dialog"');
    expect(dialog).toContain('aria-modal="true"');
    expect(dialog).toContain("Planning");
    expect(dialog).toContain("permanently deleted");
    expect(dialog).toContain("Cancel");
    expect(dialog).toContain("Delete");
  });

  it("disables dismissal and confirmation while deletion is in progress", async () => {
    const context: { teleports?: Record<string, string> } = {};
    await renderToString(
      createSSRApp(AiConversationDeleteDialog, {
        open: true,
        conversationTitle: "Planning",
        isDeleting: true,
        error: null,
      }),
      context,
    );

    const dialog = context.teleports?.body ?? "";
    expect(dialog).toContain("Deleting");
    expect(dialog).toMatch(
      /<button[^>]*\sdisabled(?:=""|(?=[\s/>]))[^>]*>\s*Cancel\s*<\/button>/,
    );
    expect(dialog).toMatch(
      /<button[^>]*\sdisabled(?:=""|(?=[\s/>]))[^>]*>\s*Deleting\.\.\.\s*<\/button>/,
    );
  });
});
