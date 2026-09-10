import test from 'node:test'
import assert from 'node:assert/strict'

import Order from '../models/orderModel.js'
import Product from '../models/productModel.js'
import { addOrderItems } from '../controllers/orderController.js'

// Characterization tests for POST /api/orders
// (backend/controllers/orderController.js:8-57, routed at backend/routes/orderRoutes.js:13
// with `protect` only). No production code is touched here: Product.find and
// Order.prototype.save are stubbed, so no MongoDB connection is needed. `new Order(...)`
// itself just builds an in-memory Mongoose document; it never talks to the database.

const USER_ID = '5f9a1b2c3d4e5f6a7b8c9d01'
const ATTACKER_SUPPLIED_USER_ID = '5f9a1b2c3d4e5f6a7b8c9d09'
const PRODUCT_ID_A = '5f9a1b2c3d4e5f6a7b8c9d20'
const MISSING_PRODUCT_ID = '5f9a1b2c3d4e5f6a7b8c9d99'

const validShippingAddress = () => ({
  address: '742 Evergreen Terrace',
  city: 'Springfield',
  postalCode: '49007',
  country: 'USA',
})

const orderItem = (overrides = {}) => ({
  name: 'Airpods Wireless Bluetooth Headphones',
  qty: 2,
  image: '/images/airpods.jpg',
  price: 89.99,
  product: PRODUCT_ID_A,
  ...overrides,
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

// Stub for `Product.find({ _id: { $in: [...] } })`.
const stubProductFind = (t, products) => {
  const calls = []
  t.mock.method(Product, 'find', (...args) => {
    calls.push(args)
    return Promise.resolve(products)
  })
  return calls
}

// Stub for `order.save()` on the real Mongoose document `new Order(...)` builds.
// Only `save` is mocked, so field defaults/casting still run for real.
const stubOrderSave = (t, settle) => {
  const calls = { count: 0, contexts: [] }
  t.mock.method(Order.prototype, 'save', function () {
    calls.count += 1
    calls.contexts.push(this)
    return settle(this)
  })
  return calls
}

// express-async-handler wraps the controller, so a thrown/rejected error becomes next(err)
// and the returned promise settles only after next has been called.
const run = async (req, res) => {
  let nextError = null
  let nextCalls = 0
  await addOrderItems(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

test('happy path: order is created with the submitted totals, and user comes from the token, not the body', async (t) => {
  const productCalls = stubProductFind(t, [
    { _id: PRODUCT_ID_A, name: 'Airpods Wireless Bluetooth Headphones', countInStock: 5 },
  ])
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [orderItem({ qty: 2 })],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 179.98,
      taxPrice: 9.0,
      shippingPrice: 0,
      totalPrice: 188.98,
      user: ATTACKER_SUPPLIED_USER_ID,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 201)
  assert.equal(res.jsonCalls, 1)
  assert.equal(saveCalls.count, 1)
  assert.equal(productCalls.length, 1)
  assert.equal(res.body.user.toString(), USER_ID)
  assert.notEqual(res.body.user.toString(), ATTACKER_SUPPLIED_USER_ID)
  assert.equal(res.body.totalPrice, 188.98)
  assert.equal(res.body.paymentMethod, 'PayPal')
})

test('edge case: an empty orderItems array is rejected with 400 before any database access', async (t) => {
  const productCalls = stubProductFind(t, [])
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 0,
      taxPrice: 0,
      shippingPrice: 0,
      totalPrice: 0,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.statusCode, 400)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'No order items')
  assert.equal(res.jsonCalls, 0)
  assert.equal(productCalls.length, 0)
  assert.equal(saveCalls.count, 0)
})

test('edge case: a missing orderItems field defaults to an empty array and still passes schema validation', async (t) => {
  const productCalls = stubProductFind(t, [])
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      // orderItems intentionally omitted from the body
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 0,
      taxPrice: 0,
      shippingPrice: 0,
      totalPrice: 0,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 201)
  assert.equal(saveCalls.count, 1)
  // The stock-check branch is never entered, so Product.find is never called.
  assert.equal(productCalls.length, 0)
  const constructedOrder = saveCalls.contexts[0]
  // Mongoose array paths default to [] rather than staying undefined, so
  // the document that reaches save() is actually valid, not doomed to fail.
  assert.equal(constructedOrder.orderItems.length, 0)
  assert.equal(constructedOrder.validateSync(), undefined)
})

test('edge case: insufficient stock for one item rejects the whole order and names the product', async (t) => {
  const productCalls = stubProductFind(t, [
    { _id: PRODUCT_ID_A, name: 'Airpods Wireless Bluetooth Headphones', countInStock: 1 },
  ])
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [orderItem({ qty: 2 })],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 179.98,
      taxPrice: 9.0,
      shippingPrice: 0,
      totalPrice: 188.98,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(res.statusCode, 400)
  assert.equal(nextCalls, 1)
  assert.ok(nextError instanceof Error)
  assert.equal(nextError.message, 'Not enough stock for Airpods Wireless Bluetooth Headphones')
  assert.equal(res.jsonCalls, 0)
  assert.equal(saveCalls.count, 0)
  assert.equal(productCalls.length, 1)
})

test('boundary: countInStock exactly equal to the requested qty still lets the order through', async (t) => {
  stubProductFind(t, [
    { _id: PRODUCT_ID_A, name: 'Airpods Wireless Bluetooth Headphones', countInStock: 2 },
  ])
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [orderItem({ qty: 2 })],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 179.98,
      taxPrice: 9.0,
      shippingPrice: 0,
      totalPrice: 188.98,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 201)
  assert.equal(saveCalls.count, 1)
})

test('edge case: an order item referencing a product id absent from the catalog skips the stock check', async (t) => {
  const productCalls = stubProductFind(t, []) // Product.find resolves with no matches at all
  const saveCalls = stubOrderSave(t, (order) => Promise.resolve(order))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [orderItem({ product: MISSING_PRODUCT_ID, qty: 2 })],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 179.98,
      taxPrice: 9.0,
      shippingPrice: 0,
      totalPrice: 188.98,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 201)
  assert.equal(saveCalls.count, 1)
  assert.equal(productCalls.length, 1)
})

test('error path: a rejected order.save() is passed to next() instead of crashing the handler', async (t) => {
  stubProductFind(t, [
    { _id: PRODUCT_ID_A, name: 'Airpods Wireless Bluetooth Headphones', countInStock: 5 },
  ])
  const dbError = new Error('connection to mongo timed out')
  const saveCalls = stubOrderSave(t, () => Promise.reject(dbError))

  const req = {
    user: { _id: USER_ID },
    body: {
      orderItems: [orderItem({ qty: 2 })],
      shippingAddress: validShippingAddress(),
      paymentMethod: 'PayPal',
      itemsPrice: 179.98,
      taxPrice: 9.0,
      shippingPrice: 0,
      totalPrice: 188.98,
    },
  }
  const res = createRes()

  const { nextError, nextCalls } = await run(req, res)

  assert.equal(saveCalls.count, 1)
  assert.equal(nextCalls, 1)
  assert.equal(nextError, dbError)
  assert.equal(nextError.message, 'connection to mongo timed out')
  assert.equal(res.jsonCalls, 0)
  // No res.status(...) call happened, so errorHandler will map this 200 to 500.
  assert.equal(res.statusCode, 200)
})
