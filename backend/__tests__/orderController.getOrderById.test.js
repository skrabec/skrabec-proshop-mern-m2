import test from 'node:test'
import assert from 'node:assert/strict'

import Order from '../models/orderModel.js'
import { getOrderById } from '../controllers/orderController.js'

// Characterization tests for GET /api/orders/:id
// (backend/controllers/orderController.js:62-74, routed at backend/routes/orderRoutes.js:15).
// The IDOR fix is documented in m5/fixes/fix-1.md; tests below lock in the
// fixed behaviour of the handler.
// No production code is touched here: Order.findById is stubbed, so no MongoDB connection is needed.

const OWNER_ID = '5f9a1b2c3d4e5f6a7b8c9d01'
const OTHER_USER_ID = '5f9a1b2c3d4e5f6a7b8c9d02'
const ORDER_ID = '6f9a1b2c3d4e5f6a7b8c9d10'

const ownerOrder = () => ({
  _id: ORDER_ID,
  user: { _id: OWNER_ID, name: 'John Doe', email: 'john@example.com' },
  orderItems: [
    { name: 'Airpods Wireless Bluetooth Headphones', qty: 2, price: 89.99 },
  ],
  shippingAddress: {
    address: '12 Owner St',
    city: 'Boston',
    postalCode: '02108',
    country: 'USA',
  },
  paymentMethod: 'PayPal',
  totalPrice: 199.98,
  isPaid: false,
  isDelivered: false,
})

// Minimal express-like res that records what the handler did to it.
const createRes = () => ({
  statusCode: 200,
  body: undefined,
  jsonCalls: 0,
  status(code) {
    this.statusCode = code
    return this
  },
  json(payload) {
    this.body = payload
    this.jsonCalls += 1
    return this
  },
})

// Stub for `Order.findById(id).populate('user', 'name email')`.
// `settle` decides whether the awaited query resolves or rejects.
const stubFindById = (t, settle) => {
  const calls = { findById: [], populate: [] }
  t.mock.method(Order, 'findById', (...args) => {
    calls.findById.push(args)
    return {
      populate(...populateArgs) {
        calls.populate.push(populateArgs)
        return settle()
      },
    }
  })
  return calls
}

// express-async-handler wraps the controller, so a thrown error becomes next(err)
// and the returned promise settles only after next has been called.
const run = async (req, res) => {
  let nextError = null
  let nextCalls = 0
  await getOrderById(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

test('happy path: the owner requests their own order and gets it back', async (t) => {
  const order = ownerOrder()
  const calls = stubFindById(t, () => Promise.resolve(order))

  const req = { params: { id: ORDER_ID }, user: { _id: OWNER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(res.jsonCalls, 1)
  assert.equal(res.body._id, ORDER_ID)
  assert.equal(res.body.user.email, 'john@example.com')
  assert.equal(res.body.totalPrice, 199.98)
  assert.equal(res.body.paymentMethod, 'PayPal')
  assert.equal(res.body.isPaid, false)
  assert.deepEqual(calls.findById, [[ORDER_ID]])
  assert.deepEqual(calls.populate, [['user', 'name email']])
})

// ---------------------------------------------------------------------------
// Fixed per m5/fixes/fix-1.md (IDOR): a non-owner, non-admin caller now gets
// 401 instead of the full order. Previously this test asserted the wrong
// behaviour (200 with the owner's data leaked to a different user).
// ---------------------------------------------------------------------------
test('FIXED: a different authenticated, non-admin user is rejected with 401', async (t) => {
  const order = ownerOrder()
  const calls = stubFindById(t, () => Promise.resolve(order))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OTHER_USER_ID, isAdmin: false },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(res.statusCode, 401)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'Not authorized to view this order')
  // The lookup is still by id only: ownership is checked after the fetch.
  assert.deepEqual(calls.findById, [[ORDER_ID]])
})

test('FIXED: an admin can still read a different user\'s order', async (t) => {
  const order = ownerOrder()
  stubFindById(t, () => Promise.resolve(order))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OTHER_USER_ID, isAdmin: true },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(res.jsonCalls, 1)
  assert.equal(res.body.user.email, 'john@example.com')
})

// Fixed per m5/fixes/fix-1.md (IDOR): the ownership check now reads req.user,
// so a missing req.user surfaces as a TypeError instead of being silently
// ignored. Unreachable in production, since `protect` always sets req.user
// before this handler runs; kept to document the new failure mode.
test('FIXED: a missing req.user throws a TypeError instead of being ignored', async (t) => {
  const order = ownerOrder()
  const calls = stubFindById(t, () => Promise.resolve(order))

  const req = { params: { id: ORDER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof TypeError)
  assert.match(nextError.message, /Cannot read propert(y|ies) of undefined/)
  assert.equal(calls.findById.length, 1)
  assert.equal(calls.findById[0].length, 1)
  assert.equal(calls.findById[0][0], ORDER_ID)
})

test('edge case: missing record produces 404 "Order not found"', async (t) => {
  const calls = stubFindById(t, () => Promise.resolve(null))

  const req = { params: { id: ORDER_ID }, user: { _id: OWNER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(res.statusCode, 404)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'Order not found')
  assert.deepEqual(calls.populate, [['user', 'name email']])
})

test('edge case: an empty :id segment is still forwarded to findById verbatim', async (t) => {
  // Express gives `''` for `/api/orders/%20`-style input after trimming upstream;
  // the handler does no validation of its own, so Mongoose is what rejects it.
  const castError = new Error(
    'Cast to ObjectId failed for value "" (type string) at path "_id" for model "Order"'
  )
  castError.name = 'CastError'
  const calls = stubFindById(t, () => Promise.reject(castError))

  const req = { params: { id: '' }, user: { _id: OWNER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.deepEqual(calls.findById, [['']])
  assert.equal(nextCalls, 1)
  assert.equal(nextError, castError)
  assert.equal(res.jsonCalls, 0)
  // No res.status(...) call happened, so errorMiddleware maps this to 500, not 400.
  assert.equal(res.statusCode, 200)
})

test('error path: a database failure is passed to next() with res left at 200', async (t) => {
  const dbError = new Error('connection to mongo timed out')
  stubFindById(t, () => Promise.reject(dbError))

  const req = { params: { id: ORDER_ID }, user: { _id: OWNER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 1)
  assert.equal(nextError, dbError)
  assert.equal(nextError.message, 'connection to mongo timed out')
  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  // errorHandler turns statusCode 200 into 500 for this case.
  assert.equal(res.statusCode, 200)
})
