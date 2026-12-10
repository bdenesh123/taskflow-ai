import axios from "axios";
import { computed, ref } from "vue";
import type {
  AiChatRequest,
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

export type AiChatMessageRole = "user" | "assistant";

export interface AiChatMessage {
  id: string;
  role: AiChatMessageRole;
  content: string;
}

interface FailedRequest {
  request: AiChatRequest;
  idempotencyKey: string;
  userMessageId: string;
  retryMode: "same-request" | "accepted-failure";
}

interface DeleteConversationResult {
  deleted: boolean;
  activeConversationCleared: boolean;
}

const EMPTY_MESSAGE_ERROR = "Enter a message before sending.";
const GENERIC_REQUEST_ERROR = "Unable to send your message. Please try again.";
const PENDING_REQUEST_MESSAGE =
  "A request with this idempotency key is still pending";
const RETRY_PENDING_MESSAGE =
  "Your previous message may still be processing. Retry it before sending another.";
const CHAT_IN_PROGRESS_MESSAGE =
  "Wait for the current response before switching conversations.";
const CONVERSATION_LOADING_MESSAGE =
  "Wait for the selected conversation to finish loading.";
const GENERIC_HISTORY_ERROR =
  "Unable to load conversation history. Please try again.";
const GENERIC_DELETE_ERROR =
  "Unable to delete the conversation. Please try again.";

function getResponseMessage(data: unknown): string | null {
  if (typeof data !== "object" || data === null || !("message" in data)) {
    return null;
  }

  const responseMessage = data.message;
  if (typeof responseMessage === "string" && responseMessage.trim()) {
    return responseMessage.trim();
  }

  if (Array.isArray(responseMessage)) {
    const messages = responseMessage.filter(
      (message): message is string =>
        typeof message === "string" && message.trim().length > 0,
    );
    if (messages.length > 0) {
      return messages.join(" ");
    }
  }

  return null;
}

function getRequestFailure(error: unknown): {
  message: string;
  retryable: boolean;
  retryMode: FailedRequest["retryMode"] | null;
  responseReceived: boolean;
  acceptedConversationId: string | null;
} {
  if (!axios.isAxiosError(error)) {
    return {
      message: GENERIC_REQUEST_ERROR,
      retryable: false,
      retryMode: null,
      responseReceived: false,
      acceptedConversationId: null,
    };
  }

  if (!error.response) {
    return {
      message: GENERIC_REQUEST_ERROR,
      retryable: true,
      retryMode: "same-request",
      responseReceived: false,
      acceptedConversationId: null,
    };
  }

  const responseData: unknown = error.response.data;
  const message = getResponseMessage(responseData) ?? GENERIC_REQUEST_ERROR;
  const retryable =
    error.response.status === 409 && message === PENDING_REQUEST_MESSAGE;
  const acceptedConversationId = getAcceptedConversationId(responseData);
  const retryAcceptedFailure =
    acceptedConversationId !== null && isRetryableResponse(responseData);

  return {
    message,
    retryable: retryable || retryAcceptedFailure,
    retryMode: retryAcceptedFailure
      ? "accepted-failure"
      : retryable
        ? "same-request"
        : null,
    responseReceived: true,
    acceptedConversationId,
  };
}

function isRetryableResponse(data: unknown): boolean {
  return (
    typeof data === "object" &&
    data !== null &&
    "retryable" in data &&
    data.retryable === true
  );
}

function getAcceptedConversationId(data: unknown): string | null {
  if (
    typeof data !== "object" ||
    data === null ||
    !("accepted" in data) ||
    data.accepted !== true ||
    !("conversation_id" in data) ||
    typeof data.conversation_id !== "string" ||
    !/^\d+$/.test(data.conversation_id)
  ) {
    return null;
  }

  return data.conversation_id;
}

function getApiErrorMessage(error: unknown, fallback: string): string {
  if (!axios.isAxiosError(error) || !error.response) {
    return fallback;
  }

  return getResponseMessage(error.response.data) ?? fallback;
}

export function useAiChat() {
  const messages = ref<AiChatMessage[]>([]);
  const conversationId = ref<string | null>(null);
  const conversations = ref<AiConversation[]>([]);
  const isLoading = ref(false);
  const isLoadingConversations = ref(false);
  const isLoadingConversation = ref(false);
  const isLoadingHistory = computed(
    () => isLoadingConversations.value || isLoadingConversation.value,
  );
  const error = ref<string | null>(null);
  const historyError = ref<string | null>(null);
  const failedRequest = ref<FailedRequest | null>(null);
  const activeProjectId = ref<string | null>(null);
  const canRetry = computed(
    () => failedRequest.value !== null && !isLoading.value,
  );

  let conversationListRequestId = 0;
  let conversationSelectionRequestId = 0;
  let requestedConversationId: string | null = null;

  async function loadConversations(): Promise<void> {
    const requestId = ++conversationListRequestId;
    isLoadingConversations.value = true;
    historyError.value = null;

    try {
      const loadedConversations = await getAiConversations();
      if (requestId === conversationListRequestId) {
        conversations.value = loadedConversations;
      }
    } catch (loadError: unknown) {
      if (requestId === conversationListRequestId) {
        historyError.value = getApiErrorMessage(
          loadError,
          GENERIC_HISTORY_ERROR,
        );
      }
    } finally {
      if (requestId === conversationListRequestId) {
        isLoadingConversations.value = false;
      }
    }
  }

  function canChangeConversation(): boolean {
    if (isLoading.value) {
      error.value = CHAT_IN_PROGRESS_MESSAGE;
      return false;
    }

    if (failedRequest.value !== null) {
      error.value = RETRY_PENDING_MESSAGE;
      return false;
    }

    return true;
  }

  async function selectConversation(id: string): Promise<void> {
    if (!canChangeConversation()) {
      return;
    }

    if (id === conversationId.value) {
      if (requestedConversationId !== null) {
        conversationSelectionRequestId += 1;
        requestedConversationId = null;
        isLoadingConversation.value = false;
      }
      return;
    }

    const requestId = ++conversationSelectionRequestId;
    requestedConversationId = id;
    isLoadingConversation.value = true;
    error.value = null;
    historyError.value = null;

    try {
      const detail: AiConversationDetail = await getAiConversation(id);
      if (requestId !== conversationSelectionRequestId) {
        return;
      }

      applyConversationDetail(detail);
      error.value = null;
    } catch (loadError: unknown) {
      if (requestId === conversationSelectionRequestId) {
        historyError.value = getApiErrorMessage(
          loadError,
          GENERIC_HISTORY_ERROR,
        );
      }
    } finally {
      if (requestId === conversationSelectionRequestId) {
        requestedConversationId = null;
        isLoadingConversation.value = false;
      }
    }
  }

  function startNewConversation(projectId?: string): void {
    if (!canChangeConversation()) {
      return;
    }

    conversationSelectionRequestId += 1;
    requestedConversationId = null;
    isLoadingConversation.value = false;
    conversationId.value = null;
    activeProjectId.value = projectId ?? null;
    messages.value = [];
    error.value = null;
    historyError.value = null;
  }

  async function deleteConversation(
    id: string,
  ): Promise<DeleteConversationResult> {
    if (id === conversationId.value && isLoading.value) {
      error.value = CHAT_IN_PROGRESS_MESSAGE;
      return { deleted: false, activeConversationCleared: false };
    }

    if (id === conversationId.value && failedRequest.value !== null) {
      error.value = RETRY_PENDING_MESSAGE;
      return { deleted: false, activeConversationCleared: false };
    }

    historyError.value = null;

    try {
      await deleteAiConversation(id);
    } catch (deleteError: unknown) {
      historyError.value = getApiErrorMessage(
        deleteError,
        GENERIC_DELETE_ERROR,
      );
      return { deleted: false, activeConversationCleared: false };
    }

    const activeConversationCleared = conversationId.value === id;

    conversationListRequestId += 1;
    isLoadingConversations.value = false;
    conversations.value = conversations.value.filter(
      (conversation) => conversation.id !== id,
    );

    if (requestedConversationId === id) {
      conversationSelectionRequestId += 1;
      requestedConversationId = null;
      isLoadingConversation.value = false;
    }

    if (conversationId.value === id) {
      conversationId.value = null;
      activeProjectId.value = null;
      messages.value = [];
      error.value = null;
    }

    return { deleted: true, activeConversationCleared };
  }

  function applyConversationDetail(detail: AiConversationDetail) {
    conversationId.value = detail.id;
    activeProjectId.value = detail.project_id;
    messages.value = detail.messages.map(({ id, role, content }) => ({
      id,
      role,
      content,
    }));
  }

  function removeMessage(messageId: string) {
    messages.value = messages.value.filter(
      (message) => message.id !== messageId,
    );
  }

  async function reconcileConversation(id: string): Promise<boolean> {
    try {
      const detail = await getAiConversation(id);
      applyConversationDetail(detail);
      historyError.value = null;
      return true;
    } catch (loadError: unknown) {
      historyError.value = getApiErrorMessage(loadError, GENERIC_HISTORY_ERROR);
      return false;
    }
  }

  async function submitRequest(
    request: AiChatRequest,
    idempotencyKey: string,
    userMessageId: string,
    retryMode: FailedRequest["retryMode"] = "same-request",
  ): Promise<void> {
    isLoading.value = true;
    error.value = null;
    failedRequest.value = null;

    try {
      let response: AiChatResponse;
      try {
        response =
          retryMode === "accepted-failure"
            ? await retryAiChat(idempotencyKey)
            : await sendAiChat(request, idempotencyKey);
      } catch (requestError: unknown) {
        const failure = getRequestFailure(requestError);
        error.value = failure.message;
        if (failure.retryable && failure.retryMode !== null) {
          failedRequest.value = {
            request,
            idempotencyKey,
            userMessageId,
            retryMode:
              retryMode === "accepted-failure"
                ? "accepted-failure"
                : failure.retryMode,
          };
        }

        const acceptedConversationId = failure.acceptedConversationId;
        if (
          acceptedConversationId &&
          (!request.conversation_id ||
            request.conversation_id === acceptedConversationId)
        ) {
          conversationId.value = acceptedConversationId;
          void loadConversations();
        }

        const conversationToReconcile =
          acceptedConversationId &&
          (!request.conversation_id ||
            request.conversation_id === acceptedConversationId)
            ? acceptedConversationId
            : request.conversation_id;
        if (failure.responseReceived && conversationToReconcile) {
          const reconciled = await reconcileConversation(
            conversationToReconcile,
          );
          if (!reconciled && !acceptedConversationId) {
            removeMessage(userMessageId);
          }
        } else if (
          failure.responseReceived &&
          !acceptedConversationId &&
          !failure.retryable
        ) {
          removeMessage(userMessageId);
        }
        return;
      }

      conversationId.value = response.conversation_id;
      if (retryMode === "accepted-failure") {
        const reconciled = await reconcileConversation(
          response.conversation_id,
        );
        if (!reconciled) {
          messages.value.push({
            id: globalThis.crypto.randomUUID(),
            role: "assistant",
            content: response.response,
          });
        }
      } else {
        messages.value.push({
          id: globalThis.crypto.randomUUID(),
          role: "assistant",
          content: response.response,
        });
      }
      if (error.value === CHAT_IN_PROGRESS_MESSAGE) {
        error.value = null;
      }
      void loadConversations();
    } finally {
      isLoading.value = false;
    }
  }

  async function sendMessage(message: string): Promise<void> {
    if (isLoading.value) {
      return;
    }

    const trimmedMessage = message.trim();
    if (!trimmedMessage) {
      error.value = EMPTY_MESSAGE_ERROR;
      return;
    }

    if (failedRequest.value !== null) {
      error.value = RETRY_PENDING_MESSAGE;
      return;
    }

    if (isLoadingConversation.value) {
      error.value = CONVERSATION_LOADING_MESSAGE;
      return;
    }

    const request: AiChatRequest = { message: trimmedMessage };
    if (conversationId.value !== null) {
      request.conversation_id = conversationId.value;
    }
    if (activeProjectId.value !== null) {
      request.project_id = activeProjectId.value;
    }

    const idempotencyKey = globalThis.crypto.randomUUID();
    const userMessageId = globalThis.crypto.randomUUID();
    messages.value.push({
      id: userMessageId,
      role: "user",
      content: trimmedMessage,
    });

    await submitRequest(request, idempotencyKey, userMessageId);
  }

  async function retry(): Promise<void> {
    if (isLoading.value || failedRequest.value === null) {
      return;
    }

    const { request, idempotencyKey, userMessageId, retryMode } =
      failedRequest.value;
    await submitRequest(request, idempotencyKey, userMessageId, retryMode);
  }

  return {
    messages,
    conversationId,
    activeProjectId,
    conversations,
    isLoading,
    isLoadingConversations,
    isLoadingConversation,
    isLoadingHistory,
    error,
    historyError,
    canRetry,
    loadConversations,
    selectConversation,
    startNewConversation,
    deleteConversation,
    sendMessage,
    retry,
  };
}
