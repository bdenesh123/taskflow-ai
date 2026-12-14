# Taskflow AI

[![CI](https://github.com/bdenesh123/taskflow-ai/actions/workflows/ci.yml/badge.svg)](https://github.com/bdenesh123/taskflow-ai/actions/workflows/ci.yml)

Taskflow AI brings project work and a context-aware AI assistant into one
workspace. Manage projects, tasks, comments, and personal to-dos, then ask
questions in persistent conversations grounded in the projects and active
tasks you are authorized to access.

Built with a Vue frontend, NestJS API, and PostgreSQL, Taskflow AI uses OpenAI's
Responses API while keeping provider credentials and tool execution on the
backend.

## Live demo

**Live demo URL (requires author confirmation):** _Not provided._

## Screenshots

Add real screenshots at the paths below to display them. No screenshot files
are currently included in the repository.

![Taskflow AI dashboard](docs/images/dashboard.png)

![Project details and tasks](docs/images/project-details.png)

![AI assistant and conversation history](docs/images/ai-assistant.png)

## Features

### AI assistant

- Start conversations, continue them later, browse conversation history, and
  delete conversations. Messages and conversation metadata are persisted in
  PostgreSQL.
- Bind a conversation to a project. The backend loads that project's
  authorized context for AI requests, and a conversation cannot be switched to
  another project.
- Retrieve relevant information using OpenAI function calling:
  - List projects available to the authenticated user.
  - Get details for an accessible project.
  - Retrieve active tasks for an accessible project.
- Tools reuse the existing project and task services, so project access is
  checked against the signed-in user. The available AI tools are read-only;
  they do not create or modify tasks or projects.
- Limit function-calling execution to three rounds per response.
- Persist generation request state and use a scheduled recovery process for
  stale in-progress requests. Requests require an `Idempotency-Key`.

### Task and project management

- Register and sign in with JWT-based authentication; view a profile and
  deactivate an account.
- Create and manage projects, project members, and ownership transfers.
- Manage project tasks, assignments, task comments, due dates, priorities, and
  task status.
- Keep personal tasks separate from project tasks.
- Browse the dashboard, projects, team members, personal tasks, and account
  settings through the web application.

## Technology stack

| Area | Technologies |
| --- | --- |
| Frontend | Vue 3, TypeScript, Vite, Tailwind CSS, Vue Router, Axios |
| Backend | Node.js 24, TypeScript, NestJS |
| Database | PostgreSQL, Knex.js migrations, Objection.js models |
| AI integration | OpenAI Responses API and function calling (`openai` Node.js SDK) |
| Infrastructure | Docker, Docker Compose, Nginx, GitHub Actions, GitHub Container Registry, Render, Vercel |
| Developer tooling | npm, TypeScript compiler, Oxlint, Jest, Vitest |

## Architecture

The Vue application calls the NestJS REST API. JWT-protected controllers pass
user identity to application services, which validate input and apply existing
authorization rules. PostgreSQL stores application records, including AI
conversations, messages, and generation requests.

For AI requests, the backend loads the conversation and (when it is
project-bound) authorized project context, then calls OpenAI. If the model
requests a tool, the backend validates the tool name and arguments, executes
the tool through the existing project or task services for the authenticated
user, and returns the result to the model. The AI API is guarded by JWT
authentication; the OpenAI API key is used only by the backend.

```mermaid
flowchart LR
    Browser["Vue 3 frontend"] -->|"HTTP + JWT"| API["NestJS API"]
    API --> Auth["JWT authentication and validation"]
    API --> Services["Application services"]
    Services <--> DB[("PostgreSQL")]
    API --> AI["AI conversation service"]
    AI <--> DB
    AI -->|"Responses API"| OpenAI["OpenAI"]
    OpenAI -->|"Function calls"| AI
    AI -->|"Validate and execute as user"| Tools["Project and task services"]
    Tools <--> DB
    Recovery["Scheduled recovery"] --> DB
    Recovery --> AI
```

## Getting started

### Prerequisites

- Node.js 24 and npm.
- PostgreSQL with the Taskflow schema and migrations already applied. For
  production, the backend expects a pooled Neon connection for normal
  application traffic.
- An OpenAI API key for AI assistant functionality.
- Docker with the Compose plugin if using the containerized setup.

The backend does not create the application schema automatically at startup.
Database bootstrap and migrations are separate, guarded operations; review the
[backend database notes](./backend/README.md) before initializing a database.

### Run the frontend and backend separately

1. Install dependencies:

   ```sh
   cd backend
   npm ci
   cd ../frontend
   npm ci
   cd ..
   ```

2. Configure the backend in `backend/.env`. For a local PostgreSQL instance,
   use the `DB_*` settings; `DATABASE_URL` can be used instead when connecting
   with a valid PostgreSQL URL.

   ```dotenv
   NODE_ENV=development
   DB_HOST=localhost
   DB_PORT=5432
   DB_USER=taskflow
   DB_PASSWORD=change-me
   DB_NAME=taskflow
   DB_SSL=false
   JWT_SECRET=replace-with-a-long-random-secret
   OPENAI_API_KEY=replace-with-your-openai-api-key
   OPENAI_MODEL=gpt-6-luna
   PORT=3000
   CORS_ORIGIN=http://localhost:5173
   ```

   The model, port, and CORS origin shown above are configurable; the model
   defaults to `gpt-6-luna`, the port to `3000`, and the default allowed origin
   to `http://localhost:5173`. Never commit `.env` files.

3. Configure the frontend API base URL in `frontend/.env`:

   ```dotenv
   VITE_API_BASE_URL=http://localhost:3000
   ```

   Vite variables are included in the public frontend build. Only put the
   public API base URL here—never credentials or secrets.

4. Start the API and frontend in separate terminals:

   ```sh
   cd backend
   npm run start:dev
   ```

   ```sh
   cd frontend
   npm run dev
   ```

   Vite serves the frontend on its local development address, normally
   `http://localhost:5173`.

### Run with Docker Compose

Compose builds the backend and frontend images, serves the frontend on port
`8080`, and exposes the API on port `3000`. Both ports bind to localhost. The
database is external: Compose neither creates it nor runs migrations.

Create a root `.env` file:

```dotenv
DATABASE_URL=postgresql://<user>:<password>@<pooled-neon-host>/<database>
JWT_SECRET=replace-with-a-long-random-secret
OPENAI_API_KEY=replace-with-your-openai-api-key
OPENAI_MODEL=gpt-6-luna
VITE_API_BASE_URL=http://localhost:3000
CORS_ORIGIN=http://localhost:8080
```

Use the pooled Neon URL for Compose's production-mode backend, and ensure the
database is already initialized. Then run:

```sh
docker compose up --build -d
```

Open [http://localhost:8080](http://localhost:8080). Stop the services with:

```sh
docker compose down
```

## Environment variables

| Variable | Used by | Requirement and purpose |
| --- | --- | --- |
| `DATABASE_URL` | Backend runtime; Compose | Required in production. Must be a pooled Neon PostgreSQL URL in production. Compose requires it; local development can instead use the `DB_*` settings below. |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | Backend runtime | Required as a group when no `DATABASE_URL` is provided outside production. |
| `DB_SSL` | Backend runtime | Optional for the `DB_*` connection; set to `true` to enable verified TLS. |
| `JWT_SECRET` | Backend runtime | Required to sign and verify JWTs. |
| `OPENAI_API_KEY` | Backend runtime | Required when starting the API because the OpenAI client is initialized at startup. Keep it server-side. |
| `OPENAI_MODEL` | Backend runtime | Optional model selection; defaults to `gpt-6-luna`. |
| `PORT` | Backend runtime | Optional listen port; defaults to `3000`. |
| `CORS_ORIGIN` | Backend runtime | Optional comma-separated browser origins; defaults to `http://localhost:5173`. |
| `VITE_API_BASE_URL` | Frontend build | Public API base URL. Required as an absolute HTTP(S) URL for production builds; do not put secrets in `VITE_` variables. |
| `AI_GENERATION_RECOVERY_STALE_SECONDS` | Backend runtime | Optional positive integer controlling when an in-progress AI request is considered stale; defaults to `300`. |
| `AI_GENERATION_RECOVERY_BATCH_SIZE` | Backend runtime | Optional positive integer for a recovery batch; defaults to `5` and is capped at `5`. |

The following variables are for guarded database setup, migration, or
integration-test workflows rather than the normal Compose application runtime:

| Variable | Purpose |
| --- | --- |
| `MIGRATIONS_DATABASE_URL` | Direct PostgreSQL/Neon connection for database migrations; production migrations require a direct Neon endpoint targeting the database configured by `DATABASE_URL`. |
| `PROTECTED_DEVELOPMENT_DATABASE_URL` | Identifies the protected development database so migration safeguards can prevent targeting it. |
| `TEST_DATABASE_URL` | Identifies the approved isolated PostgreSQL database for backend end-to-end tests. |

## CI/CD and deployment

The GitHub Actions workflow runs for pull requests targeting `main` and pushes
to `main`:

- **Backend:** installs dependencies, runs Oxlint and Jest tests, and builds
  NestJS.
- **Frontend:** installs dependencies, runs Vitest, and builds the Vite app.
- **Docker validation:** checks the Compose configuration and builds both
  images without publishing them.
- **Main-branch publishing:** after the checks pass on a push to `main`, builds
  and publishes multi-platform backend images to GHCR as `latest` and a short
  commit-SHA tag. It then invokes the Render deploy hook configured as the
  `RENDER_DEPLOY_HOOK_URL` GitHub Actions secret.

The repository includes a Vercel configuration for frontend single-page
application rewrites. The GitHub Actions workflow does not deploy the frontend
to Vercel; connect/configure the frontend project in Vercel separately, set
`VITE_API_BASE_URL` for the relevant deployment environments, and build from
the `frontend` application. For Render, configure the backend service to use
the published GHCR image and provide its required runtime environment values.

## Project structure

```text
.
├── .github/
│   └── workflows/ci.yml
├── backend/
│   ├── migrations/
│   ├── src/
│   │   ├── ai/
│   │   ├── auth/
│   │   ├── personal-tasks/
│   │   ├── projects/
│   │   ├── tasks/
│   │   └── users/
│   ├── test/
│   ├── Dockerfile
│   └── package.json
├── frontend/
│   ├── api/
│   ├── src/
│   │   ├── components/
│   │   ├── composables/
│   │   ├── pages/
│   │   └── router/
│   ├── Dockerfile
│   ├── package.json
│   └── vercel.json
└── docker-compose.yml
```

## Author

[bdenesh123](https://github.com/bdenesh123)

**Original Taskflow repository:** _URL requires author confirmation._
