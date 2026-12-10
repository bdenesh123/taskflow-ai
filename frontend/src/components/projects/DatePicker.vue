<script setup lang="ts">
import { computed, ref, toRef } from "vue";
import { CalendarDays } from "lucide-vue-next";
import { useDatePicker } from "../../composables/useDatePicker";

const props = defineProps<{
  modelValue: string | null | undefined;
  id?: string;
  disabled?: boolean;
}>();

const emit = defineEmits<{
  (event: "update:modelValue", value: string | null): void;
}>();

const displayInput = ref<HTMLInputElement | null>(null);
const calendarInput = ref<HTMLInputElement | null>(null);
const errorId = computed(() => (props.id ? `${props.id}-error` : undefined));
const {
  calendarValue,
  displayValue,
  handleCalendarChange: updateCalendarValue,
  handleInput: updateDisplayValue,
  validationError,
} = useDatePicker(
  toRef(props, "modelValue"),
  (value) => emit("update:modelValue", value),
  (message) => displayInput.value?.setCustomValidity(message),
);

function handleInput(event: Event) {
  updateDisplayValue((event.target as HTMLInputElement).value);
}

function handleCalendarChange(event: Event) {
  updateCalendarValue((event.target as HTMLInputElement).value);
}

function openCalendar() {
  calendarInput.value?.showPicker();
}
</script>

<template>
  <div class="relative">
    <input
      ref="displayInput"
      :id="id"
      type="text"
      :value="displayValue === '—' ? '' : displayValue"
      placeholder="DD/MM/YYYY"
      :disabled="disabled"
      maxlength="10"
      :aria-invalid="validationError ? 'true' : undefined"
      :aria-describedby="validationError ? errorId : undefined"
      @input="handleInput"
      :class="[
        'w-full rounded-lg border border-border bg-background px-3 py-2 pr-10 text-foreground placeholder:text-muted focus:outline-none focus:ring-2 focus:ring-muted disabled:cursor-not-allowed disabled:opacity-50',
        validationError ? 'border-red-500' : '',
      ]"
    />

    <p
      v-if="validationError"
      :id="errorId"
      role="alert"
      class="mt-1 text-sm text-red-500"
    >
      {{ validationError }}
    </p>

    <button
      type="button"
      :disabled="disabled"
      @click="openCalendar"
      class="absolute inset-y-0 right-0 flex items-center px-3 text-muted hover:text-foreground disabled:cursor-not-allowed"
      aria-label="Open calendar"
    >
      <CalendarDays :size="18" />
    </button>

    <input
      ref="calendarInput"
      type="date"
      :value="calendarValue"
      @change="handleCalendarChange"
      class="pointer-events-none absolute right-0 top-0 h-0 w-0 opacity-0"
      tabindex="-1"
      aria-hidden="true"
    />
  </div>
</template>
