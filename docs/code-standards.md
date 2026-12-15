# Code standards

## General

- Read the files you change first. Follow the style already there.
- Small, clear functions. Comments say why, not what.
- No secrets in code. Settings come from environment variables (`apps/api/src/config.js`).
- User-facing text is plain English, short, and says what to do next. No "&" in text; write "and".

## API (Node.js)

- CommonJS modules, Node 22, no TypeScript.
- Async route handlers wrapped in `asyncHandler`. Errors thrown as `HttpError`.
- Validate every input with zod. Never trust ids, roles or times sent by a client.
- Database access through `query()` or `tx()` from `src/db.js`, with parameters (`$1`), never string-built SQL.
- Anything that must not happen twice (seat booking, resale claim, GPS fix) is protected by the database: unique indexes, row locks or idempotency keys.
- Schema changes go in a new numbered file in `db/migrations`, written so it is safe to run again (`IF NOT EXISTS`).
- Every new feature gets tests in `apps/api/test` (Node test runner). `npm test` must pass before a change is done.

## Admin (React)

- Function components and hooks. One page per file in `src/pages`.
- Shared pieces (buttons, modals, tables, toasts) from `src/ui.jsx`.
- API calls through `src/api.js`. Show errors with the toast, not `alert()`.

## Flutter apps

- `lib/core` for shared code (API client, auth, theme, realtime), `lib/screens` for screens.
- Colours and text styles only from `core/theme.dart`.
- Every screen handles loading, error, empty and offline states.
- `flutter analyze` and `flutter test` should be clean before a change is done.

## Git

- One topic per commit, message in the imperative ("Add intracity search filter").
- Never commit `.env`, keystores or `node_modules`.
