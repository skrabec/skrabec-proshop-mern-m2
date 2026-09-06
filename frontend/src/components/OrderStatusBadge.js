import React from 'react'
import './OrderStatusBadge.css'

/**
 * Индикатор статуса заказа. Состояний наведения и фокуса у него нет по DESIGN.md:
 * это индикатор, а не контрол. Палитра трёх статусов лежит в OrderStatusBadge.css.
 */
const OrderStatusBadge = ({ status }) => {
  if (!status) {
    return (
      <span className='ds-badge ds-badge--invalid' title='isPaid=false, isDelivered=true'>
        invalid
      </span>
    )
  }

  return <span className={`ds-badge ds-badge--${status}`}>{status}</span>
}

export default OrderStatusBadge
