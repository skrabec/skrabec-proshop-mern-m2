import test from 'node:test'
import assert from 'node:assert/strict'

import Order from '../models/orderModel.js'
import { updateOrderToDelivered } from '../controllers/orderController.js'

// Characterization tests for PUT /api/orders/:id/deliver
// (backend/controllers/orderController.js:113-127, routed at backend/routes/orderRoutes.js:17
// with `protect, admin`; access is enforced by the route middleware, not the handler).
// No production code is touched here: Order.findById and order.save are stubbed, so no
// MongoDB connection is needed.

const ORDER_ID = '6f9a1b2c3d4e5f6a7b8c9d10'
const FIXED_NOW = 1_700_000_000_000

const unpaidUndeliveredOrder = () => ({
  _id: ORDER_ID,
  user: '5f9a1b2c3d4e5f6a7b8c9d01',
  totalPrice: 199.98,
  isPaid: false,
  paidAt: undefined,
  isDelivered: false,
  deliveredAt: undefined,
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
const stubFindById = (t, settle) => {
  const calls = []
  t.mock.method(Order, 'findById', (...args) => {
    calls.push(args)
    return settle()
  })
  return calls
}

// Wraps a plain order object with a mockable `save()` that mutates-and-returns `this`.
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
  await updateOrderToDelivered(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

test('edge case: an order that was never marked paid is still delivered without error, since the handler checks no state machine', async (t) => {
  t.mock.method(Date, 'now', () => FIXED_NOW)
  const order = unpaidUndeliveredOrder()
  const findByIdCalls = stubFindById(t, () => Promise.resolve(order))
  const saveCalls = withSave(t, order, (o) => Promise.resolve(o))

  const req = { params: { id: ORDER_ID }, user: { _id: '5f9a1b2c3d4e5f6a7b8c9d01', isAdmin: true } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(saveCalls.count, 1)
  assert.deepEqual(findByIdCalls, [[ORDER_ID]])
  assert.equal(res.body.isDelivered, true)
  assert.equal(res.body.deliveredAt, FIXED_NOW)
  // isPaid is left untouched: this handler does not enforce "paid before delivered".
  assert.equal(res.body.isPaid, false)
})

test('edge case: missing order produces 404 "Order not found" and never calls save', async (t) => {
  const findByIdCalls = stubFindById(t, () => Promise.resolve(null))

  const req = { params: { id: ORDER_ID }, user: { _id: '5f9a1b2c3d4e5f6a7b8c9d01', isAdmin: true } }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.jsonCalls, 0)
  assert.equal(res.body, undefined)
  assert.equal(res.statusCode, 404)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'Order not found')
  assert.deepEqual(findByIdCalls, [[ORDER_ID]])
})
