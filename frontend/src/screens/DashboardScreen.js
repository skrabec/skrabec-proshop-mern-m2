import React, { useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useDispatch, useSelector } from 'react-redux'
import { listOrders } from '../actions/orderActions'
import OrderStatusBadge from '../components/OrderStatusBadge'
import {
  STATUSES,
  allowedNextStatuses,
  canChangePaymentMethod,
  deriveStatus,
  describeDependency,
  shortId,
} from '../utils/orderStatus'
import './DashboardScreen.css'

const STATUS_FILTERS = ['all', ...STATUSES]
const RANGE_STEP = 10

// Один источник колонок для таблицы и для её скелетона.
const COLUMNS = [
  { key: 'order', label: 'Order' },
  { key: 'customer', label: 'Customer' },
  { key: 'date', label: 'Date' },
  { key: 'total', label: 'Total' },
  { key: 'status', label: 'Status' },
  { key: 'payment', label: 'Payment method' },
  { key: 'dependency', label: 'Dependency' },
  { key: 'next', label: 'Next step' },
  { key: 'details', label: '' },
]

const money = (value) => `$${Number(value || 0).toFixed(2)}`

const DashboardScreen = ({ history }) => {
  const dispatch = useDispatch()

  const [statusFilter, setStatusFilter] = useState('all')
  const [query, setQuery] = useState('')
  const [minTotal, setMinTotal] = useState(0)

  const orderList = useSelector((state) => state.orderList)
  const { loading, error, orders } = orderList

  const userLogin = useSelector((state) => state.userLogin)
  const { userInfo } = userLogin

  useEffect(() => {
    if (userInfo && userInfo.isAdmin) {
      dispatch(listOrders())
    } else {
      history.push('/login')
    }
  }, [dispatch, history, userInfo])

  // Строка таблицы считается один раз: статус выводится из флагов, зависимость и
  // следующий шаг берутся из тех же правил, что и в MCP-сервере модуля 3.
  const rows = useMemo(
    () =>
      (orders || []).map((order) => ({
        id: order._id,
        short: shortId(order._id),
        customer: (order.user && order.user.name) || 'deleted user',
        date: (order.createdAt || '').substring(0, 10),
        total: Number(order.totalPrice || 0),
        status: deriveStatus(order),
        paymentMethod: order.paymentMethod || null,
        dependencyEditable: canChangePaymentMethod(order),
        dependencyNote: describeDependency(order),
        nextStatuses: allowedNextStatuses(order),
        search: [
          order._id,
          shortId(order._id),
          (order.user && order.user.name) || '',
          order.paymentMethod || '',
        ]
          .join(' ')
          .toLowerCase(),
      })),
    [orders]
  )

  // Верх ползунка подстраивается под данные, чтобы шкала не упиралась в выдуманное число.
  const rangeMax = useMemo(() => {
    const highest = rows.reduce((max, row) => Math.max(max, row.total), 0)
    return Math.max(RANGE_STEP, Math.ceil(highest / RANGE_STEP) * RANGE_STEP)
  }, [rows])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()

    return rows.filter((row) => {
      const byStatus = statusFilter === 'all' || row.status === statusFilter
      const byTotal = row.total >= minTotal
      const byQuery = needle === '' || row.search.includes(needle)
      return byStatus && byTotal && byQuery
    })
  }, [rows, statusFilter, minTotal, query])

  const stats = useMemo(
    () => ({
      count: visible.length,
      paid: visible.filter((row) => row.status === 'paid').length,
      delivered: visible.filter((row) => row.status === 'delivered').length,
      revenue: visible
        .filter((row) => row.status === 'paid' || row.status === 'delivered')
        .reduce((sum, row) => sum + row.total, 0),
    }),
    [visible]
  )

  const filtersTouched =
    statusFilter !== 'all' || query.trim() !== '' || minTotal > 0

  const resetFilters = () => {
    setStatusFilter('all')
    setQuery('')
    setMinTotal(0)
  }

  const tiles = [
    { key: 'count', label: 'Orders shown', value: stats.count, modifier: '' },
    { key: 'paid', label: 'Paid', value: stats.paid, modifier: 'paid' },
    {
      key: 'delivered',
      label: 'Delivered',
      value: stats.delivered,
      modifier: 'delivered',
    },
    {
      key: 'revenue',
      label: 'Collected',
      value: money(stats.revenue),
      modifier: '',
    },
  ]

  return (
    <div className='dashboard'>
      <div className='dashboard__header'>
        <h1 className='dashboard__title'>Orders dashboard</h1>
        <p className='dashboard__subtitle'>
          Status is derived from the isPaid and isDelivered flags, the same way the
          order MCP server derives it.
        </p>
      </div>

      {error ? (
        <div className='ds-error' role='alert'>
          <div className='ds-error__title'>Request failed</div>
          <div>{error}</div>
        </div>
      ) : (
        <>
          <section className='ds-tiles' aria-label='Order counters'>
            {tiles.map((tile) => (
              <div className='ds-tile' key={tile.key}>
                <span className='ds-label'>{tile.label}</span>
                {loading ? (
                  <div
                    className='ds-skeleton ds-skeleton--value'
                    aria-hidden='true'
                  />
                ) : (
                  <div
                    className={
                      tile.modifier
                        ? `ds-tile__value ds-tile__value--${tile.modifier}`
                        : 'ds-tile__value'
                    }
                  >
                    {tile.value}
                  </div>
                )}
              </div>
            ))}
          </section>

          <section className='ds-panel' aria-label='Filters'>
            <div className='ds-field'>
              <span className='ds-label' id='dashboard-status-label'>
                Status
              </span>
              <div
                className='ds-toggle'
                role='group'
                aria-labelledby='dashboard-status-label'
              >
                {STATUS_FILTERS.map((value) => (
                  <button
                    key={value}
                    type='button'
                    className='ds-toggle__item'
                    aria-pressed={statusFilter === value}
                    onClick={() => setStatusFilter(value)}
                  >
                    {value}
                  </button>
                ))}
              </div>
            </div>

            <div className='ds-field'>
              <label className='ds-label' htmlFor='dashboard-search'>
                Search
              </label>
              <input
                id='dashboard-search'
                type='search'
                className='ds-input'
                placeholder='Order id, customer, payment method'
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </div>

            <div className='ds-field'>
              <label className='ds-label' htmlFor='dashboard-min-total'>
                Minimum total
              </label>
              <input
                id='dashboard-min-total'
                type='range'
                className='ds-range'
                min='0'
                max={rangeMax}
                step={RANGE_STEP}
                value={minTotal}
                aria-valuetext={`${money(minTotal)} and up`}
                onChange={(event) => setMinTotal(Number(event.target.value))}
              />
              <output className='ds-range__value' htmlFor='dashboard-min-total'>
                {money(minTotal)} and up
              </output>
            </div>
          </section>

          <p aria-live='polite' className='ds-muted'>
            {loading
              ? 'Loading orders'
              : `Showing ${visible.length} of ${rows.length} orders`}
          </p>

          {loading ? (
            // Скелетон рисуется той же таблицей, что и данные: те же колонки, та же высота
            // строки, та же шапка. Иначе при появлении данных экран дёргается.
            <div className='ds-table-wrap' aria-busy='true'>
              <table className='ds-table' aria-label='Orders, loading'>
                <thead>
                  <tr>
                    {COLUMNS.map((column) => (
                      <th scope='col' key={column.key}>
                        {column.label || <span className='sr-only'>Details</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {[0, 1, 2, 3, 4].map((row) => (
                    <tr key={row}>
                      {COLUMNS.map((column) => (
                        <td key={column.key}>
                          <div className='ds-skeleton' aria-hidden='true' />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : visible.length === 0 ? (
            <div className='ds-empty'>
              <span className='ds-label'>
                {rows.length === 0 ? 'No orders yet' : 'Nothing matches'}
              </span>
              <p className='ds-empty__text'>
                {rows.length === 0
                  ? 'The store has no orders. Place one from the storefront or seed the database.'
                  : 'No order matches the current status, search and minimum total.'}
              </p>
              {rows.length > 0 && (
                <button
                  type='button'
                  className='ds-button'
                  onClick={resetFilters}
                  disabled={!filtersTouched}
                >
                  Reset filters
                </button>
              )}
            </div>
          ) : (
            <div className='ds-table-wrap'>
              <table className='ds-table' aria-label='Orders'>
                <thead>
                  <tr>
                    {COLUMNS.map((column) => (
                      <th scope='col' key={column.key}>
                        {column.label || <span className='sr-only'>Details</span>}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row) => (
                    <tr key={row.id}>
                      <th scope='row'>{row.short}</th>
                      <td>{row.customer}</td>
                      <td>{row.date}</td>
                      <td>{money(row.total)}</td>
                      <td>
                        <OrderStatusBadge status={row.status} />
                      </td>
                      <td>
                        {row.paymentMethod || (
                          <span className='ds-muted'>not chosen</span>
                        )}
                      </td>
                      <td>
                        <span
                          className={
                            row.status === null
                              ? 'ds-blocked'
                              : row.dependencyEditable
                              ? 'ds-muted'
                              : 'ds-locked'
                          }
                          title={row.dependencyNote}
                        >
                          {row.status === null
                            ? 'integrity error'
                            : row.dependencyEditable
                            ? 'editable'
                            : 'frozen'}
                        </span>
                      </td>
                      <td>
                        {row.nextStatuses.length > 0 ? (
                          row.nextStatuses.join(', ')
                        ) : row.status === 'delivered' ? (
                          <span className='ds-muted'>terminal</span>
                        ) : (
                          <span className='ds-blocked'>
                            blocked, choose a payment method
                          </span>
                        )}
                      </td>
                      <td>
                        <Link className='ds-link' to={`/order/${row.id}`}>
                          Details
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default DashboardScreen
