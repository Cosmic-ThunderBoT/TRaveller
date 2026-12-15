# AGENTS.md

Instructions for AI coding assistants working in this repository. Read this first, then the docs it points to.

## Project
TRaveller, a Smart Transportation Management System for Bangladesh buses (intercity and intracity). Thesis project.

## Layout
| Path | What | Stack |
|---|---|---|
| `apps/api` | REST API, Socket.IO, jobs, tests | Node.js 22, Express, PostgreSQL 16 (CommonJS, no TypeScript) |
| `apps/admin` | Admin dashboard, built into `apps/api/public/admin` | React 18, Vite, Leaflet |
| `apps/passenger` | Passenger app | Flutter |
| `apps/driver` | Driver app | Flutter |
| `docs/` | Context and feature specs | Markdown |

## Read before changing code
1. `docs/project-overview.md` and `docs/architecture-context.md`
2. The feature spec in `docs/feature-spec/` for the area you touch
3. `docs/api-conventions.md`, `docs/code-standards.md`, `docs/database-design.md`, `docs/roles-and-permissions.md`, `docs/ui-context.md`

## Rules
- Read existing files before editing; follow their style. Do not replace whole files or folders when a small edit will do.
- Do not add frameworks, databases or packages unless the feature spec says why.
- API: validate input with zod, throw `HttpError`, parameterised SQL only, audit admin changes, document endpoints in `apps/api/openapi.yaml`, add tests.
- Schema changes only as new numbered files in `apps/api/db/migrations`, safe to run again.
- Permissions are checked on the server. Never trust ids, roles or times from a client.
- Distance left is never straight-line; use the road path or official km.
- User-facing text: short, plain English, says what to do. Write "and", not "&".
- No secrets in code; use environment variables.

## Commands
| Task | Command |
|---|---|
| Start database and API | `docker compose up --build -d` (repository root) |
| API tests | `cd apps/api && npm test` (needs PostgreSQL with a `stms_test` database) |
| Build admin | `cd apps/admin && npm run build` |
| Run passenger app | `cd apps/passenger && flutter run -d chrome --dart-define=API_URL=http://localhost:4000` |
| Run driver app | `cd apps/driver && flutter run -d chrome --dart-define=API_URL=http://localhost:4000` |

## Definition of done
API tests pass, admin builds, the changed Flutter app runs, `docs/progress-tracker.md` is updated, new problems and fixes go into `docs/issue-sol.md`. Say clearly what you could not test.
