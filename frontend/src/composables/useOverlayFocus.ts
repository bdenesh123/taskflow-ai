import { nextTick, onScopeDispose, watch, type Ref } from "vue";

type OverlayFocusOptions = {
  isOpen: Readonly<Ref<boolean>>;
  container: Readonly<Ref<HTMLElement | null>>;
  initialFocus?: Readonly<Ref<HTMLElement | null>>;
  fallbackFocus: Readonly<Ref<HTMLElement | null>>;
  onEscape?: () => void;
};

type OverlaySession = {
  container: Readonly<Ref<HTMLElement | null>>;
  initialFocus?: Readonly<Ref<HTMLElement | null>>;
  fallbackFocus: Readonly<Ref<HTMLElement | null>>;
  onEscape?: () => void;
  opener: HTMLElement | null;
};

const focusableSelector = [
  "a[href]",
  "area[href]",
  "button",
  "input:not([type='hidden'])",
  "select",
  "textarea",
  "[tabindex]",
].join(",");

const activeOverlays: OverlaySession[] = [];
let listeningDocument: Document | null = null;

function isHiddenOrInert(element: HTMLElement): boolean {
  for (
    let ancestor: HTMLElement | null = element;
    ancestor;
    ancestor = ancestor.parentElement
  ) {
    if (
      ancestor.hasAttribute("hidden") ||
      ancestor.hasAttribute("inert") ||
      ancestor.getAttribute("aria-hidden") === "true"
    ) {
      return true;
    }

    const style = getComputedStyle(ancestor);
    if (style.display === "none" || style.visibility !== "visible") {
      return true;
    }
  }
  return false;
}

function isVisibleAndEnabled(element: HTMLElement): boolean {
  return (
    element.isConnected &&
    !element.matches(":disabled") &&
    !isHiddenOrInert(element) &&
    element.getClientRects().length > 0
  );
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(focusableSelector),
  ).filter((element) => element.tabIndex >= 0 && isVisibleAndEnabled(element));
}

function tryFocusElement(
  element: HTMLElement | null,
  requireTabbable: boolean,
): boolean {
  if (!element || !isVisibleAndEnabled(element)) return false;
  if (requireTabbable && element.tabIndex < 0) return false;
  if (
    !requireTabbable &&
    element.tabIndex < 0 &&
    !element.hasAttribute("tabindex")
  ) {
    return false;
  }

  element.focus({ preventScroll: true });
  return element.ownerDocument.activeElement === element;
}

function focusContainer(container: HTMLElement) {
  if (!container.hasAttribute("tabindex")) {
    container.setAttribute("tabindex", "-1");
  }
  tryFocusElement(container, false);
}

function focusFirstAvailable(
  candidates: (HTMLElement | null | undefined)[],
): boolean {
  for (const candidate of candidates) {
    if (tryFocusElement(candidate ?? null, false)) return true;
  }
  return false;
}

function getOverlayFallbackTargets(
  overlay: OverlaySession | undefined,
): (HTMLElement | null | undefined)[] {
  const container = overlay?.container.value;
  if (!overlay || !container) return [];

  return [
    overlay.initialFocus?.value,
    ...getFocusableElements(container),
    container,
  ];
}

function handleDocumentKeydown(event: KeyboardEvent) {
  const activeOverlay = activeOverlays[activeOverlays.length - 1];
  if (event.key === "Escape" && activeOverlay) {
    event.preventDefault();
    event.stopPropagation();
    activeOverlay.onEscape?.();
    return;
  }

  if (event.key !== "Tab") return;

  const container = activeOverlay?.container.value;
  if (!activeOverlay || !container) return;

  const focusableElements = getFocusableElements(container);
  if (focusableElements.length === 0) {
    event.preventDefault();
    focusContainer(container);
    return;
  }

  const first = focusableElements[0];
  const last = focusableElements[focusableElements.length - 1];
  const activeElement = listeningDocument?.activeElement;

  if (!activeElement || !container.contains(activeElement)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus({ preventScroll: true });
  } else if (
    event.shiftKey &&
    (activeElement === first || activeElement === container)
  ) {
    event.preventDefault();
    last.focus({ preventScroll: true });
  } else if (!event.shiftKey && activeElement === last) {
    event.preventDefault();
    first.focus({ preventScroll: true });
  }
}

function addSession(session: OverlaySession) {
  if (typeof document === "undefined") return;

  activeOverlays.push(session);
  if (!listeningDocument) {
    listeningDocument = document;
    listeningDocument.addEventListener("keydown", handleDocumentKeydown, true);
  }
}

function removeSession(
  session: OverlaySession,
  restoreFocus: boolean,
  canRestoreFocus: () => boolean,
) {
  const index = activeOverlays.indexOf(session);
  if (index === -1) return;

  const wasTopmost = index === activeOverlays.length - 1;
  const opener = session.opener;
  session.opener = null;
  activeOverlays.splice(index, 1);

  if (activeOverlays.length === 0 && listeningDocument) {
    listeningDocument.removeEventListener(
      "keydown",
      handleDocumentKeydown,
      true,
    );
    listeningDocument = null;
  }

  if (!restoreFocus || !wasTopmost) return;

  const underlyingOverlay = activeOverlays[activeOverlays.length - 1];
  void nextTick().then(() => {
    if (!canRestoreFocus()) return;
    if (activeOverlays[activeOverlays.length - 1] !== underlyingOverlay) {
      return;
    }

    const fallbackTargets = underlyingOverlay
      ? getOverlayFallbackTargets(underlyingOverlay)
      : [session.fallbackFocus.value];
    focusFirstAvailable([opener, ...fallbackTargets]);
  });
}

export function useOverlayFocus({
  isOpen,
  container,
  initialFocus,
  fallbackFocus,
  onEscape,
}: OverlayFocusOptions) {
  let session: OverlaySession | null = null;
  let scopeDisposed = false;

  function openOverlay() {
    if (session || scopeDisposed || typeof document === "undefined") return;

    const activeElement = document.activeElement;
    session = {
      container,
      initialFocus,
      fallbackFocus,
      onEscape,
      opener:
        activeElement &&
        typeof (activeElement as HTMLElement).focus === "function"
          ? (activeElement as HTMLElement)
          : null,
    };
    const openedSession = session;
    addSession(openedSession);

    void nextTick().then(() => {
      if (
        session !== openedSession ||
        activeOverlays[activeOverlays.length - 1] !== openedSession
      ) {
        return;
      }

      const overlayContainer = container.value;
      if (!overlayContainer) return;

      const focusableElements = getFocusableElements(overlayContainer);
      const preferredTarget = initialFocus?.value;
      if (preferredTarget && focusableElements.includes(preferredTarget)) {
        preferredTarget.focus({ preventScroll: true });
      } else {
        focusableElements[0]?.focus({ preventScroll: true });
        if (focusableElements.length === 0) {
          focusContainer(overlayContainer);
        }
      }
    });
  }

  function closeOverlay(restoreFocus: boolean) {
    if (!session) return;
    const closingSession = session;
    session = null;
    removeSession(closingSession, restoreFocus, () => !scopeDisposed);
  }

  watch(
    isOpen,
    (open) => {
      if (open) {
        openOverlay();
      } else {
        closeOverlay(true);
      }
    },
    { flush: "sync" },
  );

  if (isOpen.value) {
    openOverlay();
  }

  onScopeDispose(() => {
    scopeDisposed = true;
    closeOverlay(false);
  });
}
