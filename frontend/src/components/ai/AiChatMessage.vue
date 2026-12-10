<script setup lang="ts">
import { Bot, UserRound } from "lucide-vue-next";
import type { AiChatMessage } from "../../composables/useAiChat";

defineProps<{
  message: AiChatMessage;
}>();
</script>

<template>
  <article
    class="flex w-full gap-3"
    :class="message.role === 'user' ? 'justify-end' : 'justify-start'"
  >
    <!-- Assistant avatar -->
    <div
      v-if="message.role === 'assistant'"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface"
      aria-label="Taskflow AI"
    >
      <Bot :size="17" :stroke-width="1.75" />
    </div>

    <!-- Message content -->
    <div
      class="max-w-[85%] space-y-1 sm:max-w-[75%]"
      :class="message.role === 'user' ? 'items-end' : 'items-start'"
    >
      <p class="px-1 text-xs font-medium text-muted">
        {{ message.role === "user" ? "You" : "Taskflow AI" }}
      </p>

      <div
        class="rounded-2xl px-4 py-3 text-sm leading-6"
        :class="
          message.role === 'user'
            ? 'rounded-br-md bg-primary text-primary-foreground'
            : 'rounded-bl-md border border-border bg-surface text-foreground'
        "
      >
        <p class="whitespace-pre-wrap break-words">{{ message.content }}</p>
      </div>
    </div>

    <!-- User avatar -->
    <div
      v-if="message.role === 'user'"
      class="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"
      aria-label="You"
    >
      <UserRound :size="17" :stroke-width="1.75" />
    </div>
  </article>
</template>
