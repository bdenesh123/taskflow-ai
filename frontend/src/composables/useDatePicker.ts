import { computed, ref, watch, type Ref } from "vue";
import { formatDate, parseDisplayDate } from "../utils/date.js";

export const INVALID_DATE_MESSAGE = "Enter a valid date in DD/MM/YYYY format.";

export function useDatePicker(
  modelValue: Readonly<Ref<string | null | undefined>>,
  emit: (value: string | null) => void,
  setNativeValidity: (message: string) => void,
) {
  const displayValue = ref(formatDate(modelValue.value));
  const validationError = ref("");
  const calendarValue = computed(() => modelValue.value ?? "");

  function clearValidation() {
    validationError.value = "";
    setNativeValidity("");
  }

  watch(
    modelValue,
    (value) => {
      displayValue.value = formatDate(value);
      clearValidation();
    },
    { flush: "sync" },
  );

  function handleInput(value: string) {
    displayValue.value = value;

    if (!value.trim()) {
      displayValue.value = "";
      clearValidation();
      emit(null);
      return;
    }

    const parsedDate = parseDisplayDate(value);

    if (!parsedDate) {
      validationError.value = INVALID_DATE_MESSAGE;
      setNativeValidity(INVALID_DATE_MESSAGE);
      return;
    }

    clearValidation();
    emit(parsedDate);
  }

  function handleCalendarChange(value: string) {
    if (!value) {
      displayValue.value = "";
      clearValidation();
      emit(null);
      return;
    }

    displayValue.value = formatDate(value);
    clearValidation();
    emit(value);
  }

  return {
    calendarValue,
    displayValue,
    handleCalendarChange,
    handleInput,
    validationError,
  };
}
