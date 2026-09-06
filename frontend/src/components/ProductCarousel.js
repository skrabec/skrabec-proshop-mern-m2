import React, { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import Loader from './Loader'
import Message from './Message'
import { listTopProducts } from '../actions/productActions'
import './ProductCarousel.css'

/**
 * Карусель витрины со своей разметкой.
 *
 * Carousel из react-bootstrap 1.6 гоняет слайды через Transition, а тот зовёт удалённый
 * в React 19 findDOMNode: страница гасла в белое через пять секунд после первого показа,
 * на первой же автопрокрутке. Здесь слайд сменяется сменой состояния, без Transition
 * и без анимации: список анимируемых свойств в DESIGN.md закрыт, и подвижки слайда в нём нет.
 */

// Шаг автопрокрутки. Это поведение компонента, а не значение стиля, поэтому в :root оно
// не попадает: описано в секции Carousel DESIGN.md и лежит в tokens.json группой duration.
const AUTOPLAY_INTERVAL = 5000

const ProductCarousel = () => {
  const dispatch = useDispatch()

  const [index, setIndex] = useState(0)
  const [paused, setPaused] = useState(false)

  const productTopRated = useSelector((state) => state.productTopRated)
  const { loading, error, products } = productTopRated

  useEffect(() => {
    dispatch(listTopProducts())
  }, [dispatch])

  const count = products ? products.length : 0

  // Список может смениться под уже выбранным слайдом, тогда индекс окажется за его концом.
  useEffect(() => {
    setIndex((current) => (count === 0 ? 0 : current % count))
  }, [count])

  const show = useCallback(
    (next) => {
      if (count === 0) return
      setIndex(((next % count) + count) % count)
    },
    [count]
  )

  useEffect(() => {
    if (paused || count < 2) return undefined
    // Автопрокрутка это движение, и при prefers-reduced-motion её не должно быть совсем:
    // гасить в CSS здесь нечего, слайды сменяются без перехода.
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return undefined

    const timer = setInterval(
      () => setIndex((current) => (current + 1) % count),
      AUTOPLAY_INTERVAL
    )

    return () => clearInterval(timer)
  }, [paused, count])

  if (loading) return <Loader />
  if (error) return <Message variant='danger'>{error}</Message>
  if (count === 0) return null

  const active = Math.min(index, count - 1)
  const product = products[active]

  const onKeyDown = (event) => {
    if (count < 2) return

    if (event.key === 'ArrowLeft') {
      event.preventDefault()
      show(active - 1)
    } else if (event.key === 'ArrowRight') {
      event.preventDefault()
      show(active + 1)
    }
  }

  return (
    <section
      className='product-carousel'
      aria-roledescription='carousel'
      aria-label='Top rated products'
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      onKeyDown={onKeyDown}
    >
      <div
        className='product-carousel__viewport'
        role='group'
        aria-roledescription='slide'
        aria-label={`${active + 1} of ${count}`}
        // Пока карусель крутится сама, объявлять каждый слайд навязчиво; на паузе,
        // то есть когда слайды листает человек, смена объявляется.
        aria-live={paused ? 'polite' : 'off'}
      >
        <Link className='product-carousel__slide' to={`/product/${product._id}`}>
          <span className='product-carousel__caption'>
            {product.name} (${product.price})
          </span>
          <img
            className='product-carousel__image'
            src={product.image}
            alt={product.name}
          />
        </Link>
      </div>

      {count > 1 && (
        <>
          <button
            type='button'
            className='product-carousel__control product-carousel__control--prev'
            aria-label='Previous product'
            onClick={() => show(active - 1)}
          >
            <i className='fas fa-chevron-left' aria-hidden='true'></i>
          </button>

          <button
            type='button'
            className='product-carousel__control product-carousel__control--next'
            aria-label='Next product'
            onClick={() => show(active + 1)}
          >
            <i className='fas fa-chevron-right' aria-hidden='true'></i>
          </button>

          <div className='product-carousel__dots'>
            {products.map((item, position) => (
              <button
                key={item._id}
                type='button'
                className='product-carousel__dot'
                aria-label={`Show ${item.name}`}
                aria-current={position === active}
                onClick={() => show(position)}
              >
                <span
                  className={
                    position === active
                      ? 'product-carousel__bar product-carousel__bar--active'
                      : 'product-carousel__bar'
                  }
                />
              </button>
            ))}
          </div>
        </>
      )}
    </section>
  )
}

export default ProductCarousel
