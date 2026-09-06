/**
 * Статус заказа и его зависимость на фронтенде.
 *
 * Порт правил из mcp/orderLogic.js без работы с файлами: те же три статуса, тот же вывод
 * статуса из пары флагов isPaid / isDelivered, та же таблица переходов и то же правило про
 * способ оплаты. Расхождение правил между MCP-сервером и дашбордом означает, что где-то
 * поменяли одно место из двух.
 */

export const STATUSES = ['new', 'paid', 'delivered']

export const PAYMENT_METHODS = ['PayPal', 'Stripe']

const ALLOWED_TRANSITIONS = {
  new: ['paid'],
  paid: ['delivered'],
  delivered: [],
}

export const shortId = (id) => String(id || '').slice(-6)

/**
 * Статус выводится из флагов. Комбинация isPaid=false и isDelivered=true недопустима:
 * в MCP-сервере она бросает ошибку целостности, здесь возвращается null, потому что
 * дашборд обязан отрисовать даже испорченную строку и показать её как испорченную.
 */
export const deriveStatus = (order) => {
  if (order.isPaid && order.isDelivered) return 'delivered'
  if (order.isPaid && !order.isDelivered) return 'paid'
  if (!order.isPaid && !order.isDelivered) return 'new'
  return null
}

/** Куда заказ может уйти прямо сейчас, с учётом зависимости. */
export const allowedNextStatuses = (order) => {
  const status = deriveStatus(order)
  if (!status) return []
  return ALLOWED_TRANSITIONS[status].filter((next) =>
    next === 'paid' ? Boolean(order.paymentMethod) : true
  )
}

/** Зависимость: способ оплаты меняется и снимается только пока заказ в 'new'. */
export const canChangePaymentMethod = (order) => deriveStatus(order) === 'new'

/** Человеческое объяснение того, почему зависимость заморожена или чего не хватает. */
export const describeDependency = (order) => {
  const status = deriveStatus(order)

  if (!status) {
    return 'Data integrity error: delivered without payment'
  }

  if (status !== 'new') {
    return `Frozen: the order is ${status} and its payment method cannot be rewritten`
  }

  return order.paymentMethod
    ? 'Editable while the order is new'
    : 'Not chosen yet, so the order cannot move to paid'
}
