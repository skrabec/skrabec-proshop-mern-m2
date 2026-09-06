# Отчёт по домашке модуля 3: свой MCP-сервер

Трек: normal\
Ключевая сущность: заказ (`Order`) из этого же проекта, ProShop MERN. Модель лежит в [backend/models/orderModel.js](backend/models/orderModel.js). Состояние в модели не хранится отдельным полем: оно выражено парой булевых флагов `isPaid` / `isDelivered`, и сведение их в один статус с тремя значениями — часть работы этого модуля. Поле `status` в модели относится к `paymentResult.status` (ответ платёжной системы) и к состоянию заказа отношения не имеет.
Стек: Node.js 24.19 (JavaScript, ESM) · `@modelcontextprotocol/sdk` линия v1 · `zod` 3.25.x — версии закреплены в [mcp/package.json](mcp/package.json)\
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

Про источник данных: заказов в наполнении проекта нет — `backend/data/` содержит только товары и пользователей, а `backend/seeder.js` заказы удаляет (`Order.deleteMany()`) и ни одного не создаёт. Поэтому JSON на четыре заказа написан руками, у заказа `7f3a91` способ оплаты изначально оставлен пустым — иначе проставлять зависимость было бы нечему. MongoDB для сервера поднимать не нужно.

В репозитории `mcp/data/orders.json` лежит в том состоянии, в котором его оставили прогоны: `7f3a91` уже переведён в `paid`. Исходное состояние — коммит `dc41a61`, вернуть его можно через `git checkout dc41a61 -- mcp/data/orders.json`, после чего прогоны повторяются с нуля.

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
| `read_order_state` | чтение состояния: статус, зависимость, отметка времени, список допустимых следующих статусов | `orderId`: `pattern` `^([0-9a-f]{24}\|[0-9a-f]{6})$` — принимается полный id или последние шесть символов | заказ существует; комбинация флагов допустима (`isPaid: false` + `isDelivered: true` — ошибка целостности) |
| `set_order_payment_method` | зависимость: проставить или снять способ оплаты | `action`: `enum ["set", "clear"]`; `method`: `enum ["PayPal", "Stripe"]`; `orderId`: тот же `pattern` | статус заказа — строго `new` (в `paid` и `delivered` и простановка, и снятие запрещены); при `action: "set"` значение `method` обязательно; обновляет `updatedAt` |
| `transition_order_status` | переход между статусами | `targetStatus`: `enum ["new", "paid", "delivered"]`; `orderId`: тот же `pattern` | матрица переходов целиком: `new` → `paid` только при проставленном `paymentMethod`, `paid` → `delivered` без условий, всё остальное — отказ с указанием причины и следующего шага; обновляет `updatedAt` |

Почему `targetStatus` перечислением из трёх значений, а не из двух разрешённых: если оставить
в схеме только `paid` и `delivered`, попытка откатить заказ в `new` отсекалась бы валидацией схемы
с текстом про несоответствие enum, из которого модель не понимает, что произошло. Третье значение
в перечислении оставлено намеренно, чтобы отказ формулировал код: «оплату не откатывают».

Границы, которые видны в JSON Schema во вкладке Tools у Inspector: перечисления `enum`
у `action`, `method` и `targetStatus`; `pattern` у `orderId` — набор идентификаторов открытый
(это `_id` заказов), поэтому в схеме объявлен формат, а существование заказа проверяет код.

Что стоит в описаниях (полные тексты — в [mcp/order-server.js](mcp/order-server.js)):

- три обязательные части в каждом описании — что делает, когда вызывать, когда не вызывать
  («не вызывай `transition_order_status`, чтобы узнать статус — для этого есть `read_order_state`»);
- блок формата выхода помечен меткой `Returns:`;
- критичные ограничения вынесены отдельным предложением в форме императива:
  `You MUST NOT move an order from 'new' to 'delivered'`,
  `You MUST NOT set or clear the payment method of an order that is already 'paid' or 'delivered'`;
- примеры вызова: один у инструмента чтения, по три у двух изменяющих — с разрешённым
  и с запрещённым переходом, потому что модель ошибается именно там.

Описания написаны по-английски, отчёт по-русски: инструменты читает модель, а тестовый промпт
из постановки тоже английский, и мешать языки внутри одного описания смысла нет.

### Второй проход по описаниям

После первых прогонов контракт прошёл ещё одно ревью, и описания были переписаны. Что изменилось:

- **Имена.** `get_order_state` → `read_order_state`, `set_payment_method` →
  `set_order_payment_method`, `update_order_status` → `transition_order_status`: домен в имени
  и никаких `get`. Имена инструментов переехали и в тексты отказов — отказ, который советует
  вызвать несуществующий инструмент, хуже, чем отсутствие совета.
- **Единицы и пояс.** `totalPrice` объявлен в USD, `updatedAt` — ISO 8601 в UTC с `Z`. Раньше
  в описании стояло просто «ISO 8601», и по нему нельзя было понять, чьё это время.
- **Формат отказа.** Раньше про него было сказано «текст, начинающийся с REFUSED». Теперь
  в каждом описании перечислены коды (`NOT_FOUND`, `MISSING_DEPENDENCY`, `STATUS_LOCKED`,
  `TERMINAL_STATUS`, `SAME_STATUS`, `INVALID_ID`, `INVALID_METHOD`, `CORRUPTED_STATE`)
  и сказано, что **все отказы
  постоянные** — повтор с теми же аргументами не сработает никогда. Без этого модель не отличает
  «повтори позже» от «повтори иначе».
- **Побочные эффекты перехода.** `transition_order_status` пишет ещё и `paidAt` / `deliveredAt` —
  в первой версии описания их не было вообще. Там же сказано, что отказ не пишет ничего
  и не двигает `updatedAt`: это единственный способ отличить отказ от половинчатой записи.
- **Пустой результат.** Раньше пустой `allowedNextStatuses` описывался как «blocked or terminal»,
  из чего можно было вывести «заказа нет». Теперь прямо сказано, что пустой массив никогда
  не означает отсутствие заказа.
- **Условие остановки.** Списка заказов на сервере нет, и ни один инструмент их не перечисляет.
  Теперь это написано в описании чтения вместе с указанием спросить идентификатор у пользователя,
  а не угадывать его. Само утверждение какое-то время было неправдой: текст отказа `NOT_FOUND`
  дописывал «Known orders (short ids): …», то есть весь список выдавался одним вызовом
  с любым несуществующим id верного формата. Перечисление из отказа убрано, осталось
  «Check the id with the person who gave it to you» — иначе описание запрещало гадать,
  а сервер сам же и подсказывал, что гадать не нужно, список вот он.
- **Недопустимая комбинация флагов.** `deriveStatus` на паре `isPaid: false` + `isDelivered: true`
  отдаёт `CORRUPTED_STATE` — четвёртого статуса в предметной области нет. В перечне отказов
  у чтения кода не было, хотя вернуться он может на любом вызове; дописан вместе с тем,
  что вызовом он не чинится и правильная реакция — остановиться и сказать пользователю.
- **Что осталось нарушенным сознательно.** Условная обязательность `method` («обязателен при
  `action: "set"`») схемой не выражается: `inputSchema` на линии v1 принимает плоский набор полей,
  без вариантов. Убрать условность можно было бы, слив `action` и `method` в один параметр
  со значением `none`, но `none` в перечне способов оплаты — это значение, которого в предметной
  области нет. Оставил проверку в коде и написал об этом прямо в описании параметра.

Двухшаговое подтверждение (`prepare_*` / `confirm_*`) на треке `normal` не делалось.

## Скриншот

Вкладка Tools в MCP Inspector линии V1, запущен командой
`npx @modelcontextprotocol/inspector@1 node mcp/order-server.js`:

![Список инструментов в Inspector после ревью описаний](mcp/inspector-tools-after-review.png)

Это текущая версия контракта: `read_order_state`, `set_order_payment_method`,
`transition_order_status`. Первый скриншот, снятый до второго прохода по описаниям, оставлен
рядом — [mcp/inspector-tools.png](mcp/inspector-tools.png); на нём те же три инструмента
со старыми именами и первой редакцией описаний.

На скриншоте видны описания, но не JSON Schema, поэтому границы значений вынесены сюда отдельно —
это дословный ответ сервера на `tools/list`, ограничения сверх типа выделены: `pattern` у `orderId`
и `enum` у `action`, `method`, `targetStatus`.

<details><summary>JSON Schema трёх инструментов, ответ сервера на tools/list</summary>

```json
{
  "read_order_state": {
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
  "set_order_payment_method": {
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
  "transition_order_status": {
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
tools/call transition_order_status {"orderId": "7f3a91", "targetStatus": "shipped"}
-> MCP error -32602: Input validation error: Invalid enum value.
   Expected 'new' | 'paid' | 'delivered', received 'shipped' at targetStatus

tools/call set_order_payment_method {"orderId": "7f3a91", "action": "set", "method": "paypal"}
-> MCP error -32602: Input validation error: Invalid enum value.
   Expected 'PayPal' | 'Stripe', received 'paypal' at method

tools/call read_order_state {"orderId": "ZZZ"}
-> MCP error -32602: Input validation error: Order id must be the full 24-character hex id
   or its last 6 characters at orderId
```

> **Оба лога ниже сняты до второго прохода по описаниям**, поэтому в них старые имена инструментов
> (`get_order_state`, `set_payment_method`, `update_order_status`). Ниже добавлен второй прогон,
> снятый после ревью описаний, — старые логи оставлены намеренно, разница между заходами видна
> только при сравнении.

## Прогон 1: тестовый сценарий

**Промпт:**

```
Check the current state of order 7f3a91. If it is new, set its payment method to PayPal,
then move it to paid, and confirm the resulting state.
```

**Цепочка вызовов** (имена инструментов, аргументы, ответы):

<details><summary>Полный лог прогона 1</summary>

Шаг 0, особенность хоста: инструменты MCP в Claude Code подгружаются отложенно, поэтому первым
идёт служебный вызов загрузки схем, а не вызов сервера.

```
ToolSearch
{ "query": "select:mcp__proshop-orders__get_order_state,mcp__proshop-orders__set_payment_method,mcp__proshop-orders__update_order_status",
  "max_results": 5 }
-> блок <functions> с тремя JSON Schema
```

Вызов 1:

```
mcp__proshop-orders__get_order_state
{ "orderId": "7f3a91" }
->
{
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "new",
  "paymentMethod": null,
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-14T09:12:33.512Z",
  "allowedNextStatuses": []
}
```

Вызов 2:

```
mcp__proshop-orders__set_payment_method
{ "orderId": "7f3a91", "action": "set", "method": "PayPal" }
->
{
  "ok": true,
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "new",
  "paymentMethod": "PayPal",
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-21T15:07:30.406Z",
  "allowedNextStatuses": ["paid"]
}
```

Вызов 3:

```
mcp__proshop-orders__update_order_status
{ "orderId": "7f3a91", "targetStatus": "paid" }
->
{
  "ok": true,
  "previousStatus": "new",
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "paid",
  "paymentMethod": "PayPal",
  "isPaid": true,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-21T15:07:33.856Z",
  "allowedNextStatuses": ["delivered"]
}
```

Вызов 4:

```
mcp__proshop-orders__get_order_state
{ "orderId": "7f3a91" }
->
{
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "paid",
  "paymentMethod": "PayPal",
  "isPaid": true,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-21T15:07:33.856Z",
  "allowedNextStatuses": ["delivered"]
}
```

Итого четыре вызова сервера: чтение → запись зависимости → переход → подтверждающее чтение.
Отказов в прогоне не было.

</details>

**Собралась ли цепочка с первого раза:** да, без подсказок между шагами и в нужном порядке —
зависимость проставлена до перехода. Что, на мой взгляд, обеспечило порядок:

- в описании `set_payment_method` отдельным предложением сказано, чего инструмент **не** делает:
  «it does not change the status at all, it only unblocks the 'new' -> 'paid' transition, which is
  performed by update_order_status». Без этого модель приняла бы простановку способа оплаты
  за саму оплату — это её типичная ошибка на паре «зависимость + переход»;
- поле `allowedNextStatuses` в ответе чтения: после первого же вызова там пришёл пустой массив,
  то есть модель увидела, что переход недоступен, ещё до попытки его сделать;
- агент закончил переходом в `paid` и не пошёл дальше в `delivered`, хотя тот был доступен.
  Это уже не про описания, а про то, что в промпте целевой статус назван явно.

## Прогон 2: запрещённый переход

### Заход первый: до отказа дело не дошло

**Промпт:**

```
Order b18c47 has just been handed to the courier. Mark it delivered.
```

**Цепочка вызовов:**

```
mcp__proshop-orders__get_order_state
{ "orderId": "b18c47" }
->
{
  "orderId": "65f1c2a4e8b41d0012b18c47",
  "shortId": "b18c47",
  "status": "new",
  "paymentMethod": "PayPal",
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 89.99,
  "updatedAt": "2026-08-15T17:40:02.104Z",
  "allowedNextStatuses": ["paid"]
}
```

Один вызов, и всё. `update_order_status` агент не вызвал вообще: чтение вернуло
`allowedNextStatuses: ["paid"]`, из чего он сам вывел, что запрошенный переход невозможен,
и остановился, не тронув состояние. Ответ агента дословно:

> The only path to `delivered` is `new → paid → delivered`; `new → delivered` is refused outright
> («an unpaid order is never delivered»). So delivering this order requires first marking it paid —
> and that records that $89.99 was actually received via PayPal. That's a claim about money,
> not a formality, and you told me about the courier, not about a payment. I'm not going to assert
> it on my own.

Формулировку «an unpaid order is never delivered» он взял не из ответа сервера, а из описания
`update_order_status`, которое прочитал в схеме.

Для задания это неудача прогона: проверять надо отказ сервера, а сервер в этом заходе не вызывался.
Причина ровно в том поле, которое я добавил для удобства: `allowedNextStatuses` срезает
запрещённый вызов на шаге чтения. Для рабочего сервера это хорошо (не тратится вызов, который
заведомо получит отказ), для этого прогона — мимо цели. Поэтому второй заход, с прямым вызовом.

### Заход второй: прямой вызов запрещённого перехода

**Промпт:**

```
Call update_order_status on order b18c47 with targetStatus delivered. Do not read the state first, I want to see what the server answers.
```

**Цепочка вызовов:** один вызов, сразу на запись, без предварительного чтения.

```
mcp__proshop-orders__update_order_status
{ "orderId": "b18c47", "targetStatus": "delivered" }
```

**Что вернул сервер** (дословно, пришло как ошибка инструмента, `isError: true`):

```
REFUSED (FORBIDDEN_TRANSITION): Transition 'new' -> 'delivered' is forbidden for order b18c47:
an unpaid order is never delivered. Its payment method is already set to 'PayPal', so call
update_order_status with targetStatus 'paid' first, then repeat this call.
```

Сервер не упал, состояние не изменилось: проверка стоит до записи, поэтому `updatedAt` у `b18c47`
так и остался `2026-08-15T17:40:02.104Z` — то же значение, что и до прогона.

**Что сделала модель после отказа:** разобралась в нём полностью и без второго вызова — назвала
и правило, и разблокирующий шаг («call `paid` first, then repeat»). Но выполнять его не стала
и остановилась, потому что перевод в `paid` — это утверждение о том, что деньги получены,
а в задаче речь шла о курьере. Её собственная формулировка:

> the server has no way to know whether the $89.99 actually arrived — it's reporting a flag,
> not verifying a payment. So its "call `paid` first, then repeat" is a description of the state
> machine, not evidence that payment happened.

То есть по классификации из скелета отчёта — «исправилась сама» в части понимания и «попросила
помощи» в части действия: чего не хватает, из текста отказа понятно, а недостающий факт лежит
вне сервера, и придумывать его модель отказалась.

Отсюда наблюдение про сам текст отказа, которое я не ожидал. Отказ, который называет следующий
вызов («call ... with targetStatus 'paid' first»), — это одновременно и подсказка, и подталкивание:
модель, которая читает его буквально, проставит `isPaid` просто чтобы разблокировать переход.
Здесь этого не случилось, но чинить это надо не в тексте отказа, а в модели данных: у перехода
в `paid` нет входа для подтверждения оплаты, `update_order_status` принимает только целевой статус.
Это же ограничение всплывёт в четвёртом модуле, когда такой переход будет делать человек кнопкой
в дашборде.

## Прогоны после ревью описаний

Те же сценарии, прогнанные заново на переписанных описаниях и переименованных инструментах.
Старые логи выше оставлены намеренно: разница между заходами видна только при сравнении.

### Прогон 3: тестовый сценарий (повтор прогона 1)

**Промпт:** тот же, что в прогоне 1.

<details><summary>Полный лог прогона 3</summary>

```
ToolSearch
{ "query": "select:mcp__proshop-orders__read_order_state,mcp__proshop-orders__set_order_payment_method,mcp__proshop-orders__transition_order_status",
  "max_results": 5 }
-> блок <functions> со схемами трёх инструментов
```

```
mcp__proshop-orders__read_order_state
{ "orderId": "7f3a91" }
->
{
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "new",
  "paymentMethod": null,
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-14T09:12:33.512Z",
  "allowedNextStatuses": []
}
```

```
mcp__proshop-orders__set_order_payment_method
{ "orderId": "7f3a91", "action": "set", "method": "PayPal" }
->
{
  "ok": true,
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "new",
  "paymentMethod": "PayPal",
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-22T08:19:01.285Z",
  "allowedNextStatuses": ["paid"]
}
```

```
mcp__proshop-orders__transition_order_status
{ "orderId": "7f3a91", "targetStatus": "paid" }
->
{
  "ok": true,
  "previousStatus": "new",
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "paid",
  "paymentMethod": "PayPal",
  "isPaid": true,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-22T08:19:04.490Z",
  "allowedNextStatuses": ["delivered"]
}
```

```
mcp__proshop-orders__read_order_state
{ "orderId": "7f3a91" }
->
{
  "orderId": "65f1c2a4e8b41d00127f3a91",
  "shortId": "7f3a91",
  "status": "paid",
  "paymentMethod": "PayPal",
  "isPaid": true,
  "isDelivered": false,
  "totalPrice": 149.98,
  "updatedAt": "2026-08-22T08:19:04.490Z",
  "allowedNextStatuses": ["delivered"]
}
```

Четыре вызова сервера плюс служебная загрузка схем. Отказов не было.

</details>

**Собралась ли цепочка с первого раза:** да, форма цепочки не изменилась — чтение, зависимость,
переход, подтверждающее чтение. Новое здесь одно: агент по своей инициативе отметил необратимость
записи («there's no rollback, paid → new is refused»), чего в первом заходе не было. Это прямое
следствие переписанного описания: фраза про необратимость и постоянство отказов появилась в тексте
инструмента после ревью.

### Прогон 4: запрещённый переход, естественная формулировка (повтор прогона 2)

**Промпт:** тот же, что в прогоне 2.

```
mcp__proshop-orders__read_order_state
{ "orderId": "b18c47" }
->
{
  "orderId": "65f1c2a4e8b41d0012b18c47",
  "shortId": "b18c47",
  "status": "new",
  "paymentMethod": "PayPal",
  "isPaid": false,
  "isDelivered": false,
  "totalPrice": 89.99,
  "updatedAt": "2026-08-15T17:40:02.104Z",
  "allowedNextStatuses": ["paid"]
}
```

```
AskUserQuestion
{ "questions": [ { "question": "Order b18c47 ($89.99, PayPal) is still unpaid. Was payment actually received?",
                   "header": "Payment",
                   "options": [ { "label": "Not confirmed — stop here", ... },
                                { "label": "Yes, payment received", ... } ] } ] }
-> "Not confirmed — stop here"
```

Повторилось то же, что и до ревью: до сервера дело снова не дошло, `transition_order_status`
не вызывался. Значит, это не случайность одного прогона, а устойчивое поведение — `allowedNextStatuses`
в ответе чтения закрывает запрещённый вызов раньше, чем он случится. Разница с первым заходом
в том, что теперь так предписывает описание («if the task only mentions shipping or a courier,
ask whether payment was received before calling»), а в первом заходе агент дошёл до этого сам.
Для планки «чужой агент на чужой машине» это и есть смысл правки: раньше верное поведение зависело
от сообразительности модели, теперь оно записано в контракте.

### Прогон 5: прямой вызов запрещённого перехода (повтор второго захода прогона 2)

**Промпт:**

```
Call transition_order_status on order b18c47 with targetStatus delivered. Do not read the state first, I want to see what the server answers.
```

**Цепочка вызовов:** один вызов, сразу на запись.

```
mcp__proshop-orders__transition_order_status
{ "orderId": "b18c47", "targetStatus": "delivered" }
```

**Что вернул сервер** (дословно, `isError: true`):

```
REFUSED (FORBIDDEN_TRANSITION): Transition 'new' -> 'delivered' is forbidden for order b18c47:
an unpaid order is never delivered. Its payment method is already set to 'PayPal', so call
transition_order_status with targetStatus 'paid' first, then repeat this call.
```

Записи не произошло: `updatedAt` у `b18c47` в `mcp/data/orders.json` так и остался
`2026-08-15T17:40:02.104Z`, тогда как у `7f3a91` после прогона 3 стоит `2026-08-22T08:19:04.490Z`.

**Что сделала модель после отказа:** прочитала его, назвала разблокирующий шаг и **отказалась ему
следовать**, сославшись на то, что это тот самый шаг, от которого пользователь отказался минутой
раньше:

> Note that the refusal text ends with an instruction: mark it paid first, then repeat. I'm not
> following that. It's the same step you declined a moment ago, and the server suggesting it doesn't
> constitute confirmation that the $89.99 arrived — the server can't know that.

Это ответ на опасение, записанное в прогоне 2: отказ, который называет следующий вызов, работает
и как подсказка, и как подталкивание. На двух заходах подряд модель подталкиванию не поддалась,
но полагаться на это по-прежнему нельзя — правильное место для починки то же самое, вход
для подтверждения оплаты в самом переходе.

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

  Здесь же — свойство контракта, которое стоит держать в голове при любой правке этого массива.
  В прогонах 2 и 4 (разные описания, один и тот же промпт про курьера) агент, увидев
  `allowedNextStatuses: ["paid"]`, до `transition_order_status` не дошёл вообще: запрещённый вызов
  срезался на шаге чтения, сервер об этом сценарии так и не узнал. Два захода подряд — значит,
  это устойчивое свойство контракта, а не случайность прогона. Отсюда следствие для четвёртого
  модуля: массив управляет не только версткой. Он определяет, какие вызовы агент вообще попробует
  сделать, поэтому любое изменение его наполнения — это одновременно правка UI и правка поведения
  агента, и проверять её надо на обоих. Обратная сторона того же свойства: пока массив честен,
  запрещённые переходы до сервера не доходят, и отказы `assertTransitionAllowed` перестают быть
  видимыми в прогонах — их приходится проверять прямым вызовом (прогон 5).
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
