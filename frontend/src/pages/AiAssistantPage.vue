<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { Bot, History, Sparkles, X } from "lucide-vue-next";
import { useRoute, useRouter } from "vue-router";

import type { AiConversation } from "../../api/ai.js";
import { useAiChat } from "../composables/useAiChat";
import AiChatMessage from "../components/ai/AiChatMessage.vue";
import AiChatComposer from "../components/ai/AiChatComposer.vue";
import AiChatError from "../components/ai/AiChatError.vue";
import AiConversationHistory from "../components/ai/AiConversationHistory.vue";
import AiConversationDeleteDialog from "../components/ai/AiConversationDeleteDialog.vue";
import {
  readAiAssistantRoute,
  replaceAiAssistantRoute,
} from "../router/aiAssistantRoute";
import { useOverlayFocus } from "../composables/useOverlayFocus";

const route = useRoute();
const router = useRouter();

const {
  messages,
  conversationId,
  activeProjectId,
  conversations,
  isLoading,
  isLoadingConversations,
  isLoadingConversation,
  error,
  historyError,
  canRetry,
  loadConversations,
  selectConversation,
  startNewConversation,
  deleteConversation,
  sendMessage,
  retry,
} = useAiChat();

const messageContainer = ref<HTMLElement | null>(null);
const isHistoryDrawerOpen = ref(false);
const historyDrawer = ref<HTMLElement | null>(null);
const closeHistoryDrawerButton = ref<HTMLButtonElement | null>(null);
const aiAssistantHeading = ref<HTMLElement | null>(null);
const pendingDelete = ref<AiConversation | null>(null);
const deletingConversationId = ref<string | null>(null);
const deleteError = ref<string | null>(null);
const routeError = ref<string | null>(null);
const historyPanelError = computed(() =>
  pendingDelete.value
    ? routeError.value
    : (historyError.value ?? routeError.value),
);

let routeRestoreRequestId = 0;

useOverlayFocus({
  isOpen: isHistoryDrawerOpen,
  container: historyDrawer,
  initialFocus: closeHistoryDrawerButton,
  fallbackFocus: aiAssistantHeading,
  onEscape: () => {
    isHistoryDrawerOpen.value = false;
  },
});

const suggestedPrompts = [
  "What can you help me with?",
  "How can I manage my tasks more effectively?",
  "Give me some tips for organising a project.",
];

async function scrollToLatestMessage() {
  await nextTick();

  if (!messageContainer.value) return;

  messageContainer.value.scrollTo({
    top: messageContainer.value.scrollHeight,
    behavior: "smooth",
  });
}

watch([() => messages.value.length, conversationId], scrollToLatestMessage);

watch(isLoading, (loading) => {
  if (loading) {
    scrollToLatestMessage();
  }
});

function syncRouteToCurrentChat() {
  const state = {
    conversationId: conversationId.value,
    projectId: conversationId.value === null ? activeProjectId.value : null,
  };

  void replaceAiAssistantRoute(router, state).catch(
    (navigationError: unknown) => {
      console.error(
        "Failed to synchronize the AI conversation URL",
        navigationError,
      );
      routeError.value = "Unable to update the conversation URL.";
    },
  );
}

watch(conversationId, (id) => {
  if (id !== null) {
    routeError.value = null;
    syncRouteToCurrentChat();
  }
});

watch(
  () => [route.query.conversationId, route.query.projectId] as const,
  async ([rawConversationId, rawProjectId]) => {
    const requestId = ++routeRestoreRequestId;
    const { conversationId: requestedId, projectId } = readAiAssistantRoute(
      route.query,
    );
    const hasInvalidConversationId =
      rawConversationId != null && requestedId === null;
    const hasInvalidProjectId = rawProjectId != null && projectId === null;

    if (requestedId !== null) {
      if (conversationId.value === requestedId) {
        await selectConversation(requestedId);
        if (requestId !== routeRestoreRequestId) return;
        if (rawProjectId != null) {
          syncRouteToCurrentChat();
        }
        return;
      }

      if (
        conversationId.value === null &&
        projectId !== null &&
        activeProjectId.value !== projectId
      ) {
        if (isLoading.value || canRetry.value) {
          syncRouteToCurrentChat();
          return;
        }
        startNewConversation(projectId);
      }

      if (isLoading.value || canRetry.value) {
        syncRouteToCurrentChat();
        return;
      }

      routeError.value = null;
      await selectConversation(requestedId);
      if (requestId !== routeRestoreRequestId) return;

      if (conversationId.value !== requestedId) {
        syncRouteToCurrentChat();
      }
      return;
    }

    if (hasInvalidConversationId || hasInvalidProjectId) {
      routeError.value = hasInvalidConversationId
        ? "The conversation ID in this URL is invalid."
        : "The project ID in this URL is invalid.";
    }

    if (conversationId.value !== null || activeProjectId.value !== projectId) {
      if (isLoading.value || canRetry.value) {
        syncRouteToCurrentChat();
        return;
      }
      startNewConversation(projectId ?? undefined);
    }

    if (hasInvalidConversationId || hasInvalidProjectId) {
      syncRouteToCurrentChat();
    }
  },
  { immediate: true },
);

onMounted(() => {
  void loadConversations();
});

function handleSubmit(message: string) {
  void sendMessage(message);
}

function handleRetry() {
  void retry();
}

function handleNewChat() {
  if (isLoading.value || canRetry.value) return;

  const projectId =
    activeProjectId.value ?? readAiAssistantRoute(route.query).projectId;
  startNewConversation(projectId ?? undefined);
  routeError.value = null;
  isHistoryDrawerOpen.value = false;
  syncRouteToCurrentChat();
}

function handleReloadHistory() {
  routeError.value = null;
  void loadConversations();
}

async function handleSelectConversation(id: string) {
  isHistoryDrawerOpen.value = false;
  if (isLoading.value || canRetry.value) return;

  routeError.value = null;
  await selectConversation(id);
  if (conversationId.value !== id && !isLoadingConversation.value) {
    syncRouteToCurrentChat();
  }
}

function handleRequestDelete(conversation: AiConversation) {
  routeError.value = null;
  deleteError.value = null;
  pendingDelete.value = conversation;
}

function handleCancelDelete() {
  if (deletingConversationId.value === null) {
    pendingDelete.value = null;
    deleteError.value = null;
  }
}

async function handleConfirmDelete() {
  const conversation = pendingDelete.value;
  if (!conversation || deletingConversationId.value !== null) return;

  deletingConversationId.value = conversation.id;
  const deletionResult = await deleteConversation(conversation.id);
  deletingConversationId.value = null;
  deleteError.value = deletionResult.deleted ? null : historyError.value;

  if (
    !deletionResult.deleted ||
    conversations.value.some((item) => item.id === conversation.id)
  ) {
    return;
  }

  pendingDelete.value = null;
  isHistoryDrawerOpen.value = false;

  if (
    deletionResult.activeConversationCleared &&
    conversationId.value === null &&
    !isLoadingConversation.value
  ) {
    routeError.value = null;
    syncRouteToCurrentChat();
  }
}
</script>

<template>
  <section
    class="mx-auto flex min-h-0 w-full flex-1 flex-col px-4 sm:px-6 lg:px-8"
  >
    <header
      class="flex shrink-0 items-center justify-between gap-3 border-b border-border py-3 md:py-5"
    >
      <div class="flex items-center gap-3">
        <div
          class="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground"
        >
          <Sparkles :size="20" />
        </div>

        <div>
          <h1
            ref="aiAssistantHeading"
            tabindex="-1"
            class="text-lg font-semibold tracking-tight"
          >
            AI Assistant
          </h1>
          <p class="text-sm text-muted">Your intelligent workspace assistant</p>
        </div>
      </div>

      <button
        type="button"
        class="inline-flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm font-medium transition hover:bg-background md:hidden"
        aria-label="Open conversation history"
        @click="isHistoryDrawerOpen = true"
      >
        <History :size="17" />
        History
      </button>
    </header>

    <div class="relative flex min-h-0 flex-1 gap-4 py-2 md:py-4">
      <AiConversationHistory
        class="hidden h-full min-h-0 w-64 shrink-0 rounded-2xl md:flex"
        :conversations="conversations"
        :active-conversation-id="conversationId"
        :is-loading="isLoadingConversations"
        :is-chat-busy="isLoading"
        :can-retry="canRetry"
        :deleting-conversation-id="deletingConversationId"
        :error="historyPanelError"
        @new-chat="handleNewChat"
        @select="handleSelectConversation"
        @delete="handleRequestDelete"
        @retry-load="handleReloadHistory"
      />

      <main class="flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref="messageContainer" class="min-h-0 flex-1 overflow-y-auto py-4 md:py-6">
          <div
            v-if="isLoadingConversation"
            class="flex h-full items-center justify-center gap-3 text-sm text-muted"
            role="status"
          >
            <span
              class="h-2 w-2 animate-pulse rounded-full bg-primary"
              aria-hidden="true"
            />
            Loading conversation...
          </div>

          <template v-else>
            <div
              v-if="messages.length === 0"
              class="flex min-h-full flex-col items-center justify-center px-2 py-4 text-center md:py-8"
            >
              <div
                class="flex h-12 w-12 items-center justify-center rounded-2xl border border-border bg-surface md:h-14 md:w-14"
              >
                <Bot :size="28" :stroke-width="1.5" />
              </div>

              <h2 class="mt-4 text-2xl font-semibold tracking-tight md:mt-6">
                How can I help you today?
              </h2>

              <p class="mt-2 max-w-md text-sm leading-6 text-muted md:mt-3">
                I'm Taskflow AI. I can help you understand your work, explore
                ideas, and get more out of your projects and tasks.
              </p>

              <div class="mt-5 grid w-full max-w-lg gap-2 md:mt-8 md:gap-3">
                <button
                  v-for="prompt in suggestedPrompts"
                  :key="prompt"
                  type="button"
                  :disabled="isLoading || canRetry"
                  class="rounded-xl border border-border bg-surface px-3 py-2.5 text-left text-sm transition hover:border-muted hover:bg-background disabled:cursor-not-allowed disabled:opacity-50 md:px-4 md:py-3"
                  @click="handleSubmit(prompt)"
                >
                  {{ prompt }}
                </button>
              </div>
            </div>

            <div v-else class="mx-auto flex w-full max-w-3xl flex-col gap-6">
              <AiChatMessage
                v-for="message in messages"
                :key="message.id"
                :message="message"
              />

              <div v-if="isLoading" class="flex items-center gap-3">
                <div
                  class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface"
                >
                  <Bot :size="17" />
                </div>

                <div
                  class="rounded-2xl rounded-bl-md border border-border bg-surface px-4 py-3"
                >
                  <div class="flex items-center gap-1.5">
                    <span
                      class="h-1.5 w-1.5 animate-bounce rounded-full bg-muted"
                    />
                    <span
                      class="h-1.5 w-1.5 animate-bounce rounded-full bg-muted [animation-delay:150ms]"
                    />
                    <span
                      class="h-1.5 w-1.5 animate-bounce rounded-full bg-muted [animation-delay:300ms]"
                    />
                  </div>
                </div>
              </div>
            </div>

            <div
              v-if="routeError || historyError"
              role="alert"
              class="mx-auto mt-4 w-full max-w-3xl rounded-xl border border-red-500/20 bg-red-500/5 p-4 text-sm text-foreground md:hidden"
            >
              {{ historyError || routeError }}
            </div>

            <div v-if="error" class="mx-auto mt-4 w-full max-w-3xl">
              <AiChatError
                :message="error"
                :can-retry="canRetry"
                :is-loading="isLoading"
                @retry="handleRetry"
              />
            </div>
          </template>
        </div>

        <footer class="shrink-0 border-t border-border py-2 md:py-3">
          <div class="mx-auto w-full max-w-3xl">
            <AiChatComposer
              :is-loading="isLoading"
              :disabled="isLoadingConversation || canRetry"
              @submit="handleSubmit"
            />

            <p class="mt-2 text-center text-xs text-muted md:mt-3">
              Taskflow AI can make mistakes. Verify important information.
            </p>
          </div>
        </footer>
      </main>

      <Teleport to="body">
        <div
          v-if="isHistoryDrawerOpen"
          class="fixed inset-0 z-40 bg-black/50 md:hidden"
          tabindex="-1"
          @click.self="isHistoryDrawerOpen = false"
        >
          <section
            ref="historyDrawer"
            class="absolute inset-y-0 left-0 flex w-80 max-w-[88vw] flex-col bg-background p-3 shadow-xl"
            aria-label="Conversation history drawer"
            tabindex="-1"
          >
            <div class="flex justify-end pb-2">
              <button
                ref="closeHistoryDrawerButton"
                type="button"
                class="rounded-lg p-2 text-muted hover:bg-sidebar hover:text-foreground"
                aria-label="Close conversation history"
                @click="isHistoryDrawerOpen = false"
              >
                <X :size="18" />
              </button>
            </div>

            <AiConversationHistory
              class="flex min-h-0 flex-1 rounded-2xl"
              :conversations="conversations"
              :active-conversation-id="conversationId"
              :is-loading="isLoadingConversations"
              :is-chat-busy="isLoading"
              :can-retry="canRetry"
              :deleting-conversation-id="deletingConversationId"
              :error="historyPanelError"
              @new-chat="handleNewChat"
              @select="handleSelectConversation"
              @delete="handleRequestDelete"
              @retry-load="handleReloadHistory"
            />
          </section>
        </div>
      </Teleport>
    </div>

    <AiConversationDeleteDialog
      :open="pendingDelete !== null"
      :conversation-title="pendingDelete?.title || 'New conversation'"
      :is-deleting="deletingConversationId !== null"
      :error="deleteError"
      :fallback-focus="aiAssistantHeading"
      @cancel="handleCancelDelete"
      @confirm="handleConfirmDelete"
    />
  </section>
</template>
