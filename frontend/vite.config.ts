import { defineConfig, loadEnv } from "vite";
import vue from "@vitejs/plugin-vue";
import tailwindcss from "@tailwindcss/vite";

const invalidApiBaseUrlMessage =
  "Invalid VITE_API_BASE_URL: a valid absolute HTTP(S) API URL is required for production builds.";

export function validateProductionApiBaseUrl(
  command: string,
  mode: string,
  value: string | undefined,
) {
  if (command !== "build" || mode !== "production") return;

  const apiBaseUrl = value?.trim();
  if (!apiBaseUrl) {
    throw new Error(invalidApiBaseUrlMessage);
  }

  try {
    const url = new URL(apiBaseUrl);
    if (
      (url.protocol === "http:" || url.protocol === "https:") &&
      url.hostname &&
      !url.username &&
      !url.password
    ) {
      return;
    }
  } catch {
    throw new Error(invalidApiBaseUrlMessage);
  }

  throw new Error(invalidApiBaseUrlMessage);
}

export default defineConfig(({ command, mode }) => {
  if (command === "build" && mode === "production") {
    const env = loadEnv(mode, process.cwd(), "VITE_");
    validateProductionApiBaseUrl(command, mode, env.VITE_API_BASE_URL);
  }

  return {
    plugins: [vue(), tailwindcss()],
  };
});
