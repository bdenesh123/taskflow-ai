<script setup lang="ts">
defineProps<{
  taskTitle: string;
  isCompleted: boolean;
  isPending: boolean;
  error: string | null;
}>();

defineEmits<{
  toggle: [];
}>();
</script>

<template>
  <div class="flex flex-col items-end gap-2">
    <input
      type="checkbox"
      :checked="isCompleted"
      :disabled="isPending"
      class="h-4 w-4 shrink-0 cursor-pointer accent-primary disabled:cursor-not-allowed disabled:opacity-50"
      :aria-label="`Mark ${taskTitle} as ${isCompleted ? 'incomplete' : 'completed'}`"
      @change="$emit('toggle')"
    />

    <p
      v-if="error"
      role="alert"
      class="max-w-48 text-right text-xs text-red-500"
    >
      {{ error }}
    </p>
  </div>
</template>
