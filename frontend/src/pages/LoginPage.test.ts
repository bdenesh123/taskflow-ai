import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getLoginErrorMessage } from "../utils/loginError.js";

vi.mock("vue-router", async (importOriginal) => {
  const vueRouter = await importOriginal<typeof import("vue-router")>();
  return {
    ...vueRouter,
    createWebHistory: () => vueRouter.createMemoryHistory(),
  };
});

import router from "../router/index.js";
import LoginPage from "./LoginPage.vue";

describe("login page", () => {
  beforeEach(async () => {
    vi.stubGlobal("sessionStorage", {
      getItem: () => null,
      setItem: () => undefined,
      removeItem: () => undefined,
    });
    await router.push("/login");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("shows a generic invalid-credentials message for HTTP 401", () => {
    expect(
      getLoginErrorMessage({
        isAxiosError: true,
        response: { status: 401 },
      }),
    ).toBe(
      "Invalid email or password. Please check your credentials and try again.",
    );
  });

  it("links account creation to the existing registration route", async () => {
    const app = createSSRApp(LoginPage);
    app.use(router);

    const html = await renderToString(app);

    expect(html).toContain("Don&#39;t have an account?");
    expect(html).toContain("Create an account");
    expect(html).toContain('href="/register"');
    expect(router.resolve("/register").name).toBe("register");
  });
});
