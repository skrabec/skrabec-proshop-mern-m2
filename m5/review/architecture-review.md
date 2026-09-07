# Architecture Mate — Review Summary

**Reviewer:** architecture-mate (Sonnet 5), run in isolation
**Scope:** whole codebase, `backend/` and `frontend/src/` (excluding `node_modules`, `frontend/build`, `uploads/` contents, `.specstory`, `m5/`), per the module 5 homework assignment. A deliberately deep, narrow pass on the order/admin/upload subsystem rather than a shallow pass over every file — see "What I did not look at" for the rest of the tree.
**Method:** full read of all three ADRs in `docs/adr/` and the root `CLAUDE.md` first; full read of every backend controller, every backend route file, the order/product Mongoose schemas, and `backend/server.js`; on the frontend, full read of `App.js`, `Header.js`, `store.js`, the full order action/reducer/constant set, `cartActions.js`, and the whole order-status feature — `DashboardScreen.js`, `OrderListScreen.js`, `utils/orderStatus.js`, `OrderStatusBadge.js`, and its counterpart `mcp/orderLogic.js` from the module-3 MCP server. Ran in isolation, without reading the sibling security/performance reviews, per homework-mode instructions.

## Findings

- **HIGH:** 2 issues
- **MEDIUM:** 2 issues
- **LOW:** 1 issue

Total: 5. This is at the low end of the 5-20 target — the pass stopped at the order/admin/upload slice rather than continuing to scan every screen/reducer/component for more, and each finding below was verified by reading the cited file and line directly, none are restatements of the three ADRs.

---

## HIGH

### 1. Order-status state machine is duplicated in three places and enforced in none of the two that persist data

**File:** `backend/controllers/orderController.js:79-118` (no transition check at all); parallel copies at `mcp/orderLogic.js:26-146` and `frontend/src/utils/orderStatus.js:14-44`
**Rule:** no ADR or `CLAUDE.md` line assigns ownership of the order-status state machine to a layer — that absence is itself the problem. `mcp/orderLogic.js:1-10`'s own comment says the module "will survive the move into module 4, where the dashboard backend will call it," which never happened; the logic was forked a second time into the frontend instead.

```js
// backend/controllers/orderController.js:79-99 (updateOrderToPaid)
const order = await Order.findById(req.params.id)
if (order) {
  order.isPaid = true
  order.paidAt = Date.now()
  order.paymentResult = { ... }
  const updatedOrder = await order.save()
```

No check that the order isn't already delivered, no check of a payment method, no check of current status at all — same shape in `updateOrderToDelivered` (`:104-118`). Compare `mcp/orderLogic.js:83-146` (`assertTransitionAllowed`), which encodes the real invariants: delivered is terminal, paid never rolls back to new, new can't skip straight to delivered, paid requires a payment method. None of that exists in the Mongoose model or the Express controller — the actual system of record. The rules are enforced only in the browser (`frontend/src/utils/orderStatus.js`, plus the check in `frontend/src/actions/orderActions.js:225`, `if (!allowedNextStatuses(order).includes(nextStatus)) throw ...`) and independently in a standalone MCP tool that isn't wired into the running app at all. Any direct API call — a script, a future mobile client, curl, or a bug in a future frontend screen — can put an order into an invalid state (delivered-but-unpaid, or paid with no payment method), because the backend has zero domain invariants of its own. This is a missing domain/service layer: the "order" concept is anaemic at the only layer that persists it.

**Fix approach:** port `assertTransitionAllowed`/`deriveStatus` (or an equivalent) into a backend module (e.g. `backend/services/orderStatus.js`) and call it from `updateOrderToPaid`/`updateOrderToDelivered` before mutating the document. Decide whether `mcp/orderLogic.js` and the frontend copy should import from that shared source or be retired once the backend is authoritative — three independent copies of the same rule is not a stable end state either way.

**Effort:** more than a day (new backend module, wiring into two controllers, deciding what happens to the two existing copies, tests for the invariants).

---

### 2. `PUT /api/orders/:id/pay` now serves two unrelated purposes through the same unguarded route

**File:** `backend/routes/orderRoutes.js:16`, `frontend/src/actions/orderActions.js:202-247`
**Rule:** no ADR discusses this reuse — `docs/adr/0002-stateless-jwt-bearer-auth-in-localstorage.md` documents the missing-admin-middleware fact for the original PayPal flow only, written before the dashboard existed. `CLAUDE.md`'s Redux section describes the three-file feature convention but says nothing about endpoint reuse; a judgment call, but a load-bearing one.

```js
// backend/routes/orderRoutes.js:16
router.route('/:id/pay').put(protect, updateOrderToPaid)
```

No admin middleware. `frontend/src/actions/orderActions.js:202-207` builds a synthetic PayPal-shaped payload purely client-side:

```js
const adminPaymentResult = (userInfo) => ({
  id: `admin-${userInfo._id}`,
  status: 'MARKED_BY_ADMIN',
  update_time: new Date().toISOString(),
  payer: { email_address: userInfo.email },
})
```

and `:240-247` sends it to the exact same `/pay` route the checkout flow uses. `backend/controllers/orderController.js:79-99` has no idea which case it's in — it trusts whatever `req.body.id`/`status`/`update_time`/`payer.email_address` says. Combined with the missing admin gate, any authenticated non-admin user can call this route directly with an `adminPaymentResult`-shaped body against any order id and mark it paid; the dashboard's UI-level admin check is the only thing standing between a customer and the admin-override capability, and that gate is enforced client-side only.

**Fix approach:** give the admin override its own endpoint and controller (e.g. `PUT /api/orders/:id/mark-paid`, gated with `protect, admin`) that runs the transition check from finding #1 and writes an explicit `paymentResult.status = 'MARKED_BY_ADMIN'`. Keep `/pay` reserved for genuine payment-provider confirmations.

**Effort:** half a day (new route + controller + frontend action swap; transition validation can be shared with finding #1's fix).

---

## MEDIUM

### 3. `uploadRoutes.js` puts controller logic directly in the route file, breaking the project's own layering convention

**File:** `backend/routes/uploadRoutes.js:1-41`
**Rule:** `CLAUDE.md`, Architecture section — "`routes/ -> controllers/ -> models/    standard layering`"

```js
// backend/routes/uploadRoutes.js:6-16, 37-39
const storage = multer.diskStorage({ ... })
function checkFileType(file, cb) { ... }
...
router.post('/', upload.single('image'), (req, res) => {
  res.send(`/${req.file.path}`)
})
```

Every other route file in the repo (`productRoutes.js`, `userRoutes.js`, `orderRoutes.js`) only wires HTTP verbs and middleware to an imported controller function. `uploadRoutes.js` is the one exception: the multer storage config, the file-type validation function, and the response-building handler are all defined and executed inline in the router module, and there is no `uploadController.js` under `backend/controllers/`.

**Fix approach:** move storage, `checkFileType`, and the request handler into `backend/controllers/uploadController.js` (export `uploadImage`), keep multer instantiation either there or in a small `backend/config/multer.js`, and leave the route file as thin wiring like its three siblings.

**Effort:** under an hour.

---

### 4. Two independently maintained admin screens both list orders, with diverging capability and no stated ownership boundary

**File:** `frontend/src/screens/OrderListScreen.js:1-90` vs `frontend/src/screens/DashboardScreen.js:1-455`, both wired in `frontend/src/components/Header.js:52-65` and `frontend/src/App.js:51-52`
**Rule:** no written rule — no ADR, no `CLAUDE.md` line says a feature must have exactly one screen; a judgment call

```js
// frontend/src/components/Header.js:52-65
<LinkContainer to='/admin/dashboard'><NavDropdown.Item>Dashboard</NavDropdown.Item></LinkContainer>
...
<LinkContainer to='/admin/orderlist'><NavDropdown.Item>Orders</NavDropdown.Item></LinkContainer>
```

Both screens read the exact same Redux slice (`state.orderList`, populated by the same `listOrders()` thunk — `frontend/src/actions/orderActions.js:309-344`) and present it two different ways: `OrderListScreen.js:53-71` shows raw `isPaid`/`isDelivered` dates with no status vocabulary and only a "Details" link, while `DashboardScreen.js` derives a `new`/`paid`/`delivered` status via `deriveStatus`, renders it as a badge, and lets an admin drive the same transitions findings #1/#2 concern. An admin using `OrderListScreen` sees an order as delivered/not-delivered with no concept of the `new -> paid -> delivered` workflow and has no way to transition an order from there at all — they'd have to know to go to the other screen. Two surfaces for the same admin task, one of which is missing the newer domain vocabulary entirely, is the kind of split that drifts further every time only one of the two is touched.

**Fix approach:** either fold `OrderListScreen`'s remaining value (if any) into `DashboardScreen` and remove the `/admin/orderlist` route and nav entry, or, if there's a real reason to keep both (e.g. a fast unfiltered list vs. a workflow view), write that reason down so the next change doesn't silently let them diverge further.

**Effort:** half a day (decide, then remove or reconcile, then update nav/routes).

---

## LOW

### 5. `DashboardScreen` hardcodes its own copy of the transition table its own comment says is shared

**File:** `frontend/src/screens/DashboardScreen.js:22-24` vs `frontend/src/utils/orderStatus.js:14-18`
**Rule:** no written rule — a judgment call, but it directly contradicts the comment sitting right above it in the same file

```js
// frontend/src/screens/DashboardScreen.js:22-24
// Единственный переход, доступный из каждого статуса. Та же таблица, что и в
// utils/orderStatus.js: ветвлений в ней нет, поэтому «следующий статус» это одно значение.
const NEXT_STATUS = { new: 'paid', paid: 'delivered', delivered: null }
```

The comment translates to "the same table as in `utils/orderStatus.js`" — but that is not true structurally. `orderStatus.js:14-18` defines its own, separate table:

```js
const ALLOWED_TRANSITIONS = {
  new: ['paid'],
  paid: ['delivered'],
  delivered: [],
}
```

`ALLOWED_TRANSITIONS` is not exported from `orderStatus.js`, so `DashboardScreen.js` had no way to reuse it and reconstructed an equivalent mapping by hand instead.

**Fix approach:** export a small `nextStatusFor(status)` helper from `orderStatus.js` (derived from `ALLOWED_TRANSITIONS[status][0] || null`, which holds today because every status has at most one forward transition) and import it in `DashboardScreen.js` instead of the local `NEXT_STATUS` constant.

**Effort:** under an hour.

---

## Proposed ADRs

### ADR-draft-A: Where the order-status state machine is authoritative

**Status:** Proposed (drafted by architecture-mate during module-5 homework review)
**Date:** 2026-09-07
**Deciders:** TBD (PR author + tech lead)

**Context:** The rules governing order-status transitions (delivered is terminal, paid never reverts to new, paid requires a payment method, new can't jump straight to delivered) currently exist as two independent, hand-synced implementations — `mcp/orderLogic.js` (a module-3 MCP tool operating on a JSON file, not the real database) and `frontend/src/utils/orderStatus.js` (a browser-side port operating on API responses) — and are enforced nowhere in `backend/controllers/orderController.js`, which is the only layer that actually writes to MongoDB. `mcp/orderLogic.js`'s own header comment states an intent for the backend to eventually call it, which has not happened.

**Decision:** needs to be made explicitly — should the state machine live in a shared backend module that both `orderController.js` and (if kept) `mcp/orderLogic.js` import, or is client-side/tool-side enforcement acceptable given this is a course project? Silence on this question is what let the backend controllers ship with zero invariant checks.

**Consequences**

Positive (if centralized in backend):
- direct API calls, future clients, and the MCP tool can no longer desync from the real invariants; the two "bad" consequences in finding #1 disappear.

Negative / trade-offs:
- touches the two "hot" order controllers, needs tests, and forces a decision about whether `mcp/orderLogic.js` becomes a thin client of the backend or is retired.

Risks:
- existing orders already in the database may already violate the invalid combination (`isPaid=false`, `isDelivered=true`) that `deriveStatus` in both current copies treats as a corrupted-state case — a centralization effort needs a plan for pre-existing bad data, not just new writes.

**Alternatives considered:**
- leave as-is (status quo): rejected implicitly by every day this ships, since it is the direct cause of finding #1.
- enforce only in `mcp/orderLogic.js` and delete the frontend copy, having the dashboard call an MCP-fronted API: larger change, not evaluated in depth here.

---

### ADR-draft-B: Contract for administrative order-status overrides vs. real payment-provider confirmations

**Status:** Proposed (drafted by architecture-mate during module-5 homework review)
**Date:** 2026-09-07
**Deciders:** TBD (PR author + tech lead)

**Context:** `PUT /api/orders/:id/pay` was designed for one caller — the browser relaying a PayPal capture result after real payment (`frontend/src/screens/OrderScreen.js`, per ADR-0002's description of the checkout flow). The dashboard now reuses the same route for a second, unrelated caller: an admin manually marking an order paid with no payment having occurred, distinguished only by a client-constructed `status: 'MARKED_BY_ADMIN'` field the server never inspects, over a route that also lacks the admin middleware ADR-0002 already flagged as missing on the checkout path.

**Decision:** needs to be made explicitly — is "mark paid without payment" a first-class admin capability deserving its own endpoint and its own audit trail, or should the dashboard instead only be allowed to move orders that a real payment already brought to paid on to delivered, with "mark paid" removed as an admin action entirely?

**Consequences**

Positive (dedicated endpoint):
- the payment-provider webhook/callback code path stays uncontaminated by admin-override payloads; the route can be admin-gated without touching the customer-facing PayPal flow; `paymentResult.status = 'MARKED_BY_ADMIN'` becomes a value the server itself sets, not one the client asserts.

Negative / trade-offs:
- one more route, one more controller function, and a decision about what `paymentResult` should look like for an order that was never actually paid through a provider.

Risks:
- as written today, this is reachable by any authenticated user, not just admins, because the underlying route has no admin middleware — a security consequence of this architectural gap, not this report's primary finding, but the most urgent reason to resolve this ADR.

**Alternatives considered:**
- keep reusing `/pay` but add admin middleware only when `status === 'MARKED_BY_ADMIN'` is present in the body: rejected as a direction here, since branching authorization on request-body content is itself a worse pattern than a dedicated route.
- remove the "mark paid" admin action entirely and require real payment: simplest, but not evaluated against product requirements in this review.

---

## What I did not look at

- **Most backend middleware and utilities.** `backend/middleware/authMiddleware.js`, `errorMiddleware.js`, `backend/utils/generateToken.js`, `backend/config/db.js`, `backend/seeder.js` were not re-read directly this session — relied on ADR-0002/0003 quotes for these; no new findings drawn from them beyond what the ADRs already state.
- **`backend/data/products.js`, `backend/data/users.js`.** Not read.
- **Almost all frontend screens beyond `DashboardScreen`/`OrderListScreen`.** `HomeScreen`, `ProductScreen`, `CartScreen`, `LoginScreen`, `RegisterScreen`, `ProfileScreen`, `ShippingScreen`, `PaymentScreen`, `PlaceOrderScreen`, `OrderScreen`, `UserListScreen`, `UserEditScreen`, `ProductListScreen`, `ProductEditScreen` — not read this session.
- **Most shared components.** `Rating.js`, `Paginate.js`, `SearchBox.js`, `ProductCarousel.js`, `ProductSkeleton.js`, `Meta.js`, `FormContainer.js`, `CheckoutSteps.js`, `Loader.js`, `Message.js`, `Product.js` — not read.
- **`productReducers.js`, `userReducers.js`, `cartReducers.js`, `productActions.js`, `userActions.js` in full.** Only seen in fragments via ADR quotes, not independently verified this session.
- **`docs/architecture.md`, `README.md`, both `package.json` files, `mcp/order-server.js`.** Not read (only its sibling `orderLogic.js` was read).
- **DESIGN.md conformance.** Not checked — a design-review concern, not architecture.
- **Security- and performance-flavored side effects mentioned in passing** (e.g. the missing admin middleware in finding #2). Not independently verified beyond citing the code — those are properly the other two reviewers' findings, and their reports were not read, to avoid convergence, per homework-mode isolation rules.
- **This was a narrow, deep pass on the order/admin/upload subsystem, not a full sweep.** The 5 findings above are exhaustive for that slice, not for the whole codebase.
