# RULES.md

Rules for an AI coding agent working in this repository.

## Overview

ProShop is an e-commerce store: a Node.js/Express REST API backed by MongoDB (via Mongoose), with a Create React App frontend using classic Redux (`createStore` + `redux-thunk`) — deliberately, since this repo is the original Traversy course stack rather than the separate Redux Toolkit rewrite (`proshop-v2`). It implements a product catalog, cart, PayPal checkout, user auth, and an admin area for products/users/orders. `backend/__tests__/` holds characterization tests for security fixes, run with `node --test backend/__tests__` (Node's built-in runner, no Jest/Mocha); the frontend has no test files.

## Tech Stack

Backend: Node.js (ESM, `"type": "module"`), Express, Mongoose, JWT auth (`jsonwebtoken`), `multer` for uploads.
Frontend: React (Create React App), classic Redux (`createStore` + `redux-thunk`, not Redux Toolkit), React Router, `react-bootstrap`, `@paypal/react-paypal-js`.

Version pins that carry real constraints:
- `react-scripts` `3.4.3`, pinned exactly (no caret) — webpack 4; needs `NODE_OPTIONS=--openssl-legacy-provider` on Node 17+
- `react`/`react-dom` `^19.2.8` — no `defaultProps` on function components, no `ReactDOM.render`
- `react-router-dom` `^5.3.4` — v5 API (`<Route component=... />`), not v6
- `mongoose` `^8.24.3` — no `doc.remove()`, no legacy `connect()` options (`useNewUrlParser` etc.)

Full dependency list: `package.json` (backend), `frontend/package.json`.

## Architecture

`routes/` -> `controllers/` -> `models/` on the backend (`backend/`); `screens/` dispatch `actions/` -> axios -> `reducers/` -> `store` on the frontend (`frontend/src/`). In production, `backend/server.js` also serves the built `frontend/build` and falls back to `index.html` for non-API routes.

Full C4 container diagram: `docs/architecture.md`. Data-model/auth/error-handling decisions: `docs/adr/`.

## Commands

Run root scripts from the repository root (`dotenv.config()` reads `.env` relative to cwd).

```bash
npm install                    # backend deps (root)
cd frontend && npm install     # frontend deps (separate tree)

npm run dev                    # API (nodemon, :5000) + frontend (CRA, :3000) concurrently
npm run server                 # API only, with nodemon
npm start                      # API only, no watcher
npm run client                 # frontend only (needs API running separately)

npm run data:import            # wipe + seed users/products/orders
npm run data:destroy           # wipe users/products/orders

cd frontend && npm run build   # production build -> frontend/build
```

`npm test` inside `frontend/` starts the CRA test runner (`react-scripts test`) but there are no test files for it to find. Backend tests run separately: `node --test backend/__tests__`.

On Node 17+, set `NODE_OPTIONS=--openssl-legacy-provider` before running `dev`/`client`, or the pinned `react-scripts@3.4.3` (webpack 4) fails to compile.

## Conventions

- Backend layering, ESM import rules, async-handler error pattern, route ordering, and Mongoose 8 usage: `.cursor/rules/backend.mdc`.
- React 19 / Router v5 component and PayPal conventions: `.cursor/rules/frontend.mdc`.
- Classic-Redux (not RTK) file triplet and thunk pattern: `.cursor/rules/redux.mdc`.
- Project-wide rules (env vars, seeding after a schema change): `.cursor/rules/project.mdc`.

## What NOT to do

- Do not run `npm audit fix --force` — it upgrades `react-scripts` past the pinned `3.4.3` and swaps out the webpack 4 build toolchain the frontend is built around.
- `/api/upload` requires `protect, admin` — don't remove that middleware as a side effect of an unrelated change.
- Redux Toolkit, `ReactDOM.render`, `defaultProps`, `react-paypal-button-v2`, `doc.remove()`, legacy Mongoose `connect()` options, and the React Router v6 API are all named traps — see the `.cursor/rules/*.mdc` files referenced above before working in that area.
