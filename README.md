# Taskflow AI

A full-stack project management application with an integrated AI assistant.

Taskflow AI brings projects, tasks, team collaboration and personal to-dos into one workspace. Its AI assistant can retrieve relevant project information and help users understand their work through persistent conversations.

**[Live Demo](https://taskflow-labs-ai.vercel.app/)** · **[GitHub Repository](https://github.com/bdenesh123/taskflow-ai)**

## Screenshots

### Dashboard

![Taskflow AI Dashboard](docs/images/dashboard.png)

### AI Assistant

![Taskflow AI Assistant](docs/images/ai-assistant.png)

### AI Conversation

![Taskflow AI Conversation](docs/images/ai-chat.png)

## Features

- **Project management** – Create and manage projects, members and ownership.
- **Task management** – Organise tasks with assignments, priorities, statuses and due dates.
- **Personal tasks** – Manage everyday tasks separately from project work.
- **Team collaboration** – Manage project members and task assignments.
- **AI assistant** – Ask questions about projects and retrieve relevant task information.
- **Conversation history** – Save, revisit and delete AI conversations.
- **Authentication** – Secure account access using JWT authentication.
- **Responsive interface** – Access the workspace across different screen sizes.

## Technology Stack

| Layer | Technologies |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, NestJS, TypeScript |
| Database | PostgreSQL, Knex.js, Objection.js |
| AI integration | OpenAI Responses API |
| Deployment | Vercel, Render, Neon |
| DevOps | Docker, GitHub Actions, GitHub Container Registry |

## Architecture

Taskflow AI follows a frontend–backend architecture. The Vue frontend communicates with the NestJS REST API, which handles authentication, business logic and database operations.

PostgreSQL stores application data, including users, projects, tasks and AI conversation history.

The AI assistant is integrated on the backend through OpenAI's Responses API. The backend retrieves authorised project context and executes available read-only tools through existing application services.

### Application workflow

```mermaid
flowchart TD
    User["User"] --> Frontend["Vue 3 Frontend"]
    Frontend -->|"HTTP Requests + JWT"| API["NestJS REST API"]

    API --> Auth["Authentication & Authorization"]
    API --> Services["Application Services"]

    Services --> DB[("PostgreSQL Database")]

    API --> AI["AI Conversation Service"]
    AI <--> DB
    AI --> OpenAI["OpenAI Responses API"]
    OpenAI --> AI
    AI --> Services
```

**Request flow:**

1. The user interacts with the Vue frontend.
2. The frontend sends authenticated HTTP requests to the NestJS API.
3. The backend validates requests, checks permissions and executes application logic.
4. Application services read and update data in PostgreSQL.
5. For AI requests, the backend retrieves authorised context and communicates with OpenAI.
6. The AI response is returned to the frontend, and conversation history is persisted in PostgreSQL.

## Getting Started

### Prerequisites

- Node.js 24 and npm
- PostgreSQL
- OpenAI API key

### 1. Clone the repository

```bash
git clone https://github.com/bdenesh123/taskflow-ai.git
cd taskflow-ai
```

### 2. Install dependencies

```bash
cd backend && npm install
cd ../frontend && npm install
```

### 3. Configure environment variables

Create `backend/.env`:

```env
NODE_ENV=development

DB_HOST=localhost
DB_PORT=5432
DB_USER=your_user
DB_PASSWORD=your_password
DB_NAME=taskflow
DB_SSL=false

JWT_SECRET=your_jwt_secret
OPENAI_API_KEY=your_openai_api_key

PORT=3000
CORS_ORIGIN=http://localhost:5173
```

Create `frontend/.env`:

```env
VITE_API_BASE_URL=http://localhost:3000
```

Ensure your PostgreSQL database has the required Taskflow schema and migrations applied before starting the application. See the [backend documentation](./backend/README.md) for database setup details.

### 4. Start the applications

Start the backend:

```bash
cd backend
npm run start:dev
```

In another terminal, start the frontend:

```bash
cd frontend
npm run dev
```

The frontend will normally be available at `http://localhost:5173`, with the backend API running at `http://localhost:3000`.

## Author

**Deneshwaran Balarajan**

[GitHub](https://github.com/bdenesh123) · [Portfolio](https://taskflow-labs-ai.vercel.app)
