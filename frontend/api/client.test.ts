import axios, {
  AxiosError,
  AxiosHeaders,
  type AxiosAdapter,
  type AxiosResponse,
} from "axios";
import { createMemoryHistory, createRouter, type Router } from "vue-router";
import { defineComponent } from "vue";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import apiClient, { installAuthResponseInterceptor } from "./client.js";

const TestPage = defineComponent({ render: () => null });

let router: Router;
let removeInterceptor: (() => void) | undefined;
let originalAdapter: typeof apiClient.defaults.adapter;
let originalSessionStorage: PropertyDescriptor | undefined;
let sessionValues: Map<string, string>;
let requestCount = 0;

function installSessionStorageMock() {
  sessionValues = new Map();
  const sessionStorageMock: Storage = {
    get length() {
      return sessionValues.size;
    },
    clear() {
      sessionValues.clear();
    },
    getItem(key) {
      return sessionValues.get(key) ?? null;
    },
    key(index) {
      return Array.from(sessionValues.keys())[index] ?? null;
    },
    removeItem(key) {
      sessionValues.delete(key);
    },
    setItem(key, value) {
      sessionValues.set(key, String(value));
    },
  };

  originalSessionStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "sessionStorage",
  );
  Object.defineProperty(globalThis, "sessionStorage", {
    configurable: true,
    value: sessionStorageMock,
  });
}

function respondWithStatus(status: number) {
  apiClient.defaults.adapter = (async (config) => {
    requestCount += 1;
    const response: AxiosResponse = {
      data: { message: "Request rejected." },
      status,
      statusText: status === 401 ? "Unauthorized" : "Server Error",
      headers: new AxiosHeaders(),
      config,
    };

    throw new AxiosError(
      `Request failed with status code ${status}`,
      status === 401 ? "ERR_BAD_REQUEST" : "ERR_BAD_RESPONSE",
      config,
      undefined,
      response,
    );
  }) as AxiosAdapter;
}

function seedSession() {
  sessionStorage.setItem("taskflow_access_token", "stored-token");
  sessionStorage.setItem("taskflow_user", JSON.stringify({ id: "user-1" }));
}

async function rejectedRequest(request: Promise<unknown>): Promise<unknown> {
  return request.then(
    () => {
      throw new Error("Expected the request to be rejected.");
    },
    (error: unknown) => error,
  );
}

beforeEach(async () => {
  installSessionStorageMock();
  originalAdapter = apiClient.defaults.adapter;
  requestCount = 0;

  router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: "/login", name: "login", component: TestPage },
      { path: "/protected", name: "protected", component: TestPage },
    ],
  });
  await router.push("/protected");
  removeInterceptor = installAuthResponseInterceptor(router);
  respondWithStatus(401);
});

afterEach(() => {
  removeInterceptor?.();
  removeInterceptor = undefined;
  apiClient.defaults.adapter = originalAdapter;

  if (originalSessionStorage) {
    Object.defineProperty(globalThis, "sessionStorage", originalSessionStorage);
  } else {
    Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

describe("shared API client authentication failures", () => {
  it("clears both session values and redirects on a protected 401", async () => {
    seedSession();
    const replaceSpy = vi.spyOn(router, "replace");

    const error = await rejectedRequest(apiClient.get("/projects"));
    await replaceSpy.mock.results[0]?.value;

    expect(axios.isAxiosError(error)).toBe(true);
    expect((error as AxiosError).response?.status).toBe(401);
    expect(sessionStorage.getItem("taskflow_access_token")).toBeNull();
    expect(sessionStorage.getItem("taskflow_user")).toBeNull();
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.name).toBe("login");
    expect(requestCount).toBe(1);
  });

  it("redirects only once when protected requests fail concurrently", async () => {
    seedSession();
    let releaseLoginNavigation!: () => void;
    const navigationGate = new Promise<void>((resolve) => {
      releaseLoginNavigation = resolve;
    });
    const removeNavigationGuard = router.beforeEach(async (to) => {
      if (to.name === "login") {
        await navigationGate;
      }

      return true;
    });
    const replaceSpy = vi.spyOn(router, "replace");

    let errors: unknown[] = [];
    try {
      errors = await Promise.all([
        rejectedRequest(apiClient.get("/projects")),
        rejectedRequest(apiClient.get("/personal-tasks")),
      ]);
      expect(replaceSpy).toHaveBeenCalledTimes(1);
    } finally {
      releaseLoginNavigation();
      removeNavigationGuard();
    }

    await replaceSpy.mock.results[0]?.value;

    expect(errors).toHaveLength(2);
    expect(errors.every((error) => axios.isAxiosError(error))).toBe(true);
    expect(replaceSpy).toHaveBeenCalledTimes(1);
    expect(router.currentRoute.value.name).toBe("login");
    expect(requestCount).toBe(2);
  });

  it("clears a protected session but does not navigate again on the login route", async () => {
    await router.push("/login");
    seedSession();
    const replaceSpy = vi.spyOn(router, "replace");

    const error = await rejectedRequest(apiClient.get("/projects"));

    expect(axios.isAxiosError(error)).toBe(true);
    expect(sessionStorage.getItem("taskflow_access_token")).toBeNull();
    expect(sessionStorage.getItem("taskflow_user")).toBeNull();
    expect(replaceSpy).not.toHaveBeenCalled();
    expect(router.currentRoute.value.name).toBe("login");
  });

  it("preserves login 401 errors for invalid-credentials feedback", async () => {
    await router.push("/login");
    seedSession();
    const replaceSpy = vi.spyOn(router, "replace");

    const error = await rejectedRequest(
      apiClient.post("/auth/login", { email: "wrong@example.com" }),
    );

    expect(axios.isAxiosError(error)).toBe(true);
    expect((error as AxiosError).response?.status).toBe(401);
    expect(sessionStorage.getItem("taskflow_access_token")).toBe(
      "stored-token",
    );
    expect(sessionStorage.getItem("taskflow_user")).not.toBeNull();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("does not globally log out for registration failures", async () => {
    seedSession();
    const replaceSpy = vi.spyOn(router, "replace");

    const conflict = await rejectedRequest(
      apiClient.post("/auth/register", { email: "existing@example.com" }),
    );
    expect((conflict as AxiosError).response?.status).toBe(401);
    expect(sessionStorage.getItem("taskflow_access_token")).toBe(
      "stored-token",
    );

    respondWithStatus(409);
    const registrationError = await rejectedRequest(
      apiClient.post("/auth/register", { email: "existing@example.com" }),
    );

    expect((registrationError as AxiosError).response?.status).toBe(409);
    expect(sessionStorage.getItem("taskflow_access_token")).toBe(
      "stored-token",
    );
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("preserves account-deactivation incorrect-password 401 responses", async () => {
    seedSession();
    const replaceSpy = vi.spyOn(router, "replace");

    const error = await rejectedRequest(
      apiClient.delete("/auth/account", { data: { password: "wrong" } }),
    );

    expect(axios.isAxiosError(error)).toBe(true);
    expect((error as AxiosError).response?.status).toBe(401);
    expect(sessionStorage.getItem("taskflow_access_token")).toBe(
      "stored-token",
    );
    expect(sessionStorage.getItem("taskflow_user")).not.toBeNull();
    expect(replaceSpy).not.toHaveBeenCalled();
  });

  it("does not clear session state or redirect for non-401 responses", async () => {
    seedSession();
    respondWithStatus(500);
    const replaceSpy = vi.spyOn(router, "replace");

    const error = await rejectedRequest(apiClient.get("/projects"));

    expect(axios.isAxiosError(error)).toBe(true);
    expect((error as AxiosError).response?.status).toBe(500);
    expect(sessionStorage.getItem("taskflow_access_token")).toBe(
      "stored-token",
    );
    expect(sessionStorage.getItem("taskflow_user")).not.toBeNull();
    expect(replaceSpy).not.toHaveBeenCalled();
  });
});
