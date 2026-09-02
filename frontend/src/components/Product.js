import React from 'react'
import { Link } from 'react-router-dom'
import { Card } from 'react-bootstrap'
import Rating from './Rating'

const Product = ({ product }) => {
  return (
    <Card className='product-card my-3'>
      <Link to={`/product/${product._id}`}>
        {/* Ссылка вокруг одной картинки берёт доступное имя из alt: без него
            axe даёт image-alt (critical) и link-name (serious). */}
        <Card.Img src={product.image} alt={product.name} variant='top' />
      </Link>

      <Card.Body>
        <Link to={`/product/${product._id}`}>
          {/* Название это заголовок карточки, а не «крупный текст»: h2 после h1 экрана
              не пропускает уровень. Ступень та же, body-md весом 600, её задаёт index.css. */}
          <Card.Title as='h2'>{product.name}</Card.Title>
        </Link>

        <Card.Text as='div'>
          <Rating
            value={product.rating}
            text={`${product.numReviews} reviews`}
          />
        </Card.Text>

        <Card.Text as='div'>
          <strong>${product.price}</strong>
        </Card.Text>
      </Card.Body>
    </Card>
  )
}

export default Product
