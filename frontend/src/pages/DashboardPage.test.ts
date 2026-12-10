import { createSSRApp, defineComponent, effectScope, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../api/projects.js";
import { getProjects } from "../../api/projects.js";
import type { Task } from "../../api/tasks.js";
import { getTasks } from "../../api/tasks.js";
import { useDashboardData } from "../composables/useDashboardData.js";
import DashboardPage from "./DashboardPage.vue";

let waitForDashboardLoad = true;
let dashboardLoads: Promise<void>[] = [];
let dashboardLoadWaiter: ((load: Promise<void>) => Promise<void>) | undefined;

vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal<typeof import("vue")>();

  return {
    ...vue,
    onMounted: (hook: () => void | Promise<void>) =>
      vue.onServerPrefetch(async () => {
        const load = Promise.resolve(hook());
        dashboardLoads.push(load);
        if (dashboardLoadWaiter) {
          await dashboardLoadWaiter(load);
        } else if (waitForDashboardLoad) {
          await load;
        }
      }),
  };
});

vi.mock("../../api/projects.js", () => ({
  getProjects: vi.fn(),
}));
vi.mock("../../api/tasks.js", () => ({
  getTasks: vi.fn(),
}));

const mockedGetProjects = vi.mocked(getProjects);
const mockedGetTasks = vi.mocked(getTasks);

const projectA: Project = {
  id: "project-a",
  owner_id: "user-1",
  name: "Project A",
  description: null,
  status: "active",
  due_date: null,
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};

const projectB: Project = {
  ...projectA,
  id: "project-b",
  name: "Project B",
};

const taskA: Task = {
  id: "task-a",
  project_id: projectA.id,
  creator_id: "user-1",
  assignee_id: "user-1",
  assignee: null,
  title: "Assigned overdue task",
  description: null,
  status: "todo",
  priority: "high",
  due_date: "2000-01-01",
  created_at: "2026-01-01T00:00:00.000Z",
  updated_at: "2026-01-01T00:00:00.000Z",
  deleted_at: null,
};

const completedTask: Task = {
  ...taskA,
  id: "task-completed",
  project_id: projectB.id,
  title: "Completed task",
  status: "done",
  due_date: null,
};

const RouterLinkStub = defineComponent({
  setup(_props, { slots }) {
    return () => h("a", slots.default?.());
  },
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
}

function makeProjects(count: number): Project[] {
  return Array.from({ length: count }, (_value, index) => ({
    ...projectA,
    id: `project-${index + 1}`,
    name: `Project ${index + 1}`,
  }));
}

function makeTask(projectId: string): Task {
  return {
    ...taskA,
    id: `task-${projectId}`,
    project_id: projectId,
    title: `Task for ${projectId}`,
    due_date: null,
  };
}

async function waitForTaskCalls(count: number) {
  for (
    let index = 0;
    index < 20 && mockedGetTasks.mock.calls.length < count;
    index += 1
  ) {
    await Promise.resolve();
  }
  expect(mockedGetTasks).toHaveBeenCalledTimes(count);
}

async function flushMicrotasks() {
  for (let index = 0; index < 5; index += 1) {
    await Promise.resolve();
  }
}

async function renderDashboard(): Promise<string> {
  const app = createSSRApp(DashboardPage);
  app.component("RouterLink", RouterLinkStub);
  return renderToString(app);
}

describe("DashboardPage task data availability", () => {
  beforeEach(() => {
    waitForDashboardLoad = true;
    dashboardLoads = [];
    dashboardLoadWaiter = undefined;
    mockedGetProjects.mockReset().mockResolvedValue([projectA, projectB]);
    mockedGetTasks.mockReset().mockImplementation(async (projectId) => {
      return projectId === projectA.id ? [taskA] : [completedTask];
    });
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) =>
        key === "taskflow_user"
          ? JSON.stringify({ id: "user-1", name: "Test User" })
          : null,
    });
  });

  describe("useDashboardData recovery", () => {
    beforeEach(() => {
      mockedGetProjects.mockReset().mockResolvedValue([projectA, projectB]);
      mockedGetTasks.mockReset().mockImplementation(async (projectId) =>
        projectId === projectA.id ? [taskA] : [completedTask],
      );
    });

    afterEach(() => {
      vi.restoreAllMocks();
    });

    it("retries a failed project-list request", async () => {
      mockedGetProjects
        .mockRejectedValueOnce(new Error("Project request failed"))
        .mockResolvedValueOnce([projectA]);
      vi.spyOn(console, "error").mockImplementation(() => {});
      const scope = effectScope();
      const data = scope.run(() => useDashboardData());
      if (!data) throw new Error("Dashboard data did not initialize.");

      await data.loadDashboard();
      expect(data.projectsError.value).toBe("Unable to load projects.");
      expect(data.isLoading.value).toBe(false);
      expect(mockedGetTasks).not.toHaveBeenCalled();

      await data.loadDashboard();

      expect(data.projectsError.value).toBe("");
      expect(data.projects.value).toEqual([projectA]);
      expect(data.tasks.value).toEqual([taskA]);
      expect(data.isLoading.value).toBe(false);
      scope.stop();
    });

    it("retries only failed task projects and retains successful tasks while pending", async () => {
      const retryRequest = deferred<Task[]>();
      mockedGetTasks.mockImplementation((projectId) =>
        projectId === projectA.id
          ? Promise.resolve([taskA])
          : Promise.reject(new Error("Project task request failed")),
      );
      vi.spyOn(console, "error").mockImplementation(() => {});
      const scope = effectScope();
      const data = scope.run(() => useDashboardData());
      if (!data) throw new Error("Dashboard data did not initialize.");

      await data.loadDashboard();
      expect(data.taskDataAvailability.value).toBe("partial");
      expect(data.failedTaskProjects.value).toEqual([projectB]);
      expect(data.tasks.value).toEqual([taskA]);

      mockedGetTasks.mockImplementation((projectId) =>
        projectId === projectB.id
          ? retryRequest.promise
          : Promise.resolve([taskA]),
      );
      const retry = data.retryFailedTaskProjects();
      await data.retryFailedTaskProjects();

      expect(data.retryingTaskProjects.value).toBe(true);
      expect(data.tasks.value).toEqual([taskA]);
      expect(data.failedTaskProjects.value).toEqual([projectB]);
      expect(mockedGetTasks.mock.calls).toEqual([
        [projectA.id],
        [projectB.id],
        [projectB.id],
      ]);

      retryRequest.resolve([completedTask]);
      await retry;

      expect(data.tasks.value).toEqual([taskA, completedTask]);
      expect(data.failedTaskProjects.value).toEqual([]);
      expect(data.taskDataAvailability.value).toBe("complete");
      expect(data.retryingTaskProjects.value).toBe(false);
      scope.stop();
    });

    it("keeps all-failed task loading actionable and clears failures after recovery", async () => {
      mockedGetTasks.mockRejectedValue(new Error("Project task request failed"));
      vi.spyOn(console, "error").mockImplementation(() => {});
      const scope = effectScope();
      const data = scope.run(() => useDashboardData());
      if (!data) throw new Error("Dashboard data did not initialize.");

      await data.loadDashboard();
      expect(data.taskDataAvailability.value).toBe("unavailable");
      expect(data.failedTaskProjects.value).toEqual([projectA, projectB]);

      mockedGetTasks.mockResolvedValueOnce([taskA]).mockResolvedValueOnce([
        completedTask,
      ]);
      await data.retryFailedTaskProjects();

      expect(data.tasks.value).toEqual([taskA, completedTask]);
      expect(data.failedTaskProjects.value).toEqual([]);
      expect(data.taskDataAvailability.value).toBe("complete");
      scope.stop();
    });

    it("ignores project responses after disposal and blocks duplicate initial loads", async () => {
      const projectsRequest = deferred<Project[]>();
      mockedGetProjects.mockReturnValue(projectsRequest.promise);
      const scope = effectScope();
      const data = scope.run(() => useDashboardData());
      if (!data) throw new Error("Dashboard data did not initialize.");

      const loading = data.loadDashboard();
      await data.loadDashboard();
      expect(mockedGetProjects).toHaveBeenCalledTimes(1);

      scope.stop();
      projectsRequest.resolve([projectA]);
      await loading;

      expect(data.projects.value).toEqual([]);
      expect(mockedGetTasks).not.toHaveBeenCalled();
    });
  });

  afterEach(() => {
    waitForDashboardLoad = true;
    dashboardLoadWaiter = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("shows a complete dashboard when all requests succeed", async () => {
    const html = await renderDashboard();

    expect(html).toContain("Project A");
    expect(html).toContain("Project B");
    expect(html).toContain("Assigned overdue task");
    expect(html).toContain("Tasks completed");
    expect(html).not.toContain("Partial data");
    expect(html).not.toContain("Loading overdue tasks");
    expect(html).toContain("Due");
    expect(html).not.toContain("No overdue tasks");
    expect(html).toMatch(
      /Active projects<\/p><p[^>]*>2<\/p><p[^>]*>Your ongoing work/,
    );
    expect(html).toMatch(
      /Tasks assigned to me<\/p><p[^>]*>2<\/p><p[^>]*>Work requiring your attention/,
    );
    expect(html).toMatch(
      /Tasks completed<\/p><p[^>]*>1<\/p><p[^>]*>Your completed work/,
    );
    expect(mockedGetProjects).toHaveBeenCalledTimes(1);
    expect(mockedGetTasks).toHaveBeenCalledTimes(2);
  });

  it("shows the empty state when all requests succeed with no assigned tasks", async () => {
    mockedGetProjects.mockResolvedValue([projectA]);
    mockedGetTasks.mockResolvedValue([]);

    const html = await renderDashboard();

    expect(html).toContain("No tasks assigned to you");
    expect(html).toContain("No overdue tasks");
    expect(html).toMatch(
      /Tasks assigned to me<\/p><p[^>]*>0<\/p><p[^>]*>Work requiring your attention/,
    );
    expect(html).not.toContain("Unavailable");
    expect(html).not.toContain("Partial data");
  });

  it("completes successfully without task requests when there are no projects", async () => {
    mockedGetProjects.mockResolvedValue([]);

    const html = await renderDashboard();

    expect(html).toContain("No projects yet");
    expect(html).toContain("No tasks assigned to you");
    expect(html).toContain("No overdue tasks");
    expect(mockedGetTasks).not.toHaveBeenCalled();
    expect(html).not.toContain("Unavailable");
    expect(html).not.toContain("Partial data");
  });

  it("keeps successful project tasks visible and labels partial counts", async () => {
    mockedGetProjects.mockResolvedValue([projectA, projectB]);
    mockedGetTasks.mockImplementation(async (projectId) => {
      if (projectId === projectA.id) return [taskA];
      throw new Error("Project task request failed");
    });

    const html = await renderDashboard();

    expect(html).toContain("Assigned overdue task");
    expect(html).toContain("Project B");
    expect(html).toContain("Some project tasks could not be loaded");
    expect(html).toContain("Showing available tasks only");
    expect(html).toContain("Partial data");
    expect(html).toMatch(
      /Active projects<\/p><p[^>]*>2<\/p><p[^>]*>Your ongoing work/,
    );
    expect(html).toMatch(
      /Tasks assigned to me<\/p><p[^>]*>1<\/p><p[^>]*>Partial data/,
    );
    expect(html).toMatch(
      /Tasks completed<\/p><p[^>]*>0<\/p><p[^>]*>Partial data/,
    );
    expect(html).toContain("Showing overdue tasks from loaded projects only");
    expect(html).not.toContain("No tasks assigned to you");
    expect(html).not.toContain("No overdue tasks");
  });

  it("limits concurrency to three and maps out-of-order results across batches", async () => {
    const projects = makeProjects(5);
    const requests = new Map<string, ReturnType<typeof deferred<Task[]>>>();
    let activeRequests = 0;
    let maximumActiveRequests = 0;
    mockedGetProjects.mockResolvedValue(projects);
    mockedGetTasks.mockImplementation((projectId) => {
      activeRequests += 1;
      maximumActiveRequests = Math.max(maximumActiveRequests, activeRequests);
      const request = deferred<Task[]>();
      requests.set(projectId, request);
      return request.promise.finally(() => {
        activeRequests -= 1;
      });
    });

    const renderedPage = renderDashboard();
    await waitForTaskCalls(3);

    expect(maximumActiveRequests).toBe(3);
    requests.get(projects[2].id)?.resolve([makeTask(projects[2].id)]);
    requests
      .get(projects[1].id)
      ?.reject(new Error("Project 2 task request failed"));
    await flushMicrotasks();
    expect(mockedGetTasks).toHaveBeenCalledTimes(3);

    requests.get(projects[0].id)?.resolve([makeTask(projects[0].id)]);
    await waitForTaskCalls(5);
    expect(maximumActiveRequests).toBeLessThanOrEqual(3);

    requests.get(projects[4].id)?.resolve([makeTask(projects[4].id)]);
    requests.get(projects[3].id)?.resolve([makeTask(projects[3].id)]);
    const html = await renderedPage;

    expect(maximumActiveRequests).toBe(3);
    expect(html).toContain("Some project tasks could not be loaded:");
    expect(html).toMatch(
      /Some project tasks could not be loaded:[\s\S]*?Project 2\./,
    );
    expect(html).toContain("Task for project-1");
    expect(html).toContain("Task for project-3");
    expect(html).toContain("Task for project-4");
    expect(html).toContain("Task for project-5");
    expect(html).not.toContain("Task for project-2");
  });

  it("keeps loading visible while a later task batch is pending", async () => {
    const projects = makeProjects(5);
    const requests = new Map<string, ReturnType<typeof deferred<Task[]>>>();
    mockedGetProjects.mockResolvedValue(projects);
    mockedGetTasks.mockImplementation((projectId) => {
      const request = deferred<Task[]>();
      requests.set(projectId, request);
      return request.promise;
    });
    dashboardLoadWaiter = async () => {
      await waitForTaskCalls(3);
      for (const project of projects.slice(0, 3)) {
        requests.get(project.id)?.resolve([]);
      }
      await waitForTaskCalls(5);
    };

    const html = await renderDashboard();

    expect(mockedGetTasks).toHaveBeenCalledTimes(5);
    expect(html).toContain("Loading tasks...");
    expect(html).toContain("Loading overdue tasks...");
    expect(html).not.toContain("No overdue tasks");

    for (const project of projects.slice(3)) {
      requests.get(project.id)?.resolve([]);
    }
    await dashboardLoads[0];
  });

  it("shows unavailable states when every project task request fails", async () => {
    mockedGetTasks.mockRejectedValue(new Error("Project task request failed"));

    const html = await renderDashboard();

    expect(html).toContain(
      "Tasks could not be loaded for: Project A, Project B",
    );
    expect(html).toContain("Overdue task data is unavailable");
    expect(html).toContain("Retry failed projects");
    expect(html).toContain("Unavailable");
    expect(html).toMatch(
      /Tasks assigned to me<\/p><p[^>]*>—<\/p><p[^>]*>Unavailable/,
    );
    expect(html).toMatch(
      /Tasks completed<\/p><p[^>]*>—<\/p><p[^>]*>Unavailable/,
    );
    expect(html).not.toContain("No tasks assigned to you");
    expect(html).not.toContain("No overdue tasks");
  });

  it("marks project and task data unavailable when project loading fails", async () => {
    mockedGetProjects.mockRejectedValue(new Error("Project request failed"));
    vi.spyOn(console, "error").mockImplementation(() => {});

    const html = await renderDashboard();

    expect(html).toContain("Unable to load projects");
    expect(html).toContain("Retry loading projects");
    expect(html).toContain("Project and task data are unavailable");
    expect(html).toContain("Overdue task data is unavailable");
    expect(html).toContain("Unavailable");
    expect(html).toMatch(
      /Active projects<\/p><p[^>]*>—<\/p><p[^>]*>Unavailable/,
    );
    expect(html).not.toContain("No tasks assigned to you");
    expect(html).not.toContain("No overdue tasks");
    expect(mockedGetTasks).not.toHaveBeenCalled();
  });

  it("does not display an empty overdue state while requests are loading", async () => {
    const projectsRequest = deferred<Project[]>();
    waitForDashboardLoad = false;
    mockedGetProjects.mockReturnValue(projectsRequest.promise);

    const html = await renderDashboard();

    expect(html).toContain("Loading overdue tasks");
    expect(html).not.toContain("No overdue tasks");
    expect(dashboardLoads).toHaveLength(1);

    projectsRequest.resolve([]);
    await dashboardLoads[0];
  });
});
