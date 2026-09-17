#!/usr/bin/env node
/**
 * MCP-обвязка над состоянием заказа ProShop.
 *
 * Здесь только регистрация инструментов, схемы и описания. Ни одной проверки перехода
 * и ни одного обновления отметки времени в этом файле нет: всё это живёт в ./orderLogic.js.
 * Удалите отсюда импорт SDK и три вызова registerTool — логика останется рабочей.
 *
 * Транспорт: потоковый HTTP (Streamable HTTP), без сессий. Сервер слушает TCP-порт и
 * отвечает на POST/GET/DELETE /mcp как обычный сетевой сервис — n8n подключается к нему
 * по адресу, а не по stdio. createServer() собирает новый McpServer на каждый запрос,
 * потому что orderLogic.js и так читает и пишет MongoDB на каждый вызов через Mongoose
 * (../backend/models/orderModel.js) и общего состояния между запросами не держит; это же
 * исключает гонки между параллельными запросами за один и тот же transport.
 *
 * На том же Express-приложении дополнительно подняты плоские REST-эндпоинты, по одному
 * на инструмент (GET/POST /orders/...) — под ноду n8n-nodes-base.httpRequestTool, которая
 * не говорит по MCP. Оба слоя вызывают один и тот же ./orderLogic.js.
 */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { createMcpExpressApp } from '@modelcontextprotocol/sdk/server/express.js'
import { z } from 'zod'
import mongoose from 'mongoose'
import dotenv from 'dotenv'

dotenv.config()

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

function createServer() {
  const server = new McpServer({ name: 'proshop-orders', version: '1.0.0' })

  server.registerTool(
    'read_order_state',
    {
      title: 'Read the state of a ProShop order',
      description: `Read the stored state of one ProShop order: its status, its payment method, its timestamp and the transitions it may make right now.

Call this before any tool that changes an order, and again after the change to confirm the result. The status is not a stored field — it is derived from the isPaid / isDelivered flags — so it cannot be inferred from the order id, from the user's wording, or from an earlier answer in this conversation.

Do not call this tool to change anything: it is read-only, it never writes and it never advances updatedAt. To choose a payment method call set_order_payment_method; to move the order between statuses call transition_order_status. This tool takes exactly one order and there is no tool that lists or searches orders: if the task does not name one, ask the user for the id instead of guessing.

Input: orderId (required) — the full 24-character hex id, or its last 6 characters, which is the form orders are shown in. Nothing else is accepted.

Returns: a JSON object.
  orderId — full 24-character id.
  shortId — last 6 characters.
  status — 'new' (not paid), 'paid' (paid, not delivered), 'delivered' (paid and delivered).
  paymentMethod — 'PayPal', 'Stripe', or null when none has been chosen. null means the order cannot move to 'paid' yet.
  isPaid, isDelivered — the two booleans the status is derived from.
  totalPrice — order total in USD.
  updatedAt — ISO 8601 in UTC, ending in 'Z': the moment the order last changed.
  allowedNextStatuses — statuses reachable right now. An empty array means no transition is possible at all, either because a dependency is missing or because the order is terminal. It never means the order is missing.

Failures: a text starting with REFUSED and a code — NOT_FOUND (no order with that id; the answer does not list the ids the server knows, ask the user for the right one), INVALID_ID (the id is not 24 or 6 lowercase hex characters), or CORRUPTED_STATE (the stored flags are isPaid false with isDelivered true, so no status can be derived: the data is inconsistent, no tool on this server can repair it, stop and report to the user). Every refusal from this server is permanent: the same arguments will never succeed on retry, so change the arguments instead of repeating the call.

Example: read_order_state({"orderId": "7f3a91"}) -> {"orderId": "65f1c2a4e8b41d00127f3a91", "shortId": "7f3a91", "status": "new", "paymentMethod": null, "isPaid": false, "isDelivered": false, "totalPrice": 149.98, "updatedAt": "2026-08-14T09:12:33.512Z", "allowedNextStatuses": []} — the array is empty because no payment method has been chosen, not because the order is finished.`,
      inputSchema: { orderId: orderIdSchema },
    },
    async ({ orderId }) => {
      try {
        return ok(await getOrderState(orderId))
      } catch (error) {
        return refuse(error)
      }
    }
  )

  server.registerTool(
    'set_order_payment_method',
    {
      title: 'Set or clear the payment method of a ProShop order',
      description: `Set or clear the payment method of a ProShop order. The payment method is the dependency the order needs before it can be paid: while it is null, the order cannot move to 'paid'.

You MUST NOT set or clear the payment method of an order that is already 'paid' or 'delivered'. The money moved through the method recorded there, and clearing it would leave a paid order with no payment method at all. The method can only be changed while the order is 'new'.

Call this when read_order_state returned "paymentMethod": null on an order that still has to be paid, or when the task is to change the method of an order that is still 'new'. Writing the method that is already stored is allowed and simply advances updatedAt; clearing an order that has no method is allowed too and does the same.

Do not call this tool to mark an order as paid: it does not touch status, isPaid or paidAt. It only unblocks the 'new' -> 'paid' transition, which transition_order_status performs. Do not call it to find out which method is stored — that is read_order_state.

Input:
  orderId (required) — full 24-character hex id or its last 6 characters.
  action (required) — 'set' writes the value from method, 'clear' removes it.
  method — required when action is 'set', ignored when action is 'clear'. Exactly 'PayPal' or 'Stripe', case-sensitive: 'paypal' is rejected by the schema. The schema cannot express "required only when action is 'set'", so omitting it with action 'set' comes back as REFUSED (INVALID_METHOD) from the server rather than as a schema error.

Returns: on success a JSON object with ok: true and the fields of read_order_state. status is present and is unchanged by this call. paymentMethod holds the new value, or null after 'clear'. updatedAt is advanced to the moment of the write, ISO 8601 in UTC. allowedNextStatuses becomes ["paid"] after a successful 'set' on a 'new' order and [] after a 'clear'.

Failures: a text starting with REFUSED and a code — STATUS_LOCKED (the order is not 'new'), INVALID_METHOD (method missing or not one of the two), NOT_FOUND, INVALID_ID. All refusals are permanent; retrying with the same arguments will not succeed.

Example, allowed: set_order_payment_method({"orderId": "7f3a91", "action": "set", "method": "PayPal"}) on a 'new' order -> {"ok": true, "status": "new", "paymentMethod": "PayPal", "updatedAt": "2026-08-21T15:07:30.406Z", "allowedNextStatuses": ["paid"]}.
Example, allowed: set_order_payment_method({"orderId": "b18c47", "action": "set", "method": "Stripe"}) replaces the previously chosen PayPal while the order is still 'new'.
Example, refused: set_order_payment_method({"orderId": "c93d05", "action": "clear"}) on an order that is already 'paid' -> REFUSED (STATUS_LOCKED): a paid order cannot be left without a payment method.`,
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
        return ok(await setPaymentMethod(orderId, action, method))
      } catch (error) {
        return refuse(error)
      }
    }
  )

  server.registerTool(
    'transition_order_status',
    {
      title: 'Move a ProShop order to another status',
      description: `Move a ProShop order to another status, with the transition rules enforced on the server.

You MUST NOT move an order from 'new' to 'delivered': an unpaid order is never delivered. You MUST NOT move an order to 'paid' while its payment method is null: call set_order_payment_method first. Nothing is ever rolled back — 'paid' -> 'new' is refused, and 'delivered' is terminal, so no transition leaves it.

Exactly two transitions are allowed: 'new' -> 'paid', permitted only when a payment method is set, and 'paid' -> 'delivered', permitted unconditionally.

Call this when the transition itself is the task: money received, or goods handed over. Moving an order to 'paid' asserts that the money for it actually arrived; the server records that claim and cannot verify it, so do not move an order to 'paid' merely to unblock 'delivered' — if the task only mentions shipping or a courier, ask whether payment was received before calling. Do not call this tool to read the status (read_order_state) or to choose a payment method (set_order_payment_method). Calling it with the status the order is already in is refused, not treated as a no-op.

Input:
  orderId (required) — full 24-character hex id or its last 6 characters.
  targetStatus (required) — 'paid' or 'delivered'. The value 'new' is accepted by the schema only so that a rollback attempt gets an explanation instead of a schema error; it is always refused.

Side effects beyond the status: 'paid' sets isPaid and stamps paidAt; 'delivered' sets isDelivered and stamps deliveredAt; both advance updatedAt. All timestamps are ISO 8601 in UTC, ending in 'Z'. A refused transition writes nothing at all and leaves updatedAt untouched, so a refusal never leaves the order half-changed.

Returns: on success a JSON object with ok: true, previousStatus, and the fields of read_order_state, where status is the new one and allowedNextStatuses shows what is reachable next ([] after 'delivered').

Failures: a text starting with REFUSED and a code — FORBIDDEN_TRANSITION, MISSING_DEPENDENCY (no payment method), TERMINAL_STATUS, SAME_STATUS, NOT_FOUND, INVALID_ID. The text names the current status, the requested one, the rule that forbids it and the call that unblocks it. All refusals are permanent; do not retry with the same arguments.

Example, allowed: transition_order_status({"orderId": "7f3a91", "targetStatus": "paid"}) after a payment method was set -> {"ok": true, "previousStatus": "new", "status": "paid", "paymentMethod": "PayPal", "updatedAt": "2026-08-21T15:07:33.856Z", "allowedNextStatuses": ["delivered"]}.
Example, allowed: transition_order_status({"orderId": "c93d05", "targetStatus": "delivered"}) on a paid order -> {"ok": true, "previousStatus": "paid", "status": "delivered", "allowedNextStatuses": []}.
Example, refused: transition_order_status({"orderId": "b18c47", "targetStatus": "delivered"}) on an order in 'new' -> REFUSED (FORBIDDEN_TRANSITION): an unpaid order is never delivered, move it to 'paid' first.`,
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
        return ok(await updateOrderStatus(orderId, targetStatus))
      } catch (error) {
        return refuse(error)
      }
    }
  )

  return server
}

const HOST = process.env.MCP_HTTP_HOST ?? '0.0.0.0'
const PORT = Number(process.env.MCP_HTTP_PORT ?? 3001)

const app = createMcpExpressApp({ host: HOST })

app.post('/mcp', async (req, res) => {
  const server = createServer()
  try {
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined })
    res.on('close', () => {
      transport.close()
      server.close()
    })
    await server.connect(transport)
    await transport.handleRequest(req, res, req.body)
  } catch (error) {
    console.error('[proshop-orders] error handling MCP request:', error)
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: '2.0',
        error: { code: -32603, message: 'Internal server error' },
        id: null,
      })
    }
  }
})

app.get('/mcp', (req, res) => {
  res.writeHead(405).end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    })
  )
})

app.delete('/mcp', (req, res) => {
  res.writeHead(405).end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: -32000, message: 'Method not allowed.' },
      id: null,
    })
  )
})

/**
 * Плоские REST-эндпоинты поверх той же orderLogic.js — по одному на инструмент.
 *
 * n8n-nodes-base.httpRequestTool — единственная нода HTTP Request, которая подключается к
 * AI Agent связью ai_tool (обычная n8n-nodes-base.httpRequest эту связь не поддерживает и
 * агенту не видна), но описание инструмента и его параметры она берёт из полей самой ноды,
 * а не по протоколу — поэтому агенту не нужен ни MCP, ни JSON-RPC: обычный JSON по HTTP.
 */
function httpStatusForCode(code) {
  if (code === 'INVALID_ID' || code === 'INVALID_METHOD' || code === 'UNKNOWN_ACTION' || code === 'UNKNOWN_STATUS') {
    return 400
  }
  if (code === 'NOT_FOUND') return 404
  return 409
}

function sendRuleError(res, error) {
  if (!(error instanceof OrderRuleError)) throw error
  res.status(httpStatusForCode(error.code)).json({ error: { code: error.code, message: error.message } })
}

app.get('/orders/:orderId', async (req, res) => {
  try {
    res.json(await getOrderState(req.params.orderId))
  } catch (error) {
    sendRuleError(res, error)
  }
})

app.post('/orders/:orderId/payment-method', async (req, res) => {
  try {
    const { action, method } = req.body ?? {}
    res.json(await setPaymentMethod(req.params.orderId, action, method))
  } catch (error) {
    sendRuleError(res, error)
  }
})

app.post('/orders/:orderId/status', async (req, res) => {
  try {
    const { targetStatus } = req.body ?? {}
    res.json(await updateOrderStatus(req.params.orderId, targetStatus))
  } catch (error) {
    sendRuleError(res, error)
  }
})

// eslint-disable-next-line no-unused-vars
app.use((error, req, res, next) => {
  console.error('[proshop-orders] unhandled error:', error)
  if (res.headersSent) return
  res.status(400).json({ error: { code: 'BAD_REQUEST', message: error.message } })
})

try {
  await mongoose.connect(process.env.MONGO_URI)
  console.error('[proshop-orders] connected to MongoDB')
} catch (error) {
  console.error(`[proshop-orders] MongoDB connection failed: ${error.message}`)
  process.exit(1)
}

app.listen(PORT, HOST, () => {
  console.error(`[proshop-orders] MCP server listening on http://${HOST}:${PORT}/mcp`)
})
