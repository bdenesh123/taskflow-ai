import axios from "axios";

export interface LoginErrorState {
  message: string;
  showRegistrationGuidance: boolean;
}

export function getLoginErrorState(error: unknown): LoginErrorState {
  if (axios.isAxiosError(error)) {
    if (error.response?.status === 401) {
      return {
        message:
          "Invalid email or password. Please check your credentials and try again.",
        showRegistrationGuidance: true,
      };
    }

    if (!error.response) {
      return {
        message: "Unable to connect to the server. Please try again.",
        showRegistrationGuidance: false,
      };
    }
  }

  return {
    message: "Something went wrong. Please try again.",
    showRegistrationGuidance: false,
  };
}
