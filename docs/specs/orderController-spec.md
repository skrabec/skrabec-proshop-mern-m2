# Спецификация: orderController.js + orderRoutes.js

Восстановлена по коду по состоянию на коммит `1033280` (ветка `m5`).

## 1. Обзор

Модуль отвечает за жизненный цикл заказа с точки зрения API: создание заказа из корзины,
чтение одного заказа или списка заказов и перевод заказа между двумя булевыми состояниями,
«оплачен» и «доставлен». Он не содержит собственной модели предметной области поверх
Mongoose-схемы `Order`: все проверки, которые есть, это проверки владения (кто вызывает) и
проверки наличия (существует ли запись), а не проверки бизнес-переходов (можно ли из текущего
состояния попасть в запрошенное).

Шесть обработчиков делятся на три группы по субъекту доступа. `addOrderItems` доступен любому
залогиненному пользователю и создаёт заказ от его имени: `req.user._id` берётся из
`protect`-мидлвары и не может быть подменён телом запроса. `getOrderById` и `updateOrderToPaid`
тоже открыты любому залогиненному пользователю, но после загрузки записи из базы проверяют, что
вызывающий либо владелец заказа (`order.user`), либо администратор; иначе отвечают 401.
`getMyOrders` не нуждается в отдельной проверке владения, потому что сама выборка уже
отфильтрована по `req.user._id`. Третья группа, `getOrders` и `updateOrderToDelivered`, закрыта
на уровне маршрута мидлварой `admin` и внутри обработчика собственных проверок доступа не
делает.

Создание заказа (`addOrderItems`) перед записью в базу делает одну проверку остатка на складе:
для каждой позиции корзины ищет товар по `product` и, если товар найден и его `countInStock`
меньше запрошенного `qty`, отклоняет весь запрос целиком с 400 и остальные позиции не
проверяет (короткое замыкание на первом дефиците). Если товар с таким id не найден в базе,
модуль эту ситуацию не обрабатывает сам и полагается на то, что Mongoose-валидация схемы
`Order` (поле `product` обязательно и типизировано как `ObjectId` со ссылкой на `Product`)
отклонит сохранение позже, при `order.save()`.

Модуль не проверяет присланные клиентом суммы (`itemsPrice`, `taxPrice`, `shippingPrice`,
`totalPrice`) против фактических цен товаров, не выполняет пересчёт на сервере и не
верифицирует платёж через внешний PayPal API при `updateOrderToPaid`: `paymentResult`
записывается из тела запроса как есть. `updateOrderToDelivered` не проверяет, что заказ
оплачен, прежде чем пометить его доставленным. Оба обработчика перевода статуса не проверяют
текущее состояние заказа (`isPaid`/`isDelivered`) перед изменением, то есть переход технически
идемпотентен и обратим повторным вызовом в обе стороны.

Список заказов возвращается модулем в двух формах без пагинации: `getMyOrders` отдаёт заказы
текущего пользователя без `populate`, `getOrders` отдаёт все заказы в коллекции с
`populate('user', 'id name')`. Оба запроса тянут всю выборку целиком в одном ответе.

## 2. Таблица решений

| Условие | Что происходит | Файл:строка |
| --- | --- | --- |
| `orderItems` передан и его длина `=== 0` | 400, `"No order items"` | [orderController.js:19-22](../../backend/controllers/orderController.js#L19-L22) |
| `orderItems` не передан (`undefined`/`null`) | Проверка остатка и весь `if` со статусом 0 пропускаются, заказ создаётся из того, что пришло (в т.ч. без позиций) | [orderController.js:19,23-24](../../backend/controllers/orderController.js#L19) |
| Для позиции корзины найден товар и `product.countInStock < item.qty` | 400, `` `Not enough stock for ${product.name}` ``, цикл прерывается через `throw` | [orderController.js:35-38](../../backend/controllers/orderController.js#L35-L38) |
| Для позиции корзины товар с таким `product`-id не найден в `Product.find` | Проверка остатка для этой позиции молча пропускается (`product` — `undefined`), ошибка не бросается | [orderController.js:30-38](../../backend/controllers/orderController.js#L30-L38) |
| Все позиции прошли проверку остатка (или проверки не было) | `new Order(...)` с `user: req.user._id` из токена, `order.save()`, 201 с созданным заказом | [orderController.js:42-55](../../backend/controllers/orderController.js#L42-L55) |
| `getOrderById`: запись найдена | Переход к проверке владения | [orderController.js:68](../../backend/controllers/orderController.js#L68) |
| `getOrderById`: `order.user._id !== req.user._id` и `!req.user.isAdmin` | 401, `"Not authorized to view this order"` | [orderController.js:69-72](../../backend/controllers/orderController.js#L69-L72) |
| `getOrderById` / `updateOrderToPaid` / `updateOrderToDelivered`: запись не найдена | 404, `"Order not found"` | [orderController.js:75-77](../../backend/controllers/orderController.js#L75-L77), [:105-107](../../backend/controllers/orderController.js#L105-L107), [:123-126](../../backend/controllers/orderController.js#L123-L126) |
| `updateOrderToPaid`: `order.user !== req.user._id` и `!req.user.isAdmin` | 401, `"Not authorized to update this order"`, заказ не сохраняется | [orderController.js:87-90](../../backend/controllers/orderController.js#L87-L90) |
| `updateOrderToPaid`: владение подтверждено | `isPaid = true`, `paidAt = Date.now()`, `paymentResult` целиком из `req.body` (включая `req.body.payer.email_address` без проверки наличия `payer`), `save()`, 200 | [orderController.js:92-103](../../backend/controllers/orderController.js#L92-L103) |
| `updateOrderToDelivered`: запись найдена | Владение/статус оплаты не проверяются, сразу `isDelivered = true`, `deliveredAt = Date.now()`, `save()`, 200 (доступ уже ограничен `admin` на уровне маршрута) | [orderController.js:116-122](../../backend/controllers/orderController.js#L116-L122) |
| `getMyOrders` | `Order.find({ user: req.user._id })`, без `populate`, без пагинации, 200 со списком (пустой массив, если заказов нет) | [orderController.js:132-135](../../backend/controllers/orderController.js#L132-L135) |
| `getOrders` | `Order.find({})` с `populate('user', 'id name')`, без пагинации, 200 со всей коллекцией | [orderController.js:140-143](../../backend/controllers/orderController.js#L140-L143) |
| Любой обработчик: `Order.save()`/`Order.find*` отклоняет промис (ошибка БД, `CastError` невалидного `:id` и т. п.) | `asyncHandler` перехватывает и вызывает `next(err)`; если `res.status(...)` до этого не вызывался, `errorHandler` отвечает 500 | [orderController.js](../../backend/controllers/orderController.js) (везде, через `express-async-handler`), [errorMiddleware.js:7-9](../../backend/middleware/errorMiddleware.js#L7-L9) |
| Маршрутизация: порядок объявления `/myorders` перед `/:id` | `GET /api/orders/myorders` не перехватывается как `GET /api/orders/:id` с `id = "myorders"` | [orderRoutes.js:14-15](../../backend/routes/orderRoutes.js#L14-L15) |
| Маршрутизация: какая мидлвара стоит перед каждым обработчиком | `POST /`, `GET /:id`, `PUT /:id/pay` — только `protect` (проверка владения внутри контроллера); `GET /`, `PUT /:id/deliver` — `protect, admin` (проверки внутри контроллера нет) | [orderRoutes.js:13-17](../../backend/routes/orderRoutes.js#L13-L17) |

## 3. Диаграмма последовательности

Основной поток — создание заказа (`POST /api/orders`), плюс ветка ошибки нехватки товара на
складе.

```mermaid
sequenceDiagram
    participant Client
    participant Router as orderRoutes
    participant Protect as protect (authMiddleware)
    participant Ctrl as addOrderItems
    participant ProductModel as Product
    participant OrderModel as Order

    Client->>Router: POST /api/orders (Authorization: Bearer <token>, body: orderItems, ...)
    Router->>Protect: protect(req, res, next)
    Protect->>Protect: jwt.verify(token)
    Protect->>OrderModel: (через User) findById(decoded.id).select('-password')
    Protect-->>Router: req.user = найденный пользователь, next()
    Router->>Ctrl: addOrderItems(req, res)

    alt orderItems.length === 0
        Ctrl-->>Client: 400 "No order items"
    else есть позиции
        Ctrl->>ProductModel: find({ _id: { $in: orderItems.map(product) } })
        ProductModel-->>Ctrl: список найденных товаров

        loop для каждой позиции orderItems
            Ctrl->>Ctrl: найти товар в списке по item.product
            alt товар найден и countInStock < item.qty
                Ctrl-->>Client: 400 "Not enough stock for {name}"
            else остатка достаточно или товар не найден
                Ctrl->>Ctrl: перейти к следующей позиции
            end
        end

        Ctrl->>OrderModel: new Order({ ..., user: req.user._id }).save()
        alt save() выполнен успешно
            OrderModel-->>Ctrl: createdOrder
            Ctrl-->>Client: 201 createdOrder
        else save() отклонён (ошибка валидации/БД)
            OrderModel-->>Ctrl: rejected Promise
            Ctrl-->>Client: next(err) -> errorHandler -> 500 { message, stack }
        end
    end
```

## 4. Крайние случаи

1. `orderItems` — пустой массив (`length === 0`) → 400 `"No order items"` до какого-либо
   обращения к базе ([orderController.js:19-22](../../backend/controllers/orderController.js#L19-L22)).
2. `orderItems` отсутствует в теле вовсе (`undefined`) → условие `orderItems.length === 0`
   ложно (нельзя прочитать `.length` у `undefined`… на самом деле JS вычисляет
   `undefined && ...` как `undefined`, что falsy, поэтому проверка не выполняется), код идёт в
   `else`, но внутренний `if (orderItems)` тоже ложен, и заказ создаётся с `orderItems:
   undefined` — сохранение упадёт на валидации схемы, если у `orderItems` в схеме нет
   `default: []`.
3. Одна позиция корзины ссылается на `product`-id, которого нет в коллекции `Product` —
   `products.find(...)` вернёт `undefined`, проверка остатка для этой позиции молча
   пропускается (см. строку 34: `// Unresolvable product ids are left to schema validation on
   save.`), запрос не падает на этом шаге.
4. Ровно на границе: `product.countInStock === item.qty` — проверка `<` пропускает этот случай,
   заказ создаётся, остаток обнулится.
5. `product.countInStock < item.qty` для второй и последующих позиций при том, что первая
   прошла — цикл `for...of` доходит до неё и всё равно бросает 400, но уже после того, как
   товары для более ранних позиций были найдены (не изменены — модуль не списывает остаток
   нигде).
6. Два параллельных запроса `addOrderItems` с одинаковыми позициями и остатком ровно на один
   заказ — оба читают `countInStock` до `save()` любого из них, оба пройдут проверку и оба
   создадут заказ: `countInStock` в модуле нигде не уменьшается и не блокируется, гонка не
   закрыта на уровне этого контроллера.
7. `getOrderById` с `:id`, не являющимся валидным `ObjectId` (например, пустая строка) —
   `Order.findById` отклоняет промис `CastError`, `res.status(...)` не был вызван до `throw`,
   поэтому `errorHandler` отвечает 500, а не 400 (подтверждено тестом
   `backend/__tests__/orderController.getOrderById.test.js:187-207`).
8. `getOrderById`/`updateOrderToPaid` с валидным, но не существующим `:id` → 404 `"Order not
   found"`.
9. `getOrderById` вызван пользователем, не являющимся ни владельцем, ни админом → 401, тело
   заказа в ответ не попадает.
10. `getOrderById` вызван админом за чужой заказ → 200, доступ разрешён независимо от владения.
11. `updateOrderToPaid` с телом запроса без поля `payer` (например, прямой вызов API в обход
    UI) → `req.body.payer.email_address` бросает `TypeError` при чтении свойства `undefined`,
    заказ не сохраняется (до `order.save()` дело не доходит).
12. `updateOrderToPaid` вызван повторно для уже оплаченного заказа (`isPaid === true`) —
    обработчик не проверяет текущее состояние, перезаписывает `paymentResult`,
    `paidAt` новым значением и отвечает 200 как при первой оплате.
13. `updateOrderToDelivered` вызван для заказа с `isPaid === false` — доставка проставляется
    без проверки оплаты, потому что такой проверки в коде нет.
14. `updateOrderToDelivered` вызван повторно для уже доставленного заказа — `deliveredAt`
    перезаписывается новым `Date.now()`, ответ 200, ошибки нет.
15. `getMyOrders` для пользователя без единого заказа → `Order.find` возвращает `[]`, ответ 200
    с пустым массивом, а не 404.
16. `getOrders` на коллекции с очень большим числом заказов → вся коллекция сериализуется в
    один JSON-ответ, `limit`/`skip`/`page` в запросе не поддерживаются и ни на что не влияют.
17. `getOrders`: заказ, у которого `user` — `ObjectId`, ссылающийся на уже удалённого
    пользователя → `populate('user', 'id name')` оставит `order.user` как `null`, элемент
    списка всё равно попадёт в ответ.
18. `addOrderItems` с `itemsPrice`/`taxPrice`/`shippingPrice`/`totalPrice`, не соответствующими
    сумме `orderItems` × их фактической цене на сервере → заказ создаётся с суммами как есть,
    сервер их не пересчитывает и не сверяет.
19. Обрыв соединения с MongoDB в середине `Order.find`/`Order.save()` в любом из шести
    обработчиков → `asyncHandler` перехватывает отклонённый промис и вызывает `next(err)`,
    ответ клиенту — 500 с `err.message` (и `err.stack` вне `production`), см.
    [errorMiddleware.js:7-13](../../backend/middleware/errorMiddleware.js#L7-L13).
20. Запрос `GET /api/orders/myorders` — из-за порядка регистрации маршрутов
    ([orderRoutes.js:14-15](../../backend/routes/orderRoutes.js#L14-L15)) отрабатывает
    `getMyOrders`, а не `getOrderById` с `id="myorders"`; при обратном порядке регистрации
    второй запрос упал бы `CastError`-ом на этапе 7.

## 5. Открытые вопросы

Ниже — только то, что осталось непрояснённым/неисправленным после ревью `m5/synthesis.md`;
уже исправленные в текущей ветке пункты (IDOR в `getOrderById`, отсутствие проверки владения в
`updateOrderToPaid`, отсутствие `protect`/`admin` и лимита размера в `uploadRoutes.js`) в этот
раздел не включены — они закрыты коммитами `127e2fb`, `4d637a4`, `f1c0b9f`, см.
`m5/fixes/fix-1.md`, `fix-2.md`, `fix-3.md`.

- **`getOrders` без пагинации** (`m5/synthesis.md`, HIGH #5, [orderController.js:140-143](../../backend/controllers/orderController.js#L140-L143)).
  `DESIGN.md` требует пагинацию таблицы заказов после 20 строк, `getProducts` в соседнем
  контроллере такую пагинацию уже реализует, `getOrders` — нет. Не исправлено.
- **Нет исполнения машины состояний заказа на сервере** (`m5/synthesis.md`, HIGH #24 /
  architecture-mate HIGH #1). Правила переходов (доставлен — финален; оплачен не откатывается в
  новый; оплачен требует способ оплаты; новый не может сразу стать доставленным) существуют
  только в `mcp/orderLogic.js` и `frontend/src/utils/orderStatus.js`, но не в
  `updateOrderToPaid`/`updateOrderToDelivered`, которые единственные реально пишут в MongoDB.
  Соответствует крайним случаям 12-14 выше. Не исправлено; неясно, должен ли `orderController.js`
  импортировать общую проверку или дублировать её.
- **`updateOrderToPaid` не верифицирует платёж через PayPal на сервере**
  (`m5/synthesis.md`, HIGH #1, вторая часть; явно отложено в `m5/fixes/fix-2.md`, раздел «Что
  осталось не сделано»). `paymentResult` пишется из `req.body` как есть, `PAYPAL_CLIENT_SECRET`
  в проекте пока не заведён. Это сознательно отложенная, а не забытая часть находки — но она всё
  ещё открыта.
- **Не ясно из кода**, должен ли `addOrderItems` пересчитывать `itemsPrice`/`taxPrice`/
  `shippingPrice`/`totalPrice` на сервере вместо доверия клиенту (крайний случай 18). Модель
  `Order` эти поля просто хранит, признаков серверного пересчёта в модуле нет.
- **Не ясно из кода**, является ли пропуск проверки остатка для нерезолвящегося `product`-id
  (крайний случай 3, комментарий на [orderController.js:34](../../backend/controllers/orderController.js#L34))
  осознанным решением («пусть упадёт на валидации схемы») или недосмотром: `Order.save()`
  действительно отклонит документ с невалидным/отсутствующим `product`, но по другой причине и
  с другим сообщением об ошибке, чем `"Not enough stock"`.

## 6. Предлагаемые тесты

Отмечены звёздочкой (`*`) сценарии, уже покрытые существующими тестами
(`backend/__tests__/orderController.getOrderById.test.js`,
`backend/__tests__/orderController.updateOrderToPaid.test.js`) — перечислены для полноты
картины модуля, повторно писать не нужно.

- `addOrderItems`: пустой `orderItems` → 400 `"No order items"`, `Order.save` не вызывается.
- `addOrderItems`: `orderItems` отсутствует в теле → поведение сохранения (падает на валидации
  схемы или проходит с `orderItems: undefined`), зафиксировать текущий факт.
- `addOrderItems`: одна позиция с `countInStock < qty` → 400 с именем товара в сообщении,
  `Order.save` не вызывается.
- `addOrderItems`: `countInStock === qty` (граница) → заказ создаётся, 201.
- `addOrderItems`: позиция ссылается на несуществующий `product`-id → запрос не падает на
  проверке остатка, поведение `Order.save()` для этого случая зафиксировать отдельно.
- `addOrderItems`: успешный путь → `user` в созданном заказе равен `req.user._id`, а не
  значению из тела запроса (если такое передать).
- `addOrderItems`: `Order.save()` отклоняет промис → `next(err)`, ответ 500.
- `getOrderById`: владелец получает свой заказ*.
- `getOrderById`: чужой заказ от не-админа → 401*.
- `getOrderById`: чужой заказ от админа → 200*.
- `getOrderById`: несуществующий `:id` → 404*.
- `getOrderById`: невалидный `:id` (`CastError`) → 500, а не 400*.
- `updateOrderToPaid`: владелец помечает свой заказ оплаченным → 200, `isPaid`, `paidAt`,
  `paymentResult` выставлены из тела запроса*.
- `updateOrderToPaid`: чужой заказ от не-админа → 401, заказ не изменяется*.
- `updateOrderToPaid`: чужой заказ от админа → 200*.
- `updateOrderToPaid`: тело без `payer` → необработанный `TypeError`, `save()` не вызывается*.
- `updateOrderToPaid`: повторный вызов для уже оплаченного заказа → зафиксировать, что
  `paymentResult`/`paidAt` перезаписываются без ошибки (в поддержку решения по открытому вопросу
  о машине состояний).
- `updateOrderToDelivered`: заказ с `isPaid === false` помечается доставленным без ошибки →
  зафиксировать текущее поведение (в поддержку решения по открытому вопросу о машине состояний).
- `updateOrderToDelivered`: несуществующий `:id` → 404.
- `getMyOrders`: пользователь без заказов → 200 с пустым массивом.
- `getMyOrders`: заказ другого пользователя не попадает в выборку.
- `getOrders`: ответ включает заказы всех пользователей с заполненным `user.name`/`user.id` из
  `populate`.
- `getOrders`: заказ с удалённым пользователем (`populate` не резолвится) → элемент остаётся в
  ответе с `user: null`.
- Маршрутизация: `GET /api/orders/myorders` не должен попадать в `getOrderById` с
  `id === 'myorders'` (регрессионный тест на порядок регистрации маршрутов).
