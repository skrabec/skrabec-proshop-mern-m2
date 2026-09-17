import test from 'node:test'
import assert from 'node:assert/strict'

import router from '../routes/orderRoutes.js'

// Regression test for the route registration order documented in
// docs/specs/orderController-spec.md (edge case 20, orderRoutes.js:14-15): '/myorders' must
// be declared before the generic '/:id' route, or Express would match
// GET /api/orders/myorders as GET /api/orders/:id with id === 'myorders' and dispatch to
// getOrderById instead of getMyOrders. No production code is touched, and no HTTP server or
// MongoDB connection is needed: this inspects the router's own layer stack.

test('routing: GET /myorders is registered before the generic GET /:id route', () => {
  const routePaths = router.stack
    .filter((layer) => layer.route)
    .map((layer) => layer.route.path)

  const myOrdersIndex = routePaths.indexOf('/myorders')
  const idIndex = routePaths.indexOf('/:id')

  assert.notEqual(myOrdersIndex, -1)
  assert.notEqual(idIndex, -1)
  assert.ok(
    myOrdersIndex < idIndex,
    `expected '/myorders' (index ${myOrdersIndex}) before '/:id' (index ${idIndex}), got order: ${routePaths.join(', ')}`
  )
})
