# 3. Centralized throw-based error handling with human-readable message strings as the client contract

## Status

Accepted — reconstructed from code on 2026-08-16. Never recorded as a decision before this file.

**Confidence: HIGH.** The pattern is uniform across all three controllers, both middlewares, all four action files, and all four reducer files. `README.md` mentions `errorMiddleware` only in the folder listing and notes that production "strips error stacks"; nothing describes the strategy, and nothing anywhere documents that the client branches on error *text*.

## Context

Every API handler is async and talks to MongoDB, so every one of them can reject. Express 4 does not catch rejected promises from async handlers — an unhandled rejection there hangs the request rather than producing a response — so some convention was required, and the same convention has to reach the UI, which needs to show the user why an action failed.

The convention actually implemented has three layers:

**Controllers throw, they do not respond with errors.** Every handler is wrapped in `express-async-handler`, which forwards rejections to `next()`. The failure idiom is to set the status on the response object and then throw a bare `Error` whose message is the user-facing text:

```js
res.status(404)
throw new Error('Product not found')
```

This appears identically in `backend/controllers/productController.js:37-38`, `54`, `106`, `124-125`, `146-147`, in `orderController.js:19-20`, `52-53`, `77-78`, `96-97`, and in `userController.js:22-23`, `36-37`, `55-56`, `74-75`, `102-103`, `126-127`, `140-141`, `164-165`. No controller contains a `try`/`catch`. The two places that do catch are deliberate and both terminal in their own way: `protect` re-throws as a 401 (`backend/middleware/authMiddleware.js:20-24`), and `connectDB` logs and calls `process.exit(1)` (`backend/config/db.js:12-15`).

**One middleware pair renders every failure.** `backend/middleware/errorMiddleware.js` holds the whole strategy in sixteen lines: `notFound` turns unmatched routes into a 404 `Error`, and `errorHandler` coerces a still-200 status to 500 (`const statusCode = res.statusCode === 200 ? 500 : res.statusCode`) and emits `{ message, stack }`, with `stack` nulled when `NODE_ENV === 'production'`. They are registered last in `backend/server.js:50-51`. There is no error taxonomy — no codes, no classes, no field-level validation payload — and no error logging: `morgan` is mounted for request logging in development only (`backend/server.js:20-22`).

**The client consumes the message string and nothing else.** Every thunk's `catch` collapses the failure to one string with the same expression, `error.response && error.response.data.message ? error.response.data.message : error.message` (for example `frontend/src/actions/userActions.js:57-60`), dispatches it as the `_FAIL` payload, and the reducer stores it as `{ loading: false, error: <string> }` (`frontend/src/reducers/productReducers.js:39-40` and throughout). Screens render it verbatim: `error ? <Message variant='danger'>{error}</Message>` (`frontend/src/screens/ProfileScreen.js:65-66`).

The consequential part is that the string is not merely displayed — it is *dispatched on*. `frontend/src/actions/userActions.js:144-146` does `if (message === 'Not authorized, token failed') dispatch(logout())`, and that literal appears 15 times across `userActions.js`, `orderActions.js`, and `productActions.js`. The exact prose in `backend/middleware/authMiddleware.js:23` is a load-bearing interface between the two halves of the app.

## Considered Options

- **Throw plain `Error`s with a pre-set response status, rendered by one Express error middleware; message strings as the wire contract** — the implemented option.
- **A typed error hierarchy** (`NotFoundError`, `ValidationError`, `AuthError`) carrying a stable machine-readable `code`, with the middleware mapping type to status and the client branching on `code` rather than text.
- **Per-handler `try`/`catch` with explicit `res.status(...).json(...)`**, no shared middleware.
- **A validation library** (Joi, express-validator) producing structured field errors for the form screens, rather than one flat message per request.

Only the first is implemented. The others are the alternatives the code's shape excludes; there is no evidence any of them was weighed.

## Decision

Handle errors by throwing from controllers rather than returning error responses. Set the intended HTTP status on `res` immediately before the throw, let `express-async-handler` funnel async rejections into Express, and let a single `errorHandler` produce the only error response shape in the system: `{ message, stack }`, with the stack suppressed in production. On the client, reduce every failure to `error.response.data.message` (falling back to the axios message), store it as a string in the relevant slice, and render it through the shared `Message` component.

## Consequences

Good:

- Controllers stay linear. There is no error plumbing between the happy path and the response, which is why a handler like `getProductById` is nine lines, and why the pattern is easy to follow consistently — and it is followed consistently, across all 21 controller handlers.
- There is exactly one place to change the error response shape or to add logging, and one predictable shape for the client to parse, which is why every thunk's `catch` is the same three lines.
- Stack traces reach developers in development and are withheld from users in production, keyed off the same `NODE_ENV` that drives static serving.
- Because messages are already written as user-facing prose, the UI needs no error-to-copy mapping layer.

Bad, and each is observable in the current code:

- **Client control flow is coupled to server prose.** Rewording `'Not authorized, token failed'` in `authMiddleware.js` silently breaks auto-logout in every protected thunk, and nothing — no test, no shared constant, no type — would catch it. This is the price of having no error codes.
- **Forgetting `res.status(...)` degrades a 4xx to a 500.** The status lives on the response object, not on the error, so the two halves of the idiom can drift apart. The `errorHandler`'s `200 → 500` coercion is the safety net, and it turns every such slip into a server error.
- **A non-`Error` throw produces `message: undefined`.** `backend/routes/uploadRoutes.js:26` rejects bad file types with `cb('Images only!')` — a string, not an `Error`. Multer forwards it to Express, the response status is still 200 so it becomes a 500, and `err.message` on a string is `undefined`. The client's `error.response.data.message` is then falsy, so it falls back to the axios message and the user sees a generic failure instead of "Images only!". The one route that stepped outside the convention is the one route whose errors do not work.
- **No validation errors are structured**, so a form with several bad fields can only surface one sentence, and no screen can highlight the offending input. `Message` takes children and nothing else.
- **Nothing is logged.** With `morgan` limited to development and no logger in `errorHandler`, a production 500 leaves no server-side record at all — the trace is stripped from the response *and* not written anywhere.
- **Some failures escape the middleware entirely.** There is no `process.on('unhandledRejection')` or `uncaughtException` handler, and `connectDB` responds to a lost connection by killing the process, so a database problem after startup does not become a 5xx — it ends the server.
- **Status codes carry little meaning.** `admin` returns 401 for an authenticated-but-not-permitted user where 403 is correct (`backend/middleware/authMiddleware.js:37`), so clients cannot distinguish "log in again" from "you may not do this" by status either — pushing them back onto the message string.
- **Dead code accumulates unnoticed** because the throw ends the handler: `backend/controllers/orderController.js:21` has an unreachable `return` after a throw, and the guard above it (`orderItems && orderItems.length === 0`) lets a missing `orderItems` through to Mongoose validation, where it surfaces as a raw Mongoose message rendered straight to the user.
