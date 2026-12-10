import { createSSRApp } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("vue-router", async (importOriginal) => {
  const vueRouter = await importOriginal<typeof import("vue-router")>();
  return {
    ...vueRouter,
    createWebHistory: () => vueRouter.createMemoryHistory(),
  };
});

import router from "./index.js";
import AppLayout from "../layouts/AppLayout.vue";
import NotFoundPage from "../pages/NotFoundPage.vue";
import ProjectDetailsPage from "../pages/ProjectDetailsPage.vue";

let sessionValues: Map<string, string>;

function authenticate() {
  const payload = btoa(
    JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 60 * 60 }),
  );
  sessionValues.set("taskflow_access_token", `header.${payload}.signature`);
}

describe("application not-found routing", () => {
  beforeEach(async () => {
    sessionValues = new Map();
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) => sessionValues.get(key) ?? null,
      setItem: (key: string, value: string) =>
        sessionValues.set(key, String(value)),
      removeItem: (key: string) => sessionValues.delete(key),
    });
    await router.push("/login");
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("renders unknown authenticated URLs in the protected application layout", async () => {
    authenticate();

    await router.push("/this/path/does-not-exist");

    const route = router.currentRoute.value;
    expect(route.name).toBe("not-found");
    expect(route.matched).toHaveLength(2);
    expect(route.matched[0]?.components?.default).toBe(AppLayout);
    expect(route.matched[0]?.meta.requiresAuth).toBe(true);
    expect(route.matched[1]?.components?.default).toBe(NotFoundPage);
  });

  it("redirects unauthenticated unknown URLs to login", async () => {
    await router.push("/this/path/does-not-exist");

    expect(router.currentRoute.value.name).toBe("login");
    expect(router.currentRoute.value.path).toBe("/login");
  });

  it("renders working Dashboard and Projects recovery links", async () => {
    authenticate();
    await router.push("/this/path/does-not-exist");

    const app = createSSRApp(NotFoundPage);
    app.use(router);
    const html = await renderToString(app);

    expect(html).toContain("404");
    expect(html).toContain("Page not found");
    expect(html).toContain('href="/"');
    expect(html).toContain("Dashboard");
    expect(html).toContain('href="/projects"');
    expect(html).toContain("Projects");
    expect(router.resolve("/").name).toBe("dashboard");
    expect(router.resolve("/projects").name).toBe("projects");
  });

  it.each([
    ["/", "dashboard"],
    ["/projects", "projects"],
    ["/my-tasks", "my-tasks"],
    ["/team-members", "team-members"],
    ["/personal-tasks", "personal-tasks"],
    ["/ai", "ai-assistant"],
  ])("continues resolving the valid route %s", async (path, name) => {
    authenticate();

    await router.push(path);

    expect(router.currentRoute.value.name).toBe(name);
  });

  it("keeps unavailable project IDs on the project-details route", async () => {
    authenticate();

    await router.push("/projects/unavailable-project");

    const route = router.currentRoute.value;
    expect(route.name).toBe("project-details");
    expect(route.params.projectId).toBe("unavailable-project");
    expect(route.matched[1]?.components?.default).toBe(ProjectDetailsPage);
  });
});
