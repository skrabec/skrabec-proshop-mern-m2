# Security Mate — Review Summary

**Reviewer:** security-mate (Sonnet 5)
**Scope:** full codebase, `backend/` and `frontend/src/` (excluding `node_modules`, `frontend/build`, `uploads/` contents), per the module 5 homework assignment
**Method:** full read of every file under `backend/` (routes, controllers, models, middleware, utils, `server.js`, `config/db.js`); full read of `frontend/src/store.js` and `frontend/src/actions/userActions.js`; repo-wide grep across `frontend/src/**` for `dangerouslySetInnerHTML`, `eval(`, `Function(`, `innerHTML` (no matches); `.gitignore` and git history checked for committed `.env` files (none found — only `.env.example` is tracked); `npm audit` run read-only against both `package.json` lockfiles; `docs/adr/0002-stateless-jwt-bearer-auth-in-localstorage.md` read as project context (it independently documents several of the findings below as accepted consequences of the auth design, which corroborates rather than excuses them)

## Findings

- **HIGH:** 4 issues
- **MEDIUM:** 6 issues
- **LOW:** 2 issues

---

## HIGH

### 1. Any authenticated user can read any other user's order (IDOR)

**File:** `backend/controllers/orderController.js:62-74` (routed at `backend/routes/orderRoutes.js:15`)
**OWASP:** A01 — Broken Access Control

```js
const getOrderById = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id).populate(
    'user',
    'name email'
  )
```

The route only applies `protect` (any logged-in user), not `admin`, and the handler never compares `order.user` to `req.user._id`. Any authenticated customer who knows or guesses an order's ObjectId can read another customer's shipping address, order contents, and payment status.

**Fix approach:** after loading the order, reject with 401/404 unless `order.user.toString() === req.user._id.toString()` or `req.user.isAdmin`. Apply the same check pattern used implicitly by `getMyOrders`.

**Effort:** under an hour.

---

### 2. Any authenticated user can mark any order as paid with self-supplied payment data

**File:** `backend/controllers/orderController.js:79-99` (routed at `backend/routes/orderRoutes.js:16`)
**OWASP:** A01 — Broken Access Control (compounded by an A08 Integrity Failure)

```js
const updateOrderToPaid = asyncHandler(async (req, res) => {
  const order = await Order.findById(req.params.id)

  if (order) {
    order.isPaid = true
    order.paidAt = Date.now()
    order.paymentResult = {
      id: req.body.id,
      status: req.body.status,
```

Same missing-ownership-check pattern as #1, but here the consequence is worse: the endpoint trusts `req.body` entirely for `paymentResult` and never verifies the PayPal capture server-side (e.g. via PayPal's Orders API). Any logged-in user can `PUT /api/orders/<any-id>/pay` with a fabricated body to (a) get their own unpaid order marked paid for free, or (b) tamper with another customer's order status.

**Fix approach:** add the same ownership check as #1 as an immediate mitigation, and — as the real fix — verify the payment server-side against PayPal's API (fetch the order/capture by `req.body.id` using PayPal's REST API and confirm status + amount match the stored order) before trusting any of `req.body` into `paymentResult`.

**Effort:** under an hour for the ownership check; half a day for the full fix including PayPal-side verification.

---

### 3. File upload endpoint has no authentication and no size limit

**File:** `backend/routes/uploadRoutes.js:30-39`
**OWASP:** A01 — Broken Access Control

```js
const upload = multer({
  storage,
  fileFilter: function (req, file, cb) {
    checkFileType(file, cb)
  },
})

router.post('/', upload.single('image'), (req, res) => {
```

Unlike every other admin-facing write route, this one has no `protect`/`admin` middleware — `CLAUDE.md` even notes this is intentional-by-omission ("only admin screens call it"), but the server does not enforce that. Combined with no `limits: { fileSize }` on the `multer` config, any anonymous client can repeatedly POST files to `uploads/` — unbounded disk usage / DoS, and public write access to server storage.

**Fix approach:** add `protect, admin` to the route, and set an explicit `limits: { fileSize: <N> }` on the multer instance.

**Effort:** under an hour.

---

### 4. `GET /api/users` returns password hashes to admins

**File:** `backend/controllers/userController.js:110-113`
**OWASP:** A04 — Cryptographic Failures (unnecessary exposure of hashed credentials)

```js
const getUsers = asyncHandler(async (req, res) => {
  const users = await User.find({})
  res.json(users)
})
```

Every other user-returning handler in this file (`getUserById` at line 134, `authUser`, `registerUser`) explicitly excludes `password`. This one does not, so the admin user-list endpoint ships every user's bcrypt hash to the browser. It is admin-gated today, but it means one compromised admin token (see finding #6/ADR-0002 on `localStorage` + no CSP) yields every password hash in the system for offline cracking, not just profile data.

**Fix approach:** add `.select('-password')` to the `User.find({})` call, matching the pattern already used elsewhere in the same file.

**Effort:** under an hour.

---

## MEDIUM

### 5. No rate limiting on login or registration

**File:** `backend/routes/userRoutes.js:15-16`; confirmed absent project-wide in `backend/server.js`
**OWASP:** A06 — Insecure Design

```js
router.route('/').post(registerUser).get(protect, admin, getUsers)
router.post('/login', authUser)
```

`server.js` wires up no `express-rate-limit` (or equivalent) anywhere, and `authUser` has no attempt counter or lockout. bcrypt's cost factor slows single-guess brute force somewhat, but there is nothing stopping distributed credential-stuffing or password-spraying against `/api/users/login`.

**Fix approach:** add `express-rate-limit` (or similar) scoped to `/api/users/login` and `/api/users` (register), e.g. a per-IP window with a low attempt cap; consider a short account-level backoff after repeated failures.

**Effort:** half a day (middleware + tuning + verifying it doesn't break legitimate flows/tests).

---

### 6. No security headers anywhere in the Express app

**File:** `backend/server.js:18-24`
**OWASP:** A02 — Security Misconfiguration

```js
const app = express()

if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'))
}

app.use(express.json())
```

There is no `helmet` (or manual equivalent), so the app ships no `X-Content-Type-Options`, no `X-Frame-Options`, and critically no Content-Security-Policy. `docs/adr/0002-stateless-jwt-bearer-auth-in-localstorage.md` already flags this in the context of the JWT-in-`localStorage` decision: the app loads the PayPal SDK from a third-party origin at runtime with no CSP to constrain what that or any other injected script can do, and the JWT sitting in `localStorage` is fully readable by any script that runs on the page.

**Fix approach:** add `helmet` with its defaults, then layer a CSP that allow-lists `paypal.com`/its script origins explicitly rather than using a wildcard.

**Effort:** under an hour for headers; a bit more iteration to get the CSP allow-list right without breaking the PayPal flow, still under a day total.

---

### 7. Production dependency chain (Express 4.17.1) pulls known-vulnerable `qs` and `path-to-regexp`

**File:** `package.json:16` (`"express": "^4.17.1"`); confirmed installed versions `qs@6.7.0`, `path-to-regexp@0.1.7` via `node -p "require('qs/package.json').version"` etc.
**OWASP:** A03 — Software Supply Chain Failures

`npm audit` (root, `--omit=dev`) reports, among others:
- `qs <=6.15.3` — prototype pollution / DoS (GHSA-hrpp-h998-j3pp and related)
- `path-to-regexp <=0.1.12` — ReDoS via backtracking routes (GHSA-9wv6-86v2-598j, GHSA-rhx6-c78j-4q9w)

Both packages sit directly in Express's request-routing/query-parsing path, so they are reachable on every incoming HTTP request, not just at build time.

**Fix approach:** upgrade Express to a version that pulls patched `qs`/`path-to-regexp` (Express 4.21+ or 5.x), or pin overrides for the two transitive packages in `package.json` if a full Express bump is out of scope for this pass; re-test routing (`path-to-regexp` major versions have changed route-matching syntax).

**Effort:** half a day (dependency bump plus regression pass over the route table).

---

### 8. No server-side password strength requirement on registration

**File:** `backend/controllers/userController.js:30-44`; `backend/models/userModel.js:15-18`
**OWASP:** A07 — Authentication Failures

```js
password: {
  type: String,
  required: true,
},
```

`registerUser` passes `req.body.password` straight into `User.create` with no length or complexity check, and the schema only enforces `required: true`. A one-character password is accepted server-side (any client-side check in `RegisterScreen.js` is advisory only, per the project's own convention that authorization/validation must live on the server).

**Fix approach:** add a minimum length (and ideally a basic strength check) either as a Mongoose validator on the schema or as an explicit check in `registerUser` before calling `User.create`.

**Effort:** under an hour.

---

### 9. Password re-hash runs even when the password wasn't changed (missing `return`)

**File:** `backend/models/userModel.js:34-41`
**OWASP:** A10 — Mishandling of Exceptional Conditions

```js
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) {
    next()
  }

  const salt = await bcrypt.genSalt(10)
  this.password = await bcrypt.hash(this.password, salt)
})
```

There is no `return` before the bare `next()`. Every `user.save()` — including `updateUserProfile` and `updateUser`, which only touch `name`/`email`/`isAdmin` — calls `next()` to let the save proceed and then keeps executing, re-hashing whatever is currently in `this.password` (already a bcrypt hash) and reassigning it on the in-memory document concurrently with the write that `next()` just triggered. This is documented as an accepted-but-unsafe pattern in `docs/adr/0002-stateless-jwt-bearer-auth-in-localstorage.md`. Today it mostly wastes a bcrypt round (cost 10) on every non-password save; the risk is that it is one refactor away (e.g. switching to awaiting the hook's promise instead of the `next` callback) from actually persisting a hash-of-a-hash and locking users out.

**Fix approach:** add `return` before `next()` in the unmodified-password branch (or restructure as `if (this.isModified('password')) { hash here }` with no early `next()` call at all).

**Effort:** under an hour.

---

### 10. Unsanitized user input passed directly into MongoDB `$regex` (NoSQL/ReDoS injection)

**File:** `backend/controllers/productController.js:11-18`
**OWASP:** A05 — Injection

```js
const keyword = req.query.keyword
  ? {
      name: {
        $regex: req.query.keyword,
        $options: 'i',
      },
    }
  : {}
```

`req.query.keyword` is a public, unauthenticated input (`GET /api/products`) fed straight into `$regex` with no escaping of regex metacharacters and no length cap. A crafted pathological pattern can cause catastrophic backtracking against every product name in the collection on an endpoint that requires no auth and no rate limit (see finding #5), making this a low-cost remote DoS vector against MongoDB/Node's regex engine, in addition to being a textbook "raw user input into a query operator" anti-pattern.

**Fix approach:** escape regex metacharacters (e.g. via a small helper equivalent to `lodash.escapeRegExp`) before building the `$regex`, and cap the input length; keep it a MEDIUM until a resource-exhaustion PoC is confirmed against the specific regex engine in use.

**Effort:** half a day (escaping helper + length cap + verifying the search feature still matches partial names correctly).

---

## LOW

### 11. Outdated `axios` shipped to the production frontend bundle

**File:** `frontend/package.json` (`"axios": "^0.20.0"`); confirmed resolved version `0.20.0` via `node -p "require('axios/package.json').version"`
**OWASP:** A03 — Software Supply Chain Failures

Axios 0.20.x predates the fix for the ReDoS in its `trim` handling (CVE-2021-3749, fixed in 0.21.2) and predates later SSRF/redirect-handling hardening. Unlike the bulk of the `frontend` `npm audit` output — which is dominated by `react-scripts@3.4.3`'s dev-only tooling (`webpack-dev-server`, `ws`, `sockjs`, `url-parse`, etc., none of which ship in `frontend/build`) — `axios` is a direct runtime dependency that does ship in the production bundle and is used for every API call in `frontend/src/actions/*`.

**Fix approach:** bump `axios` to `^0.21.2` or later within the 0.x line to avoid a breaking-change jump, and smoke-test the existing action thunks.

**Effort:** under an hour.

---

### 12. No numeric bounds validation on product fields or review ratings

**File:** `backend/controllers/productController.js:80-108` (`updateProduct`), `113-149` (`createProductReview`)
**OWASP:** A06 — Insecure Design

```js
const review = {
  name: req.user.name,
  rating: Number(rating),
  comment,
  user: req.user._id,
}
```

`updateProduct` writes `price`/`countInStock` from `req.body` with no non-negative check, and `createProductReview` casts `rating` with `Number()` but never clamps it to the expected 1-5 range (nor does the Mongoose schema in `backend/models/productModel.js` declare `min`/`max`). An admin (for price/stock) or any authenticated reviewer (for rating) can persist negative prices or out-of-range ratings, which then feed the average-rating calculation on lines 139-141.

**Fix approach:** add `min`/`max` validators on the relevant schema paths (`productModel.js` price, countInStock, review rating), and/or an explicit range check in the two controllers before `save()`.

**Effort:** under an hour.

---

## What I did not look at

- **Frontend screens beyond a grep pass.** I fully read `frontend/src/store.js` and `frontend/src/actions/userActions.js`, and ran a repo-wide grep for classic XSS/injection sinks (`dangerouslySetInnerHTML`, `eval(`, `Function(`, `innerHTML`) across all of `frontend/src` with no matches — but I did not line-by-line review every screen (`ProductEditScreen.js`, `UserEditScreen.js`, `DashboardScreen.js`, `OrderScreen.js`, `orderActions.js`, `productActions.js`, `cartActions.js`, reducers) for logic-level issues (e.g. exactly how the PayPal client-side flow assembles the `paymentResult` body referenced in finding #2). Given this is a classic-Redux CRA app with server-side authorization already established as the actual trust boundary (per `docs/adr/0002`), I judged the backend as the higher-value area for the time available and did not do a second full pass on the frontend.
- **Runtime/dynamic testing.** Nothing here was verified against a running server or live MongoDB instance — no PoC requests were sent, no ReDoS timing was measured, no actual exploitation of the IDOR findings was attempted. All findings are static-analysis based (file:line + control-flow reading).
- **`backend/data/*.js` and `backend/seeder.js`.** Not reviewed in depth beyond noting (per `CLAUDE.md`) that seeded accounts use a shared demo password (`123456`); this is documented course/demo data, not a runtime secret, so I did not write it up as a standalone finding.
- **`docs/adr/0001` and `docs/adr/0003`.** Read titles only, not opened in full — they cover the document-model and error-handling decisions respectively, which are lower-priority for a security pass than the auth ADR (`0002`) I did read in full.
- **Full `npm audit` triage of the frontend dev-tooling tree.** The frontend audit surfaced ~225 advisories, the large majority in `react-scripts@3.4.3`'s dev-server dependency tree (`webpack-dev-server`, `ws`, `sockjs`, `url-parse`, `tough-cookie`, `yaml`, etc.). `CLAUDE.md` explicitly documents that upgrading past `react-scripts@3.4.3` breaks the webpack 4 build, so I did not re-litigate that known, already-accepted trade-off as a new finding beyond calling out `axios` (#11), which is the one runtime-shipped exception in that list.
- **This was a single-pass review of the whole stated scope** (all of `backend/` was read in full; `frontend/src` was read partially plus grepped in full) — it fit in one context window, so no batching by domain was required for this run.
