import { createSSRApp, defineComponent, effectScope, h } from "vue";
import { renderToString } from "vue/server-renderer";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Project, ProjectMember } from "../../api/projects.js";
import { getProjectMembers, getProjects } from "../../api/projects.js";
import { useTeamMembersData } from "../composables/useTeamMembersData.js";
import TeamMembersPage from "./TeamMembersPage.vue";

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
  getProjectMembers: vi.fn(),
  getProjects: vi.fn(),
}));

const mockedGetProjects = vi.mocked(getProjects);
const mockedGetProjectMembers = vi.mocked(getProjectMembers);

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

function makeMember(
  projectId: string,
  userId = "member-1",
  name = "Alex Member",
): ProjectMember {
  return {
    project_id: projectId,
    user_id: userId,
    name,
    email: `${userId}@example.test`,
    role: "member",
    joined_at: "2026-01-01T00:00:00.000Z",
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
  const app = createSSRApp(TeamMembersPage);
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
  const data = scope.run(() => useTeamMembersData());
  if (!data) throw new Error("Unable to create Team Members state");
  return { data, stop: () => scope.stop() };
}

describe("TeamMembersPage partial member loading", () => {
  beforeEach(() => {
    waitForPageLoad = true;
    mockedGetProjects.mockReset().mockResolvedValue([projectA, projectB]);
    mockedGetProjectMembers.mockReset().mockImplementation(async (projectId) => [
      makeMember(projectId),
    ]);
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    waitForPageLoad = true;
    vi.restoreAllMocks();
  });

  it("retries a failed project-list request successfully", async () => {
    mockedGetProjects
      .mockRejectedValueOnce(new Error("projects unavailable"))
      .mockResolvedValueOnce([projectA]);
    mockedGetProjectMembers.mockResolvedValue([makeMember(projectA.id)]);
    const { data, stop } = createData();

    await data.loadTeamMembers();
    expect(data.projectsError.value).toBe("Unable to load your projects.");
    expect(mockedGetProjectMembers).not.toHaveBeenCalled();

    await data.loadTeamMembers();
    expect(data.projectsError.value).toBe("");
    expect(data.teamMembers.value).toHaveLength(1);
    expect(mockedGetProjects).toHaveBeenCalledTimes(2);
    stop();
  });

  it("preserves the no-project empty state", async () => {
    mockedGetProjects.mockResolvedValue([]);

    const html = await renderPage();

    expect(html).toContain("No team members found");
    expect(mockedGetProjectMembers).not.toHaveBeenCalled();
  });

  it("shows all members when every project request succeeds", async () => {
    mockedGetProjectMembers.mockImplementation(async (projectId) => [
      makeMember(projectId, `member-${projectId}`, `Member ${projectId}`),
    ]);

    const html = await renderPage();

    expect(html).toContain("Member project-a");
    expect(html).toContain("Member project-b");
    expect(html).not.toContain("Partial count");
    expect(mockedGetProjectMembers).toHaveBeenCalledTimes(2);
  });

  it("keeps successful members visible and labels their count as partial", async () => {
    mockedGetProjectMembers.mockImplementation(async (projectId) => {
      if (projectId === projectB.id) throw new Error("members unavailable");
      return [makeMember(projectA.id)];
    });

    const html = await renderPage();

    expect(html).toContain("Alex Member");
    expect(html).toContain("Member data is incomplete");
    expect(html).toContain("Project B");
    expect(html).toContain("Partial count from loaded projects");
  });

  it("shows an actionable error when every project's member request fails", async () => {
    mockedGetProjectMembers.mockRejectedValue(new Error("member request failed"));

    const html = await renderPage();

    expect(html).toContain("Members could not be loaded for any project.");
    expect(html).toContain("No member data is available");
    expect(html).toContain("Retry failed projects");
  });

  it("retries only failed projects and preserves successful data while pending", async () => {
    const retry = deferred<ProjectMember[]>();
    let projectBCalls = 0;
    mockedGetProjectMembers.mockImplementation((projectId) => {
      if (projectId === projectA.id) {
        return Promise.resolve([makeMember(projectA.id)]);
      }
      projectBCalls += 1;
      return projectBCalls === 1
        ? Promise.reject(new Error("temporary failure"))
        : retry.promise;
    });
    const { data, stop } = createData();

    await data.loadTeamMembers();
    const retryPromise = data.retryFailedMemberProjects();
    expect(data.retryingMemberProjects.value).toBe(true);
    expect(data.teamMembers.value).toHaveLength(1);
    expect(data.teamMembers.value[0].projects).toEqual([
      expect.objectContaining({ id: projectA.id, name: projectA.name }),
    ]);
    expect(
      mockedGetProjectMembers.mock.calls.map(([projectId]) => projectId),
    ).toEqual([projectA.id, projectB.id, projectB.id]);

    retry.resolve([makeMember(projectB.id, "member-2", "Sam Member")]);
    await retryPromise;
    expect(data.failedMemberProjects.value).toEqual([]);
    expect(data.teamMembers.value.map(({ name }) => name)).toEqual([
      "Alex Member",
      "Sam Member",
    ]);
    stop();
  });

  it("retains successful members and their project association after retry failure", async () => {
    let projectBCalls = 0;
    mockedGetProjectMembers.mockImplementation((projectId) => {
      if (projectId === projectA.id) {
        return Promise.resolve([makeMember(projectA.id)]);
      }
      projectBCalls += 1;
      return Promise.reject(new Error("member request failed"));
    });
    const { data, stop } = createData();

    await data.loadTeamMembers();
    await data.retryFailedMemberProjects();

    expect(data.teamMembers.value).toHaveLength(1);
    expect(data.teamMembers.value[0].projects).toEqual([
      expect.objectContaining({ id: projectA.id, name: projectA.name }),
    ]);
    expect(data.failedMemberProjects.value).toEqual([projectB]);
    expect(projectBCalls).toBe(2);
    stop();
  });

  it("prevents duplicate retries while a failed project request is pending", async () => {
    const retry = deferred<ProjectMember[]>();
    let projectBCalls = 0;
    mockedGetProjectMembers.mockImplementation((projectId) => {
      if (projectId === projectA.id) {
        return Promise.resolve([makeMember(projectA.id)]);
      }
      projectBCalls += 1;
      return projectBCalls === 1
        ? Promise.reject(new Error("initial failure"))
        : retry.promise;
    });
    const { data, stop } = createData();

    await data.loadTeamMembers();
    const firstRetry = data.retryFailedMemberProjects();
    await data.retryFailedMemberProjects();

    expect(projectBCalls).toBe(2);
    expect(data.retryingMemberProjects.value).toBe(true);
    retry.resolve([makeMember(projectB.id)]);
    await firstRetry;
    stop();
  });

  it("deduplicates members and preserves both project associations after retry", async () => {
    let projectBCalls = 0;
    mockedGetProjectMembers.mockImplementation((projectId) => {
      if (projectId === projectA.id) {
        return Promise.resolve([makeMember(projectA.id)]);
      }
      projectBCalls += 1;
      return projectBCalls === 1
        ? Promise.reject(new Error("initial failure"))
        : Promise.resolve([makeMember(projectB.id)]);
    });
    const { data, stop } = createData();

    await data.loadTeamMembers();
    await data.retryFailedMemberProjects();

    expect(data.teamMembers.value).toHaveLength(1);
    expect(data.teamMembers.value[0].projects.map(({ id }) => id)).toEqual([
      projectA.id,
      projectB.id,
    ]);
    expect(data.teamMembers.value[0].projects).toHaveLength(2);
    stop();
  });

  it("associates out-of-order member responses with their project requests", async () => {
    const requestA = deferred<ProjectMember[]>();
    const requestB = deferred<ProjectMember[]>();
    mockedGetProjectMembers.mockImplementation((projectId) =>
      projectId === projectA.id ? requestA.promise : requestB.promise,
    );
    const { data, stop } = createData();

    const load = data.loadTeamMembers();
    await Promise.resolve();
    requestB.resolve([makeMember(projectB.id, "member-b", "Member B")]);
    await Promise.resolve();
    expect(data.teamMembers.value).toEqual([]);

    requestA.resolve([makeMember(projectA.id, "member-a", "Member A")]);
    await load;
    expect(data.teamMembers.value.map(({ name }) => name)).toEqual([
      "Member A",
      "Member B",
    ]);
    expect(data.teamMembers.value.map(({ projects }) => projects[0].id)).toEqual([
      projectA.id,
      projectB.id,
    ]);
    stop();
  });

  it("ignores project member responses after the page scope is disposed", async () => {
    const request = deferred<ProjectMember[]>();
    mockedGetProjects.mockResolvedValue([projectA]);
    mockedGetProjectMembers.mockReturnValue(request.promise);
    const { data, stop } = createData();

    const load = data.loadTeamMembers();
    await Promise.resolve();
    stop();
    request.resolve([makeMember(projectA.id)]);
    await load;

    expect(data.teamMembers.value).toEqual([]);
  });
});
