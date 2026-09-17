import test from 'node:test'
import assert from 'node:assert/strict'

import Order from '../models/orderModel.js'
import { getMyOrders, getOrders } from '../controllers/orderController.js'

// Characterization tests for GET /api/orders/myorders and GET /api/orders
// (backend/controllers/orderController.js:132-143). Both routes are unpaginated list reads;
// `getMyOrders` is `protect`-only and scoped by the query itself, `getOrders` is
// `protect, admin` with no ownership check in the handler. No production code is touched
// here: Order.find is stubbed, so no MongoDB connection is needed.

const USER_ID = '5f9a1b2c3d4e5f6a7b8c9d01'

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

// Stub for `Order.find({ user: ... })` (no `.populate` chaining in getMyOrders).
const stubPlainFind = (t, settle) => {
  const calls = []
  t.mock.method(Order, 'find', (...args) => {
    calls.push(args)
    return settle()
  })
  return calls
}

// Stub for `Order.find({}).populate('user', 'id name')` used by getOrders.
const stubPopulatedFind = (t, settle) => {
  const calls = { find: [], populate: [] }
  t.mock.method(Order, 'find', (...args) => {
    calls.find.push(args)
    return {
      populate(...populateArgs) {
        calls.populate.push(populateArgs)
        return settle()
      },
    }
  })
  return calls
}

const runMyOrders = async (req, res) => {
  let nextError = null
  let nextCalls = 0
  await getMyOrders(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

const runOrders = async (req, res) => {
  let nextError = null
  let nextCalls = 0
  await getOrders(req, res, (err) => {
    nextCalls += 1
    nextError = err
  })
  return { nextError, nextCalls }
}

test('getMyOrders: a user with no orders gets a 200 with an empty array, not a 404', async (t) => {
  const findCalls = stubPlainFind(t, () => Promise.resolve([]))

  const req = { user: { _id: USER_ID } }
  const res = createRes()

  const { nextError, nextCalls } = await runMyOrders(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.deepEqual(res.body, [])
  assert.deepEqual(findCalls, [[{ user: USER_ID }]])
})

test('getMyOrders: the query is scoped to the requesting user\'s own orders only', async (t) => {
  const ownOrder = { _id: '6f9a1b2c3d4e5f6a7b8c9d10', user: USER_ID, totalPrice: 59.99 }
  const findCalls = stubPlainFind(t, () => Promise.resolve([ownOrder]))

  const req = { user: { _id: USER_ID } }
  const res = createRes()

  await runMyOrders(req, res)

  assert.deepEqual(findCalls, [[{ user: USER_ID }]])
  assert.equal(res.body.length, 1)
  assert.equal(res.body[0]._id, '6f9a1b2c3d4e5f6a7b8c9d10')
})

test('getOrders: returns every order in the collection with the owning user populated', async (t) => {
  const orders = [
    {
      _id: '6f9a1b2c3d4e5f6a7b8c9d10',
      user: { _id: USER_ID, name: 'John Doe' },
      totalPrice: 59.99,
    },
    {
      _id: '6f9a1b2c3d4e5f6a7b8c9d11',
      user: { _id: '5f9a1b2c3d4e5f6a7b8c9d02', name: 'Jane Roe' },
      totalPrice: 129.5,
    },
  ]
  const calls = stubPopulatedFind(t, () => Promise.resolve(orders))

  const req = { user: { _id: USER_ID, isAdmin: true } }
  const res = createRes()

  const { nextError, nextCalls } = await runOrders(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.length, 2)
  assert.equal(res.body[0].user.name, 'John Doe')
  assert.equal(res.body[1].user.name, 'Jane Roe')
  assert.deepEqual(calls.find, [[{}]])
  assert.deepEqual(calls.populate, [['user', 'id name']])
})

test('getOrders: an order whose user was deleted keeps user null instead of being dropped from the list', async (t) => {
  const orphanOrder = {
    _id: '6f9a1b2c3d4e5f6a7b8c9d12',
    user: null, // populate() cannot resolve a deleted user, so it leaves this null
    totalPrice: 34.0,
  }
  stubPopulatedFind(t, () => Promise.resolve([orphanOrder]))

  const req = { user: { _id: USER_ID, isAdmin: true } }
  const res = createRes()

  const { nextError, nextCalls } = await runOrders(req, res)

  assert.equal(nextCalls, 0)
  assert.equal(nextError, null)
  assert.equal(res.statusCode, 200)
  assert.equal(res.body.length, 1)
  assert.equal(res.body[0].user, null)
  assert.equal(res.body[0]._id, '6f9a1b2c3d4e5f6a7b8c9d12')
})
