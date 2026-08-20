#!/usr/bin/env node
/**
 * MCP-обвязка над состоянием заказа ProShop.
 *
 * Здесь только регистрация инструментов, схемы и описания. Ни одной проверки перехода
 * и ни одного обновления отметки времени в этом файле нет: всё это живёт в ./orderLogic.js.
 * Удалите отсюда импорт SDK и три вызова registerTool — логика останется рабочей.
 *
 * Отладочный вывод только в stderr: stdout занят протоколом.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

import {
  OrderRuleError,
  getOrderState,
  setPaymentMethod,
  updateOrderStatus,
} from './orderLogic.js'

const orderIdSchema = z
  .string()
  .regex(
    /^([0-9a-f]{24}|[0-9a-f]{6})$/,
    'Order id must be the full 24-character hex id or its last 6 characters'
  )
  .describe(
    "Order identifier: either the full 24-character MongoDB id, for example '65f1c2a4e8b41d00127f3a91', " +
      "or just its last 6 characters, for example '7f3a91' — that is how orders are shown to people."
  )

/** Успешный ответ инструмента: JSON текстом, чтобы модель читала поля, а не пересказ. */
function ok(payload) {
  return { content: [{ type: 'text', text: JSON.stringify(payload, null, 2) }] }
}

/**
 * Отказ по правилу предметной области возвращается как isError, а не как исключение протокола:
 * модель должна увидеть текст отказа и исправиться сама.
 */
function refuse(error) {
  if (!(error instanceof OrderRuleError)) throw error
  return {
    isError: true,
    content: [{ type: 'text', text: `REFUSED (${error.code}): ${error.message}` }],
  }
}

const server = new McpServer({ name: 'proshop-orders', version: '1.0.0' })

server.registerTool(
  'get_order_state',
  {
    title: 'Read the state of a ProShop order',
    description: `Read the current state of one ProShop order: its status, its payment method, when it last changed, and which statuses it may move to right now.

Call this before any tool that changes an order, and call it again afterwards to confirm the result: the status is not stored in the order, it is derived from the isPaid / isDelivered flags, so it cannot be guessed from the order id. Do not call this tool to change anything — it is read-only, it never writes and it never touches the timestamp; use set_payment_method or update_order_status for changes.

An order status has exactly three values: 'new' (not paid), 'paid' (paid, not delivered) and 'delivered' (paid and delivered).

Returns: a JSON object with the fields orderId (full 24-character id), shortId (last 6 characters), status ('new' | 'paid' | 'delivered'), paymentMethod ('PayPal', 'Stripe' or null when it has not been chosen yet), isPaid, isDelivered, totalPrice, updatedAt (ISO 8601 timestamp of the last change) and allowedNextStatuses (array of statuses this order may move to right now; it is empty when the order is blocked or terminal).

Example: get_order_state({"orderId": "7f3a91"}) returns {"orderId": "65f1c2a4e8b41d00127f3a91", "shortId": "7f3a91", "status": "new", "paymentMethod": null, "isPaid": false, "isDelivered": false, "updatedAt": "2026-08-14T09:12:33.512Z", "allowedNextStatuses": []} — allowedNextStatuses is empty because the order has no payment method, so it cannot move to 'paid' yet.`,
    inputSchema: { orderId: orderIdSchema },
  },
  async ({ orderId }) => {
    try {
      return ok(getOrderState(orderId))
    } catch (error) {
      return refuse(error)
    }
  }
)

server.registerTool(
  'set_payment_method',
  {
    title: 'Set or clear the payment method of a ProShop order',
    description: `Set or clear the payment method of a ProShop order. The payment method is the dependency an order needs before it can be paid: an order whose paymentMethod is null cannot move to 'paid'.

You MUST NOT set or clear the payment method of an order that is already 'paid' or 'delivered': the money already moved through that method, and clearing it would leave a paid order with no payment method at all. The payment method can only be changed while the order is 'new'.

Call this when get_order_state shows "paymentMethod": null on an order that still has to be paid, or when the task is to change the chosen payment method of an order that is still 'new'. Do not call this tool to mark an order as paid: it does not change the status at all, it only unblocks the 'new' -> 'paid' transition, which is performed by update_order_status.

Allowed methods are exactly 'PayPal' and 'Stripe', case-sensitive — those are the two options the checkout screen writes.

Returns: on success, a JSON object with ok: true plus the same fields as get_order_state — orderId, shortId, status (unchanged by this tool), paymentMethod (the new value, or null after 'clear'), isPaid, isDelivered, totalPrice, updatedAt (refreshed to the moment of the change) and allowedNextStatuses. On a refused call, a text starting with REFUSED that names the current status, the rule that forbids the change and what to do instead.

Example, allowed: set_payment_method({"orderId": "7f3a91", "action": "set", "method": "PayPal"}) on an order in 'new' returns {"ok": true, "status": "new", "paymentMethod": "PayPal", "allowedNextStatuses": ["paid"]}.
Example, allowed: set_payment_method({"orderId": "b18c47", "action": "set", "method": "Stripe"}) replaces the previously chosen PayPal while the order is still 'new'.
Example, refused: set_payment_method({"orderId": "c93d05", "action": "clear"}) on an order that is already 'paid' is refused, because a paid order cannot be left without a payment method.`,
    inputSchema: {
      orderId: orderIdSchema,
      action: z
        .enum(['set', 'clear'])
        .describe(
          "What to do with the payment method: 'set' writes the value given in method, 'clear' removes the payment method and blocks the order from being paid until a new one is chosen."
        ),
      method: z
        .enum(['PayPal', 'Stripe'])
        .optional()
        .describe(
          "Payment method to write. Required when action is 'set', ignored when action is 'clear'. Case-sensitive: exactly 'PayPal' or 'Stripe'."
        ),
    },
  },
  async ({ orderId, action, method }) => {
    try {
      return ok(setPaymentMethod(orderId, action, method))
    } catch (error) {
      return refuse(error)
    }
  }
)

server.registerTool(
  'update_order_status',
  {
    title: 'Move a ProShop order to another status',
    description: `Move a ProShop order to another status, with the transition rules checked on the server.

You MUST NOT move an order from 'new' straight to 'delivered': an unpaid order is never delivered. You MUST NOT move an order to 'paid' while its paymentMethod is null: call set_payment_method first. Nothing is ever rolled back — 'paid' -> 'new' is refused, and 'delivered' is terminal, so no transition out of it is allowed.

There are exactly two allowed transitions: 'new' -> 'paid', permitted only when the payment method is set, and 'paid' -> 'delivered', permitted without conditions.

Call this when the task is the transition itself: paying an order or delivering it. Do not call this tool to find out what the status is, and do not call it to choose a payment method — reading is get_order_state, the payment method is set_payment_method. If you are not sure which status the order is in, read it first: this tool refuses a transition that does not start from the current status.

Returns: on success, a JSON object with ok: true, previousStatus, and the fields of get_order_state — orderId, shortId, status (the new one), paymentMethod, isPaid, isDelivered, totalPrice, updatedAt (refreshed to the moment of the transition) and allowedNextStatuses. On a refused transition, a text starting with REFUSED that names the current status, the requested status, the rule that forbids the transition and the tool to call to unblock it.

Example, allowed: update_order_status({"orderId": "7f3a91", "targetStatus": "paid"}) after a payment method was set returns {"ok": true, "previousStatus": "new", "status": "paid", "allowedNextStatuses": ["delivered"]}.
Example, allowed: update_order_status({"orderId": "c93d05", "targetStatus": "delivered"}) on a paid order returns {"ok": true, "previousStatus": "paid", "status": "delivered", "allowedNextStatuses": []}.
Example, refused: update_order_status({"orderId": "b18c47", "targetStatus": "delivered"}) on an order in 'new' is refused: the transition 'new' -> 'delivered' is forbidden, the order has to be moved to 'paid' first.`,
    inputSchema: {
      orderId: orderIdSchema,
      targetStatus: z
        .enum(['new', 'paid', 'delivered'])
        .describe(
          "Status the order must end up in. 'paid' requires a payment method to be set first. 'delivered' is only reachable from 'paid'. 'new' is never reachable: it is listed here only so that an attempt to roll an order back is answered with an explanation instead of a schema error."
        ),
    },
  },
  async ({ orderId, targetStatus }) => {
    try {
      return ok(updateOrderStatus(orderId, targetStatus))
    } catch (error) {
      return refuse(error)
    }
  }
)

const transport = new StdioServerTransport()
await server.connect(transport)
console.error('[proshop-orders] MCP server ready on stdio')
