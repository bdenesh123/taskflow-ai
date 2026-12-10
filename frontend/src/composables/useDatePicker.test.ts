import { effectScope, ref } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INVALID_DATE_MESSAGE, useDatePicker } from "./useDatePicker.js";

describe("useDatePicker", () => {
  let stopScope: (() => void) | undefined;

  afterEach(() => {
    stopScope?.();
    stopScope = undefined;
  });

  function createDatePicker(initialValue: string | null) {
    const modelValue = ref<string | null>(initialValue);
    const emittedValues: (string | null)[] = [];
    const setNativeValidity = vi.fn();
    const scope = effectScope();
    const picker = scope.run(() =>
      useDatePicker(
        modelValue,
        (value) => {
          emittedValues.push(value);
          modelValue.value = value;
        },
        setNativeValidity,
      ),
    );

    if (!picker) {
      throw new Error("Date picker scope did not initialize.");
    }

    stopScope = () => scope.stop();

    return { emittedValues, modelValue, picker, setNativeValidity };
  }

  it("blocks invalid input while preserving valid model values for correction", () => {
    const { emittedValues, modelValue, picker, setNativeValidity } =
      createDatePicker("2026-03-14");

    picker.handleInput("31/02/2026");

    expect(picker.displayValue.value).toBe("31/02/2026");
    expect(picker.validationError.value).toBe(INVALID_DATE_MESSAGE);
    expect(setNativeValidity).toHaveBeenLastCalledWith(INVALID_DATE_MESSAGE);
    expect(modelValue.value).toBe("2026-03-14");
    expect(emittedValues).toEqual([]);

    picker.handleInput("15/03/2026");

    expect(picker.validationError.value).toBe("");
    expect(setNativeValidity).toHaveBeenLastCalledWith("");
    expect(modelValue.value).toBe("2026-03-15");
    expect(emittedValues).toEqual(["2026-03-15"]);
  });

  it("allows an empty optional date and clears native validity", () => {
    const { modelValue, picker, setNativeValidity } =
      createDatePicker("2026-03-14");

    picker.handleInput("03/");
    expect(picker.validationError.value).toBe(INVALID_DATE_MESSAGE);

    picker.handleInput("");

    expect(picker.validationError.value).toBe("");
    expect(setNativeValidity).toHaveBeenLastCalledWith("");
    expect(modelValue.value).toBeNull();
  });

  it("clears invalid input when a calendar date is selected", () => {
    const { modelValue, picker, setNativeValidity } =
      createDatePicker("2026-03-14");

    picker.handleInput("03/");
    picker.handleCalendarChange("2026-04-02");

    expect(picker.displayValue.value).toBe("02/04/2026");
    expect(picker.validationError.value).toBe("");
    expect(setNativeValidity).toHaveBeenLastCalledWith("");
    expect(modelValue.value).toBe("2026-04-02");
  });

  it("synchronizes text and validity when the parent model changes", () => {
    const { modelValue, picker, setNativeValidity } =
      createDatePicker("2026-03-14");

    picker.handleInput("03/");
    modelValue.value = "2026-04-02";

    expect(picker.displayValue.value).toBe("02/04/2026");
    expect(picker.validationError.value).toBe("");
    expect(setNativeValidity).toHaveBeenLastCalledWith("");

    modelValue.value = null;

    expect(picker.displayValue.value).toBe("—");
    expect(picker.validationError.value).toBe("");
    expect(setNativeValidity).toHaveBeenLastCalledWith("");
  });
});
