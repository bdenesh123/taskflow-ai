import axios from "axios";
import type { Router } from "vue-router";

const apiClient = axios.create({
  baseURL: import.meta.env.VITE_API_BASE_URL,
  headers: {
    "Content-Type": "application/json",
  },
  timeout: 120000,
});

// Attach the access token to authenticated requests.
apiClient.interceptors.request.use((config) => {
  const token = sessionStorage.getItem("taskflow_access_token");

  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }

  return config;
});

const authFormEndpoints = new Set([
  "/auth/login",
  "/auth/register",
  "/auth/account",
]);

function isAuthFormRequest(url: string | undefined) {
  if (!url) return false;

  const requestPath = url.split("?")[0];
  return authFormEndpoints.has(requestPath);
}

export function installAuthResponseInterceptor(router: Router) {
  let handlingUnauthorized = false;

  const interceptorId = apiClient.interceptors.response.use(
    (response) => response,
    (error: unknown) => {
      if (
        !axios.isAxiosError(error) ||
        error.response?.status !== 401 ||
        isAuthFormRequest(error.config?.url)
      ) {
        return Promise.reject(error);
      }

      if (!handlingUnauthorized) {
        handlingUnauthorized = true;
        sessionStorage.removeItem("taskflow_access_token");
        sessionStorage.removeItem("taskflow_user");

        if (router.currentRoute.value.name === "login") {
          handlingUnauthorized = false;
        } else {
          void router
            .replace({ name: "login" })
            .catch((navigationError: unknown) => {
              console.error(
                "Failed to redirect after an unauthorized response:",
                navigationError,
              );
            })
            .finally(() => {
              handlingUnauthorized = false;
            });
        }
      }

      return Promise.reject(error);
    },
  );

  return () => apiClient.interceptors.response.eject(interceptorId);
}

export default apiClient;
