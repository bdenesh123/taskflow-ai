<script setup lang="ts">
import { AlertCircle, RotateCcw } from "lucide-vue-next";

defineProps<{
  message: string | null;
  canRetry: boolean;
  isLoading: boolean;
}>();

const emit = defineEmits<{
  retry: [];
}>();
</script>

<template>
  <div
    v-if="message"
    role="alert"
    class="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-4"
  >
    <AlertCircle :size="18" class="mt-0.5 shrink-0 text-red-500" />

    <div class="min-w-0 flex-1 space-y-2">
      <p class="text-sm leading-5 text-foreground">
        {{ message }}
      </p>

      <button
        v-if="canRetry"
        type="button"
        :disabled="isLoading"
        class="inline-flex items-center gap-2 text-sm font-medium text-foreground underline-offset-4 transition hover:underline disabled:cursor-not-allowed disabled:opacity-50"
        @click="emit('retry')"
      >
        <RotateCcw :size="14" />
        Retry message
      </button>
    </div>
  </div>
</template>
