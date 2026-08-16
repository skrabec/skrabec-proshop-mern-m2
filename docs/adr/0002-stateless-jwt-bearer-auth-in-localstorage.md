# 2. Stateless long-lived JWT bearer tokens held in localStorage, with route-level authorization only

## Status

Accepted — reconstructed from code on 2026-08-16. Never recorded as a decision before this file.

**Confidence: HIGH.** The mechanism is fully visible in `backend/utils/generateToken.js`, `backend/middleware/authMiddleware.js`, `backend/models/userModel.js`, the route files, and `frontend/src/actions/userActions.js` + `frontend/src/store.js`. `README.md` mentions "JWT for authentication" and the `JWT_SECRET` variable, and `docs/architecture.md` notes that the token lands in `localStorage`, but neither states the decision, its alternatives, or what it costs. The claims of absence below (no refresh token, no revocation, no ownership checks) are from an exhaustive read of `backend/`, so they are assertions about the whole codebase, not a sample.

## Context

The API must recognize returning users across requests and distinguish customers from administrators. The frontend is a separate Create React App bundle in development (proxied via `frontend/package.json:3`) and is served by the same Express process in production (`backend/server.js:38-43`), so an auth mechanism has to work both cross-origin-ish and same-origin without changing code.

What the code implements:

- **Credential storage.** Passwords are bcrypt-hashed in a Mongoose `pre('save')` hook with a cost of 10 (`backend/models/userModel.js:34-41`) and verified by `matchPassword` using `bcrypt.compare` (lines 30-32). Plaintext is never stored.
- **Token issuance.** `backend/utils/generateToken.js:4-6` signs `{ id }` with `process.env.JWT_SECRET` and `expiresIn: '30d'`, using the library's default HS256. The token is returned *in the JSON response body* next to the user's profile fields, by `authUser`, `registerUser`, and `updateUserProfile` (`backend/controllers/userController.js:14-20`, `47-53`, `94-100`). No cookie is ever set; `cookie-parser` is not a dependency.
- **Token verification.** `protect` (`backend/middleware/authMiddleware.js:5-31`) reads `Authorization: Bearer …`, calls `jwt.verify`, and loads the user fresh from the database with `.select('-password')` on every request. There is no session store, no token allowlist, and no server-side state of any kind.
- **Authorization.** Exactly two levels exist: authenticated (`protect`) and admin (`admin`, a boolean check on `req.user.isAdmin`, lines 33-40). They are composed at the route table, e.g. `router.route('/:id/deliver').put(protect, admin, updateOrderToDelivered)` (`backend/routes/orderRoutes.js:17`).
- **Client-side handling.** The whole login response, token included, is written to `localStorage` under `userInfo` (`frontend/src/actions/userActions.js:53`) and rehydrated into the Redux store at boot (`frontend/src/store.js:60-74`). Every protected thunk reads `getState().userLogin.userInfo.token` and sets the `Authorization` header. `logout` (lines 65-75) clears the localStorage keys and hard-navigates with `document.location.href = '/login'`; it calls no server endpoint, because there is nothing on the server to invalidate.
- **Route protection in the UI is advisory.** There is no guard component in `frontend/src/App.js`; screens redirect themselves inside `useEffect`, e.g. `if (!userInfo) history.push('/login')` (`frontend/src/screens/ProfileScreen.js:33-34`). Admin screens branch on `userInfo.isAdmin`, a claim the client reads out of its own copy of the profile.

## Considered Options

- **Stateless JWT bearer token in `localStorage`, 30-day expiry** — the implemented option.
- **JWT in an `HttpOnly`, `Secure`, `SameSite` cookie**, same statelessness, but unreadable by scripts and sent automatically.
- **Short-lived access token plus a stored, revocable refresh token**, adding a rotation endpoint and a server-side record.
- **Server-side sessions** (`express-session` with a Mongo store) keyed by an opaque cookie, fully revocable.

Only the first is present. The presence of an `isAdmin` boolean rather than a roles collection also indicates a fourth, smaller choice: binary roles over a permission model.

## Decision

Authenticate with a self-contained HS256 JWT carrying only the user's `id`, signed with a shared secret, valid for 30 days, transmitted in the `Authorization: Bearer` header and persisted by the browser in `localStorage`. Keep the server free of session state. Authorize with two route-level middlewares — authenticated and admin — and derive the current user on each request by loading the record from MongoDB.

## Consequences

Good:

- The API is horizontally scalable and restart-safe with no shared session infrastructure; any process holding `JWT_SECRET` can serve any request.
- Because `protect` re-reads the user from the database rather than trusting claims in the token, a demotion from admin takes effect on the very next request. Only the `id` is in the payload, so no profile data can go stale inside the token.
- The `Authorization` header works identically through the CRA dev proxy and in the single-process production deployment, and it sidesteps CSRF entirely — nothing is sent ambiently, which is why the app needs no CSRF token and no CORS configuration.
- Storing the token in `localStorage` is what makes the reload-survives-login behavior in `store.js` a three-line read rather than a bootstrap request.

Bad, and all of these are current properties of the code:

- **The token is readable by any script on the origin.** `localStorage` is not origin-isolated from XSS, and one injected script exfiltrates a credential valid for a month. The app does execute third-party code on the same origin: `frontend/src/screens/OrderScreen.js` injects the PayPal SDK from `paypal.com` at runtime, and there is no Content-Security-Policy anywhere in `frontend/public/index.html` or `backend/server.js`. An `HttpOnly` cookie would not be readable this way.
- **There is no revocation.** No logout endpoint, no denylist, no `tokenVersion` on the user. Logging out only clears the browser's copy; a token already captured stays valid for its full 30 days. Deleting a user does not lock them out until expiry either, though `protect` would then fail on the `findById` returning null — which surfaces as a confusing downstream error, not a 401.
- **Thirty days is the entire security budget.** Rotating `JWT_SECRET` is the only mass-invalidation tool, and it logs out every user at once.
- **Authorization stops at the route.** No handler checks resource ownership. `router.route('/:id').get(protect, getOrderById)` plus `backend/controllers/orderController.js:43-55` means *any authenticated user* can read *any* order — including its shipping address and payer email — by guessing or observing an ObjectId. `updateOrderToPaid` (line 16 of the route file) has the same shape and lets any logged-in user mark any order paid. This is the most direct cost of choosing coarse middlewares over per-resource checks.
- **One route was simply left off the ladder.** `POST /api/upload` has no `protect` (`backend/routes/uploadRoutes.js:37`), so the disk-writing endpoint is public. With authorization expressed only as middleware ordering, an omission like this is invisible until someone reads the route table.
- **`GET /api/users` leaks password hashes.** `backend/controllers/userController.js:111` returns `User.find({})` without `.select('-password')`, unlike `getUserById` on line 134. Admin-only, but it is a hash dump one privilege-escalation away.
- **The `isAdmin` UI gate is decorative.** It reads a flag from the client's own `localStorage`, which the user can edit; only the server-side `admin` middleware actually protects anything. That is fine, but it means UI-level checks must never be treated as security.
- **The password hook is unsafe on non-password saves.** `backend/models/userModel.js:34-41` calls `next()` when the password is unmodified but does not `return`, so execution falls through to `genSalt`/`hash` and reassigns `this.password` after the save has already been allowed to proceed. Any `user.save()` that touches only `name`, `email`, or `isAdmin` — `updateUserProfile` and `updateUser` both do — runs a re-hash of the stored hash concurrently with the write. Choosing a mutation hook over an explicit hashing call at the call site is what makes this failure mode possible and hard to see.
