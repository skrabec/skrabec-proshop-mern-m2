import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { Spinner } from 'react-bootstrap'
import { useDispatch, useSelector } from 'react-redux'
import {
  listOrders,
  updateOrderStatus,
  resetOrderStatusUpdate,
} from '../actions/orderActions'
import OrderStatusBadge from '../components/OrderStatusBadge'
import {
  STATUSES,
  allowedNextStatuses,
  deriveStatus,
  describeDependency,
  shortId,
} from '../utils/orderStatus'
import './DashboardScreen.css'

const STATUS_FILTERS = ['all', ...STATUSES]

// Единственный переход, доступный из каждого статуса. Независимая копия таблицы из
// utils/orderStatus.js (та не экспортирует ALLOWED_TRANSITIONS): при правке одной из двух
// таблиц вторую нужно поправить вручную, иначе они разойдутся молча.
const NEXT_STATUS = { new: 'paid', paid: 'delivered', delivered: null }

// Один источник колонок для таблицы и для её скелетона.
const COLUMNS = [
  { key: 'order', label: 'Order' },
  { key: 'customer', label: 'Customer' },
  { key: 'placed', label: 'Placed' },
  { key: 'last_modified', label: 'Last modified' },
  { key: 'total', label: 'Total' },
  { key: 'status', label: 'Status' },
  { key: 'payment', label: 'Payment method' },
  { key: 'action', label: 'Next step' },
  { key: 'details', label: '' },
]

const money = (value) => `$${Number(value || 0).toFixed(2)}`

// Дата показывается без локали и без часового пояса: ISO из Mongo режется по месту.
const formatModified = (iso) =>
  iso ? `${iso.substring(0, 10)} ${iso.substring(11, 16)}` : ''

const DashboardScreen = ({ history }) => {
  const dispatch = useDispatch()

  // Панель свёрнута по умолчанию: на узком экране её раскрывает кнопка,
  // на lg и шире она показана всегда, это решает CSS.
  const [filtersOpen, setFiltersOpen] = useState(false)
  const [statusFilter, setStatusFilter] = useState('all')
  const [query, setQuery] = useState('')

  const orderList = useSelector((state) => state.orderList)
  const { loading, error, orders } = orderList

  const statusUpdate = useSelector((state) => state.orderStatusUpdate)
  const {
    loading: updating,
    error: updateError,
    orderId: updatingId,
    nextStatus: updatingTo,
  } = statusUpdate

  const userLogin = useSelector((state) => state.userLogin)
  const { userInfo } = userLogin

  // Строка состояния над таблицей, она же место, куда уходит фокус после повтора запроса.
  const statusRef = useRef(null)
  const retryingRef = useRef(false)

  useEffect(() => {
    if (userInfo && userInfo.isAdmin) {
      dispatch(listOrders())
    } else {
      history.push('/login')
    }
  }, [dispatch, history, userInfo])

  // Повтор запроса. ORDER_LIST_REQUEST гасит error, поэтому блок ошибки вместе с самой
  // кнопкой пропадает из DOM в том же кадре, и фокус иначе улетел бы на body. Переносим
  // его на строку состояния: она стоит на месте пропавшего блока и говорит, что идёт
  // загрузка. Дальше по Tab идёт таблица, то есть порядок обхода не рвётся.
  const retryLoad = () => {
    retryingRef.current = true
    dispatch(listOrders())
  }

  useEffect(() => {
    if (retryingRef.current && loading && statusRef.current) {
      retryingRef.current = false
      statusRef.current.focus()
    }
  }, [loading])

  // Слайс смены статуса живёт дольше экрана, поэтому сообщение об ошибке гасится
  // при уходе с дашборда, а не остаётся ждать следующего захода.
  useEffect(() => () => dispatch(resetOrderStatusUpdate()), [dispatch])

  // Строка таблицы считается один раз. Статус выводится из флагов isPaid и isDelivered
  // теми же правилами, что и в MCP-сервере модуля 3.
  const rows = useMemo(() => {
    const mapped = (orders || []).map((order) => ({
      id: order._id,
      short: shortId(order._id),
      customer: (order.user && order.user.name) || 'deleted user',
      date: (order.createdAt || '').substring(0, 10),
      lastModified: order.updatedAt || order.createdAt || '',
      total: Number(order.totalPrice || 0),
      status: deriveStatus(order),
      paymentMethod: order.paymentMethod || null,
      // Исходный заказ нужен правилам перехода: они читают флаги и способ оплаты.
      source: order,
      search: [
        order._id,
        shortId(order._id),
        (order.user && order.user.name) || '',
        order.paymentMethod || '',
      ]
        .join(' ')
        .toLowerCase(),
    }))

    // Свежее изменение сверху: колонка last_modified иначе читается как случайный порядок.
    return mapped.sort((a, b) => b.lastModified.localeCompare(a.lastModified))
  }, [orders])

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase()

    return rows.filter((row) => {
      const byStatus = statusFilter === 'all' || row.status === statusFilter
      const byQuery = needle === '' || row.search.includes(needle)
      return byStatus && byQuery
    })
  }, [rows, statusFilter, query])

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

  const filtersTouched = statusFilter !== 'all' || query.trim() !== ''

  const resetFilters = () => {
    setStatusFilter('all')
    setQuery('')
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

  /**
   * Ячейка перехода. Кнопка ведёт заказ в единственный доступный ему следующий статус, а
   * запрет по зависимости остаётся в строке: кнопка отключена, причина стоит рядом с ней и
   * привязана через aria-describedby. Пока идёт запрос, отключены кнопки всех строк, чтобы
   * второй клик не перебил уже идущий переход, но спиннер показывается только в своей.
   */
  const renderAction = (row) => {
    const target = NEXT_STATUS[row.status]

    if (!target) {
      return (
        <span className='ds-muted'>
          {row.status === 'delivered' ? 'no further step' : 'fix the data first'}
        </span>
      )
    }

    const blocked = !allowedNextStatuses(row.source).includes(target)
    const pending = updating && updatingId === row.id
    const reasonId = `dependency-${row.id}`

    return (
      <div className='ds-action'>
        <button
          type='button'
          className='ds-button ds-button--ghost'
          disabled={blocked || updating}
          aria-describedby={blocked ? reasonId : undefined}
          aria-label={`Mark order ${row.short} as ${target}`}
          onClick={() => dispatch(updateOrderStatus(row.source, target))}
        >
          {pending && (
            <Spinner
              animation='border'
              aria-hidden='true'
              style={{
                width: 'var(--space-md)',
                height: 'var(--space-md)',
                borderWidth: 'var(--border-control)',
                marginRight: 'var(--space-sm)',
              }}
            />
          )}
          Mark {target}
        </button>
        {blocked && (
          <span className='ds-action__reason' id={reasonId}>
            {describeDependency(row.source)}
          </span>
        )}
      </div>
    )
  }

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
          {/* Ошибка загрузки заменяет собой весь экран, других действий на нём не
              остаётся, поэтому повтор запроса это основная кнопка, а не второстепенная. */}
          <button
            type='button'
            className='ds-button ds-error__action'
            onClick={retryLoad}
          >
            Load orders again
          </button>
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

          <section className='ds-panel' aria-labelledby='dashboard-filters-title'>
            <div className='ds-panel__head'>
              <span className='ds-label' id='dashboard-filters-title'>
                Filters
              </span>
              <button
                type='button'
                className='ds-button ds-button--ghost ds-panel__toggle'
                aria-expanded={filtersOpen}
                aria-controls='dashboard-filters'
                onClick={() => setFiltersOpen((open) => !open)}
              >
                {filtersOpen ? 'Hide' : 'Show'}
              </button>
            </div>

            {/* Свёрнутое состояние это display: none классом, а не Collapse:
                Collapse из react-bootstrap 1.6 зовёт удалённый в React 19
                findDOMNode и роняет страницу. Высота в DESIGN.md всё равно
                не входит в список анимируемых свойств. */}
            <div
              id='dashboard-filters'
              className={
                filtersOpen ? 'ds-panel__body' : 'ds-panel__body ds-panel__body--collapsed'
              }
            >
              <fieldset className='ds-field ds-fieldset'>
                <legend className='ds-label'>Status</legend>
                <div className='ds-choices'>
                  {STATUS_FILTERS.map((value) => (
                    <label className='ds-choice' key={value}>
                      <input
                        type='radio'
                        name='dashboard-status'
                        value={value}
                        checked={statusFilter === value}
                        onChange={() => setStatusFilter(value)}
                      />
                      <span>{value}</span>
                    </label>
                  ))}
                </div>
              </fieldset>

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
            </div>
          </section>

          <p aria-live='polite' className='ds-muted' ref={statusRef} tabIndex={-1}>
            {loading
              ? 'Loading orders'
              : `Showing ${visible.length} of ${rows.length} orders`}
          </p>

          {/* Отказ перехода не трогает строку: она остаётся на месте, а текст ошибки
              уходит в сообщение над таблицей, как у кнопки удаления в DESIGN.md. */}
          {updateError && (
            <div className='ds-error ds-error--message' role='alert'>
              <div className='ds-error__title'>Status not changed</div>
              <div>
                Order {shortId(updatingId)} could not move to {updatingTo}:{' '}
                {updateError}
              </div>
            </div>
          )}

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
                  : 'No order matches the current status filter and search.'}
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
                      <td>
                        <time dateTime={row.lastModified}>
                          {formatModified(row.lastModified)}
                        </time>
                      </td>
                      <td>{money(row.total)}</td>
                      <td>
                        <OrderStatusBadge status={row.status} />
                      </td>
                      <td>
                        {row.paymentMethod || (
                          <span className='ds-muted'>not chosen</span>
                        )}
                      </td>
                      <td>{renderAction(row)}</td>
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
