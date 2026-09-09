# Спецификация: productController.js + productRoutes.js

Восстановлена по коду по состоянию на коммит `1033280` (ветка `m5`).

## 1. Обзор

Модуль реализует витрину товаров и её обслуживание с админской стороны: список с поиском и
пагинацией, карточку одного товара, CRUD для администратора, отзывы покупателей с пересчётом
рейтинга и подборку из трёх лучших по рейтингу товаров для карусели на главной странице. Все
операции чтения (`getProducts`, `getProductById`, `getTopProducts`) публичны и не требуют
токена, что соответствует их роли — они формируют витрину, которую видит анонимный посетитель.
Запись разбита на два уровня доступа: изменение самого товара (`createProduct`, `updateProduct`,
`deleteProduct`) закрыто мидлварами `protect, admin`, а добавление отзыва (`createProductReview`)
доступно любому залогиненному пользователю без проверки, что он действительно покупал товар.

Поиск и пагинация живут в одном обработчике, `getProducts`. Ключевое слово из
`req.query.keyword` превращается в нечувствительный к регистру `$regex`-фильтр по полю `name`,
без ограничения длины и без экранирования спецсимволов регулярных выражений. Пагинация
фиксированная — 10 товаров на страницу, номер страницы берётся из `req.query.pageNumber`, а
при его отсутствии или нечисловом значении подставляется первая страница. Ответ несёт не только
сам список, но и `page`/`pages`, чтобы клиент построил компонент `Paginate` без отдельного
запроса на подсчёт.

Создание товара административно устроено иначе, чем обновление: `createProduct` полностью
игнорирует тело запроса и всегда создаёт один и тот же товар-заготовку («Sample name», цена 0,
заглушка изображения) — реальные данные вносятся отдельным `PUT /api/products/:id` уже после
создания. `updateProduct`, наоборот, безусловно перезаписывает шесть полей товара значениями из
`req.body`, не проверяя, что поля вообще присутствуют в запросе.

Рейтинг товара не хранится как независимое значение, которое администратор мог бы выставить
руками — он всегда производная от массива `reviews`: при добавлении отзыва `numReviews`
становится длиной массива, а `rating` — средним арифметическим `rating` всех отзывов,
пересчитанным заново на каждый новый отзыв. Модуль не даёт пользователю изменить или удалить
уже оставленный отзыв, единственное встроенное правило целостности — один пользователь не может
оставить второй отзыв тому же товару, что проверяется прямым сравнением `user`-id по всем
существующим отзывам.

`getTopProducts` не использует ни агрегацию, ни отдельное поле «топ», а просто сортирует всю
коллекцию по `rating` по убыванию и берёт первые три — подборка меняется на лету вместе с
рейтингом, без кеша и без ручного управления составом карусели.

## 2. Таблица решений

| Условие | Что происходит | Файл:строка |
| --- | --- | --- |
| `req.query.keyword` присутствует и не пустая строка | Фильтр `{ name: { $regex: keyword, $options: 'i' } }` применяется к `countDocuments` и `find` | [productController.js:11-18](../../backend/controllers/productController.js#L11-L18) |
| `req.query.keyword` отсутствует или `''` (falsy) | Фильтр — пустой объект `{}`, возвращаются все товары | [productController.js:11](../../backend/controllers/productController.js#L11) |
| `req.query.pageNumber` — валидное число | `page` = это число | [productController.js:9](../../backend/controllers/productController.js#L9) |
| `req.query.pageNumber` отсутствует или не парсится в число (`NaN`) | `page` = 1 (через `Number(...) \|\| 1`) | [productController.js:9](../../backend/controllers/productController.js#L9) |
| Размер страницы | Захардкожен в 10, значение из query не читается | [productController.js:8](../../backend/controllers/productController.js#L8) |
| `getProductById`: товар найден | 200 с товаром целиком, включая весь массив `reviews` | [productController.js:34-35](../../backend/controllers/productController.js#L34-L35) |
| `getProductById`/`deleteProduct`/`updateProduct`/`createProductReview`: товар не найден | 404, `"Product not found"` | [productController.js:37-39](../../backend/controllers/productController.js#L37-L39), [:52-54](../../backend/controllers/productController.js#L52-L54), [:104-106](../../backend/controllers/productController.js#L104-L106), [:145-147](../../backend/controllers/productController.js#L145-L147) |
| `deleteProduct`: товар найден | `product.deleteOne()`, 200 `{ message: 'Product removed' }`; тело запроса и `req.user` не используются | [productController.js:48-50](../../backend/controllers/productController.js#L48-L50) |
| `createProduct`: вызван | Тело запроса полностью игнорируется, всегда создаётся товар-заготовка с фиксированными значениями и `user: req.user._id` | [productController.js:60-74](../../backend/controllers/productController.js#L60-L74) |
| `updateProduct`: товар найден | Все шесть полей (`name`, `price`, `description`, `image`, `brand`, `category`, `countInStock`) перезаписываются значениями из `req.body` безусловно, даже если поле отсутствует (`undefined`) | [productController.js:93-101](../../backend/controllers/productController.js#L93-L101) |
| `createProductReview`: `product.reviews` уже содержит запись с `user === req.user._id` | 400, `"Product already reviewed"`, новый отзыв не добавляется | [productController.js:119-126](../../backend/controllers/productController.js#L119-L126) |
| `createProductReview`: отзыва от этого пользователя ещё нет | Отзыв добавляется, `numReviews = reviews.length`, `rating` = среднее всех `reviews[].rating`, `rating` из `req.body` приводится через `Number(rating)` без проверки диапазона | [productController.js:128-141](../../backend/controllers/productController.js#L128-L141) |
| `getTopProducts`: вызван | `Product.find({}).sort({ rating: -1 }).limit(3)`, без фильтра по `numReviews` или доступности на складе | [productController.js:154-157](../../backend/controllers/productController.js#L154-L157) |
| Любой обработчик: `Product.find*`/`save()`/`deleteOne()` отклоняет промис | `asyncHandler` перехватывает, `next(err)`; если `res.status(...)` не был вызван заранее, `errorHandler` отвечает 500 | все обработчики модуля, через `express-async-handler`; [errorMiddleware.js:7-9](../../backend/middleware/errorMiddleware.js#L7-L9) |
| Маршрутизация: порядок регистрации `/top` относительно `/:id` | `router.get('/top', ...)` объявлен раньше `router.route('/:id')`, поэтому `GET /api/products/top` не перехватывается как `GET /:id` с `id="top"` | [productRoutes.js:16-21](../../backend/routes/productRoutes.js#L16-L21) |

## 3. Диаграмма последовательности

Основной поток — добавление отзыва с пересчётом рейтинга (`POST /api/products/:id/reviews`),
плюс ветка ошибки «уже есть отзыв от этого пользователя».

```mermaid
sequenceDiagram
    participant Client
    participant Router as productRoutes
    participant Protect as protect (authMiddleware)
    participant Ctrl as createProductReview
    participant ProductModel as Product

    Client->>Router: POST /api/products/:id/reviews (Authorization: Bearer <token>, body: rating, comment)
    Router->>Protect: protect(req, res, next)
    Protect-->>Router: req.user = найденный пользователь, next()
    Router->>Ctrl: createProductReview(req, res)

    Ctrl->>ProductModel: findById(req.params.id)
    ProductModel-->>Ctrl: product | null

    alt товар не найден
        Ctrl-->>Client: 404 "Product not found"
    else товар найден
        Ctrl->>Ctrl: product.reviews.find(r => r.user === req.user._id)
        alt отзыв от этого пользователя уже есть
            Ctrl-->>Client: 400 "Product already reviewed"
        else отзыва ещё нет
            Ctrl->>Ctrl: сформировать review { name, rating: Number(rating), comment, user }
            Ctrl->>Ctrl: reviews.push(review)
            Ctrl->>Ctrl: numReviews = reviews.length
            Ctrl->>Ctrl: rating = среднее всех reviews[].rating
            Ctrl->>ProductModel: product.save()
            alt save() выполнен успешно
                ProductModel-->>Ctrl: сохранённый документ
                Ctrl-->>Client: 201 { message: "Review added" }
            else save() отклонён (ошибка валидации/БД)
                ProductModel-->>Ctrl: rejected Promise
                Ctrl-->>Client: next(err) -> errorHandler -> 500 { message, stack }
            end
        end
    end
```

## 4. Крайние случаи

1. `keyword=''` (пустая строка в query) — тернарник трактует пустую строку как falsy, фильтр не
   применяется, возвращаются все товары, а не ноль ([productController.js:11](../../backend/controllers/productController.js#L11)).
2. `keyword` содержит спецсимволы регулярных выражений (`.*`, `(`, `\`) — передаётся в `$regex`
   без экранирования, поведение зависит от того, во что символы сложатся как регэксп, а не от
   буквального совпадения подстроки.
3. `pageNumber=0` — `Number('0') || 1` даёт `1` (ноль — falsy), запрос откатывается на первую
   страницу, а не возвращает пустой результат.
4. `pageNumber=-1` — `Number('-1')` равно `-1`, это truthy, поэтому `page` остаётся `-1`, и
   `skip` считается как `10 * (page - 1) = -20`, отрицательное значение уходит в `.skip()`.
5. `pageNumber` — нечисловая строка (`"abc"`) — `Number('abc')` даёт `NaN`, `NaN || 1` даёт `1`,
   запрос молча откатывается на первую страницу.
6. `pageNumber` больше числа реальных страниц — `find().skip()` возвращает пустой массив
   `products`, при этом `pages` в ответе по-прежнему посчитан от общего `count`.
7. Совпадений по `keyword` нет — `count = 0`, `pages = Math.ceil(0 / 10) = 0`, `products: []`.
8. `getProductById`/`deleteProduct`/`updateProduct`/`createProductReview` вызваны с `:id`, не
   являющимся валидным `ObjectId` — `Product.findById` отклоняет промис `CastError`; `res.status`
   до этого не вызывался, поэтому `errorHandler` отвечает 500, а не 400 или 404.
9. `deleteProduct` вызван дважды подряд для одного и того же товара (например, два открытых
   таба админки) — второй вызов получает `product = null` от `findById`, потому что первый уже
   удалил запись, и отвечает 404, а не ошибкой уровня БД.
10. `createProduct` вызван с телом запроса, где явно передан `name`/`price`/другие поля — все они
    игнорируются, создаётся ровно тот же товар-заготовку, что и при пустом теле.
11. `updateProduct` вызван с телом, где часть полей отсутствует (например, только `{ name }`) —
    остальные пять деструктурированных переменных равны `undefined` и всё равно безусловно
    присваиваются полям товара, затем `save()` падает на валидации обязательных полей схемы
    (`price`, `image`, `brand`, `category`, `description`, `countInStock` все `required: true`).
12. `updateProduct` вызван с отрицательной `price` или `countInStock` — значение сохраняется как
    есть, в схеме `productModel.js` нет `min`/`max` для этих полей.
13. `createProductReview` вызван с `rating` вне диапазона 1-5 (например, `0` или `100`) —
    `Number(rating)` принимает любое числовое значение без проверки границ, оно попадает и в
    отдельный отзыв, и в пересчитанное среднее.
14. `createProductReview` вызван без поля `rating` в теле — `Number(undefined)` даёт `NaN`,
    и в отзыв, и в пересчитанный `product.rating` записывается `NaN`.
15. `createProductReview`: у товара ещё нет ни одного отзыва — после добавления первого
    `numReviews = 1`, `rating` = `rating` этого единственного отзыва (среднее из одного числа).
16. `createProductReview` вызван пользователем, который не покупал товар (и вообще не связан с
    ним заказом) — код не проверяет историю покупок, отзыв принимается так же, как от реального
    покупателя.
17. Два параллельных `POST /:id/reviews` от одного и того же пользователя, отправленные почти
    одновременно (до завершения первого `save()`) — оба обработчика читают `product.reviews` до
    того, как первый успел сохраниться, проверка «уже есть отзыв» может не увидеть параллельно
    добавляемую запись, и в документ могут попасть два отзыва от одного пользователя.
18. `getTopProducts`, когда в коллекции меньше трёх товаров (0, 1 или 2) — возвращается ровно
    столько, сколько есть, без заполнения до трёх пустыми местами.
19. `getTopProducts`, когда несколько товаров имеют одинаковый `rating` (например, несколько
    новых товаров с дефолтным `rating: 0`) — порядок между ними определяется поведением сортировки
    MongoDB при равенстве ключа, а не логикой контроллера.
20. Обрыв соединения с MongoDB в середине любого запроса модуля (`find`, `findById`, `save`,
    `deleteOne`, `countDocuments`) — `asyncHandler` перехватывает отклонённый промис и вызывает
    `next(err)`; ответ клиенту 500 с `err.message` (и `err.stack` вне `production`).

## 5. Открытые вопросы

Ниже — находки из `m5/synthesis.md`, касающиеся этого модуля и ещё не исправленные (проверено:
ни один из коммитов `127e2fb`/`4d637a4`/`f1c0b9f`, фиксирующих находки #1-#3, не затрагивает
`productController.js` или `productModel.js`), плюс отдельные места, где намерение по коду не
читается однозначно.

- **Несанированный пользовательский ввод в `$regex` поиска товаров (NoSQL/ReDoS-инъекция), нет
  индекса под тот же запрос** (`m5/synthesis.md`, MEDIUM #12, security-mate MEDIUM #10 +
  performance-mate MEDIUM #4). `req.query.keyword` — публичный, неаутентифицированный вход,
  попадает прямо в `$regex` без экранирования метасимволов и без ограничения длины
  ([productController.js:11-18](../../backend/controllers/productController.js#L11-L18),
  соответствует крайнему случаю 2 выше); отдельно `name` в `productModel.js` не индексирован, а
  `getProducts` сканирует коллекцию дважды за запрос (`countDocuments` и `find`). Не исправлено.
- **`getProducts` тянет весь массив `reviews`, хотя список его не использует**
  (`m5/synthesis.md`, MEDIUM #13, performance-mate MEDIUM #5,
  [productController.js:20-25](../../backend/controllers/productController.js#L20-L25),
  [productModel.js:46](../../backend/models/productModel.js#L46)). `getProducts` не проецирует
  поля, каждая из `pageSize` карточек тащит на клиент полный встроенный массив отзывов. Не
  исправлено.
- **Нет числовых границ для полей товара и рейтинга отзыва** (`m5/synthesis.md`, LOW #20,
  security-mate LOW #12, [productController.js:80-108, 113-149](../../backend/controllers/productController.js#L80-L149)).
  `updateProduct` пишет `price`/`countInStock` из `req.body` без проверки на отрицательные
  значения (крайний случай 12), `createProductReview` кастует `rating` через `Number()` без
  ограничения диапазона 1-5 (крайние случаи 13-14), в схеме `min`/`max` тоже нет. Не исправлено.
- **Не ясно из кода**, должен ли `updateProduct` поддерживать частичное обновление (обновлять
  только присланные поля) или контракт всегда требует полного тела с шестью полями — сейчас
  отсутствующее поле не пропускается, а перезаписывает существующее значение на `undefined`
  (крайний случай 11). Ни валидации на уровне контроллера, ни комментария, подтверждающего
  выбор, в коде нет.
- **Не ясно из кода**, является ли отсутствие проверки «пользователь покупал этот товар» в
  `createProductReview` осознанным решением упростить модель отзывов или недосмотром (крайний
  случай 16) — единственное правило целостности в обработчике — «один пользователь, один
  отзыв», о факте покупки код не спрашивает ни у `Order`, ни у чего-либо ещё.

## 6. Предлагаемые тесты

- `getProducts`: без `keyword` и без `pageNumber` → первая страница, до 10 товаров, `page: 1`,
  `pages` посчитаны от полного `count`.
- `getProducts`: `keyword`, совпадающий с частью `name` товара (регистронезависимо) → только
  подходящие товары в `products`, `count`/`pages` пересчитаны по тому же фильтру.
- `getProducts`: `keyword=''` → фильтр не применяется, результат равен запросу без `keyword`.
- `getProducts`: `keyword` без совпадений → `products: []`, `pages: 0`.
- `getProducts`: `pageNumber` нечисловой или `0` → откат на страницу 1.
- `getProducts`: `pageNumber` больше числа страниц → `products: []`, `pages` посчитан корректно.
- `getProductById`: существующий `:id` → 200 с полным товаром, включая `reviews`.
- `getProductById`: несуществующий, но валидный `:id` → 404 `"Product not found"`.
- `getProductById`: невалидный `:id` (не ObjectId) → 500 (`CastError` не превращается в 400).
- `deleteProduct`: существующий товар → 200 `{ message: 'Product removed' }`, `deleteOne`
  вызван ровно один раз.
- `deleteProduct`: несуществующий `:id` → 404, `deleteOne` не вызывается.
- `createProduct`: тело запроса с произвольными `name`/`price` → созданный товар всё равно
  имеет значения-заглушки («Sample name», цена 0), а не значения из тела.
- `updateProduct`: полное тело со всеми шестью полями → все поля обновлены, ответ 200 с новым
  документом.
- `updateProduct`: тело с отсутствующим полем (например, без `price`) → зафиксировать текущее
  поведение (перезапись на `undefined` и провал валидации при `save()`), в поддержку открытого
  вопроса о частичном обновлении.
- `updateProduct`: отрицательная `price`/`countInStock` → зафиксировать, что значение
  сохраняется без ошибки (в поддержку открытого вопроса о числовых границах).
- `updateProduct`: несуществующий `:id` → 404, `save()` не вызывается.
- `createProductReview`: первый отзыв пользователя → 201 `{ message: 'Review added' }`,
  `numReviews` и `rating` товара обновлены корректно.
- `createProductReview`: повторный отзыв того же пользователя → 400
  `"Product already reviewed"`, второй отзыв не добавлен, `reviews.length` не изменился.
- `createProductReview`: `rating` вне диапазона 1-5 → зафиксировать текущее поведение (принято
  без ошибки), в поддержку открытого вопроса о числовых границах.
- `createProductReview`: тело без `rating` → зафиксировать, что в отзыв и в `product.rating`
  попадает `NaN`.
- `createProductReview`: несуществующий `:id` → 404, `save()` не вызывается.
- `getTopProducts`: коллекция с более чем тремя товарами → возвращается ровно 3, отсортированные
  по убыванию `rating`.
- `getTopProducts`: коллекция с менее чем тремя товарами (0, 1, 2) → возвращается столько,
  сколько есть, без ошибок и без заполнения до трёх.
- Регрессионный тест на маршрутизацию: `GET /api/products/top` не должен попадать в
  `getProductById` с `id === 'top'`.
