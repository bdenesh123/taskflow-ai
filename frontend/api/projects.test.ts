import { AxiosHeaders } from "axios";
import { afterEach, describe, expect, it, vi } from "vitest";
import apiClient from "./client.js";
import {
  createProject,
  deleteProject,
  getEligibleProjectMembers,
  PROJECT_STATUS_OPTIONS,
  transferProjectOwnership,
  type Project,
} from "./projects.js";

describe("project creation status options", () => {
  it("matches the statuses accepted by the backend", () => {
    expect(PROJECT_STATUS_OPTIONS).toEqual([
      { value: "active", label: "Active" },
      { value: "on_hold", label: "On hold" },
      { value: "completed", label: "Completed" },
    ]);
  });

  it("sends the selected on-hold status to the project creation endpoint", async () => {
    const project: Project = {
      id: "project-1",
      owner_id: "user-1",
      name: "Release planning",
      description: null,
      status: "on_hold",
      due_date: null,
      created_at: "2026-01-01T00:00:00.000Z",
      updated_at: "2026-01-01T00:00:00.000Z",
      deleted_at: null,
    };
    const post = vi.spyOn(apiClient, "post").mockResolvedValueOnce({
      data: project,
      status: 201,
      statusText: "Created",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    });
    vi.stubGlobal("sessionStorage", {
      getItem: () => "test-token",
    });

    try {
      await createProject({
        name: "Release planning",
        description: null,
        status: "on_hold",
        due_date: null,
      });

      expect(post).toHaveBeenCalledWith(
        "/projects",
        {
          name: "Release planning",
          description: null,
          status: "on_hold",
          due_date: null,
        },
        { headers: { Authorization: "Bearer test-token" } },
      );
    } finally {
      vi.unstubAllGlobals();
      post.mockRestore();
    }
  });

  it("transfers project ownership to the selected member", async () => {
    const responseData = {
      message: "Project ownership transferred successfully",
      project_id: "project-1",
      previous_owner_id: "user-1",
      new_owner_id: "user-2",
    };
    const patch = vi.spyOn(apiClient, "patch").mockResolvedValueOnce({
      data: responseData,
      status: 200,
      statusText: "OK",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    });
    vi.stubGlobal("sessionStorage", {
      getItem: () => "test-token",
    });

    try {
      await expect(
        transferProjectOwnership("project-1", "user-2"),
      ).resolves.toEqual(responseData);
      expect(patch).toHaveBeenCalledWith(
        "/projects/project-1/transfer-ownership",
        { new_owner_id: "user-2" },
        { headers: { Authorization: "Bearer test-token" } },
      );
    } finally {
      vi.unstubAllGlobals();
      patch.mockRestore();
    }
  });

  it("requests eligible members for a specific project", async () => {
    const candidates = [
      { id: "user-2", name: "Eligible User", email: "eligible@example.test" },
    ];
    const get = vi.spyOn(apiClient, "get").mockResolvedValueOnce({
      data: candidates,
      status: 200,
      statusText: "OK",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    });
    vi.stubGlobal("sessionStorage", {
      getItem: () => "test-token",
    });

    try {
      await expect(getEligibleProjectMembers("project-1")).resolves.toEqual(
        candidates,
      );
      expect(get).toHaveBeenCalledWith("/projects/project-1/eligible-members", {
        headers: { Authorization: "Bearer test-token" },
      });
    } finally {
      vi.unstubAllGlobals();
      get.mockRestore();
    }
  });

  it("deletes a project with the authenticated request", async () => {
    const remove = vi.spyOn(apiClient, "delete").mockResolvedValueOnce({
      data: undefined,
      status: 204,
      statusText: "No Content",
      headers: new AxiosHeaders(),
      config: { headers: new AxiosHeaders() },
    });
    vi.stubGlobal("sessionStorage", {
      getItem: () => "test-token",
    });

    try {
      await deleteProject("project-1");

      expect(remove).toHaveBeenCalledWith("/projects/project-1", {
        headers: { Authorization: "Bearer test-token" },
      });
    } finally {
      vi.unstubAllGlobals();
      remove.mockRestore();
    }
  });
});
