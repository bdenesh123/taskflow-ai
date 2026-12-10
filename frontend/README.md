# Taskflow AI frontend

## API configuration

`VITE_API_BASE_URL` is the absolute HTTP(S) base URL of the Taskflow AI API. For local development, copy `.env.example` to `.env` and set the variable to your local API URL. The development server does not require the variable, preserving the existing relative-URL behavior.

Production builds require a valid absolute HTTP(S) API URL. In Vercel, configure `VITE_API_BASE_URL` for each relevant Production and Preview environment. Create a new build/deployment after changing the value.

Vite embeds variables prefixed with `VITE_` in the browser bundle. The API URL is public configuration; never put credentials, tokens, or other secrets in `VITE_` variables.
