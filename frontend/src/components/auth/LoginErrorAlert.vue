<script setup lang="ts">
import { AlertCircle } from "lucide-vue-next";

defineProps<{
  message: string;
  showRegistrationGuidance: boolean;
}>();
</script>

<template>
  <div
    role="alert"
    class="flex items-start gap-3 rounded-xl border border-red-500/20 bg-red-500/5 p-3"
  >
    <AlertCircle :size="17" class="mt-0.5 shrink-0 text-red-500" />

    <div class="min-w-0 flex-1 space-y-1">
      <h2 class="text-sm font-medium text-foreground">Unable to sign in</h2>
      <p class="text-sm leading-5 text-muted">{{ message }}</p>

      <p v-if="showRegistrationGuidance" class="text-sm leading-5 text-muted">
        New to TaskFlow AI?
        <RouterLink
          to="/register"
          class="font-medium text-foreground underline-offset-4 hover:underline"
        >
          Create an account </RouterLink
        >.
      </p>
    </div>
  </div>
</template>
