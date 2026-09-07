import test from 'node:test'
import assert from 'node:assert/strict'

import Order from '../models/orderModel.js'
import { updateOrderToPaid } from '../controllers/orderController.js'

// Characterization tests for PUT /api/orders/:id/pay
// (backend/controllers/orderController.js:79-99, routed at backend/routes/orderRoutes.js:16
// with only `protect`, no `admin` and no ownership check).
// They lock in the CURRENT behaviour of the handler, including the behaviour that is wrong.
// No production code is touched: Order.findById and order.save are stubbed, so no MongoDB
// connection is needed.

const OWNER_ID = '5f9a1b2c3d4e5f6a7b8c9d01'
const OTHER_USER_ID = '5f9a1b2c3d4e5f6a7b8c9d02'
const ORDER_ID = '6f9a1b2c3d4e5f6a7b8c9d10'
const FIXED_NOW = 1_700_000_000_000

const unpaidOrder = () => ({
  _id: ORDER_ID,
  user: OWNER_ID,
  totalPrice: 199.98,
  isPaid: false,
  paidAt: undefined,
  paymentResult: undefined,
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

// Stub for `Order.findById(id)` (no `.populate` chaining in this handler).
// `settle` decides whether the awaited query resolves or rejects.
const stubFindById = (t, settle) => {
  const calls = []
  t.mock.method(Order, 'findById', (...args) => {
    calls.push(args)
    return settle()
  })
  return calls
}

// Wraps a plain order object with a mockable `save()` that mutates-and-returns `this`,
// mirroring a Mongoose document closely enough for this handler's needs.
const withSave = (t, order, settle) => {
  const saveCalls = { count: 0 }
  order.save = t.mock.fn(() => {
    saveCalls.count += 1
    return settle(order)
  })
  return saveCalls
}

// express-async-handler wraps the controller, so a thrown/rejected error becomes next(err)
// and the returned promise settles only after next has been called.
const run = async (req, res) => {
  let nextError = null
  let nextCalls = 0
  await updateOrderToPaid(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

test('happy path: an authenticated caller marks an order paid with a well-formed PayPal payload', async (t) => {
  t.mock.method(Date, 'now', () => FIXED_NOW)
  const order = unpaidOrder()
  const findByIdCalls = stubFindById(t, () => Promise.resolve(order))
  const saveCalls = withSave(t, order, (o) => Promise.resolve(o))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OWNER_ID },
    body: {
      id: 'PAYID-ABC123',
      status: 'COMPLETED',
      update_time: '2026-09-07T12:00:00Z',
      payer: { email_address: 'buyer@example.com' },
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(res.jsonCalls, 1)
  assert.equal(saveCalls.count, 1)
  assert.deepEqual(findByIdCalls, [[ORDER_ID]])
  assert.equal(res.body.isPaid, true)
  assert.equal(res.body.paidAt, FIXED_NOW)
  assert.deepEqual(res.body.paymentResult, {
    id: 'PAYID-ABC123',
    status: 'COMPLETED',
    update_time: '2026-09-07T12:00:00Z',
    email_address: 'buyer@example.com',
  })
})

// ---------------------------------------------------------------------------
// THIS IS THE TEST FOR THE BEHAVIOUR I AM ABOUT TO CHANGE (missing authorization).
// It asserts today's behaviour, not the desired one: the handler never reads req.user
// and the route only applies `protect` (no `admin`, no ownership check), so ANY
// authenticated user can mark ANY OTHER user's order as paid. After the fix this test
// must fail and be rewritten to expect 401/403 for a non-owner, non-admin caller.
// ---------------------------------------------------------------------------
test('CURRENT (WRONG) BEHAVIOUR: a non-owner, non-admin user can mark someone else\'s order paid', async (t) => {
  t.mock.method(Date, 'now', () => FIXED_NOW)
  const order = unpaidOrder() // order.user === OWNER_ID
  stubFindById(t, () => Promise.resolve(order))
  const saveCalls = withSave(t, order, (o) => Promise.resolve(o))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OTHER_USER_ID, isAdmin: false },
    body: {
      id: 'PAYID-ATTACKER',
      status: 'COMPLETED',
      update_time: '2026-09-07T12:00:00Z',
      payer: { email_address: 'attacker@example.com' },
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(saveCalls.count, 1)
  // The stranger's request is trusted at face value: the order the owner never paid for
  // is now flagged paid, stamped with the attacker's own PayPal payer email.
  assert.equal(res.body.isPaid, true)
  assert.equal(res.body.paymentResult.email_address, 'attacker@example.com')
  assert.equal(order.user, OWNER_ID) // ownership never checked against req.user
})

test('edge case: missing order produces 404 "Order not found" and never calls save', async (t) => {
  stubFindById(t, () => Promise.resolve(null))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OWNER_ID },
    body: {
      id: 'PAYID-ABC123',
      status: 'COMPLETED',
      update_time: '2026-09-07T12:00:00Z',
      payer: { email_address: 'buyer@example.com' },
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(res.statusCode, 404)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'Order not found')
})

test('edge case: a body without `payer` throws a TypeError before save is ever called', async (t) => {
  const order = unpaidOrder()
  stubFindById(t, () => Promise.resolve(order))
  const saveCalls = withSave(t, order, (o) => Promise.resolve(o))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OWNER_ID },
    // No `payer` key: the handler reads `req.body.payer.email_address` unguarded.
    body: { id: 'PAYID-ABC123', status: 'COMPLETED', update_time: '2026-09-07T12:00:00Z' },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof TypeError)
  assert.match(nextError.message, /email_address/)
  assert.equal(saveCalls.count, 0)
  assert.equal(res.jsonCalls, 0)
  // No res.status(...) was ever called, so errorHandler will map this 200 to 500.
  assert.equal(res.statusCode, 200)
})

test('error path: order.save() rejecting is passed to next() with res left at 200', async (t) => {
  const order = unpaidOrder()
  stubFindById(t, () => Promise.resolve(order))
  const dbError = new Error('connection to mongo timed out')
  const saveCalls = withSave(t, order, () => Promise.reject(dbError))

  const req = {
    params: { id: ORDER_ID },
    user: { _id: OWNER_ID },
    body: {
      id: 'PAYID-ABC123',
      status: 'COMPLETED',
      update_time: '2026-09-07T12:00:00Z',
      payer: { email_address: 'buyer@example.com' },
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(saveCalls.count, 1)
  assert.equal(nextCalls, 1)
  assert.equal(nextError, dbError)
  assert.equal(nextError.message, 'connection to mongo timed out')
  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(res.statusCode, 200)
})
