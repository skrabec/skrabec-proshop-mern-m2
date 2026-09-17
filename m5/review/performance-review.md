# Performance Mate — Review Summary

**Reviewer:** performance-mate (Sonnet 5), run in isolation
**Scope:** full codebase, `backend/` and `frontend/src/` (excluding `node_modules`, `frontend/build`, `uploads/` contents, tests, generated code), per the module 5 homework assignment. Special attention to `backend/controllers/orderController.js` + `backend/routes/orderRoutes.js` and `backend/controllers/productController.js` per the brief, but the rest of `backend/` and `frontend/src/` were scanned too.
**Method:** static read-through via Read/Grep/Glob only, no app run, no benchmarks, no profiling. Impact numbers are either counted directly from the code (loop bounds, field lists, import counts) or explicitly labelled as an estimate/qualitative call — nothing is guessed at real-world scale, since that data does not exist in this repo.

## Findings

- **HIGH:** 3 issues
- **MEDIUM:** 5 issues
- **LOW:** 2 issues

---

## HIGH

### 1. `getOrders` returns the entire orders collection with no pagination or limit

**File:** `backend/controllers/orderController.js:131-134`
**Category:** Backend — missing pagination on a list endpoint

```js
const getOrders = asyncHandler(async (req, res) => {
  const orders = await Order.find({}).populate('user', 'id name')
  res.json(orders)
})
```

Any admin request to `GET /api/orders` (used by both `OrderListScreen` and `DashboardScreen`) has no `.limit()`/`.skip()`, so response size, DB scan cost, JSON serialization time, and payload transferred all grow linearly and without bound as the orders collection grows. Unlike `getProducts`, which implements `pageSize`/`skip`/`countDocuments`, this endpoint has no such mechanism at all — a scalability cliff, not a micro-optimization. A precise latency/memory number cannot be derived without knowing collection size, so the growth claim is qualitative; the missing limit itself is a fact readable directly in the code.

**Fix approach:** add `pageNumber`/`pageSize` query params mirroring `getProducts`, return `{ orders, page, pages }`, and update `OrderListScreen`/`DashboardScreen` to request pages and render `Paginate` (`DESIGN.md` specifies a 20-row pagination threshold for the orders table that this endpoint does not support).

**Effort:** half a day (touches controller, route, two screens, and the order-list reducer/action).

---

### 2. `getUsers` returns the entire users collection with no pagination

**File:** `backend/controllers/userController.js:110-113`
**Category:** Backend — missing pagination on a list endpoint

```js
const getUsers = asyncHandler(async (req, res) => {
  const users = await User.find({})
  res.json(users)
})
```

Any admin request to `GET /api/users` (`UserListScreen`) hits the same shape of problem as finding #1: no limit, no skip, whole collection returned and rendered into a single unbounded HTML table. Grows linearly with total registered users; impact is qualitative since the repo has no real user count to extrapolate from.

**Fix approach:** same pattern as finding #1 — paginate server-side, wire `Paginate` into `UserListScreen`.

**Effort:** half a day.

---

### 3. Password hash runs on every user save, not only when the password changes

**File:** `backend/models/userModel.js:34-41`
**Category:** Throughput bottleneck — unnecessary CPU-bound work on the hot write path

```js
userSchema.pre('save', async function (next) {
  if (!this.isModified('password')) {
    next()
  }

  const salt = await bcrypt.genSalt(10)
  this.password = await bcrypt.hash(this.password, salt)
})
```

The `if` branch calls `next()` but never returns, so execution falls straight through into the hashing block regardless of whether the password changed. `bcrypt.genSalt(10)` plus `bcrypt.hash` is a deliberately expensive, CPU-bound operation offloaded to the libuv threadpool; it now runs unconditionally on every `user.save()`, including `updateUserProfile` (name/email only) and `updateUser` (admin toggling `isAdmin`), not only on registration or password change. Beyond the wasted CPU and threadpool time — an estimate, since actual bcrypt cost depends on machine and the fixed salt-round count of 10 — there is a correctness hazard riding along: because `next()` already fired synchronously, Mongoose proceeds with the save while the hook is still awaiting the hash, so the re-hash of an already-hashed password races the save it just let through.

**Fix approach:** add a `return` before the first `next()` call, which also removes the race.

**Effort:** under an hour.

---

## MEDIUM

### 4. Product search does a regex scan with no supporting index, on every list request

**File:** `backend/controllers/productController.js:7-25`
**Category:** Backend — missing index / full collection scan on a public endpoint

```js
const keyword = req.query.keyword
  ? { name: { $regex: req.query.keyword, $options: 'i' } }
  : {}

const count = await Product.countDocuments({ ...keyword })
const products = await Product.find({ ...keyword }).limit(pageSize).skip(pageSize * (page - 1))
```

`productModel.js` defines no index on `name` (checked: the schema has no `index: true` anywhere besides the implicit `_id` and the `unique` flag on `User.email`). A case-insensitive, unanchored regex cannot use a standard index even if one existed, so this always falls back to a full collection scan, and it runs twice per request — once for `countDocuments`, once for `find`. Scales linearly with total product count; cannot be quantified further without knowing catalog size, but the double full-scan-per-search pattern is directly visible in the code.

**Fix approach:** add a MongoDB text index on `name` (and optionally `description`/`brand`) and switch to a `$text` search, or at minimum anchor the regex and add a plain index if prefix search is acceptable.

**Effort:** half a day (index creation plus verifying search UX does not regress with text-index tokenization).

---

### 5. List and search endpoints return the full embedded `reviews` array even though list views never use it

**File:** `backend/controllers/productController.js:20-25` (also `backend/models/productModel.js:46`)
**Category:** Backend — over-fetching, missing query projection

`productSchema.reviews` is an embedded, uncapped sub-document array. `getProducts` applies no `select`/projection, so each of the `pageSize` (10) documents returned includes its entire `reviews` array — comments, ratings, timestamps and all — even though `HomeScreen` and `frontend/src/components/Product.js` only render `product.rating` and `product.numReviews` (confirmed: no `reviews` field touched there). `getProductById` legitimately needs the full array for the detail page; it is the list endpoint that pays for data it discards. Because reviews live embedded rather than in their own collection, a heavily reviewed product document keeps growing and is transferred in full on every list page it appears on. No document-size numbers can be derived without real review volume, so the growth claim is qualitative; the over-fetch on the list endpoint is a fact directly observable in the code.

**Fix approach:** exclude the `reviews` field from the `getProducts` query projection; keep the full document only on `getProductById`. Longer term, consider a separate reviews collection if review volume per product is expected to be large.

**Effort:** under an hour for the projection fix; more than a day if migrating reviews to their own collection.

---

### 6. All 16 screens are bundled eagerly into the single main chunk, including admin-only screens

**File:** `frontend/src/App.js:6-21`
**Category:** Asset/bundle bloat — no code-splitting

Every screen — the five admin-only screens (`ProductEditScreen`, `UserEditScreen`, `DashboardScreen`, `OrderListScreen`, `UserListScreen`, `ProductListScreen`) plus the ten customer-facing screens — is imported statically at the top of `App.js` with no lazy loading or dynamic import anywhere in the codebase (confirmed via grep, no such calls in `frontend/src`). CRA/webpack will put all of it in the same synchronously loaded bundle, directly affecting LCP and TTI for every storefront visitor who downloads and parses admin-dashboard code they will never execute. A KB or ms figure cannot be stated without building the bundle, which is out of scope, so this is a qualitative call, but the absence of any code-splitting boundary is a fact readable directly from the imports.

**Fix approach:** wrap the five admin screens in `React.lazy` plus a `Suspense` boundary at the route level in `App.js`; CRA/webpack 4 supports this out of the box, no dependency changes needed.

**Effort:** half a day (lazy loading plus a loading fallback that matches the `DESIGN.md` spinner rules).

---

### 7. Redux DevTools enhancer is wired in unconditionally, including production builds

**File:** `frontend/src/store.js:1-3, 80-84`
**Category:** Frontend — unnecessary per-dispatch overhead in production

```js
import { composeWithDevTools } from 'redux-devtools-extension'
const store = createStore(reducer, initialState, composeWithDevTools(applyMiddleware(thunk)))
```

`composeWithDevTools` is called with no `NODE_ENV` guard, so the DevTools store enhancer — action logging and state diffing/serialization for the browser extension — stays wired into the production store, adding per-dispatch overhead and keeping references to dispatched action history in memory for the lifetime of the tab. This is a well-documented cost of this pattern; there is no way to measure the actual per-dispatch overhead without running the app, so the impact is qualitative, but the unconditional wiring itself is directly visible in the code.

**Fix approach:** gate it so `composeWithDevTools` is only used outside production, with plain `applyMiddleware` in production.

**Effort:** under an hour.

---

### 8. Dashboard renders every matching order into the DOM with no pagination or virtualization

**File:** `frontend/src/screens/DashboardScreen.js:404-446`
**Category:** Frontend — missing pagination, repeated full-array recompute on every keystroke

The table body renders one row per matching order with no windowing, and there is no `Paginate` usage anywhere in this file (confirmed by reading the component — it only has a status and text filter, not a page control), even though the `DESIGN.md` components table specifies pagination via the `Paginate` component once the orders table passes 20 rows on screen. This is a design-system deviation as well as a perf one: the row list, the filtered view, and the summary tiles are all recomputed with `useMemo` over the full unpaginated array (fed by finding #1's unpaginated `getOrders` response) on every filter or search keystroke, so the cost of those three memoized passes over the whole order list is paid on every keystroke, not only on load. No concrete number without a real order count; the missing pagination and the recompute-on-every-keystroke shape are both directly visible in the code.

**Fix approach:** once finding #1 adds server-side pagination, thread `page`/`pages` through to a `Paginate` control here, matching the pattern already used on the home screen; alternatively, if search must run over the full set, debounce the query input before it drives the `useMemo` recompute.

**Effort:** half a day (depends on finding #1 landing first).

---

## LOW

### 9. `protect` middleware hydrates a full Mongoose document on every authenticated request

**File:** `backend/middleware/authMiddleware.js:17`
**Category:** Backend — unnecessary allocation on a hot, high-traffic path

```js
req.user = await User.findById(decoded.id).select('-password')
```

The result is only ever read (the id, `isAdmin` flag, and name), never mutated or re-saved inside a request, but `findById` without `.lean()` still builds a full hydrated Mongoose document — getters, virtuals, and change-tracking machinery — for read-only data on every single request to any route behind `protect` (orders, profile, product create/update/delete, reviews), which is most of the API surface. This is a per-request CPU and allocation cost that compounds under load; a request-rate-adjusted number cannot be given without knowing production traffic, so this is qualitative.

**Fix approach:** add `.lean()` to this query since nothing downstream calls document methods on `req.user`.

**Effort:** under an hour.

---

### 10. The per-user order lookup has no supporting index for `myorders`

**File:** `backend/controllers/orderController.js:123-126`, `backend/models/orderModel.js:5-9`
**Category:** Backend — missing index

`orderSchema.user` is declared as a `ref` but not marked as indexed, so `GET /api/orders/myorders` — every customer visiting My Orders — has nothing to use besides a full collection scan as the orders collection grows. Same qualitative-growth caveat as findings #1 and #2: no real order volume in the repo to extrapolate a number from, but the missing index is directly visible in the schema.

**Fix approach:** mark `orderSchema.user` as indexed, and consider the same for `productSchema` fields used in filters (e.g. `category`) if filtering by category is added later.

**Effort:** under an hour.

---

## What I did not look at

- **Did not run the app, build the frontend bundle, or profile anything.** All impact claims above are static-analysis inferences from loop bounds, field lists, and import graphs, not measurements. Where a number could not be derived from the code, that is stated explicitly and marked qualitative or estimate.
- **Did not review in detail:** `frontend/src/screens/CartScreen.js`, `PlaceOrderScreen.js`, `PaymentScreen.js`, `ShippingScreen.js`, `LoginScreen.js`, `RegisterScreen.js`, `ProfileScreen.js`, `ProductEditScreen.js`, `ProductListScreen.js`, `UserEditScreen.js`. Related actions and reducers were skimmed but there was no line-by-line pass on these screens' render logic.
- **Did not review `frontend/src/components/` beyond `Product.js`** (skipped `Header`, `Footer`, `Rating`, `ProductCarousel`, `Paginate`, `Meta`, `OrderStatusBadge`, skeleton components, `CheckoutSteps`).
- **Did not review** `frontend/src/utils/orderStatus.js` (referenced by `DashboardScreen`/`orderActions` but not opened) or CSS files (`DashboardScreen.css`, `index.css`) for render-blocking or layout-thrash concerns.
- **Did not review** `backend/middleware/errorMiddleware.js`, `backend/utils/generateToken.js`, or the `backend/data` seed arrays in depth.
- **Did not attempt to measure actual document sizes, collection sizes, or request volume** in any real or staging environment — none of that data exists in this repo, and fabricating scale numbers was intentionally avoided per the brief.
- **Did not check** `frontend/public/index.html` or static asset sizes (fonts, the Font Awesome CDN link, images folder) for asset-bloat issues beyond the bundle-splitting finding above (#6).
- **Cross-specialist checks** (security implications of the auth-middleware DB-per-request pattern, architecture implications of the missing service layer around the N+1-adjacent patterns) were intentionally skipped per the isolation instruction for this run.
