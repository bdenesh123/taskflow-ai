import {
  effectScope,
  nextTick,
  ref,
  shallowRef,
  type EffectScope,
  type Ref,
} from "vue";
import accountSettingsSource from "../pages/AccountSettingsPage.vue?raw";
import conversationDeleteDialogSource from "../components/ai/AiConversationDeleteDialog.vue?raw";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useOverlayFocus } from "./useOverlayFocus";

type TestElement = {
  attributes: Map<string, string>;
  children: TestElement[];
  display: string;
  disabled: boolean;
  isConnected: boolean;
  parentElement: TestElement | null;
  tabIndex: number;
  visibility: string;
  contains(element: Element): boolean;
  focus: ReturnType<typeof vi.fn>;
  getAttribute(name: string): string | null;
  getClientRects(): object[];
  hasAttribute(name: string): boolean;
  matches(selector: string): boolean;
  ownerDocument: Document;
  querySelectorAll(selector: string): TestElement[];
  removeAttribute(name: string): void;
  setAttribute(name: string, value: string): void;
};

const scopes: EffectScope[] = [];
const eventListeners = new Map<string, EventListener>();
let documentStub: {
  activeElement: Element | null;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
};

function createElement(
  options: {
    children?: TestElement[];
    visible?: boolean;
    display?: string;
    tabIndex?: number;
    visibility?: string;
  } = {},
): TestElement {
  const attributes = new Map<string, string>();
  const children = options.children ?? [];
  let element: TestElement;
  if (options.tabIndex !== undefined) {
    attributes.set("tabindex", String(options.tabIndex));
  }

  for (const child of children) {
    child.parentElement = null;
  }

  element = {
    attributes,
    children,
    display: options.display ?? "block",
    disabled: false,
    isConnected: true,
    parentElement: null,
    tabIndex: options.tabIndex ?? 0,
    visibility: options.visibility ?? "visible",
    contains(candidate) {
      return (
        candidate === (element as unknown as Element) ||
        children.some(
          (child) =>
            child === (candidate as unknown as TestElement) ||
            child.contains(candidate),
        )
      );
    },
    focus: vi.fn(() => {
      documentStub.activeElement = element as unknown as Element;
    }),
    ownerDocument: documentStub as unknown as Document,
    getAttribute(name) {
      return attributes.get(name) ?? null;
    },
    getClientRects() {
      return options.visible === false ? [] : [{}];
    },
    hasAttribute(name) {
      return attributes.has(name) || (name === "disabled" && element.disabled);
    },
    matches(selector) {
      return selector === ":disabled" && element.disabled;
    },
    querySelectorAll(_selector) {
      return children.flatMap((child) => [
        child,
        ...child.querySelectorAll("*"),
      ]);
    },
    removeAttribute(name) {
      attributes.delete(name);
    },
    setAttribute(name, value) {
      attributes.set(name, value);
    },
  };

  for (const child of children) {
    child.parentElement = element;
  }

  return element;
}

function mountFocusManager(
  isOpen: Ref<boolean>,
  container: TestElement,
  initialFocus?: TestElement,
  fallbackFocus?: TestElement,
  onEscape?: () => void,
) {
  const scope = effectScope();
  scopes.push(scope);
  scope.run(() => {
    useOverlayFocus({
      isOpen,
      container: shallowRef(container as unknown as HTMLElement),
      initialFocus: initialFocus
        ? shallowRef(initialFocus as unknown as HTMLElement)
        : undefined,
      fallbackFocus: shallowRef(
        (fallbackFocus ?? null) as unknown as HTMLElement | null,
      ),
      onEscape,
    });
  });
  return scope;
}

function dispatchTab(shiftKey = false) {
  const handler = eventListeners.get("keydown");
  expect(handler).toBeDefined();

  const event = {
    key: "Tab",
    shiftKey,
    preventDefault: vi.fn(),
  } as unknown as KeyboardEvent;
  handler?.(event);
  return event;
}

function dispatchEscape() {
  const handler = eventListeners.get("keydown");
  expect(handler).toBeDefined();

  const event = {
    key: "Escape",
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent;
  handler?.(event);
  return event;
}

describe("useOverlayFocus", () => {
  beforeEach(() => {
    eventListeners.clear();
    documentStub = {
      activeElement: null,
      addEventListener: vi.fn(
        (type: string, listener: EventListenerOrEventListenerObject) => {
          if (typeof listener === "function") {
            eventListeners.set(type, listener);
          }
        },
      ),
      removeEventListener: vi.fn((type: string) => {
        eventListeners.delete(type);
      }),
    };
    vi.stubGlobal("document", documentStub as unknown as Document);
    vi.stubGlobal("getComputedStyle", (element: TestElement) => ({
      display: element.display,
      visibility: element.visibility,
    }));
  });

  afterEach(() => {
    scopes.splice(0).forEach((scope) => scope.stop());
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("moves focus to the explicitly selected initial control", async () => {
    const opener = createElement();
    const first = createElement();
    const preferred = createElement();
    documentStub.activeElement = opener as unknown as Element;
    const open = ref(false);
    mountFocusManager(
      open,
      createElement({ children: [first, preferred] }),
      preferred,
    );

    open.value = true;
    await nextTick();

    expect(documentStub.activeElement).toBe(preferred);
  });

  it("contains forward and reverse Tab navigation", async () => {
    const first = createElement();
    const last = createElement();
    const open = ref(false);
    mountFocusManager(open, createElement({ children: [first, last] }), first);

    open.value = true;
    await nextTick();

    documentStub.activeElement = last as unknown as Element;
    const forwardTab = dispatchTab();
    expect(forwardTab.preventDefault).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(first);

    documentStub.activeElement = first as unknown as Element;
    const reverseTab = dispatchTab(true);
    expect(reverseTab.preventDefault).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(last);
  });

  it("restores focus to the opener and removes its key listener when closed", async () => {
    const opener = createElement();
    const control = createElement();
    documentStub.activeElement = opener as unknown as Element;
    const open = ref(false);
    mountFocusManager(open, createElement({ children: [control] }), control);

    open.value = true;
    await nextTick();
    expect(documentStub.activeElement).toBe(control);

    open.value = false;
    await nextTick();

    expect(documentStub.activeElement).toBe(opener);
    expect(eventListeners.has("keydown")).toBe(false);
    expect(documentStub.removeEventListener).toHaveBeenCalledOnce();
  });

  it.each(["dialog", "drawer"])(
    "closes a normal %s on Escape and restores focus",
    async () => {
      const opener = createElement();
      const control = createElement();
      documentStub.activeElement = opener as unknown as Element;
      const open = ref(false);
      mountFocusManager(
        open,
        createElement({ children: [control] }),
        control,
        undefined,
        () => {
          open.value = false;
        },
      );

      open.value = true;
      await nextTick();
      const event = dispatchEscape();
      await nextTick();

      expect(open.value).toBe(false);
      expect(event.preventDefault).toHaveBeenCalledOnce();
      expect(event.stopPropagation).toHaveBeenCalledOnce();
      expect(documentStub.activeElement).toBe(opener);
      expect(eventListeners.has("keydown")).toBe(false);
      expect(documentStub.removeEventListener).toHaveBeenCalledOnce();
    },
  );

  it.each(["account deactivation", "conversation deletion"])(
    "consumes Escape without dismissing during %s",
    async () => {
      const open = ref(false);
      const isOperationPending = ref(true);
      const dismiss = vi.fn(() => {
        if (isOperationPending.value) return;
        open.value = false;
      });
      mountFocusManager(
        open,
        createElement({ children: [createElement()] }),
        undefined,
        createElement({ tabIndex: -1 }),
        dismiss,
      );

      open.value = true;
      await nextTick();
      const blockedEscape = dispatchEscape();

      expect(dismiss).toHaveBeenCalledOnce();
      expect(open.value).toBe(true);
      expect(blockedEscape.preventDefault).toHaveBeenCalledOnce();
      expect(blockedEscape.stopPropagation).toHaveBeenCalledOnce();

      isOperationPending.value = false;
      const allowedEscape = dispatchEscape();
      await nextTick();

      expect(open.value).toBe(false);
      expect(allowedEscape.preventDefault).toHaveBeenCalledOnce();
    },
  );

  it("uses the fallback when the original opener was removed", async () => {
    const opener = createElement();
    const fallback = createElement({ tabIndex: -1 });
    documentStub.activeElement = opener as unknown as Element;
    const open = ref(false);
    mountFocusManager(
      open,
      createElement({ children: [createElement()] }),
      undefined,
      fallback,
    );

    open.value = true;
    await nextTick();
    opener.isConnected = false;
    open.value = false;
    await nextTick();

    expect(opener.focus).not.toHaveBeenCalled();
    expect(documentStub.activeElement).toBe(fallback);
  });

  it("uses the fallback when the original opener becomes disabled", async () => {
    const opener = createElement();
    const fallback = createElement({ tabIndex: -1 });
    documentStub.activeElement = opener as unknown as Element;
    const open = ref(false);
    mountFocusManager(
      open,
      createElement({ children: [createElement()] }),
      undefined,
      fallback,
    );

    open.value = true;
    await nextTick();
    opener.disabled = true;
    open.value = false;
    await nextTick();

    expect(opener.focus).not.toHaveBeenCalled();
    expect(documentStub.activeElement).toBe(fallback);
  });

  it("cleans up without restoring focus when its scope is disposed", async () => {
    const opener = createElement();
    const control = createElement();
    documentStub.activeElement = opener as unknown as Element;
    const open = ref(false);
    const scope = mountFocusManager(
      open,
      createElement({ children: [control] }),
      control,
    );

    open.value = true;
    await nextTick();
    scope.stop();

    expect(documentStub.activeElement).toBe(control);
    expect(eventListeners.has("keydown")).toBe(false);
    expect(documentStub.removeEventListener).toHaveBeenCalledOnce();
  });

  it("focuses and traps on the container when there are no focusable children", async () => {
    const container = createElement({ tabIndex: -1 });
    const open = ref(false);
    mountFocusManager(
      open,
      container,
      undefined,
      createElement({ tabIndex: -1 }),
    );

    open.value = true;
    await nextTick();
    expect(documentStub.activeElement).toBe(container);

    const forwardTab = dispatchTab();
    const reverseTab = dispatchTab(true);

    expect(forwardTab.preventDefault).toHaveBeenCalledOnce();
    expect(reverseTab.preventDefault).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(container);
  });

  it("lets only the topmost overlay trap focus and restores to the underlying overlay", async () => {
    const parentFirst = createElement();
    const parentLast = createElement();
    const parent = createElement({ children: [parentFirst, parentLast] });
    const parentOpen = ref(false);
    mountFocusManager(parentOpen, parent, parentFirst, parentFirst);
    parentOpen.value = true;
    await nextTick();

    const childControl = createElement();
    const childOpen = ref(false);
    mountFocusManager(
      childOpen,
      createElement({ children: [childControl] }),
      childControl,
      parentFirst,
    );
    childOpen.value = true;
    await nextTick();

    const parentFocusCount = parentFirst.focus.mock.calls.length;
    documentStub.activeElement = childControl as unknown as Element;
    const tab = dispatchTab();

    expect(tab.preventDefault).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(childControl);
    expect(parentFirst.focus).toHaveBeenCalledTimes(parentFocusCount);

    childOpen.value = false;
    await nextTick();
    expect(documentStub.activeElement).toBe(parentFirst);

    documentStub.activeElement = parentLast as unknown as Element;
    dispatchTab();
    expect(documentStub.activeElement).toBe(parentFirst);
  });

  it("closes only the topmost overlay on Escape, then the parent on the next Escape", async () => {
    const pageFallback = createElement({ tabIndex: -1 });
    const parentFirst = createElement();
    const parentLast = createElement();
    const parent = createElement({ children: [parentFirst, parentLast] });
    const parentOpen = ref(false);
    const parentEscape = vi.fn(() => {
      parentOpen.value = false;
    });
    mountFocusManager(
      parentOpen,
      parent,
      parentFirst,
      pageFallback,
      parentEscape,
    );
    parentOpen.value = true;
    await nextTick();

    const childControl = createElement();
    const childOpen = ref(false);
    const childEscape = vi.fn(() => {
      childOpen.value = false;
    });
    mountFocusManager(
      childOpen,
      createElement({ children: [childControl] }),
      childControl,
      pageFallback,
      childEscape,
    );
    childOpen.value = true;
    await nextTick();

    const childEvent = dispatchEscape();
    await nextTick();

    expect(childOpen.value).toBe(false);
    expect(parentOpen.value).toBe(true);
    expect(childEscape).toHaveBeenCalledOnce();
    expect(parentEscape).not.toHaveBeenCalled();
    expect(childEvent.preventDefault).toHaveBeenCalledOnce();
    expect(childEvent.stopPropagation).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(parentFirst);

    dispatchEscape();
    await nextTick();

    expect(parentOpen.value).toBe(false);
    expect(parentEscape).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(pageFallback);
    expect(eventListeners.has("keydown")).toBe(false);
  });

  it("uses a page fallback when a child and its parent overlay both close", async () => {
    const pageFallback = createElement({ tabIndex: -1 });
    const deleteTrigger = createElement();
    const parent = createElement({ children: [deleteTrigger] });
    const parentOpen = ref(false);
    mountFocusManager(parentOpen, parent, deleteTrigger, pageFallback);
    parentOpen.value = true;
    await nextTick();

    const childOpen = ref(false);
    mountFocusManager(
      childOpen,
      createElement({ children: [createElement()] }),
      undefined,
      pageFallback,
    );
    childOpen.value = true;
    await nextTick();

    parentOpen.value = false;
    childOpen.value = false;
    deleteTrigger.isConnected = false;
    await nextTick();

    expect(documentStub.activeElement).toBe(pageFallback);
  });

  it("excludes disabled and hidden controls and controls under hidden or inert ancestors", async () => {
    const disabled = createElement();
    disabled.disabled = true;
    const hiddenAttribute = createElement();
    hiddenAttribute.setAttribute("hidden", "");
    const hiddenStyle = createElement({ visibility: "hidden" });
    const ariaHiddenControl = createElement();
    const ariaHiddenParent = createElement({ children: [ariaHiddenControl] });
    ariaHiddenParent.setAttribute("aria-hidden", "true");
    const inertControl = createElement();
    const inertParent = createElement({ children: [inertControl] });
    inertParent.setAttribute("inert", "");
    const visible = createElement();
    const container = createElement({
      children: [
        disabled,
        hiddenAttribute,
        hiddenStyle,
        ariaHiddenParent,
        inertParent,
        visible,
      ],
    });
    const open = ref(false);
    mountFocusManager(
      open,
      container,
      undefined,
      createElement({ tabIndex: -1 }),
    );

    open.value = true;
    await nextTick();

    expect(documentStub.activeElement).toBe(visible);
    documentStub.activeElement = visible as unknown as Element;
    const tab = dispatchTab();
    expect(tab.preventDefault).toHaveBeenCalledOnce();
    expect(documentStub.activeElement).toBe(visible);
    expect(disabled.focus).not.toHaveBeenCalled();
    expect(hiddenAttribute.focus).not.toHaveBeenCalled();
    expect(hiddenStyle.focus).not.toHaveBeenCalled();
    expect(ariaHiddenControl.focus).not.toHaveBeenCalled();
    expect(inertControl.focus).not.toHaveBeenCalled();
  });
});

describe("AccountSettingsPage focus target", () => {
  it("associates the initial-focus ref with the Cancel button", () => {
    const cancelButton = accountSettingsSource.match(
      /<button\b(?=[^>]*ref="cancelDeactivationButton")[^>]*>[\s\S]*?<\/button>/,
    )?.[0];

    expect(cancelButton).toContain("Cancel");
  });

  it("uses the guarded close handler for Escape", () => {
    expect(accountSettingsSource).toMatch(/onEscape:\s*closeDeactivateModal/);
    expect(accountSettingsSource).toMatch(
      /function closeDeactivateModal\(\)\s*\{\s*if \(isLoading\.value\) return;/,
    );
  });
});

describe("AiConversationDeleteDialog Escape handling", () => {
  it("uses the guarded dismiss handler and no element-level Escape listener", () => {
    expect(conversationDeleteDialogSource).toMatch(/onEscape:\s*dismiss/);
    expect(conversationDeleteDialogSource).toMatch(
      /function dismiss\(\)\s*\{\s*if \(!props\.isDeleting\)/,
    );
    expect(conversationDeleteDialogSource).not.toMatch(/@keydown\.esc/);
  });
});
