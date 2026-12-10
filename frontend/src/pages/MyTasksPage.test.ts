import { createSSRApp, defineComponent, effectScope, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project } from "../../api/projects.js";
import { getProjects } from "../../api/projects.js";
import type { Task } from "../../api/tasks.js";
import { getTasks } from "../../api/tasks.js";
import { useMyTasksData } from "../composables/useMyTasksData.js";
import MyTasksPage from "./MyTasksPage.vue";

let waitForPageLoad = true;

vi.mock("vue", async (importOriginal) => {
  const vue = await importOriginal<typeof import("vue")>();
  return {
    ...vue,
    onMounted: (hook: () => void | Promise<void>) =>
      vue.onServerPrefetch(async () => {
        const load = Promise.resolve(hook());
        if (waitForPageLoad) await load;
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

const projectB: Project = { ...projectA, id: "project-b", name: "Project B" };

function makeTask(projectId: string, id = `task-${projectId}`): Task {
  return {
    id,
    project_id: projectId,
    creator_id: "user-1",
    assignee_id: "user-1",
    assignee: null,
    title: `Task for ${projectId}`,
    description: null,
    status: "todo",
    priority: "medium",
    due_date: null,
    created_at: "2026-01-01T00:00:00.000Z",
    updated_at: "2026-01-01T00:00:00.000Z",
    deleted_at: null,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  return { promise, resolve, reject };
}

async function renderPage(): Promise<string> {
  const app = createSSRApp(MyTasksPage);
  app.component(
    "RouterLink",
    defineComponent({
      props: { to: { type: [String, Object], default: "" } },
      setup(_props, { slots }) {
        return () => h("a", slots.default?.());
      },
    }),
  );
  return renderToString(app);
}

function createData() {
  const scope = effectScope();
  const data = scope.run(() => useMyTasksData());
  if (!data) throw new Error("Unable to create My Tasks state");
  return { data, stop: () => scope.stop() };
}

describe("MyTasksPage partial task loading", () => {
  beforeEach(() => {
    waitForPageLoad = true;
    mockedGetProjects.mockReset().mockResolvedValue([projectA, projectB]);
    mockedGetTasks.mockReset().mockImplementation(async (projectId) => [
      makeTask(projectId),
    ]);
    vi.stubGlobal("sessionStorage", {
      getItem: (key: string) =>
        key === "taskflow_user"
          ? JSON.stringify({ id: "user-1", name: "Test User" })
          : null,
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    waitForPageLoad = true;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("retries a failed project-list request successfully", async () => {
    mockedGetProjects
      .mockRejectedValueOnce(new Error("projects unavailable"))
      .mockResolvedValueOnce([projectA]);
    mockedGetTasks.mockResolvedValue([makeTask(projectA.id)]);
    const { data, stop } = createData();

    await data.loadMyTasks();
    expect(data.projectsError.value).toBe("Unable to load your projects.");
    expect(mockedGetTasks).not.toHaveBeenCalled();

    await data.loadMyTasks();
    expect(data.projectsError.value).toBe("");
    expect(data.tasks.value).toEqual([makeTask(projectA.id)]);
    expect(mockedGetProjects).toHaveBeenCalledTimes(2);
    stop();
  });

  it("preserves the no-project empty state", async () => {
    mockedGetProjects.mockResolvedValue([]);

    const html = await renderPage();

    expect(html).toContain("No tasks assigned to you");
    expect(mockedGetTasks).not.toHaveBeenCalled();
  });

  it("shows all tasks when every project request succeeds", async () => {
    const html = await renderPage();

    expect(html).toContain("Task for project-a");
    expect(html).toContain("Task for project-b");
    expect(html).not.toContain("Partial data");
    expect(mockedGetTasks).toHaveBeenCalledTimes(2);
  });

  it("keeps successful tasks visible and labels their counts as partial", async () => {
    mockedGetTasks.mockImplementation(async (projectId) => {
      if (projectId === projectB.id) throw new Error("project task request failed");
      return [makeTask(projectA.id)];
    });

    const html = await renderPage();

    expect(html).toContain("Task for project-a");
    expect(html).toContain("Task data is incomplete");
    expect(html).toContain("Project B");
    expect(html.match(/Partial data/g)).toHaveLength(4);
    expect(html).not.toContain("Task for project-b");
  });

  it("shows an actionable error when every project's task request fails", async () => {
    mockedGetTasks.mockRejectedValue(new Error("task request failed"));

    const html = await renderPage();

    expect(html).toContain("Tasks could not be loaded for any project.");
    expect(html).toContain("No task data is available");
    expect(html).toContain("Retry failed projects");
  });

  it("retries only failed projects and preserves successful data while pending", async () => {
    const retry = deferred<Task[]>();
    let projectBCalls = 0;
    mockedGetTasks.mockImplementation((projectId) => {
      if (projectId === projectA.id) return Promise.resolve([makeTask(projectA.id)]);
      projectBCalls += 1;
      return projectBCalls === 1
        ? Promise.reject(new Error("temporary failure"))
        : retry.promise;
    });
    const { data, stop } = createData();

    await data.loadMyTasks();
    const retryPromise = data.retryFailedTaskProjects();
    expect(data.retryingTaskProjects.value).toBe(true);
    expect(data.tasks.value).toEqual([makeTask(projectA.id)]);
    expect(mockedGetTasks.mock.calls.map(([projectId]) => projectId)).toEqual([
      projectA.id,
      projectB.id,
      projectB.id,
    ]);

    retry.resolve([makeTask(projectB.id)]);
    await retryPromise;
    expect(data.failedTaskProjects.value).toEqual([]);
    expect(data.tasks.value).toEqual([
      makeTask(projectA.id),
      makeTask(projectB.id),
    ]);
    stop();
  });

  it("retains successful tasks and the failure when retrying a project fails", async () => {
    let projectBCalls = 0;
    mockedGetTasks.mockImplementation((projectId) => {
      if (projectId === projectA.id) return Promise.resolve([makeTask(projectA.id)]);
      projectBCalls += 1;
      return Promise.reject(new Error("task request failed"));
    });
    const { data, stop } = createData();

    await data.loadMyTasks();
    await data.retryFailedTaskProjects();

    expect(data.tasks.value).toEqual([makeTask(projectA.id)]);
    expect(data.failedTaskProjects.value).toEqual([projectB]);
    expect(projectBCalls).toBe(2);
    stop();
  });

  it("prevents duplicate retries while a failed project request is pending", async () => {
    const retry = deferred<Task[]>();
    let projectBCalls = 0;
    mockedGetTasks.mockImplementation((projectId) => {
      if (projectId === projectA.id) return Promise.resolve([makeTask(projectA.id)]);
      projectBCalls += 1;
      return projectBCalls === 1
        ? Promise.reject(new Error("initial failure"))
        : retry.promise;
    });
    const { data, stop } = createData();

    await data.loadMyTasks();
    const firstRetry = data.retryFailedTaskProjects();
    await data.retryFailedTaskProjects();

    expect(projectBCalls).toBe(2);
    expect(data.retryingTaskProjects.value).toBe(true);
    retry.resolve([makeTask(projectB.id)]);
    await firstRetry;
    stop();
  });

  it("associates out-of-order task responses with their project requests", async () => {
    const requestA = deferred<Task[]>();
    const requestB = deferred<Task[]>();
    mockedGetTasks.mockImplementation((projectId) =>
      projectId === projectA.id ? requestA.promise : requestB.promise,
    );
    const { data, stop } = createData();

    const load = data.loadMyTasks();
    await Promise.resolve();
    requestB.resolve([makeTask(projectB.id)]);
    await Promise.resolve();
    expect(data.tasks.value).toEqual([]);

    requestA.resolve([makeTask(projectA.id)]);
    await load;
    expect(data.tasks.value).toEqual([
      makeTask(projectA.id),
      makeTask(projectB.id),
    ]);
    stop();
  });

  it("ignores project task responses after the page scope is disposed", async () => {
    const request = deferred<Task[]>();
    mockedGetProjects.mockResolvedValue([projectA]);
    mockedGetTasks.mockReturnValue(request.promise);
    const { data, stop } = createData();

    const load = data.loadMyTasks();
    await Promise.resolve();
    stop();
    request.resolve([makeTask(projectA.id)]);
    await load;

    expect(data.tasks.value).toEqual([]);
  });
});
