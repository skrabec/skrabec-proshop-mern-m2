import React, { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { Row, Col } from 'react-bootstrap'
import Product from '../components/Product'
import ProductSkeleton from '../components/ProductSkeleton'
import Message from '../components/Message'
import Paginate from '../components/Paginate'
import ProductCarousel from '../components/ProductCarousel'
import Meta from '../components/Meta'
import { listProducts } from '../actions/productActions'

// Шесть заглушек: столько же карточек, сколько DESIGN.md требует показывать
// в состоянии загрузки сетки товаров.
const SKELETON_CARDS = [0, 1, 2, 3, 4, 5]

const HomeScreen = ({ match }) => {
  const keyword = match.params.keyword

  const pageNumber = match.params.pageNumber || 1

  const dispatch = useDispatch()

  const productList = useSelector((state) => state.productList)
  const { loading, error, products, page, pages } = productList

  useEffect(() => {
    dispatch(listProducts(keyword, pageNumber))
  }, [dispatch, keyword, pageNumber])

  return (
    <>
      <Meta />
      {!keyword ? (
        <ProductCarousel />
      ) : (
        <Link to='/' className='btn btn-light'>
          Go Back
        </Link>
      )}
      <h1>Latest Products</h1>
      {loading ? (
        // Шесть карточек-скелетонов в той же раскладке сетки, что и товары: те же
        // брейкпоинты колонок, та же геометрия карточки. По DESIGN.md загрузка витрины
        // показывается скелетоном, спиннер остаётся для мест без собственной раскладки.
        <Row aria-busy='true'>
          <span className='sr-only'>Loading products</span>
          {SKELETON_CARDS.map((key) => (
            <Col key={key} sm={12} md={6} lg={4} xl={3}>
              <ProductSkeleton />
            </Col>
          ))}
        </Row>
      ) : error ? (
        <Message variant='danger'>{error}</Message>
      ) : (
        <>
          <Row>
            {products.map((product) => (
              <Col key={product._id} sm={12} md={6} lg={4} xl={3}>
                <Product product={product} />
              </Col>
            ))}
          </Row>
          <Paginate
            pages={pages}
            page={page}
            keyword={keyword ? keyword : ''}
          />
        </>
      )}
    </>
  )
}

export default HomeScreen
