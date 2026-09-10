# [CLAUDE.md](http://CLAUDE.md)

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

ProShop: an e-commerce store from the Brad Traversy MERN course. Node/Express/Mongoose API + Create React App frontend using **classic Redux** (`createStore` + `redux-thunk`), not Redux Toolkit. This is the original-stack repo; a Redux Toolkit rewrite of the same course app exists upstream as `bradtraversy/proshop-v2` but is not this codebase.

`backend/__tests__/` holds characterization tests for security fixes on this branch, written against Node's built-in `node:test` runner (no Jest/Mocha dependency — run with `node --test backend/__tests__`). They stub Mongoose calls, so no MongoDB connection is needed. Frontend has no test files; `npm test` in `frontend/` only starts the CRA test runner with nothing to run.

## Commands

Run root scripts from the repository root (`dotenv.config()` reads `.env` relative to cwd).

```bash
npm install                    # root deps
cd frontend && npm install     # separate dependency tree, not touched by root install
npm run dev                    # concurrently runs API (:5000, nodemon) + CRA UI (:3000)
npm run server                 # API only, nodemon
npm start                      # API only, no watcher
npm run client                 # UI only (still needs API on :5000)
npm run data:import            # wipe + seed users/products/orders from backend/data/
npm run data:destroy           # wipe users/products/orders
cd frontend && npm run build   # production build -> frontend/build
node --test backend/__tests__  # run backend tests (Node's built-in test runner)
```

Do not run `npm audit fix --force` — it upgrades `react-scripts` past the pinned `3.4.3` and breaks the webpack 4 build toolchain this code targets.

Do not edit the root or `frontend/package.json` (or their lockfiles) as a side effect of other work. If a dependency change is required, commit it separately, on its own, before or after the feature/docs/rule change — never mixed into the same commit.

On Node 17+, the frontend build/dev server needs `NODE_OPTIONS=--openssl-legacy-provider` set in the shell before `npm run dev`/`npm run client`, or webpack 4 (inside `react-scripts@3.4.3`) throws `error:0308010C:digital envelope routines::unsupported`. Not needed on Node 16 or in the Docker Compose setup (images pin Node 16).

### Docker Compose

```bash
docker compose up --build
docker compose exec api npm run data:import
```

Brings up mongo + api (nodemon, bind-mounted `backend/` and `uploads/`) + client (bind-mounted `frontend/src`, `frontend/public`). The client runs inside the `api` container's network namespace (`network_mode: service:api`) so the hardcoded `frontend/package.json` proxy `http://127.0.0.1:5000` still resolves. Rebuild the image after changing a dependency; `node_modules` lives in the image, not a mount.

## Environment variables

Root `.env` (gitignored), read only by `backend/server.js` and `backend/seeder.js` — the frontend never reads it:


| Variable           | Purpose                                                                                                                  |
| ------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| `NODE_ENV`         | `development` enables morgan logging + `GET /` health text; `production` serves `frontend/build` and strips error stacks |
| `PORT`             | API port, default `5000`                                                                                                 |
| `MONGO_URI`        | passed to `mongoose.connect`                                                                                             |
| `JWT_SECRET`       | signs/verifies JWTs (payload field `id`, 30d expiry)                                                                     |
| `PAYPAL_CLIENT_ID` | returned by `GET /api/config/paypal`                                                                                     |


Seeded accounts (password `123456` for all): `admin@example.com` (admin), `john@example.com`, `jane@example.com`.

## Architecture

```
backend/
  server.js            entry: dotenv -> connectDB -> mount routers -> serve /uploads (+ frontend/build in production)
  config/db.js          mongoose.connect(MONGO_URI) — no options object; v6+ removed useNewUrlParser etc.
  routes/ -> controllers/ -> models/    standard layering
  middleware/authMiddleware.js          protect (JWT bearer), admin
  middleware/errorMiddleware.js         notFound, errorHandler -> { message, stack } (stack stripped in production)
  utils/generateToken.js
  data/ + seeder.js     seed arrays and import/destroy CLI

frontend/src/
  actions/     Redux thunks (axios calls)
  reducers/    one file per domain, registered in store.js combineReducers
  constants/   action type strings
  screens/     one component per route (React Router v5)
  components/  shared UI (Header, Footer, Loader, Message, Paginate, ...)
  store.js     createStore + combineReducers + thunk, hydrates cart/user from localStorage
```

Backend is Node ESM (`"type": "module"`): local imports **must** include the `.js` extension or Node throws `ERR_MODULE_NOT_FOUND`; bare package names are unaffected.

Full C4 container diagram: `docs/architecture.md`. Data-model/auth/error-handling decisions: `docs/adr/`. Note both docs and the README's tech-stack table lag behind actual dependency versions in places (e.g. still describe React 16 / Mongoose 5 / `react-paypal-button-v2` in spots) — trust the two `package.json` files and code over prose when they disagree.

## Machine-readable index

`docs/specs/project-index.json` is the annotated map of this repo — read it first, before any other file. It lists every top-level module with its role, `hard_rules` (things not to do, each pointing back to its source file), a `routing` table (which question maps to which file), generated `root_files`/`system_folders` descriptions, and a directory `tree`.

Regenerate the structural parts (`system_folders`, `root_files`, `tree`, `last_updated`) after adding, removing, or renaming a top-level directory or root file:

```bash
node update-project-index.js
```

The script never touches `name`, `description`, `hard_rules`, `routing`, or `modules[].role` — those are edited by hand when a rule or routing answer actually changes.

## Module specs

`docs/specs/orderController-spec.md` and `docs/specs/productController-spec.md` document, per handler, the route, middleware chain, access rules (including ownership checks that live in the handler body, not middleware), request/response shape, error codes, and known open issues from `m5-report.md`. When `orderController.js`/`orderRoutes.js` or `productController.js`/`productRoutes.js` change behavior, update the matching spec in the same commit as the code — the same rule DESIGN.md uses to keep its version and token values from drifting apart.

### Backend conventions

- Wrap async controllers in `express-async-handler`. On failure: `res.status(...)` then `throw new Error(...)`; don't add `try/catch` inside these controllers, or the error middleware never sees it and the response silently stays 200 / drops the message. `db.js`, `seeder.js`, and `protect` intentionally catch on their own.
- Comment handlers with `@desc` / `@route` / `@access`. Chain `protect`, then `admin` (`backend/middleware/authMiddleware.js`).
- Register `/top` and `/myorders` routes **before** `/:id` in the router files, or Express matches them as an `:id` param.
- Mongoose 8: delete a loaded document with `doc.deleteOne()`, not `doc.remove()` (removed in v7). Schemas use `timestamps: true`.
- `POST /api/products` creates a placeholder (`Sample name`, price `0`); real fields are set by a later `PUT`.
- Uploads: `upload.single('image')` in `backend/routes/uploadRoutes.js`, jpg/jpeg/png only (extension + MIME checked), written to `uploads/`, served at `/uploads`. This route has no auth middleware even though only admin screens call it.



### Frontend conventions

- React 19 function components, default export. CRA local imports **omit** the `.js` extension (opposite of the backend).
- React Router v5 (`<Route path='…' component={Screen} />` in `App.js`); screens receive `match`/`history`/`location` props. Stay on the v5 API (no `Routes`/`element`/`useParams`) even though React itself is on 19.
- `frontend/src/index.js` uses `createRoot` + `<Provider store={store}>` — `ReactDOM.render` doesn't exist in React 19.
- No `defaultProps` on function components (React 19 ignores it) — use destructured default parameters instead.
- `react-bootstrap` must stay >=1.6 on the 1.x line: below 1.6 pulls in `react-overlays` 4, which breaks dropdown/overlay click-outside handling on React 17+.
- Peer-range mismatches on `react-redux`/`react-side-effect` (still declaring React 16 peers) are resolved via `overrides` in `frontend/package.json` — extend that block rather than reaching for `--legacy-peer-deps`.
- Checkout payment uses `@paypal/react-paypal-js` (`PayPalScriptProvider`/`PayPalButtons` in `OrderScreen.js`), client id from `/api/config/paypal`. Do not reintroduce `react-paypal-button-v2` — it hands `react-dom` to PayPal's zoid driver, which calls the removed `findDOMNode` and blanks the page on React 19. The Stripe radio in `PaymentScreen.js` is commented out and not wired up.
- Axios calls use relative `/api/...` paths only (dev proxy is `http://127.0.0.1:5000`, hardcoded in `frontend/package.json`) — never hardcode `localhost:5000`.
- Admin screens live under `/admin/...` and gate on `userInfo.isAdmin` from `state.userLogin`.



### Redux (classic, not RTK)

`frontend/src/store.js` uses `createStore` + `combineReducers` + `redux-thunk`. Do not introduce slices, `createAsyncThunk`, or RTK Query.

- A new feature is three files: `constants/` (`FEATURE_FOO_REQUEST|SUCCESS|FAIL`), `reducers/` (switch statement), `actions/` (thunk) — register the reducer in `combineReducers`.
- Thunk pattern: `dispatch(REQUEST)` → `axios` call → `dispatch(SUCCESS, payload)` on success, or `dispatch(FAIL, error.response?.data?.message || error.message)` on failure. Always dispatch both the start and the success/error action — loading state in the reducer depends on it. See `frontend/src/actions/productActions.js` for the pattern.
- Protected calls read the token from `getState().userLogin.userInfo.token` and send `Authorization: Bearer ${token}`. On a `'Not authorized, token failed'` response, dispatch `logout()`.
- Reducers return `{ loading, error, ...data }`; dispatch a `_RESET` action after create/update flows complete.
- `localStorage` keys: `cartItems`, `userInfo`, `shippingAddress`, `paymentMethod`, hydrated into `initialState` in `store.js`. Cart line items key off `product` (the product `_id`), not `_id`.



### Adding a new MongoDB model

Update the matching array in `backend/data/users.js` or `backend/data/products.js` and run `npm run data:destroy && npm run data:import` — otherwise local dev/seeded data won't reflect the new model and things silently break.

@DESIGN.md
For any work on the interface, design, or markup against a mockup, first read ./DESIGN.md and follow it. Do not introduce new tokens, colors, fonts, or spacing values: if the file lacks the value you need, say so and propose adding it to DESIGN.md instead of substituting your own.