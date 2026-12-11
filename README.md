# taskflow-ai

## Run locally with Docker Compose

Install Docker with Compose and use an existing Neon database that has already
been initialized for Taskflow AI. Create a root `.env` file containing:

```dotenv
DATABASE_URL=<pooled Neon database URL>
JWT_SECRET=<JWT secret>
OPENAI_API_KEY=<OpenAI API key>
```

Keep this file private; it is Git-ignored and is not included in the Docker
build contexts. The backend runs with `NODE_ENV=production` and requires a
pooled Neon URL. The database is external: Compose does not initialize it or
run migrations. See [database deployment instructions](backend/README.md)
before using a new database.

Build and start both services:

```sh
docker compose up --build -d
```

Open <http://localhost:8080>. The browser calls the backend at
<http://localhost:3000>; both ports bind only to the local machine. To change
the browser-facing API URL, set `VITE_API_BASE_URL` in the root `.env` and
rebuild the frontend. Set `CORS_ORIGIN` to the frontend origin if it differs
from `http://localhost:8080`. Never put secrets in `VITE_API_BASE_URL`: it is
embedded in the public frontend bundle.

Stop the containers with:

```sh
docker compose down
```