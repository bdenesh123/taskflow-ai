<script setup lang="ts">
import { LoaderCircle, MessageSquarePlus, Trash2 } from "lucide-vue-next";
import type { AiConversation } from "../../../api/ai.js";

defineProps<{
  conversations: AiConversation[];
  activeConversationId: string | null;
  isLoading: boolean;
  isChatBusy: boolean;
  canRetry: boolean;
  deletingConversationId: string | null;
  error: string | null;
}>();

const emit = defineEmits<{
  "new-chat": [];
  select: [id: string];
  delete: [conversation: AiConversation];
  "retry-load": [];
}>();
</script>

<template>
  <aside
    aria-label="Conversation history"
    class="h-full min-h-0 flex-col overflow-hidden border border-border bg-sidebar"
  >
    <header class="flex shrink-0 items-center justify-between gap-3 p-4">
      <h2 class="text-sm font-semibold">History</h2>
      <button
        type="button"
        :disabled="isChatBusy || canRetry"
        class="inline-flex items-center gap-2 rounded-lg bg-primary px-3 py-2 text-sm font-medium text-primary-foreground transition hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-50"
        @click="emit('new-chat')"
      >
        <MessageSquarePlus :size="16" />
        New Chat
      </button>
    </header>

    <div
      v-if="error"
      role="alert"
      class="mx-3 mb-3 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-foreground"
    >
      <p>{{ error }}</p>
      <button
        type="button"
        class="mt-2 text-xs font-medium underline underline-offset-4"
        @click="emit('retry-load')"
      >
        Reload history
      </button>
    </div>

    <p
      v-if="isLoading && conversations.length > 0"
      role="status"
      class="shrink-0 px-4 pb-2 text-xs text-muted"
    >
      Refreshing history...
    </p>

    <div class="min-h-0 flex-1 overflow-y-auto p-2">
      <div
        v-if="isLoading && conversations.length === 0"
        role="status"
        class="flex items-center justify-center gap-2 px-3 py-8 text-sm text-muted"
      >
        <LoaderCircle :size="16" class="animate-spin" />
        Loading conversations...
      </div>

      <p
        v-else-if="!error && conversations.length === 0"
        class="px-3 py-8 text-center text-sm text-muted"
      >
        No previous conversations.
      </p>

      <ul v-else class="flex flex-col gap-1">
        <li
          v-for="conversation in conversations"
          :key="conversation.id"
          class="flex min-w-0 items-center gap-1"
        >
          <button
            type="button"
            :aria-current="
              conversation.id === activeConversationId ? 'page' : undefined
            "
            :disabled="isChatBusy || canRetry"
            class="min-w-0 flex-1 rounded-lg px-3 py-2.5 text-left text-sm transition hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
            :class="
              conversation.id === activeConversationId
                ? 'bg-background font-medium text-foreground'
                : 'text-muted'
            "
            @click="emit('select', conversation.id)"
          >
            <span class="block truncate">
              {{ conversation.title || "New conversation" }}
            </span>
          </button>

          <button
            type="button"
            :aria-label="`Delete ${conversation.title || 'New conversation'}`"
            :disabled="
              deletingConversationId === conversation.id ||
              (conversation.id === activeConversationId &&
                (isChatBusy || canRetry))
            "
            class="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-muted transition hover:bg-red-500/10 hover:text-red-500 disabled:cursor-not-allowed disabled:opacity-40"
            @click="emit('delete', conversation)"
          >
            <LoaderCircle
              v-if="deletingConversationId === conversation.id"
              :size="16"
              class="animate-spin"
            />
            <Trash2 v-else :size="16" />
          </button>
        </li>
      </ul>
    </div>
  </aside>
</template>
