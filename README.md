# ProShop

An e-commerce store built with MongoDB, Express, React, and Node.js, from the Brad Traversy MERN course. The frontend uses classic Redux (`createStore` + `redux-thunk`), not Redux Toolkit.

The backend is an Express REST API under `/api`, using Mongoose for data access and JWT for authentication. The frontend is a Create React App single-page app that talks to the API through relative `/api/...` paths, proxied in development.

A later rewrite of the same course app on Redux Toolkit lives at [bradtraversy/proshop-v2](https://github.com/bradtraversy/proshop-v2). This repository is the original stack.

![screenshot](uploads/Screen%20Shot%202020-09-29%20at%205.50.52%20PM.png)

## Quickstart

For someone who already has Node and MongoDB. Details for each step are below.

```bash
npm install
cd frontend && npm install && cd ..
# create .env in the repo root (see "Environment variables")
npm run data:import
npm run dev
```

On Node 17 or newer, set `NODE_OPTIONS=--openssl-legacy-provider` in your shell before `npm run dev`, or the frontend will not compile. See [Troubleshooting](#troubleshooting).

Then open <http://localhost:3000> and log in as `admin@example.com` / `123456`.

With Docker instead of a local Node and MongoDB install, `docker compose up --build` starts the same three pieces. See [Run with Docker Compose](#run-with-docker-compose).

## What the app does

Verified against `frontend/src/App.js`, the route files in `backend/routes/`, and `backend/seeder.js`:

- Product catalog with keyword search and pagination, 10 products per page (`pageSize` in `backend/controllers/productController.js`)
- Carousel of the 3 highest-rated products (`GET /api/products/top`)
- Product detail pages, with one review per user per product
- Cart, persisted to `localStorage`
- Register, log in, edit profile, and view your own orders
- Checkout: shipping address, payment method, place order. Shipping is free when items total over $100, otherwise $100; tax is 15% (`frontend/src/screens/PlaceOrderScreen.js`)
- PayPal payment on the order page via `react-paypal-button-v2`. The Stripe radio button in `PaymentScreen.js` is commented out and is not wired up
- Admin: list/edit/delete users, list/create/edit/delete products, image upload, list all orders, mark an order delivered
- Seed script that loads 3 users and 6 products

Creating a product from the admin screen first inserts a placeholder (`Sample name`, price `0`), which you then edit — see `createProduct` in `backend/controllers/productController.js`.

There are no test files in this repository. `npm test` in `frontend/` only starts the Create React App test runner with nothing to run.

## Tech stack

Versions as declared in the two `package.json` files. A caret (`^`) means npm may resolve a newer compatible minor or patch release.

### Backend — root `package.json`

Node.js ESM (`"type": "module"`), so relative imports in `backend/` must include the `.js` extension.

| Package | Version |
| --- | --- |
| express | `^4.17.1` |
| mongoose | `^8.24.3` |
| jsonwebtoken | `^8.5.1` |
| bcryptjs | `^2.4.3` |
| express-async-handler | `^1.1.4` |
| multer | `^1.4.2` |
| morgan | `^1.10.0` |
| dotenv | `^8.2.0` |
| colors | `^1.4.0` |
| concurrently (dev) | `^5.3.0` |
| nodemon (dev) | `^2.0.4` |

### Frontend — `frontend/package.json`

| Package | Version |
| --- | --- |
| react / react-dom | `^16.13.1` |
| react-scripts | `3.4.3` (pinned, no caret) |
| react-router-dom | `^5.2.0` |
| react-router-bootstrap | `^0.25.0` |
| react-bootstrap | `^1.3.0` |
| redux | `^4.0.5` |
| react-redux | `^7.2.1` |
| redux-thunk | `^2.3.0` |
| redux-devtools-extension | `^2.13.8` |
| axios | `^0.20.0` |
| react-helmet | `^6.1.0` |
| react-paypal-button-v2 | `^2.6.2` |
| @testing-library/jest-dom | `^4.2.4` |
| @testing-library/react | `^9.5.0` |
| @testing-library/user-event | `^7.2.1` |

`react-scripts@3.4.3` is pinned and builds with webpack 4. That pin is the source of the most common setup failure on current Node versions.

Bootstrap is vendored as a plain stylesheet at `frontend/src/bootstrap.min.css`, not installed from npm. Font Awesome 5.14.0 is loaded from cdnjs in `frontend/public/index.html`, so icons need network access.

Both lockfiles are `lockfileVersion: 1`, written by npm 6. Newer npm reads them and prints a one-time `old lockfile` warning.

## Folder structure

```
.
├── backend/
│   ├── config/db.js              # mongoose.connect(process.env.MONGO_URI)
│   ├── controllers/              # productController, userController, orderController
│   ├── data/                     # seed arrays: users.js, products.js
│   ├── middleware/               # authMiddleware (protect, admin), errorMiddleware
│   ├── models/                   # userModel, productModel, orderModel
│   ├── routes/                   # productRoutes, userRoutes, orderRoutes, uploadRoutes
│   ├── utils/generateToken.js    # jwt.sign({ id }, JWT_SECRET, 30d)
│   ├── seeder.js                 # import / destroy sample data
│   └── server.js                 # entry point: dotenv, connectDB, routes, listen
├── frontend/
│   ├── public/
│   │   ├── index.html            # Font Awesome CDN link, #root
│   │   └── images/               # product images referenced by the seed data
│   ├── src/
│   │   ├── actions/              # Redux thunks
│   │   ├── components/           # Header, Footer, Loader, Message, Paginate, ...
│   │   ├── constants/            # action type strings
│   │   ├── reducers/             # one file per domain
│   │   ├── screens/              # one component per route
│   │   ├── App.js                # React Router v5 route list
│   │   ├── index.js              # ReactDOM.render + Redux Provider
│   │   ├── store.js              # createStore + combineReducers + thunk
│   │   └── bootstrap.min.css
│   └── package.json              # CRA scripts, "proxy": "http://127.0.0.1:5000"
├── uploads/                      # multer writes here; served at /uploads
├── package.json                  # API, seed, and dev scripts
├── Procfile                      # web: node backend/server.js
└── .env                          # you create this; gitignored
```

`dotenv.config()` is called without a path, so it reads `.env` from the current working directory. Run all root npm scripts from the repository root.

The repository also contains notes and tooling unrelated to the application: `m2-report.md`, `m2-findings.md`, `sanitize-log.py`, and the `.cursor/` rules. Superseded course-module notes (including the old `claude-md-best-practices.md`) live under `docs-archived-2026-09-10/`.

## Prerequisites

- **Node.js and npm.** The project declares no `engines` field. This setup was verified on Node 20.10.0 with npm 10.2.4 on Windows; on Node 17+ the frontend needs the OpenSSL flag described below.
- **MongoDB.** Any server that `mongoose@^8.24.3` can reach (the bundled driver needs MongoDB 4.0 or newer). The connection string is not hardcoded; you supply it as `MONGO_URI`. Verified against MongoDB 4.4. If you have Docker, `docker run -d -p 27017:27017 --name mongo mongo:4.4` is enough.
- **A PayPal REST Client ID** — only needed to complete a payment on the order page. Every other screen works without it.

## Environment variables

Create a file named `.env` in the repository root, next to the root `package.json`. It is already listed in `.gitignore`.

Both `backend/server.js` and `backend/seeder.js` call `dotenv.config()`. The frontend never reads this file, so `PORT` here sets the API port only; Create React App still uses 3000.

| Variable | Read by | Purpose |
| --- | --- | --- |
| `NODE_ENV` | `backend/server.js`, `backend/middleware/errorMiddleware.js` | `development` enables morgan logging and the `GET /` health text. `production` serves `frontend/build` and strips error stacks from responses. |
| `PORT` | `backend/server.js` | API port. Falls back to `5000`. |
| `MONGO_URI` | `backend/config/db.js` | Passed to `mongoose.connect`. |
| `JWT_SECRET` | `backend/utils/generateToken.js`, `backend/middleware/authMiddleware.js` | Signs and verifies tokens. Payload field is `id`, expiry is 30 days. |
| `PAYPAL_CLIENT_ID` | `backend/server.js` | Returned by `GET /api/config/paypal` and used to load the PayPal SDK on the order page. |

A working local file:

```
NODE_ENV = development
PORT = 5000
MONGO_URI = mongodb://127.0.0.1:27017/proshop
JWT_SECRET = abc123
PAYPAL_CLIENT_ID = your_paypal_client_id
```

The database name is the path segment of the URI (`proshop` above); MongoDB creates it on first write. Note that `dotenv` does not overwrite variables already present in your shell environment, so an exported `MONGO_URI` or `PORT` takes precedence over this file.

## Install and run

Run these from the repository root unless a `cd` is shown.

### 1. Install dependencies

There are two separate package trees. The root install does not touch `frontend/node_modules`.

```bash
npm install
cd frontend
npm install
cd ..
```

Both installs print deprecation warnings and a long `npm audit` vulnerability count. That is expected for this dependency set. Do not run `npm audit fix --force`: it upgrades `react-scripts` past the pinned `3.4.3` and replaces the build toolchain this code targets.

### 2. Seed the database

Nothing is inserted on startup. The catalog and the login accounts come from `backend/seeder.js`, which deletes all orders, products, and users first, then inserts the arrays from `backend/data/`.

```bash
npm run data:import
```

Expected output:

```
MongoDB Connected: 127.0.0.1
Data Imported!
```

To wipe those three collections without inserting anything, run `npm run data:destroy`, which prints `Data Destroyed!`.

Seeded accounts, all with the password `123456` (hashed in `backend/data/users.js`):

| Email | Password | Admin |
| --- | --- | --- |
| `admin@example.com` | `123456` | yes |
| `john@example.com` | `123456` | no |
| `jane@example.com` | `123456` | no |

All 6 sample products are assigned to the first seeded user, Admin User.

### 3. Start both servers

```bash
npm run dev
```

`concurrently` runs two processes:

- `npm run server` → `nodemon backend/server` — API on <http://localhost:5000>
- `npm run client` → `npm start --prefix frontend` — UI on <http://localhost:3000>

A healthy start logs `Server running in development mode on port 5000`, then `MongoDB Connected: <host>`, then `Compiled successfully` (or `Compiled with warnings`) from the frontend. Two `react-hooks/exhaustive-deps` warnings in `ProductScreen.js` and `OrderScreen.js` are pre-existing and harmless.

Open <http://localhost:3000>. The API root <http://localhost:5000> answers `API is running....` in development, and <http://localhost:5000/api/products> returns the catalog JSON.

### All root scripts

| Script | Runs | Use for |
| --- | --- | --- |
| `npm run dev` | `concurrently "npm run server" "npm run client"` | Normal development |
| `npm run server` | `nodemon backend/server` | API only, restarts on change |
| `npm start` | `node backend/server` | API only, no watcher |
| `npm run client` | `npm start --prefix frontend` | UI only; still needs the API on 5000 |
| `npm run data:import` | `node backend/seeder` | Load sample users and products |
| `npm run data:destroy` | `node backend/seeder -d` | Delete users, products, and orders |

### Production build

```bash
cd frontend
npm run build
```

The output goes to `frontend/build` (gitignored). With `NODE_ENV=production`, `backend/server.js` serves that folder and returns `index.html` for any non-API route, so the app runs from the single Express process on `PORT`.

For Heroku, `heroku-postbuild` installs and builds the frontend with `NPM_CONFIG_PRODUCTION=false`, and `Procfile` starts `node backend/server.js`.

## Run with Docker Compose

`docker-compose.yml` brings up the whole stack — MongoDB, the API, and the CRA dev server — with no local Node or MongoDB install:

```bash
docker compose up --build   # drop --build after the first run
docker compose exec api npm run data:import
```

The UI is on <http://localhost:3000> and the API on <http://localhost:5000>, the same ports as `npm run dev`. Stop both local servers first, or the port bind fails. `docker compose down` stops the stack; add `-v` to also drop the database.

| Service | Image | Notes |
| --- | --- | --- |
| `mongo` | `mongo:4.4` | Data persists in the `mongo-data` volume. No host port; uncomment `ports` in the compose file to attach Compass. |
| `api` | built from `Dockerfile` | `nodemon backend/server`, with `backend/` and `uploads/` bind-mounted for reload. |
| `client` | built from `frontend/Dockerfile` | `react-scripts start`, with `frontend/src` and `frontend/public` bind-mounted. |

Both images pin Node 16, since webpack 4 in `react-scripts@3.4.3` cannot run on OpenSSL 3 — the containers therefore never need `NODE_OPTIONS=--openssl-legacy-provider`.

`MONGO_URI` is set to `mongodb://mongo:27017/proshop` by the compose file and wins over the root `.env`, because `dotenv` does not overwrite variables already in the environment. `JWT_SECRET` and `PAYPAL_CLIENT_ID` are read from your `.env` (or the shell) and fall back to `abc123` and `sb`.

The client does not get its own network namespace: it runs inside the api container's (`network_mode: service:api`) so that the hardcoded `"proxy": "http://127.0.0.1:5000"` in `frontend/package.json` still resolves. That is why both `3000` and `5000` are published on the `api` service and the client has no `ports` of its own.

Changing a dependency means rebuilding — `node_modules` lives in the image, not in a mount, so `npm install` on the host is not required.

## API reference

All paths are relative to the API root. `Private` requires an `Authorization: Bearer <token>` header; `Admin` additionally requires `isAdmin` on the user.

| Method | Path | Access |
| --- | --- | --- |
| GET | `/api/products?keyword=&pageNumber=` | Public |
| GET | `/api/products/top` | Public |
| GET | `/api/products/:id` | Public |
| POST | `/api/products` | Admin |
| PUT / DELETE | `/api/products/:id` | Admin |
| POST | `/api/products/:id/reviews` | Private |
| POST | `/api/users` (register) | Public |
| POST | `/api/users/login` | Public |
| GET / PUT | `/api/users/profile` | Private |
| GET | `/api/users` | Admin |
| GET / PUT / DELETE | `/api/users/:id` | Admin |
| POST | `/api/orders` | Private |
| GET | `/api/orders/myorders` | Private |
| GET | `/api/orders/:id` | Private |
| PUT | `/api/orders/:id/pay` | Private |
| GET | `/api/orders` | Admin |
| PUT | `/api/orders/:id/deliver` | Admin |
| POST | `/api/upload` | Public |
| GET | `/api/config/paypal` | Public |

`/api/upload` has no authentication middleware, even though only admin screens call it.

## Troubleshooting

Each item below is a failure this codebase actually produces.

### The API prints "Server running" and then exits

```
Server running in development mode on port 5000
Error: Invalid connection string
```

The log order is misleading. `app.listen` runs synchronously while `connectDB()` is still pending, so the "Server running" line appears before MongoDB is reached. When the connection fails, `backend/config/db.js` logs `Error: <message>` and calls `process.exit(1)`, taking the whole process down.

`Invalid connection string` specifically means `MONGO_URI` is missing or is not a `mongodb://` URI — for example, still set to a placeholder. Other messages here mean the URI parsed but the server was unreachable or rejected the credentials.

Fix: put a real URI in the root `.env`, confirm MongoDB is accepting connections, and run the command from the repository root so `dotenv` finds the file.

### `error:0308010C:digital envelope routines::unsupported`

The most likely thing to stop you. Raised by webpack 4 inside the pinned `react-scripts@3.4.3` on Node 17 and later, which ship OpenSSL 3 and no longer allow the MD4 hash webpack asks for. It affects both `npm run build` and the dev server, and the stack trace points at `webpack/lib/util/createHash.js`.

Fix: set the flag in the shell that will launch `react-scripts`, then start as usual.

```powershell
# Windows PowerShell
$env:NODE_OPTIONS="--openssl-legacy-provider"
```

```cmd
:: Windows Command Prompt
set NODE_OPTIONS=--openssl-legacy-provider
```

```bash
# macOS / Linux
export NODE_OPTIONS=--openssl-legacy-provider
```

The variable must be set in the shell you run `npm run dev` or `npm run client` from, so the child process inherits it. It is a valid Node option for the API process too, so exporting it once for `npm run dev` is safe. On Node 16 and older the flag is unnecessary, since those releases use OpenSSL 1.1.1.

### `Proxy error: Could not proxy request /api/... to http://127.0.0.1:5000` or `ECONNREFUSED`

`frontend/package.json` sets `"proxy": "http://127.0.0.1:5000"`, and the app calls relative `/api/...` paths. If the API is not listening on 5000, Create React App cannot forward the request.

Fix: start the API with `npm run server` or `npm run dev`. If you change `PORT`, change the proxy value to match. Keep API calls in the client relative; do not hardcode `http://localhost:5000`.

### The home page loads but shows no products, or a seeded login returns "Invalid email or password"

The database is empty. `GET /api/products` and `POST /api/users/login` read collections that are only populated by the seeder.

Fix: run `npm run data:import`. If the page shows a red error banner instead of an empty grid, the request never reached the API — see the proxy item above.

### `npm start --prefix frontend` exits immediately with code 0

Create React App closes the dev server when stdin ends, which happens when you launch it from a non-interactive shell or a script. It prints `Starting the development server...` and exits without an error.

Fix: run it from an interactive terminal, or set `CI=true`, which disables that stdin handler.

### The PayPal button never stops loading

`OrderScreen.js` fetches `GET /api/config/paypal` and injects `https://www.paypal.com/sdk/js?client-id=<id>`. If `PAYPAL_CLIENT_ID` is empty or invalid, the script's `onload` never fires, `sdkReady` stays `false`, and the spinner stays on screen.

Fix: set a real Client ID in the root `.env` and restart the API, since `dotenv` only reads the file at startup.

### `ERR_MODULE_NOT_FOUND` for a backend file

The root package is ESM (`"type": "module"`), so relative imports need the file extension: `from './config/db.js'`, not `from './config/db'`. Bare package names stay as they are. Frontend imports go through webpack and do not need the extension.

### Admin image upload fails with "Images only!"

`backend/routes/uploadRoutes.js` accepts only `jpg`, `jpeg`, and `png`, checking both the extension and the MIME type, and expects the field name `image`. Files land in `uploads/` relative to the working directory and are served from `/uploads`.

### `Cannot find module 'react'` or `Cannot find module 'express'`

Only one of the two dependency trees is installed. Run `npm install` at the root and again inside `frontend/`.

### Warnings that are safe to ignore

- `npm WARN old lockfile` on the root install — both lockfiles are version 1, and npm 7+ upgrades the metadata once.
- `npm WARN cleanup Failed to remove some directories ... EPERM` on Windows during the frontend install — a file lock, usually antivirus or an open editor. The install still completes.
- `Browserslist: caniuse-lite is outdated` — the pinned toolchain's browser data is old and does not affect the build.
- Two `react-hooks/exhaustive-deps` warnings from `ProductScreen.js` and `OrderScreen.js`.

## License

MIT. Copyright (c) 2020 Traversy Media, <https://traversymedia.com>.
