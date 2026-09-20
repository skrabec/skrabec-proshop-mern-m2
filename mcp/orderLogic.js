/**
 * Бизнес-логика состояния заказа ProShop.
 *
 * Здесь нет ни одного импорта из MCP SDK: этот модуль вызывается как обычный модуль
 * (`import { updateOrderStatus } from './orderLogic.js'`). Дашборд (модуль 4) сюда не обратился:
 * он ходит напрямую в GET/PUT /api/orders* через свой redux-thunk и держит независимую копию
 * этих правил в frontend/src/utils/orderStatus.js. Источник данных при этом общий: этот модуль
 * читает и пишет ту же MongoDB через тот же Mongoose-модуль ../backend/models/orderModel.js,
 * а не свою копию (до модуля 6 источником был mcp/data/orders.json, см. git-историю и m3-report.md).
 *
 * Состояние заказа в модели проекта (backend/models/orderModel.js) отдельным полем не хранится:
 * оно выражено парой булевых флагов isPaid / isDelivered. Три статуса выводятся из них.
 */

import Order from '../backend/models/orderModel.js'

export const STATUSES = ['new', 'paid', 'delivered']
export const PAYMENT_METHODS = ['PayPal', 'Stripe']
export const ORDER_ID_PATTERN = /^([0-9a-f]{24}|[0-9a-f]{6})$/

/** Разрешённые переходы. Всё, чего здесь нет, запрещено. */
const ALLOWED_TRANSITIONS = {
  new: ['paid'],
  paid: ['delivered'],
  delivered: [],
}

/**
 * Отказ по правилу предметной области, а не по технической причине.
 * Текст сообщения — часть контракта: по нему модель понимает, что сделать дальше.
 */
export class OrderRuleError extends Error {
  constructor(message, code) {
    super(message)
    this.name = 'OrderRuleError'
    this.code = code
  }
}

// --- правила ---------------------------------------------------------------

/** Статус заказа выводится из флагов; четвёртая комбинация недопустима. */
export function deriveStatus(order) {
  if (order.isPaid && order.isDelivered) return 'delivered'
  if (order.isPaid && !order.isDelivered) return 'paid'
  if (!order.isPaid && !order.isDelivered) return 'new'
  throw new OrderRuleError(
    `Order ${shortId(order._id)} has isPaid=false and isDelivered=true. ` +
      `That combination is not a valid order state: an order cannot be delivered before it is paid. ` +
      `The data is corrupted and no tool can fix it.`,
    'CORRUPTED_STATE'
  )
}

/** Куда заказ может уйти прямо сейчас, с учётом зависимости. */
export function allowedNextStatuses(order) {
  const status = deriveStatus(order)
  return ALLOWED_TRANSITIONS[status].filter((next) => {
    if (next === 'paid') return Boolean(order.paymentMethod)
    return true
  })
}

export function shortId(id) {
  return String(id).slice(-6)
}

/** Проверяет переход и объясняет отказ так, чтобы вызывающая сторона исправилась сама. */
export function assertTransitionAllowed(order, targetStatus) {
  const current = deriveStatus(order)
  const id = shortId(order._id)

  if (!STATUSES.includes(targetStatus)) {
    throw new OrderRuleError(
      `Unknown target status '${targetStatus}'. Allowed statuses: ${STATUSES.join(', ')}.`,
      'UNKNOWN_STATUS'
    )
  }

  if (current === targetStatus) {
    throw new OrderRuleError(
      `Order ${id} is already '${current}', so there is nothing to change. ` +
        `Call read_order_state if you only need to confirm the current state.`,
      'SAME_STATUS'
    )
  }

  if (current === 'delivered') {
    throw new OrderRuleError(
      `Transition 'delivered' -> '${targetStatus}' is forbidden for order ${id}: ` +
        `'delivered' is a terminal status and a delivered order is never rolled back. ` +
        `No tool on this server can move it out of 'delivered'.`,
      'TERMINAL_STATUS'
    )
  }

  if (current === 'paid' && targetStatus === 'new') {
    throw new OrderRuleError(
      `Transition 'paid' -> 'new' is forbidden for order ${id}: a payment is never rolled back. ` +
        `From 'paid' the only allowed transition is to 'delivered'.`,
      'FORBIDDEN_TRANSITION'
    )
  }

  if (current === 'new' && targetStatus === 'delivered') {
    const next = order.paymentMethod
      ? `Its payment method is already set to '${order.paymentMethod}', so call transition_order_status with targetStatus 'paid' first, then repeat this call.`
      : `It has no payment method yet, so call set_order_payment_method (action 'set', method 'PayPal' or 'Stripe') first, then transition_order_status to 'paid', and only then to 'delivered'.`
    throw new OrderRuleError(
      `Transition 'new' -> 'delivered' is forbidden for order ${id}: an unpaid order is never delivered. ${next}`,
      'FORBIDDEN_TRANSITION'
    )
  }

  if (current === 'new' && targetStatus === 'paid' && !order.paymentMethod) {
    throw new OrderRuleError(
      `Transition 'new' -> 'paid' is forbidden for order ${id}: the order has no payment method, ` +
        `and an order is not paid until one is chosen. ` +
        `Call set_order_payment_method with action 'set' and method 'PayPal' or 'Stripe', then repeat this call.`,
      'MISSING_DEPENDENCY'
    )
  }

  if (!ALLOWED_TRANSITIONS[current].includes(targetStatus)) {
    throw new OrderRuleError(
      `Transition '${current}' -> '${targetStatus}' is forbidden for order ${id}. ` +
        `Allowed from '${current}': ${ALLOWED_TRANSITIONS[current].join(', ') || 'nothing'}.`,
      'FORBIDDEN_TRANSITION'
    )
  }
}

/** Проверяет действие с зависимостью: способ оплаты меняется только пока заказ в 'new'. */
export function assertPaymentMethodChangeAllowed(order, action, method) {
  const current = deriveStatus(order)
  const id = shortId(order._id)

  if (action !== 'set' && action !== 'clear') {
    throw new OrderRuleError(
      `Unknown action '${action}'. Allowed actions: set, clear.`,
      'UNKNOWN_ACTION'
    )
  }

  if (action === 'set' && !PAYMENT_METHODS.includes(method)) {
    throw new OrderRuleError(
      `Parameter 'method' is required when action is 'set' and must be one of: ${PAYMENT_METHODS.join(', ')}. ` +
        `Values are case-sensitive.`,
      'INVALID_METHOD'
    )
  }

  if (current !== 'new') {
    const why =
      action === 'clear'
        ? `clearing it would leave a ${current} order with no payment method at all`
        : `the money already moved through '${order.paymentMethod}' and the method cannot be rewritten afterwards`
    throw new OrderRuleError(
      `Order ${id} is '${current}', so its payment method is frozen: ${why}. ` +
        `The payment method can only be set or cleared while the order is 'new'.`,
      'STATUS_LOCKED'
    )
  }
}

// --- операции --------------------------------------------------------------

/**
 * Находит документ заказа в MongoDB. Полный id (24 hex) идёт через findById; короткий
 * (6 hex, форма, в которой заказ показывают людям) не индексируется, поэтому сверяется
 * перебором — на демо-наборе в несколько заказов это дешевле, чем городить агрегацию.
 */
async function findOrder(orderId) {
  const value = String(orderId ?? '').trim()

  if (!ORDER_ID_PATTERN.test(value)) {
    throw new OrderRuleError(
      `'${value}' is not a valid order id. Pass either the full 24-character id ` +
        `or its last 6 characters, lowercase hex.`,
      'INVALID_ID'
    )
  }

  let order
  if (value.length === 24) {
    order = await Order.findById(value)
  } else {
    const candidates = await Order.find({}, '_id')
    const match = candidates.find((candidate) => shortId(candidate._id) === value)
    order = match ? await Order.findById(match._id) : null
  }

  if (!order) {
    throw new OrderRuleError(
      `Order '${value}' not found. Check the id with the person who gave it to you.`,
      'NOT_FOUND'
    )
  }

  return order
}

/** Единый вид заказа во всех ответах. */
export function describeOrder(order) {
  return {
    orderId: String(order._id),
    shortId: shortId(order._id),
    status: deriveStatus(order),
    paymentMethod: order.paymentMethod || null,
    isPaid: order.isPaid,
    isDelivered: order.isDelivered,
    totalPrice: order.totalPrice,
    updatedAt: order.updatedAt,
    allowedNextStatuses: allowedNextStatuses(order),
  }
}

/** Чтение состояния. Ничего не меняет и отметку времени не трогает. */
export async function getOrderState(orderId) {
  const order = await findOrder(orderId)
  return describeOrder(order)
}

/** Зависимость: проставить или снять способ оплаты. Обновляет отметку времени. */
export async function setPaymentMethod(orderId, action, method) {
  const order = await findOrder(orderId)

  assertPaymentMethodChangeAllowed(order, action, method)

  order.paymentMethod = action === 'set' ? method : null
  await order.save()

  return { ok: true, ...describeOrder(order) }
}

/** Переход между статусами. Обновляет отметку времени и флаг, стоящий за статусом. */
export async function updateOrderStatus(orderId, targetStatus) {
  const order = await findOrder(orderId)
  const previousStatus = deriveStatus(order)

  assertTransitionAllowed(order, targetStatus)

  if (targetStatus === 'paid') {
    order.isPaid = true
    order.paidAt = new Date()
  }
  if (targetStatus === 'delivered') {
    order.isDelivered = true
    order.deliveredAt = new Date()
  }
  await order.save()

  return { ok: true, previousStatus, ...describeOrder(order) }
}
