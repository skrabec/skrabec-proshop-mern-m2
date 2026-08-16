# 1. MongoDB document model with embedded sub-documents and denormalized order snapshots

## Status

Accepted — reconstructed from code on 2026-08-16. Never recorded as a decision before this file.

**Confidence: HIGH.** Every claim below is visible in `backend/models/`, `backend/config/db.js`, `backend/controllers/`, and `backend/seeder.js`. `README.md` names MongoDB and Mongoose in the stack list, but the *modeling* strategy recorded here — what is embedded, what is copied, and what is left out — appears nowhere in the documentation.

## Context

The application stores three kinds of data: user accounts, a product catalog with reviews, and customer orders.

The persistence layer is Mongoose against a single MongoDB deployment. `backend/config/db.js:5-9` calls `mongoose.connect(process.env.MONGO_URI, { useUnifiedTopology, useNewUrlParser, useCreateIndex })`; the connection string is entirely environment-supplied, so the same code runs against a local `mongod` or a hosted cluster. A failed connection is fatal: `backend/config/db.js:12-15` logs and calls `process.exit(1)`.

Three schemas exist, and the way they relate is the substance of the decision:

- **Reviews are embedded in products.** `backend/models/productModel.js:3-17` defines `reviewSchema`, and line 46 mounts it as `reviews: [reviewSchema]`. There is no `Review` model and no reviews collection. Two aggregates, `rating` and `numReviews`, are stored on the parent product and recomputed in application code on every write: `backend/controllers/productController.js:135-143` pushes the review, sets `numReviews` from array length, and re-averages `rating` over the whole array.
- **Order lines are value snapshots, not references.** `backend/models/orderModel.js:10-22` requires `name`, `qty`, `image`, and `price` on each `orderItems` entry *alongside* a `product` ObjectId ref. The client is what fills those fields: `frontend/src/actions/cartActions.js:10-22` fetches the product and copies `name`, `image`, and `price` into the cart line, which is later posted as the order. `shippingAddress` (lines 23-28) and `paymentResult` (lines 33-38) are likewise embedded objects rather than separate collections.
- **Cross-document links use refs read back with `populate`.** `backend/controllers/orderController.js:44-47` uses `.populate('user', 'name email')`, and line 113 uses `.populate('user', 'id name')`.

Two absences are as load-bearing as the presences. There is no transaction or session anywhere in `backend/` — `addOrderItems` (`backend/controllers/orderController.js:23-36`) writes an order and never touches `Product.countInStock`, and `updateOrderToPaid` (lines 60-75) performs a read-modify-write on a single document. And there is no migration tooling: schema changes are implicit, and the only lifecycle script is `backend/seeder.js`, which does `deleteMany()` on all three collections and then `insertMany()` (lines 17-29).

## Considered Options

- **MongoDB with Mongoose, embedding reviews and snapshotting order lines** — the implemented option.
- **MongoDB with reviews in their own collection**, joined at read time via `$lookup` or a second query, with `rating`/`numReviews` derived rather than stored.
- **A relational store (PostgreSQL/MySQL) with an ORM**, with `reviews` and `order_items` as child tables, foreign keys, and a transaction around order placement plus stock decrement.
- **The native MongoDB driver without an ODM**, giving up schema declaration and hooks.

Only the first is present in the code; the other three are the standard alternatives the code's shape rules out, not options I found evidence of being evaluated.

## Decision

Use MongoDB through Mongoose as the sole data store, and model aggregates by embedding: a product owns its reviews and its derived rating, an order owns immutable copies of the line items, shipping address, and payment result it was placed with. Use ObjectId refs plus `populate` only where a live link is genuinely wanted (order to user, order line to product). Keep all consistency in application code — no transactions, no migrations, no server-side derivation jobs.

## Consequences

Good:

- A product page is a single document read. `getProductById` returns the product with its reviews and its rating already computed; no join and no second round trip.
- An order is historically accurate by construction. Because `orderItems` carries its own `name`, `image`, and `price`, editing or deleting a product afterwards cannot rewrite what a customer was charged, and rendering an old order needs no product lookup.
- Adding a field is free at the storage layer. There is no migration step, which is why `npm run data:import` is a sufficient reset for local development.
- Mongoose still supplies the structure that would otherwise be lost: `required` validators throughout, `timestamps: true` on all three schemas, and a `unique` index on `email` (`backend/models/userModel.js:10-14`) created because `useCreateIndex` is on.

Bad, and each of these is a live property of the current code:

- **The review write is a lost-update race.** `createProductReview` loads the product, appends to `reviews`, recomputes `rating` in JavaScript, and saves the whole document. Two concurrent reviews on the same product can each overwrite the other's array and average. An atomic `$push` with `$inc` would not have this problem; the embedded-with-derived-aggregates shape is what forces the read-modify-write.
- **The `reviews` array is unbounded** inside a document capped at 16 MB, and every product read pays for the full array even on the catalog list endpoint, which returns whole documents (`backend/controllers/productController.js:21-23`).
- **Order placement is not atomic and does not reserve stock.** `countInStock` is never decremented anywhere in `backend/`, so the catalog can oversell. Adding that decrement later means either accepting a second non-transactional write or introducing sessions, which this model has no precedent for.
- **Prices are trusted from the client.** Because the snapshot is built browser-side in `cartActions.js` and posted verbatim, `taxPrice`, `shippingPrice`, and `totalPrice` arrive from the caller and are stored unverified. That is a direct consequence of choosing to snapshot on the client rather than resolve line items server-side at order creation.
- **Schema evolution has no story.** With no migration tool and no versioning field, a renamed or newly-required field silently splits documents into old and new shapes; the only recovery path in the repository is destroying and reseeding, which is not available in production.
- **Denormalized copies drift by design.** A product renamed after purchase shows the old name on the order. That is intended here, but nothing in the code marks the distinction, so a future reader cannot tell intended snapshots from stale duplicates.
