<script setup lang="ts">
defineProps<{
  message: string;
  showRegistrationGuidance: boolean;
}>();
</script>

<template>
  <div role="alert" class="space-y-2 text-sm text-red-600 dark:text-red-400">
    <p>{{ message }}</p>

    <div v-if="showRegistrationGuidance" class="space-y-2">
      <p class="text-foreground">
        If you're new to Taskflow AI, create an account to get started.
      </p>
      <RouterLink
        to="/register"
        class="inline-flex rounded-lg bg-primary px-4 py-2 font-medium text-primary-foreground transition hover:opacity-85"
      >
        Create an account
      </RouterLink>
    </div>
  </div>
</template>
