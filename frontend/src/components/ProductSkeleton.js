import React from 'react'
import { Card } from 'react-bootstrap'
import './ProductSkeleton.css'

/**
 * Заглушка карточки товара для состояния загрузки витрины.
 *
 * Повторяет геометрию Product блок в блок: изображение, название, строка рейтинга, цена,
 * с теми же отступами карточки. Иначе при доезде данных сетка перестроится, а это тот самый
 * дефект «скелетон не той формы» из блока запретов DESIGN.md.
 */
const ProductSkeleton = () => {
  return (
    <Card className='product-card my-3' aria-hidden='true'>
      <div className='ds-skeleton product-skeleton__image' />

      <Card.Body>
        <div className='ds-skeleton product-skeleton__line product-skeleton__title' />
        <div className='ds-skeleton product-skeleton__line product-skeleton__rating' />
        <div className='ds-skeleton product-skeleton__line' />
      </Card.Body>
    </Card>
  )
}

export default ProductSkeleton
