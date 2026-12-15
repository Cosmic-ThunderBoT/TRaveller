# AI workflow rules

How to work with an AI assistant (Claude, Copilot, Cursor and others) on TRaveller. `AGENTS.md` at the root is the short version the assistant reads first.

## Before asking

1. Point the assistant at the right docs: `project-overview.md`, `architecture-context.md`, and the feature spec in `feature-spec/`.
2. For a new feature, write or update its spec first (`feature-spec/NN-name.md`): goal, users, screens, API, data, acceptance checks.
3. Share the real files it will change, not an old copy. Many past problems came from editing an outdated version.

## While it works

- One feature per request. Large changes in small steps that each run.
- The assistant must read existing code before changing it and follow `code-standards.md` and `api-conventions.md`.
- Ask it to say plainly what it could not test (for example, Flutter apps when it has no Flutter SDK).
- No new framework, database or package without a reason written in the spec.

## Before accepting a change

1. `cd apps/api && npm test` passes.
2. The admin site builds: `cd apps/admin && npm run build`.
3. The Flutter app you changed runs: `flutter analyze` and `flutter run`.
4. `progress-tracker.md` is updated, and any new problem and fix goes into `issue-sol.md`.
5. New endpoints are in `apps/api/openapi.yaml`.

## Never

- Commit secrets, `.env` files or keystores.
- Replace a whole folder from an AI zip without comparing file dates and sizes first. Copy only the files that changed.
- Accept a change that hard-codes ids, coordinates or passwords outside seed data.
