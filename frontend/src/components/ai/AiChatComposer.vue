<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from "vue";
import { LoaderCircle, Send } from "lucide-vue-next";

const MAX_MESSAGE_LENGTH = 2000;

const props = defineProps<{
  isLoading: boolean;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  submit: [message: string];
}>();

const draft = ref("");
const textarea = ref<HTMLTextAreaElement | null>(null);

const remainingCharacters = computed(
  () => MAX_MESSAGE_LENGTH - draft.value.length,
);

const canSubmit = computed(
  () => draft.value.trim().length > 0 && !props.isLoading && !props.disabled,
);

function resizeTextarea() {
  const element = textarea.value;
  if (!element) return;

  element.style.height = "auto";
  element.style.height = `${Math.min(element.scrollHeight, 160)}px`;
  element.style.overflowY = element.scrollHeight > 160 ? "auto" : "hidden";
}

watch(draft, async () => {
  await nextTick();
  resizeTextarea();
}, { flush: "post" });

onMounted(resizeTextarea);

async function submitMessage() {
  const message = draft.value.trim();

  if (!message || !canSubmit.value) {
    return;
  }

  emit("submit", message);
  draft.value = "";
  await nextTick();
  resizeTextarea();
}
</script>

<template>
  <form
    class="rounded-2xl border border-border bg-surface p-2 shadow-sm sm:p-2.5"
    @submit.prevent="submitMessage"
  >
    <label for="ai-message" class="sr-only"> Message Taskflow AI </label>

    <textarea
      id="ai-message"
      ref="textarea"
      v-model="draft"
      rows="1"
      :maxlength="MAX_MESSAGE_LENGTH"
      :disabled="disabled || isLoading"
      placeholder="Ask Taskflow AI anything..."
      class="min-h-6 w-full resize-none overflow-y-hidden bg-transparent px-2 py-0.5 text-sm leading-5 text-foreground outline-none placeholder:text-muted disabled:cursor-not-allowed disabled:opacity-60"
      @keydown.enter.exact.prevent="submitMessage"
    />

    <div
      class="mt-1.5 flex items-center justify-between border-t border-border pt-2"
    >
      <p class="text-xs text-muted">
        Enter to send · Shift + Enter for a new line
      </p>

      <div class="flex items-center gap-3">
        <span
          class="text-xs tabular-nums"
          :class="remainingCharacters < 100 ? 'text-muted' : 'text-muted'"
        >
          {{ remainingCharacters }}
        </span>

        <button
          type="submit"
          :disabled="!canSubmit"
          class="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-primary-foreground transition hover:opacity-85 disabled:cursor-not-allowed disabled:opacity-40"
          aria-label="Send message"
        >
          <LoaderCircle v-if="isLoading" :size="17" class="animate-spin" />
          <Send v-else :size="17" :stroke-width="1.8" />
        </button>
      </div>
    </div>
  </form>
</template>
