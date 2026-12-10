<script setup lang="ts">
import { ref, toRef } from "vue";
import { useOverlayFocus } from "../../composables/useOverlayFocus";

const props = withDefaults(
  defineProps<{
    open: boolean;
    conversationTitle: string;
    isDeleting: boolean;
    error: string | null;
    fallbackFocus?: HTMLElement | null;
  }>(),
  {
    fallbackFocus: null,
  },
);

const emit = defineEmits<{
  cancel: [];
  confirm: [];
}>();

const dialogElement = ref<HTMLElement | null>(null);
const cancelButton = ref<HTMLButtonElement | null>(null);

useOverlayFocus({
  isOpen: toRef(props, "open"),
  container: dialogElement,
  initialFocus: cancelButton,
  fallbackFocus: toRef(props, "fallbackFocus"),
  onEscape: dismiss,
});

function dismiss() {
  if (!props.isDeleting) {
    emit("cancel");
  }
}
</script>

<template>
  <Teleport to="body">
    <div
      v-if="open"
      class="fixed inset-0 z-[60] flex items-center justify-center bg-black/50 p-4"
      @click.self="dismiss"
    >
      <section
        ref="dialogElement"
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-conversation-title"
        aria-describedby="delete-conversation-description"
        tabindex="-1"
        class="w-full max-w-md rounded-2xl border border-border bg-surface p-6 shadow-xl"
      >
        <h2
          id="delete-conversation-title"
          class="text-lg font-semibold text-foreground"
        >
          Delete conversation?
        </h2>

        <p
          id="delete-conversation-description"
          class="mt-2 text-sm leading-6 text-muted"
        >
          "{{ conversationTitle }}" will be permanently deleted, including its
          messages. This action cannot be undone.
        </p>

        <p
          v-if="error"
          role="alert"
          class="mt-4 rounded-lg border border-red-500/20 bg-red-500/5 p-3 text-sm text-foreground"
        >
          {{ error }}
        </p>

        <div class="mt-6 flex justify-end gap-3">
          <button
            ref="cancelButton"
            type="button"
            :disabled="isDeleting"
            class="rounded-lg border border-border px-4 py-2.5 text-sm font-medium text-foreground transition-colors hover:bg-background disabled:cursor-not-allowed disabled:opacity-50"
            @click="dismiss"
          >
            Cancel
          </button>
          <button
            type="button"
            :disabled="isDeleting"
            class="rounded-lg bg-red-600 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-red-700 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-600 disabled:cursor-not-allowed disabled:opacity-50"
            @click="emit('confirm')"
          >
            {{ isDeleting ? "Deleting..." : "Delete" }}
          </button>
        </div>
      </section>
    </div>
  </Teleport>
</template>
