# Taskflow AI

### A full-stack project management application with an integrated AI assistant

Taskflow AI is an evolution of the original TaskFlow application, extending project management, team collaboration and personal task management with an AI assistant.

The application allows users to manage projects and tasks in one workspace while using persistent AI conversations to retrieve project context and understand their work.

**[Live Demo](https://taskflow-labs-ai.vercel.app/)** · **[GitHub Repository](https://github.com/bdenesh123/taskflow-ai)**

---

## Screenshots

### Dashboard

![Taskflow AI Dashboard](docs/images/dashboard.png)

### AI Assistant

![Taskflow AI Assistant](docs/images/ai-assistant.png)

### AI Conversation

![Taskflow AI Conversation](docs/images/ai-chat.png)

## Overview

Taskflow AI builds on the foundation of the original TaskFlow application by integrating AI capabilities into an existing full-stack product.

Alongside its core project and task management features, the application introduces an AI assistant that can work with authorised project information. Users can start project-specific conversations, ask questions about their work and retrieve relevant task and project details.

The project was an opportunity to explore practical AI engineering in a full-stack application, including LLM integration, conversation persistence, context retrieval, function calling, tool execution and backend authorisation.

## Features

### Project Management
- Create, update and manage projects.
- Organise project activities through structured task management.
- Track task progress using statuses, priorities and due dates.
- Manage project members, ownership and collaboration.

### Personal Task Management
- Create, update and delete personal tasks.
- Organise everyday activities and reminders independently of projects.
- Set task priorities and due dates.
- Track task completion.

### AI Assistant
- Ask questions about projects and retrieve relevant project information.
- Retrieve relevant tasks and project details using backend tools.
- Use project-specific conversations with relevant project context.
- Maintain persistent conversation history across sessions.
- Revisit and delete previous conversations.

### Authentication & Account Management
- JWT-based authentication.
- Protected application routes and API endpoints.
- Backend authentication and authorisation for application operations.

### User Interface
- Responsive interface across different screen sizes.
- Project-specific AI chat experience.
- URL synchronisation for AI conversations.

## Technology Stack

| Category | Technologies |
|---|---|
| Frontend | Vue 3, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js 24, NestJS, TypeScript |
| Database | PostgreSQL |
| Data Access | Knex.js, Objection.js |
| AI Integration | OpenAI Responses API |
| Authentication | JSON Web Tokens (JWT) |
| Containerisation | Docker, Docker Compose, Docker Buildx |
| CI/CD | GitHub Actions |
| Container Registry | GitHub Container Registry (GHCR) |
| Frontend Hosting | Vercel |
| Backend Hosting | Render |
| Database Hosting | Neon |

## Architecture

Taskflow AI follows a client-server architecture, with a Vue.js frontend communicating with a NestJS REST API.

The backend handles authentication, authorisation, business logic, database operations and AI integration. PostgreSQL stores application data, including users, projects, tasks and AI conversation history.

The AI assistant is integrated on the backend through OpenAI's Responses API. Rather than giving the model direct database access, the backend retrieves authorised context and exposes controlled, read-only tools through existing application services.

### Application Architecture

```mermaid
flowchart TB
    U[User] --> FE[Vue 3 Frontend]
    FE -->|HTTP Requests + JWT| API[NestJS REST API]

    API --> AUTH[Authentication & Authorization]
    API --> SERVICES[Application Services]

    SERVICES --> DB[(PostgreSQL Database)]

    API --> AI[AI Conversation Service]
    AI <--> DB
    AI --> OPENAI[OpenAI Responses API]
    OPENAI --> AI
    AI --> SERVICES
```

### Application Workflow

1. The user interacts with the Vue frontend.
2. The frontend sends authenticated HTTP requests to the NestJS API.
3. The backend validates requests, authenticates users and checks permissions.
4. Application services execute business logic and communicate with PostgreSQL.
5. For AI requests, the backend manages the conversation and retrieves relevant, authorised project context.
6. The AI service communicates with OpenAI and handles supported tool calls through backend application services.
7. The response is returned to the frontend, while conversation history is persisted in PostgreSQL.

## AI Integration & Engineering

A key part of Taskflow AI is integrating an LLM into an existing application workflow, rather than building a standalone chatbot.

### OpenAI Integration

The backend integrates OpenAI's Responses API to handle AI conversations. The AI conversation service manages interactions between the user, application context and the model.

Implemented capabilities include:
- Persistent AI conversations and conversation history.
- Project-specific conversations.
- Retrieval of relevant project and task information.
- Context-aware responses based on authorised application data.

### Function Calling & Tool Execution

The AI assistant uses OpenAI function calling to request information through application-defined tools.

The backend is responsible for executing these tools and returning their results to the model.

Implemented capabilities include:
- Read-only tools for retrieving task and project details.
- Integration with existing application services.
- Authorisation checks before tool execution.
- Bounded tool execution rounds to control the interaction cycle.

This approach keeps application access under backend control instead of allowing the model to query the database directly.

### AI Application Design

The implementation follows several important design principles:

- **Backend-controlled execution:** OpenAI requests and tool execution are handled on the server.
- **Authorisation:** Application permissions are enforced before project information is accessed.
- **Existing service reuse:** AI tools reuse existing application services rather than duplicating business logic.
- **Persistent conversations:** Conversation history is stored in PostgreSQL and can be revisited or deleted.
- **Controlled execution:** Tool calls follow bounded execution rounds to prevent uncontrolled execution loops.

### AI Request Flow

```mermaid
flowchart TD
    U[User Message] --> API[NestJS API]
    API --> AUTH[Validate User & Permissions]
    AUTH --> CONV[AI Conversation Service]

    CONV --> HISTORY[Load Conversation History]
    CONV --> CONTEXT[Retrieve Project Context]
    HISTORY --> MODEL[OpenAI Responses API]
    CONTEXT --> MODEL

    MODEL --> DECISION{Tool Call Requested?}
    DECISION -->|Yes| VALIDATE[Validate & Authorise Tool]
    VALIDATE --> EXECUTE[Execute Read-only Application Tool]
    EXECUTE --> RESULT[Return Tool Result]
    RESULT --> MODEL

    DECISION -->|No| RESPONSE[Generate Final Response]
    MODEL --> RESPONSE
    RESPONSE --> SAVE[Persist Conversation]
    SAVE --> FRONTEND[Return Response to Frontend]
```

## Application Infrastructure

Taskflow AI uses managed cloud platforms to host the frontend, backend and database. AI requests are processed by the backend and sent to OpenAI through its server-side integration.

| Component | Platform |
|---|---|
| Frontend | Vercel |
| Backend | Render |
| Database | Neon PostgreSQL |
| AI Provider | OpenAI |
| Backend Container Images | GitHub Container Registry |
| CI/CD | GitHub Actions |

## Docker & CI/CD

Taskflow AI uses Docker to package the frontend and backend applications. GitHub Actions automates code validation, testing, image builds and backend delivery.

### Docker

The backend uses a multi-stage Docker build to produce a production-ready NestJS image.

Key implementation details:
- Separate dependency installation, build and production stages.
- Production image installs only production dependencies.
- Non-root container execution using the Node.js user.
- Frontend production assets served using Nginx.
- Docker Compose configuration for running the frontend and backend together.

### CI/CD Pipeline

GitHub Actions runs the validation workflow for pull requests targeting `main` and pushes to the `main` branch.

```mermaid
flowchart TD
    A[Pull Request or Push to Main] --> B[GitHub Actions]
    B --> C[Backend CI]
    B --> D[Frontend CI]

    C --> E{Validation Successful?}
    D --> E
    E -->|Yes| F[Docker Validation]
    F --> G{Push to Main?}
    G -->|No| H[Workflow Complete]
    G -->|Yes| I[Build Multi-platform Backend Image]
    I --> J[Publish to GHCR]
    J --> K[Trigger Render Deploy Hook]
    K --> L[Deploy Backend]
```

The workflow includes:

1. **Continuous Integration**
   - Install backend and frontend dependencies.
   - Run backend linting and automated tests.
   - Build the backend application.
   - Run frontend tests and build the frontend application.

2. **Docker Validation**
   - Validate the Docker Compose configuration.
   - Build the backend Docker image.
   - Build the frontend Docker image.

3. **Backend Image Publishing**
   - Build the backend image using Docker Buildx.
   - Generate AMD64 and ARM64 images.
   - Publish the image to GitHub Container Registry.
   - Tag images with `latest` and the corresponding short commit SHA.

4. **Continuous Deployment**
   - Trigger the Render deployment hook after successful image publishing.
   - Deploy the updated backend image to Render.

The frontend is hosted on Vercel, while the automated Render deployment step updates the backend. This creates an automated path from source code changes to a deployed backend application.

## Getting Started

Follow these instructions to run Taskflow AI locally.

### Prerequisites

- Node.js 24 and npm
- PostgreSQL database or a compatible hosted PostgreSQL instance
- OpenAI API key
- Git

Docker is optional if you prefer to run the applications using their container images.

### Clone the Repository

```bash
git clone https://github.com/bdenesh123/taskflow-ai.git

cd taskflow-ai
```

### Backend Setup

Navigate to the backend directory:

```bash
cd backend
```

Install dependencies:

```bash
npm install
```

Create a `.env` file in the backend directory:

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

The backend supports either the individual database variables shown above for local development or a PostgreSQL `DATABASE_URL`. Ensure the database has the required Taskflow schema and migrations applied before starting the application. Refer to the [backend documentation](./backend/README.md) for database setup details.

Start the backend development server:

```bash
npm run start:dev
```

### Frontend Setup

Open another terminal and navigate to the frontend directory:

```bash
cd frontend
```

Install dependencies:

```bash
npm install
```

Create a `.env` file in the frontend directory:

```env
VITE_API_BASE_URL=http://localhost:3000
```

Start the frontend development server:

```bash
npm run dev
```

The frontend and backend should now be running locally. The frontend is available at `http://localhost:5173`, and the backend API runs at `http://localhost:3000`.

> Note: Check the project's environment configuration and package scripts for any additional required variables or setup steps. Keep API keys and other secrets in the backend environment; never expose them through frontend environment variables.

## Deployment

Taskflow AI is deployed using the following services:

- **Vercel:** Frontend hosting.
- **Render:** Containerised NestJS backend hosting.
- **Neon:** Managed PostgreSQL database.
- **GitHub Container Registry:** Backend Docker image storage.
- **GitHub Actions:** Automated CI/CD pipeline.
- **OpenAI:** AI inference through the Responses API.

## What I Learned

Building Taskflow AI provided practical experience across full-stack development and the integration of AI capabilities into an existing application.

Key areas of learning and implementation include:

- Extending an existing full-stack application with AI functionality.
- Integrating the OpenAI Responses API into a NestJS backend.
- Managing persistent AI conversations and conversation history.
- Implementing function calling and controlled tool execution.
- Retrieving relevant project context for AI-assisted interactions.
- Enforcing authentication and authorisation during AI tool execution.
- Reusing existing application services for AI operations.
- Designing backend-controlled interactions between an LLM and application data.
- Managing relational data and conversation persistence with PostgreSQL.
- Containerising applications using Docker and Docker Compose.
- Building multi-stage Docker images and multi-platform backend images.
- Automating testing, builds and deployment workflows using GitHub Actions.
- Publishing container images through GitHub Container Registry.
- Deploying a full-stack application using managed cloud hosting platforms.

## Project Links

- **Live Application:** https://taskflow-labs-ai.vercel.app/
- **GitHub Repository:** https://github.com/bdenesh123/taskflow-ai

---

Built as an independent full-stack and AI engineering project.
