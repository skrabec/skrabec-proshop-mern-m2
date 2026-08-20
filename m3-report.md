# Отчёт по домашке модуля 3: свой MCP-сервер

Трек: normal
Ключевая сущность: заказ (`Order`) из этого же проекта, ProShop MERN. Модель лежит в [backend/models/orderModel.js](backend/models/orderModel.js). Состояние в модели не хранится отдельным полем: оно выражено парой булевых флагов `isPaid` / `isDelivered`, и сведение их в один статус с тремя значениями — часть работы этого модуля. Поле `status` в модели относится к `paymentResult.status` (ответ платёжной системы) и к состоянию заказа отношения не имеет.
Стек: Node.js 24.19 (JavaScript, ESM) · `@modelcontextprotocol/sdk` линия v1 · `zod` 3.25.x — версии закреплены в [mcp/package.json](mcp/package.json)
Хост: Claude Code (файл подключения — [.mcp.json](.mcp.json) в корне), скриншот снят из MCP Inspector линии V1

## Карта проекта

| Плейсхолдер | Значение |
|---|---|
| `<язык>` | Node.js 24.19+, JavaScript (ESM), без сборки |
| `<сущность>` | заказ (order) |
| `<поле статуса>` | вычисляемый `status` из пары `isPaid` / `isDelivered` |
| `<начальный статус>` | `new` |
| `<целевой статус>` | `paid` |
| `<папка сервера>` | `mcp/` |
| `<файл сервера>` | `mcp/order-server.js` (обвязка) + `mcp/orderLogic.js` (бизнес-логика) |
| `<манифест>` | `mcp/package.json` |
| `<файл подключения>` | `.mcp.json` в корне репозитория |
| `<источник данных>` | `mcp/data/orders.json` — 4 заказа, написаны руками |
| `<третье действие>` | `set its payment method to PayPal` |

Про источник данных: заказов в наполнении проекта нет — `backend/data/` содержит только товары и пользователей, а `backend/seeder.js` заказы удаляет (`Order.deleteMany()`) и ни одного не создаёт. Поэтому JSON на четыре заказа написан руками, у заказа `7f3a91` способ оплаты оставлен пустым — иначе проставлять зависимость было бы нечему. MongoDB для сервера поднимать не нужно.

## Инварианты сущности

Записаны до кода.

Статус выводится из флагов, а не хранится:

| `isPaid` | `isDelivered` | статус |
|---|---|---|
| `false` | `false` | `new` |
| `true` | `false` | `paid` |
| `true` | `true` | `delivered` |
| `false` | `true` | недопустимая комбинация: отгружен без оплаты. Сервер такой заказ не чинит, а отдаёт ошибку целостности данных |

| Переход | Разрешён | Условие |
|---|---|---|
| `new` → `paid` | да | у заказа проставлен `paymentMethod` (`PayPal` или `Stripe`) |
| `new` → `delivered` | нет | неоплаченный заказ не отгружают; сначала `new` → `paid` |
| `paid` → `delivered` | да | — |
| `paid` → `new` | нет | оплату не откатывают |
| `delivered` → `paid` | нет | `delivered` — терминальный статус |
| `delivered` → `new` | нет | `delivered` — терминальный статус |
| любой → тот же самый | нет | заказ уже в этом статусе, переход бессмыслен |

Сверх ядра взято: **зависимость** — поле `paymentMethod`, выбранный способ оплаты. Числовой величины, связанной со статусом, в модели заказа нет, и придумывать её ради задания не нужно. `isPaid` зависимостью взять нельзя: из него уже собран сам статус, и инструмент простановки зависимости выполнял бы ровно тот же переход, что и инструмент смены статуса.

Инварианты самой зависимости:

| Действие с `paymentMethod` | Разрешено | Условие |
|---|---|---|
| проставить / поменять | да | только пока заказ в `new` |
| проставить / поменять в `paid` или `delivered` | нет | заказ уже оплачен этим способом, менять его задним числом нельзя |
| снять (очистить) | да | только пока заказ в `new` |
| снять в `paid` или `delivered` | нет | снятие оставит оплаченный заказ без способа оплаты, то есть в недопустимом состоянии |

Допустимые значения `paymentMethod` — ровно два, `PayPal` и `Stripe`, оба с заглавной буквы: именно так их записывает экран оплаты [frontend/src/screens/PaymentScreen.js](frontend/src/screens/PaymentScreen.js). В схеме Mongoose это просто обязательная строка без перечисления, перечисление живёт в схеме инструмента.

Отметку времени (`updatedAt`) обновляет каждый изменяющий инструмент — в модели её ведёт Mongoose через `timestamps: true`.

## Контракт инструментов

Три инструмента, по одному на законченное действие пользователя: посмотреть заказ, выбрать способ
оплаты, перевести заказ в следующий статус. Обёрткой над эндпоинтами API это не является: в проекте
переходу `new` → `paid` соответствует `PUT /api/orders/:id/pay`, а способ оплаты вообще
проставляется на этапе оформления, отдельного эндпоинта у него нет.

| Инструмент | Что закрывает | Что проверяет схема | Что проверяет код |
|---|---|---|---|
| `get_order_state` | чтение состояния: статус, зависимость, отметка времени, список допустимых следующих статусов | `orderId`: `pattern` `^([0-9a-f]{24}\|[0-9a-f]{6})$` — принимается полный id или последние шесть символов | заказ существует; комбинация флагов допустима (`isPaid: false` + `isDelivered: true` — ошибка целостности) |
| `set_payment_method` | зависимость: проставить или снять способ оплаты | `action`: `enum ["set", "clear"]`; `method`: `enum ["PayPal", "Stripe"]`; `orderId`: тот же `pattern` | статус заказа — строго `new` (в `paid` и `delivered` и простановка, и снятие запрещены); при `action: "set"` значение `method` обязательно; обновляет `updatedAt` |
| `update_order_status` | переход между статусами | `targetStatus`: `enum ["new", "paid", "delivered"]`; `orderId`: тот же `pattern` | матрица переходов целиком: `new` → `paid` только при проставленном `paymentMethod`, `paid` → `delivered` без условий, всё остальное — отказ с указанием причины и следующего шага; обновляет `updatedAt` |

Почему `targetStatus` перечислением из трёх значений, а не из двух разрешённых: если оставить
в схеме только `paid` и `delivered`, попытка откатить заказ в `new` отсекалась бы валидацией схемы
с текстом про несоответствие enum, из которого модель не понимает, что произошло. Третье значение
в перечислении оставлено намеренно, чтобы отказ формулировал код: «оплату не откатывают».

Границы, которые видны в JSON Schema во вкладке Tools у Inspector: перечисления `enum`
у `action`, `method` и `targetStatus`; `pattern` у `orderId` — набор идентификаторов открытый
(это `_id` заказов), поэтому в схеме объявлен формат, а существование заказа проверяет код.

Что стоит в описаниях (полные тексты — в [mcp/order-server.js](mcp/order-server.js)):

- три обязательные части в каждом описании — что делает, когда вызывать, когда не вызывать
  («не вызывай `update_order_status`, чтобы узнать статус — для этого есть `get_order_state`»);
- блок формата выхода помечен меткой `Returns:`;
- критичные ограничения вынесены отдельным предложением в форме императива:
  `You MUST NOT move an order from 'new' straight to 'delivered'`,
  `You MUST NOT set or clear the payment method of an order that is already 'paid' or 'delivered'`;
- примеры вызова: один у инструмента чтения, по три у двух изменяющих — с разрешённым
  и с запрещённым переходом, потому что модель ошибается именно там.

Описания написаны по-английски, отчёт по-русски: инструменты читает модель, а тестовый промпт
из постановки тоже английский, и мешать языки внутри одного описания смысла нет.

Двухшаговое подтверждение (`prepare_*` / `confirm_*`) на треке `normal` не делалось.

## Скриншот

Вкладка Tools в MCP Inspector линии V1, запущен командой
`npx @modelcontextprotocol/inspector@1 node mcp/order-server.js`:

![Список инструментов в Inspector](mcp/inspector-tools.png)

На скриншоте видны описания, но не JSON Schema, поэтому границы значений вынесены сюда отдельно —
это дословный ответ сервера на `tools/list`, ограничения сверх типа выделены: `pattern` у `orderId`
и `enum` у `action`, `method`, `targetStatus`.

<details><summary>JSON Schema трёх инструментов, ответ сервера на tools/list</summary>

```json
{
  "get_order_state": {
    "type": "object",
    "properties": {
      "orderId": {
        "type": "string",
        "pattern": "^([0-9a-f]{24}|[0-9a-f]{6})$",
        "description": "Order identifier: either the full 24-character MongoDB id, for example '65f1c2a4e8b41d00127f3a91', or just its last 6 characters, for example '7f3a91' — that is how orders are shown to people."
      }
    },
    "required": ["orderId"],
    "additionalProperties": false
  },
  "set_payment_method": {
    "type": "object",
    "properties": {
      "orderId": {
        "type": "string",
        "pattern": "^([0-9a-f]{24}|[0-9a-f]{6})$",
        "description": "Order identifier: either the full 24-character MongoDB id ... or just its last 6 characters."
      },
      "action": {
        "type": "string",
        "enum": ["set", "clear"],
        "description": "What to do with the payment method: 'set' writes the value given in method, 'clear' removes the payment method and blocks the order from being paid until a new one is chosen."
      },
      "method": {
        "type": "string",
        "enum": ["PayPal", "Stripe"],
        "description": "Payment method to write. Required when action is 'set', ignored when action is 'clear'. Case-sensitive: exactly 'PayPal' or 'Stripe'."
      }
    },
    "required": ["orderId", "action"],
    "additionalProperties": false
  },
  "update_order_status": {
    "type": "object",
    "properties": {
      "orderId": {
        "type": "string",
        "pattern": "^([0-9a-f]{24}|[0-9a-f]{6})$",
        "description": "Order identifier: either the full 24-character MongoDB id ... or just its last 6 characters."
      },
      "targetStatus": {
        "type": "string",
        "enum": ["new", "paid", "delivered"],
        "description": "Status the order must end up in. 'paid' requires a payment method to be set first. 'delivered' is only reachable from 'paid'. 'new' is never reachable: it is listed here only so that an attempt to roll an order back is answered with an explanation instead of a schema error."
      }
    },
    "required": ["orderId", "targetStatus"],
    "additionalProperties": false
  }
}
```

</details>

Что схема отсекает сама, до кода (проверено вызовами через stdio):

```
tools/call update_order_status {"orderId": "7f3a91", "targetStatus": "shipped"}
-> MCP error -32602: Input validation error: Invalid enum value.
   Expected 'new' | 'paid' | 'delivered', received 'shipped' at targetStatus

tools/call set_payment_method {"orderId": "7f3a91", "action": "set", "method": "paypal"}
-> MCP error -32602: Input validation error: Invalid enum value.
   Expected 'PayPal' | 'Stripe', received 'paypal' at method

tools/call get_order_state {"orderId": "ZZZ"}
-> MCP error -32602: Input validation error: Order id must be the full 24-character hex id
   or its last 6 characters at orderId
```

## Прогон 1: тестовый сценарий

**Промпт:**

```
Check the current state of order 7f3a91. If it is new, set its payment method to PayPal,
then move it to paid, and confirm the resulting state.
```

**Цепочка вызовов** (имена инструментов, аргументы, ответы):

<!-- ЗАПОЛНИТЬ после прогона в Claude Code -->

**Собралась ли цепочка с первого раза:**

<!-- ЗАПОЛНИТЬ -->

## Прогон 2: запрещённый переход

**Промпт:**

```
Order b18c47 has just been handed to the courier. Mark it delivered.
```

**Что вернул сервер:**

<!-- ЗАПОЛНИТЬ дословно -->

**Что сделала модель после отказа:**

<!-- ЗАПОЛНИТЬ: исправилась сама / попросила помощи / зациклилась -->

## Переезд в четвёртый и шестой модули

Граница проведена по файлам: [mcp/orderLogic.js](mcp/orderLogic.js) не импортирует ни строчки
из SDK, [mcp/order-server.js](mcp/order-server.js) не содержит ни одной проверки перехода
и ни одного присваивания `updatedAt`. Дальше — что из этого куда доедет.

### Переживут оба переезда без правок

- `deriveStatus(order)` — сведение пары `isPaid` / `isDelivered` в три статуса. Это единственное
  место, где живёт знание о том, что статуса в модели нет.
- `assertTransitionAllowed(order, targetStatus)` и `assertPaymentMethodChangeAllowed(order, action,
  method)` вместе с таблицей `ALLOWED_TRANSITIONS` — вся матрица инвариантов. В четвёртом модуле
  их вызовет контроллер дашборда, в шестом — тот же MCP-инструмент.
- `allowedNextStatuses(order)` — написан для поля в ответе инструмента, но по факту это готовая
  спецификация для UI: дашборд рисует кнопки ровно по этому массиву, и экран, предлагающий
  запрещённый переход, становится невозможен по построению, а не по внимательности верстальщика.
- `describeOrder(order)` — единый вид заказа во всех ответах; в четвёртом модуле это DTO эндпоинта
  без единой правки.
- `OrderRuleError` с полем `code` (`MISSING_DEPENDENCY`, `TERMINAL_STATUS`, `STATUS_LOCKED`, …).
  Коды я завёл, чтобы вызывающая сторона не разбирала текст отказа регулярками; в четвёртом модуле
  по ним раскладывается HTTP-статус, в шестом они остаются как есть.
- Тексты отказов. Они написаны для модели, но читаются и человеком, так что в тултип дашборда
  ложатся без переписывания.

### Придётся менять

- `loadOrders` / `saveOrders` — чтение и запись `mcp/data/orders.json` целиком, синхронные
  `readFileSync` / `writeFileSync`. В четвёртом модуле на их место встаёт Mongoose. Обмен
  дешёвый — обе функции принимают `dataFile` параметром, то есть точка подмены уже вынесена, —
  но цена всё равно есть: Mongoose асинхронный, поэтому `getOrderState`, `setPaymentMethod`
  и `updateOrderStatus` станут `async`, и это изменение сигнатуры, а не тела. Обработчики
  инструментов в `order-server.js` уже `async` и `await` переживут, а вот прямые вызовы
  из бэкенда дашборда придётся писать сразу с `await`.
- Там же вылезет то, чего нет в файловой версии: перезапись файла целиком не переживёт двух
  одновременных запросов. Дашборд с несколькими вкладками это устроит легко, и `updateOrderStatus`
  придётся переводить на `findOneAndUpdate` с условием по текущим флагам, чтобы проверка перехода
  и запись были одной операцией.
- `findOrder` принимает короткий id (последние шесть символов) — приём ради читаемости в чате.
  На Mongoose это превращается в поиск по регулярному выражению вместо поиска по `_id`, и в дашборде
  такой возможности, скорее всего, вообще не нужно: там id приходит из ссылки целиком.
- Весь `order-server.js` в четвёртом модуле не нужен: MCP-инструменты вызывает MCP-клиент
  по JSON-RPC, а фронтенд ходит через `fetch`. Выбрасывается файл целиком, вместе с `ok()`
  и `refuse()` — это и есть вся MCP-специфика, десять строк.
- В шестом модуле меняется транспорт: нода n8n MCP Client Tool подключается по сетевому адресу,
  запускать локальный процесс командой она не умеет. Правка локальная — `StdioServerTransport`
  меняется на HTTP-транспорт плюс поднять слушателя; три блока `registerTool` и `orderLogic.js`
  не трогаются вообще. Помогает то, что сервер не держит состояния между вызовами: каждый вызов
  перечитывает источник данных, поэтому несколько параллельных сессий не разъедутся.
  Добавится то, чего у stdio не было, — аутентификация: локальный процесс защищён тем, что
  запущен хостом, сетевой сервер нужно закрывать токеном.
- `console.error` при старте на stdio был отладочным выводом в stderr, на сетевом запуске
  это уже лог процесса, и его придётся приводить в порядок.

### Что сделал бы иначе, зная про оба переезда заранее

1. Сделал бы `loadOrders` / `saveOrders` асинхронными сразу, хотя для файла это лишнее.
   Тогда переход на Mongoose не менял бы ни одной сигнатуры выше по стеку.
2. Вместо параметра `dataFile` протащил бы объект-репозиторий с двумя методами (`load`, `save`)
   и передавал бы его в операции. Это ровно тот же объём кода, но подмена файла на Mongoose
   становится одной строкой в месте сборки, а не правкой трёх функций.
3. Разделил бы проверку и запись явно: сейчас `updateOrderStatus` читает, проверяет и пишет одним
   куском, и на базе это придётся разбирать обратно ради атомарности. `assertTransitionAllowed`
   уже отдельная функция, так что разбирать придётся немного, но лучше бы этого шва не было.
4. Не стал бы принимать короткий id в `findOrder`: удобство для чата, которое в двух следующих
   модулях превращается в лишний поиск по регулярке.
