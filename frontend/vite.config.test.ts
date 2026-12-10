import { describe, expect, it } from "vitest";
import { validateProductionApiBaseUrl } from "./vite.config.js";

describe("production API base URL validation", () => {
  it.each([
    ["missing", undefined],
    ["empty", ""],
    ["whitespace-only", " \t "],
    ["relative", "/api"],
    ["malformed", "https://[invalid"],
    ["hostname-less", "http://"],
    ["non-HTTP(S)", "ftp://api.example.com"],
    ["credential-bearing", "https://user:password@api.example.com"],
  ])("rejects a %s URL", (_description, value) => {
    expect(() =>
      validateProductionApiBaseUrl("build", "production", value),
    ).toThrow(
      "Invalid VITE_API_BASE_URL: a valid absolute HTTP(S) API URL is required for production builds.",
    );
  });

  it.each(["http://api.example.com", "https://api.example.com"])(
    "accepts the absolute URL %s",
    (value) => {
      expect(() =>
        validateProductionApiBaseUrl("build", "production", value),
      ).not.toThrow();
    },
  );

  it("does not require the variable during development", () => {
    expect(() =>
      validateProductionApiBaseUrl("serve", "development", undefined),
    ).not.toThrow();
  });
});
