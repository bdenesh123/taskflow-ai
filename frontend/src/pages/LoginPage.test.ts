import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginErrorAlert from "../components/auth/LoginErrorAlert.vue";
import { getLoginErrorState } from "../utils/loginError.js";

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

  it("shows generic 401 guidance and a registration action", async () => {
    const loginError = getLoginErrorState({
      isAxiosError: true,
      response: { status: 401 },
    });
    const app = createSSRApp(LoginErrorAlert, {
      message: loginError.message,
      showRegistrationGuidance: loginError.showRegistrationGuidance,
    });
    app.use(router);

    const html = await renderToString(app);

    expect(loginError.message).toBe(
      "Invalid email or password. Please check your credentials and try again.",
    );
    expect(loginError.showRegistrationGuidance).toBe(true);
    expect(html).toContain(loginError.message);
    expect(html).toContain("Unable to sign in");
    expect(html).toContain("New to TaskFlow AI?");
    expect(html).toContain('href="/register"');
    expect(html).toContain("Create an account");
    expect(html).not.toContain("bg-primary");
    expect(router.resolve("/register").name).toBe("register");
  });

  it("keeps other login errors generic and without registration guidance", () => {
    expect(
      getLoginErrorState({
        isAxiosError: true,
        response: { status: 500 },
      }),
    ).toEqual({
      message: "Something went wrong. Please try again.",
      showRegistrationGuidance: false,
    });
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
