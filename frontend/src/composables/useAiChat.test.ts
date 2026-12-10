import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRenderer, defineComponent, nextTick, watch } from "vue";
import { createMemoryHistory, createRouter } from "vue-router";
import type {
  AiChatErrorResponse,
  AiChatResponse,
  AiConversation,
  AiConversationDetail,
} from "../../api/ai.js";
import {
  deleteAiConversation,
  getAiConversation,
  getAiConversations,
  retryAiChat,
  sendAiChat,
} from "../../api/ai.js";
import { useAiChat } from "./useAiChat.js";
import { readAiAssistantRoute } from "../router/aiAssistantRoute.js";

vi.mock("../../api/ai.js", () => ({
  deleteAiConversation: vi.fn(),
  getAiConversation: vi.fn(),
  getAiConversations: vi.fn(),
  retryAiChat: vi.fn(),
  sendAiChat: vi.fn(),
}));

const mockedSendAiChat = vi.mocked(sendAiChat);
const mockedGetAiConversations = vi.mocked(getAiConversations);
const mockedGetAiConversation = vi.mocked(getAiConversation);
const mockedDeleteAiConversation = vi.mocked(deleteAiConversation);
const mockedRetryAiChat = vi.mocked(retryAiChat);
const response: AiChatResponse = {
  conversation_id: "conversation-1",
  response: "Hello!",
};
const firstConversation: AiConversation = {
  id: "9007199254740993",
  title: "First conversation",
  project_id: null,
  updated_at: "2026-12-08T10:00:00.000Z",
};
const firstConversationDetail: AiConversationDetail = {
  ...firstConversation,
  created_at: "2026-12-08T09:00:00.000Z",
  messages: [
    {
      id: "9007199254740994",
      role: "user",
      content: "Earlier question",
      created_at: "2026-12-08T09:01:00.000Z",
    },
    {
      id: "9007199254740995",
      role: "assistant",
      content: "Earlier answer",
      created_at: "2026-12-08T09:02:00.000Z",
    },
  ],
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

interface RouterHostNode {
  parent: RouterHostNode | null;
  children: RouterHostNode[];
}

const routerRenderer = createRenderer<RouterHostNode, RouterHostNode>({
  patchProp() {},
  insert(child, parent) {
    child.parent = parent;
    parent.children.push(child);
  },
  remove(child) {
    if (!child.parent) return;
    const index = child.parent.children.indexOf(child);
    if (index >= 0) child.parent.children.splice(index, 1);
    child.parent = null;
  },
  createElement: () => ({ parent: null, children: [] }),
  createText: () => ({ parent: null, children: [] }),
  createComment: () => ({ parent: null, children: [] }),
  setText() {},
  setElementText() {},
  parentNode: (node) => node.parent,
  nextSibling: () => null,
});

function createAxiosFailure(
  status?: number,
  message = "Request failed",
  responseData: unknown = { message },
): Error & {
  isAxiosError: true;
  response?: { status: number; data: unknown };
} {
  const error = new Error(message) as Error & {
    isAxiosError: true;
    response?: { status: number; data: unknown };
  };
  error.isAxiosError = true;
  if (status !== undefined) {
    error.response = { status, data: responseData };
  }
  return error;
}

describe("useAiChat", () => {
  let uuidCounter: number;

  beforeEach(() => {
    uuidCounter = 0;
    vi.spyOn(globalThis.crypto, "randomUUID").mockImplementation(
      () =>
        `00000000-0000-4000-8000-${String(++uuidCounter).padStart(12, "0")}`,
    );
    mockedSendAiChat.mockReset();
    mockedRetryAiChat.mockReset();
    mockedGetAiConversations.mockReset().mockResolvedValue([]);
    mockedGetAiConversation.mockReset();
    mockedDeleteAiConversation.mockReset().mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("submits a message and appends the assistant response", async () => {
    mockedSendAiChat.mockResolvedValue(response);
    mockedGetAiConversations.mockResolvedValue([firstConversation]);
    const chat = useAiChat();

    await chat.sendMessage("  Hi there  ");

    expect(mockedSendAiChat).toHaveBeenCalledWith(
      { message: "Hi there" },
      "00000000-0000-4000-8000-000000000001",
    );
    expect(
      chat.messages.value.map(({ role, content }) => [role, content]),
    ).toEqual([
      ["user", "Hi there"],
      ["assistant", "Hello!"],
    ]);
    expect(chat.conversationId.value).toBe("conversation-1");
    expect(chat.conversations.value).toEqual([firstConversation]);
    expect(chat.error.value).toBeNull();
  });

  it("rejects an empty message without making a request", async () => {
    const chat = useAiChat();

    await chat.sendMessage("   ");

    expect(mockedSendAiChat).not.toHaveBeenCalled();
    expect(chat.messages.value).toEqual([]);
    expect(chat.error.value).toBe("Enter a message before sending.");
  });

  it("loads the conversation list and exposes history loading state", async () => {
    const listRequest = deferred<AiConversation[]>();
    mockedGetAiConversations.mockReturnValue(listRequest.promise);
    const chat = useAiChat();

    const loadRequest = chat.loadConversations();

    expect(chat.isLoadingConversations.value).toBe(true);
    expect(chat.isLoadingHistory.value).toBe(true);
    listRequest.resolve([firstConversation]);
    await loadRequest;

    expect(mockedGetAiConversations).toHaveBeenCalledTimes(1);
    expect(chat.conversations.value).toEqual([firstConversation]);
    expect(chat.isLoadingConversations.value).toBe(false);
    expect(chat.isLoadingHistory.value).toBe(false);
  });

  it("selects a conversation and hydrates messages without changing their IDs", async () => {
    mockedGetAiConversation.mockResolvedValue(firstConversationDetail);
    const chat = useAiChat();

    await chat.selectConversation(firstConversation.id);

    expect(mockedGetAiConversation).toHaveBeenCalledWith("9007199254740993");
    expect(chat.conversationId.value).toBe("9007199254740993");
    expect(chat.messages.value).toEqual([
      {
        id: "9007199254740994",
        role: "user",
        content: "Earlier question",
      },
      {
        id: "9007199254740995",
        role: "assistant",
        content: "Earlier answer",
      },
    ]);
    expect(chat.isLoadingConversation.value).toBe(false);
    expect(chat.historyError.value).toBeNull();
  });

  it("includes the selected project ID when continuing a project conversation", async () => {
    mockedGetAiConversation.mockResolvedValue({
      ...firstConversationDetail,
      project_id: "789",
    });
    mockedSendAiChat.mockResolvedValue(response);
    const chat = useAiChat();

    await chat.selectConversation(firstConversation.id);
    await chat.sendMessage("Continue the project conversation");

    expect(chat.activeProjectId.value).toBe("789");
    expect(mockedSendAiChat).toHaveBeenCalledWith(
      {
        message: "Continue the project conversation",
        conversation_id: firstConversation.id,
        project_id: "789",
      },
      "00000000-0000-4000-8000-000000000001",
    );
  });

  it("does not let a late conversation response overwrite a newer selection", async () => {
    const firstRequest = deferred<AiConversationDetail>();
    const secondDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
      title: "Second conversation",
      messages: [
        {
          id: "9007199254740997",
          role: "user",
          content: "Latest selection",
          created_at: "2026-12-08T10:00:00.000Z",
        },
      ],
    };
    const secondRequest = deferred<AiConversationDetail>();
    mockedGetAiConversation
      .mockReturnValueOnce(firstRequest.promise)
      .mockReturnValueOnce(secondRequest.promise);
    const chat = useAiChat();

    const firstSelection = chat.selectConversation(firstConversation.id);
    const secondSelection = chat.selectConversation(secondDetail.id);

    secondRequest.resolve(secondDetail);
    await secondSelection;
    firstRequest.resolve(firstConversationDetail);
    await firstSelection;

    expect(chat.conversationId.value).toBe(secondDetail.id);
    expect(chat.messages.value).toEqual([
      {
        id: "9007199254740997",
        role: "user",
        content: "Latest selection",
      },
    ]);
    expect(chat.isLoadingConversation.value).toBe(false);
  });

  it("invalidates a pending selection when selecting the active conversation again", async () => {
    const pendingSelection = deferred<AiConversationDetail>();
    const newerDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
      messages: [
        {
          id: "9007199254740997",
          role: "user",
          content: "Newer selection",
          created_at: "2026-12-08T10:00:00.000Z",
        },
      ],
    };
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(pendingSelection.promise);
    const chat = useAiChat();

    await chat.selectConversation(firstConversation.id);
    const selectionOfNewerConversation = chat.selectConversation(
      newerDetail.id,
    );

    await chat.selectConversation(firstConversation.id);
    expect(chat.isLoadingConversation.value).toBe(false);

    pendingSelection.resolve(newerDetail);
    await selectionOfNewerConversation;

    expect(mockedGetAiConversation).toHaveBeenCalledTimes(2);
    expect(chat.conversationId.value).toBe(firstConversation.id);
    expect(chat.messages.value.map(({ content }) => content)).toEqual([
      "Earlier question",
      "Earlier answer",
    ]);
  });

  it("invalidates a pending selection when router history returns to the active conversation", async () => {
    const pendingB = deferred<AiConversationDetail>();
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(pendingB.promise);
    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: "/ai",
          component: defineComponent({ render: () => null }),
        },
      ],
    });
    const routeApp = routerRenderer.createApp(
      defineComponent({ render: () => null }),
    );
    routeApp.use(router);
    routeApp.mount({ parent: null, children: [] });
    await router.push(`/ai?conversationId=${firstConversation.id}`);
    const chat = useAiChat();
    const stopWatchingRoute = watch(
      () => router.currentRoute.value.query,
      (query) => {
        const { conversationId } = readAiAssistantRoute(query);
        if (conversationId !== null) {
          void chat.selectConversation(conversationId);
        }
      },
      { immediate: true, flush: "sync" },
    );
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
      await nextTick();
    }

    await router.push(`/ai?conversationId=9007199254740996`);
    router.back();
    await new Promise((resolve) => setTimeout(resolve, 0));
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
      await nextTick();
    }

    pendingB.resolve({
      ...firstConversationDetail,
      id: "9007199254740996",
      messages: [
        {
          id: "9007199254740997",
          role: "user",
          content: "Message from B",
          created_at: "2026-12-08T10:00:00.000Z",
        },
      ],
    });
    for (let index = 0; index < 5; index += 1) {
      await Promise.resolve();
      await nextTick();
    }

    expect(router.currentRoute.value.query.conversationId).toBe(
      firstConversation.id,
    );
    expect(mockedGetAiConversation).toHaveBeenCalledTimes(2);
    expect(chat.conversationId.value).toBe(firstConversation.id);
    expect(chat.messages.value.map(({ content }) => content)).toEqual([
      "Earlier question",
      "Earlier answer",
    ]);
    stopWatchingRoute();
    routeApp.unmount();
  });

  it("keeps a late selection from overwriting a newly started project conversation", async () => {
    const selectionRequest = deferred<AiConversationDetail>();
    const secondConversationId = "9007199254740996";
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(selectionRequest.promise);
    mockedSendAiChat.mockResolvedValue(response);
    const chat = useAiChat();

    await chat.selectConversation(firstConversation.id);
    const pendingSelection = chat.selectConversation(secondConversationId);
    chat.startNewConversation("789");

    expect(chat.conversationId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
    expect(chat.isLoadingConversation.value).toBe(false);
    expect(mockedSendAiChat).not.toHaveBeenCalled();

    selectionRequest.resolve(firstConversationDetail);
    await pendingSelection;

    expect(chat.conversationId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);

    await chat.sendMessage("First project message");

    expect(mockedSendAiChat).toHaveBeenCalledWith(
      { message: "First project message", project_id: "789" },
      "00000000-0000-4000-8000-000000000001",
    );
    expect(chat.conversationId.value).toBe(response.conversation_id);
  });

  it("keeps a newer selection active when deleting the previously active conversation", async () => {
    const newerDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
      messages: [
        {
          id: "9007199254740997",
          role: "user",
          content: "Newer history",
          created_at: "2026-12-08T10:00:00.000Z",
        },
      ],
    };
    const selectionRequest = deferred<AiConversationDetail>();
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(selectionRequest.promise);
    const chat = useAiChat();
    await chat.selectConversation(firstConversation.id);

    const pendingSelection = chat.selectConversation(newerDetail.id);
    const deletionResult = await chat.deleteConversation(firstConversation.id);
    expect(deletionResult).toEqual({
      deleted: true,
      activeConversationCleared: true,
    });
    selectionRequest.resolve(newerDetail);
    await pendingSelection;

    expect(chat.conversationId.value).toBe(newerDetail.id);
    expect(chat.messages.value).toEqual([
      {
        id: "9007199254740997",
        role: "user",
        content: "Newer history",
      },
    ]);
  });

  it("preserves a pending newer selection when deleting the active conversation", async () => {
    const deleteRequest = deferred<void>();
    const selectionRequest = deferred<AiConversationDetail>();
    const newerDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
    };
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(selectionRequest.promise);
    mockedDeleteAiConversation.mockReturnValue(deleteRequest.promise);
    const chat = useAiChat();
    await chat.selectConversation(firstConversation.id);

    const deletion = chat.deleteConversation(firstConversation.id);
    const pendingSelection = chat.selectConversation(newerDetail.id);
    deleteRequest.resolve();
    const deletionResult = await deletion;

    expect(deletionResult).toEqual({
      deleted: true,
      activeConversationCleared: true,
    });
    expect(chat.isLoadingConversation.value).toBe(true);
    expect(chat.conversationId.value).toBeNull();

    selectionRequest.resolve(newerDetail);
    await pendingSelection;
    expect(chat.conversationId.value).toBe(newerDetail.id);
  });

  it("preserves a newer active conversation when deletion finishes after its load", async () => {
    const deleteRequest = deferred<void>();
    const selectionRequest = deferred<AiConversationDetail>();
    const newerDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
    };
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(selectionRequest.promise);
    mockedDeleteAiConversation.mockReturnValue(deleteRequest.promise);
    const chat = useAiChat();
    await chat.selectConversation(firstConversation.id);

    const deletion = chat.deleteConversation(firstConversation.id);
    const pendingSelection = chat.selectConversation(newerDetail.id);
    selectionRequest.resolve(newerDetail);
    await pendingSelection;

    deleteRequest.resolve();
    const deletionResult = await deletion;
    expect(deletionResult).toEqual({
      deleted: true,
      activeConversationCleared: false,
    });
    expect(chat.conversationId.value).toBe(newerDetail.id);
  });

  it("keeps active and pending selection state when deletion fails", async () => {
    const deleteRequest = deferred<void>();
    const selectionRequest = deferred<AiConversationDetail>();
    const newerDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: "9007199254740996",
    };
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockReturnValueOnce(selectionRequest.promise);
    mockedDeleteAiConversation.mockReturnValue(deleteRequest.promise);
    const chat = useAiChat();
    await chat.selectConversation(firstConversation.id);

    const deletion = chat.deleteConversation(firstConversation.id);
    const pendingSelection = chat.selectConversation(newerDetail.id);
    deleteRequest.reject(createAxiosFailure(500, "Deletion failed."));
    const deletionResult = await deletion;

    expect(deletionResult).toEqual({
      deleted: false,
      activeConversationCleared: false,
    });
    expect(chat.conversationId.value).toBe(firstConversation.id);
    expect(chat.isLoadingConversation.value).toBe(true);
    expect(chat.historyError.value).toBe("Deletion failed.");

    selectionRequest.resolve(newerDetail);
    await pendingSelection;
    expect(chat.conversationId.value).toBe(newerDetail.id);
  });

  it("deletes a conversation and clears it when it is active", async () => {
    mockedGetAiConversations.mockResolvedValue([firstConversation]);
    mockedGetAiConversation.mockResolvedValue(firstConversationDetail);
    const chat = useAiChat();
    await chat.loadConversations();
    await chat.selectConversation(firstConversation.id);

    await chat.deleteConversation(firstConversation.id);

    expect(mockedDeleteAiConversation).toHaveBeenCalledWith(
      firstConversation.id,
    );
    expect(chat.conversations.value).toEqual([]);
    expect(chat.conversationId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
  });

  it("retains history when deleting a conversation fails", async () => {
    mockedGetAiConversations.mockResolvedValue([firstConversation]);
    mockedDeleteAiConversation.mockRejectedValueOnce(
      createAxiosFailure(500, "Deletion failed."),
    );
    const chat = useAiChat();
    await chat.loadConversations();

    await chat.deleteConversation(firstConversation.id);

    expect(chat.conversations.value).toEqual([firstConversation]);
    expect(chat.historyError.value).toBe("Deletion failed.");
  });

  it("does not restore a conversation from a list request started before deletion", async () => {
    const staleListRequest = deferred<AiConversation[]>();
    mockedGetAiConversations.mockReturnValueOnce(staleListRequest.promise);
    const chat = useAiChat();
    chat.conversations.value = [firstConversation];

    const loadRequest = chat.loadConversations();
    await chat.deleteConversation(firstConversation.id);
    staleListRequest.resolve([firstConversation]);
    await loadRequest;

    expect(chat.conversations.value).toEqual([]);
  });

  it("prevents concurrent message submissions", async () => {
    let resolveRequest!: (value: AiChatResponse) => void;
    mockedSendAiChat.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );
    const chat = useAiChat();

    const firstRequest = chat.sendMessage("first");
    await chat.sendMessage("second");

    expect(mockedSendAiChat).toHaveBeenCalledTimes(1);
    expect(chat.messages.value.map(({ content }) => content)).toEqual([
      "first",
    ]);

    resolveRequest(response);
    await firstRequest;
  });

  it("retries an uncertain request with its original key and without duplicating the user message", async () => {
    mockedSendAiChat
      .mockRejectedValueOnce(createAxiosFailure())
      .mockResolvedValueOnce(response);
    const chat = useAiChat();

    await chat.sendMessage("try again");
    const originalCall = mockedSendAiChat.mock.calls[0];
    expect(chat.canRetry.value).toBe(true);

    await chat.retry();

    expect(mockedSendAiChat).toHaveBeenCalledTimes(2);
    expect(mockedSendAiChat.mock.calls[1]).toEqual(originalCall);
    expect(chat.messages.value.map(({ role }) => role)).toEqual([
      "user",
      "assistant",
    ]);
  });

  it("reconciles a failed first message with its accepted conversation", async () => {
    const conversationId = "1001";
    const acceptedErrorMessage = "AI service is temporarily unavailable.";
    const firstMessageDetail: AiConversationDetail = {
      ...firstConversationDetail,
      id: conversationId,
      messages: [
        {
          id: "2001",
          role: "user",
          content: "First message",
          created_at: "2026-12-09T10:00:00.000Z",
        },
      ],
    };
    const acceptedError: AiChatErrorResponse = {
      accepted: true,
      conversation_id: conversationId,
      message: acceptedErrorMessage,
    };
    mockedSendAiChat
      .mockRejectedValueOnce(
        createAxiosFailure(503, acceptedErrorMessage, acceptedError),
      )
      .mockResolvedValueOnce({
        conversation_id: conversationId,
        response: "Response to both messages",
      });
    mockedGetAiConversation.mockResolvedValueOnce(firstMessageDetail);
    const chat = useAiChat();

    await chat.sendMessage("First message");

    expect(chat.conversationId.value).toBe(conversationId);
    expect(chat.messages.value).toEqual([
      { id: "2001", role: "user", content: "First message" },
    ]);

    await chat.sendMessage("Second message");

    expect(mockedSendAiChat.mock.calls[1]?.[0]).toEqual({
      message: "Second message",
      conversation_id: conversationId,
    });
    expect(
      chat.messages.value.map(({ role, content }) => [role, content]),
    ).toEqual([
      ["user", "First message"],
      ["user", "Second message"],
      ["assistant", "Response to both messages"],
    ]);
  });

  it.each([
    [503, "AI service is temporarily unavailable. Please try again later."],
    [429, "AI service rate limit exceeded. Please try again later."],
  ])(
    "retries an accepted transient %s failure without resending the user message",
    async (status, errorMessage) => {
      const conversationId = "1001";
      const userMessage = {
        id: "2001",
        role: "user" as const,
        content: "Try this request",
        created_at: "2026-12-09T10:00:00.000Z",
      };
      const acceptedError: AiChatErrorResponse = {
        accepted: true,
        conversation_id: conversationId,
        retryable: true,
        message: errorMessage,
      };
      const detailAfterFailure: AiConversationDetail = {
        ...firstConversationDetail,
        id: conversationId,
        messages: [userMessage],
      };
      const detailAfterRetry: AiConversationDetail = {
        ...detailAfterFailure,
        messages: [
          userMessage,
          {
            id: "2002",
            role: "assistant",
            content: "Recovered response",
            created_at: "2026-12-09T10:01:00.000Z",
          },
        ],
      };
      mockedSendAiChat.mockRejectedValueOnce(
        createAxiosFailure(status, errorMessage, acceptedError),
      );
      mockedRetryAiChat.mockResolvedValueOnce({
        conversation_id: conversationId,
        response: "Recovered response",
      });
      mockedGetAiConversation
        .mockResolvedValueOnce(detailAfterFailure)
        .mockResolvedValueOnce(detailAfterRetry);
      const chat = useAiChat();

      await chat.sendMessage("Try this request");
      const idempotencyKey = mockedSendAiChat.mock.calls[0]?.[1];
      expect(chat.canRetry.value).toBe(true);

      await chat.retry();

      expect(mockedRetryAiChat).toHaveBeenCalledWith(idempotencyKey);
      expect(mockedSendAiChat).toHaveBeenCalledTimes(1);
      expect(mockedGetAiConversation).toHaveBeenCalledTimes(2);
      expect(chat.conversationId.value).toBe(conversationId);
      expect(
        chat.messages.value.map(({ role, content }) => [role, content]),
      ).toEqual([
        ["user", "Try this request"],
        ["assistant", "Recovered response"],
      ]);
    },
  );

  it("does not offer retry for exhausted provider quota", async () => {
    const conversationId = "1001";
    const quotaError: AiChatErrorResponse = {
      accepted: true,
      conversation_id: conversationId,
      retryable: false,
      message: "AI usage quota has been reached.",
    };
    mockedSendAiChat.mockRejectedValueOnce(
      createAxiosFailure(429, "AI usage quota has been reached.", quotaError),
    );
    mockedGetAiConversation.mockResolvedValueOnce({
      ...firstConversationDetail,
      id: conversationId,
      messages: [
        {
          id: "2001",
          role: "user",
          content: "Try this request",
          created_at: "2026-12-09T10:00:00.000Z",
        },
      ],
    });
    const chat = useAiChat();

    await chat.sendMessage("Try this request");
    await chat.retry();

    expect(chat.canRetry.value).toBe(false);
    expect(mockedRetryAiChat).not.toHaveBeenCalled();
  });

  it("reloads an existing conversation after an accepted provider failure", async () => {
    const acceptedErrorMessage = "AI service is temporarily unavailable.";
    const updatedDetail: AiConversationDetail = {
      ...firstConversationDetail,
      messages: [
        ...firstConversationDetail.messages,
        {
          id: "9007199254740998",
          role: "user",
          content: "Request that failed at the provider",
          created_at: "2026-12-09T10:00:00.000Z",
        },
      ],
    };
    const acceptedError: AiChatErrorResponse = {
      accepted: true,
      conversation_id: firstConversation.id,
      message: acceptedErrorMessage,
    };
    mockedGetAiConversation
      .mockResolvedValueOnce(firstConversationDetail)
      .mockResolvedValueOnce(updatedDetail);
    mockedSendAiChat.mockRejectedValueOnce(
      createAxiosFailure(503, acceptedErrorMessage, acceptedError),
    );
    const chat = useAiChat();
    await chat.selectConversation(firstConversation.id);

    await chat.sendMessage("Request that failed at the provider");

    expect(mockedSendAiChat).toHaveBeenCalledWith(
      {
        message: "Request that failed at the provider",
        conversation_id: firstConversation.id,
      },
      expect.any(String),
    );
    expect(chat.messages.value.map(({ content }) => content)).toEqual([
      "Earlier question",
      "Earlier answer",
      "Request that failed at the provider",
    ]);
  });

  it("removes a first-message optimistic entry after a pre-acceptance failure", async () => {
    mockedSendAiChat.mockRejectedValueOnce(
      createAxiosFailure(400, "The request was rejected."),
    );
    const chat = useAiChat();

    await chat.sendMessage("Rejected before acceptance");

    expect(chat.conversationId.value).toBeNull();
    expect(chat.messages.value).toEqual([]);
  });

  it("blocks a new message while an uncertain request remains retryable", async () => {
    mockedSendAiChat.mockRejectedValueOnce(createAxiosFailure());
    const chat = useAiChat();

    await chat.sendMessage("first message");
    expect(chat.canRetry.value).toBe(true);

    await chat.sendMessage("second message");

    expect(mockedSendAiChat).toHaveBeenCalledTimes(1);
    expect(chat.messages.value.map(({ content }) => content)).toEqual([
      "first message",
    ]);
    expect(chat.canRetry.value).toBe(true);
  });

  it("retries a pending request with its original idempotency key", async () => {
    mockedSendAiChat
      .mockRejectedValueOnce(
        createAxiosFailure(
          409,
          "A request with this idempotency key is still pending",
        ),
      )
      .mockResolvedValueOnce(response);
    const chat = useAiChat();

    await chat.sendMessage("still processing");
    expect(chat.canRetry.value).toBe(true);

    await chat.retry();

    expect(mockedSendAiChat.mock.calls[1]).toEqual(
      mockedSendAiChat.mock.calls[0],
    );
  });

  it("does not offer retry for a terminal HTTP failure", async () => {
    mockedSendAiChat.mockRejectedValueOnce(
      createAxiosFailure(500, "The request failed."),
    );
    const chat = useAiChat();

    await chat.sendMessage("terminal");

    expect(chat.canRetry.value).toBe(false);
    expect(chat.error.value).toBe("The request failed.");
    await chat.retry();
    expect(mockedSendAiChat).toHaveBeenCalledTimes(1);
  });

  it("does not offer retry for an unexpected non-Axios failure", async () => {
    mockedSendAiChat.mockRejectedValueOnce(new Error("Unexpected failure"));
    const chat = useAiChat();

    await chat.sendMessage("unexpected");

    expect(chat.canRetry.value).toBe(false);
  });
});
