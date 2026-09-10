# Домашка модуля 5

Трек: normal

## Карта проекта

## Карта проекта

- Язык и стек: Node.js (ESM, "type": "module") + Express + Mongoose (MongoDB)
- Тест-раннер и команда запуска: встроенный `node:test`, без Jest/Mocha; команда запуска
`node --test backend/__tests__` (или `node --test "backend/__tests__/**/*.test.js"`)
- Где лежит файл правил агента: CLAUDE.md
- Как ваш инструмент запускает отдельную роль: Субагенты
- Где лежит документация: docs/ и README
- Где лежат ADR: docs/adr/
- Два модуля, которые пойдут в части 3 и 4: - backend/controllers/orderController.js + routes/orderRoutes.js, - backend/controllers/productController.js — CRUD товаров, пагинация/поиск, рейтинг из отзывов, топ-3 товара
- Что вне области проверки: сборка, статика, зависимости, сгенерированный код



## Роли

- Где лежат файлы ролей: .claude\agents\
- Как запускались: субагенты
- Инструмент и модель: claude code, sonnet



## Часть 1. Ревью

- Находок всего: 27, из них HIGH: 7
- Проверено по коду: 27, все подтвердились
- Пересечение ролей, которое считаю самым интересным: performance и security. Находка №9 в security Medium и №3 в performance High
- Оценка расхода на прогон (по токенам из транскриптов сессий, тариф Sonnet 5):
Security ~7 мин, 2.84M токенов, $1.44; Performance ~16 мин, 4.59M токенов, $2.68;
Architecture ~27 мин, 4.51M токенов, $3.33. Итого три прогона: ~50 мин, 11.9M токенов, ≈$7.46.
Основной расход — не вывод, а чтение кода через prompt cache (write/read), самый дорогой
прогон — architecture, у него больше всего кэш-записи.
- Топ-3, ушедшие в часть 2:

1. Any authenticated user can read any other user's order (IDOR). File: backend/controllers/orderController.js:62-74 (routed at backend/routes/orderRoutes.js:15)
2. updateOrderToPaid / маршрут PUT /api/orders/:id/pay без проверки владельца и без admin-гейта. Файл: backend/controllers/orderController.js:79-99, backend/routes/orderRoutes.js:16, клиентская сторона frontend/src/actions/orderActions.js:202-247
3. Загрузка файлов без аутентификации и без ограничения размера. Файл: backend/routes/uploadRoutes.js:30-39



## Часть 2. Починки

1. `backend/controllers/orderController.js:62-74` (`getOrderById`, IDOR) → добавлена проверка
  `order.user._id.toString() === req.user._id.toString()` (или admin) перед отдачей заказа,
   иначе 401 → упал `CURRENT (WRONG) BEHAVIOUR: a different authenticated, non-admin user could  read a different user's order`, переписан в `FIXED: a different authenticated, non-admin user  is rejected with 401`. Это правильно, до починки чужой заказ (адрес доставки, состав, статус
   оплаты) читал любой залогиненный клиент, знающий или подобравший ObjectId.
   Документ: `m5/fixes/fix-1.md`. Коммит: `127e2fb`.
2. `backend/controllers/orderController.js:79-99` (`updateOrderToPaid`, без проверки владельца и
  без admin-гейта) → та же проверка владения перед пометкой заказа оплаченным, иначе 401 → упал
   `CURRENT (WRONG) BEHAVIOUR: a non-owner, non-admin user can mark someone else's order paid`,
   переписан в `FIXED: a non-owner, non-admin user is rejected with 401 and the order is left  untouched`. Это правильно, до починки любой авторизованный пользователь мог присвоить себе
   чужой заказ, подставив свои платёжные данные в `req.body`.
   Документ: `m5/fixes/fix-2.md`. Коммит: `4d637a4`.
3. `backend/routes/uploadRoutes.js:30-39` (загрузка файлов без аутентификации и без ограничения
  размера) → добавлены `protect, admin` на маршрут и `limits: { fileSize: 5 * 1024 * 1024 }` в
   конфигурацию multer → упали два целевых теста, `CURRENT (WRONG) BEHAVIOUR: an anonymous,  unauthenticated request is accepted and the file is written to disk` (переписан в `FIXED: an  anonymous, unauthenticated request is rejected with 401 and no file is written`) и `boundary: a  6MB file is accepted in full because no upload size limit is configured` (переписан в `FIXED: a  6MB file from an authenticated admin is rejected because it exceeds the 5MB upload limit`). Это
   правильно, до починки любой анонимный клиент мог писать на диск сервера файлы произвольного
   размера, DoS через исчерпание диска. Тем же изменением задело ещё два, не целевых, теста (оба
   лишились доступа к проверяемой логике из-за нового 401 до multer), их переписал на
   аутентифицированный запрос, не меняя саму проверяемую логику, разбор в `m5/fixes/fix-3.md`.
   Документ: `m5/fixes/fix-3.md`. Коммит: `f1c0b9f`.



## Часть 3. Документация

- Аудит: файлов найдено 34, из них устарело 2. 
- Спецификации: docs\specs\orderController-spec.md, docs\specs\productController-spec.md
- Индекс: docs\specs\project-index.json, модулей 20, hard_rules 7, записей маршрутизации 10
- Скрипт обновления: update-project-index.js, команда запуска node update-project-index.js
- Автозапуск скрипта по событию инструмента: Старт сессии - проверил рестартом Claude. Изменение каталога - добавил папку, удалил папку, модифицировал m5-report.md
- Файл правил: CLAUDE.md, обе секции добавлены
- Ответ агента на проверочный вопрос «с чего ты начинаешь работу в этом репозитории»:

```
Начинаю с [docs/specs/project-index.json](docs/specs/project-index.json) — это машиночитаемая карта репозитория, которую CLAUDE.md прямо предписывает читать первой. В нём уже есть всё, что нужно для старта:
- **modules** — роль каждого каталога (backend/routes, frontend/src/actions и т.д.)
- **hard_rules** — жёсткие ограничения (не редактировать package.json попутно с задачей, не коммитить `.env`, не запускать `npm audit fix --force`, ESM-расширения `.js` в бэкенде и т.д.)
- **routing** — таблица «вопрос → где искать ответ» (команды — в CLAUDE.md, дизайн — в DESIGN.md, контракты контроллеров — в docs/specs/*-spec.md и т.д.)
- **tree** — структура каталогов
Дальше, в зависимости от конкретной задачи, иду по routing-таблице: например, для UI-работы — сразу в [DESIGN.md](DESIGN.md), для контроллеров заказов/товаров — в соответствующий спек в `docs/specs/`, для вопросов по Redux-конвенциям — в `.cursor/rules/redux.mdc`.
Что именно нужно сделать в этом репозитории?
```

- Заархивировано: Всё с вердиктом «выбросить» из m5/docs-audit.md перенесено в docs-archived-2026-09-10/ 



## Часть 4. Тесты

- Файл роли автора тестов: .claude\agents\test-writer-mate.md
- Модули и пути к тестам: backend\controllers, backend\__tests__
- Тестов написано: 31
- Вывод прогона: 
```
PS C:\Users\skrab\Documents\Project\skrabec-proshop-mern-m2> node --test "backend/__tests__/**/*.test.js"
✔ happy path: order is created with the submitted totals, and user comes from the token, not the body (7.0063ms)
✔ edge case: an empty orderItems array is rejected with 400 before any database access (0.2736ms)
✔ edge case: a missing orderItems field defaults to an empty array and still passes schema validation (1.8468ms)
✔ edge case: insufficient stock for one item rejects the whole order and names the product (0.2104ms)
✔ boundary: countInStock exactly equal to the requested qty still lets the order through (0.9065ms)
✔ edge case: an order item referencing a product id absent from the catalog skips the stock check (0.5905ms)
✔ error path: a rejected order.save() is passed to next() instead of crashing the handler (0.6076ms)
✔ happy path: the owner requests their own order and gets it back (1.5886ms)
✔ FIXED: a different authenticated, non-admin user is rejected with 401 (0.2819ms)
✔ FIXED: an admin can still read a different user's order (0.1736ms)
✔ FIXED: a missing req.user throws a TypeError instead of being ignored (0.4655ms)
✔ edge case: missing record produces 404 "Order not found" (0.3084ms)
✔ edge case: an empty :id segment is still forwarded to findById verbatim (0.3323ms)
✔ error path: a database failure is passed to next() with res left at 200 (0.3219ms)
✔ getMyOrders: a user with no orders gets a 200 with an empty array, not a 404 (2.9062ms)
✔ getMyOrders: the query is scoped to the requesting user's own orders only (0.2121ms)
✔ getOrders: returns every order in the collection with the owning user populated (0.312ms)
✔ getOrders: an order whose user was deleted keeps user null instead of being dropped from the list (0.1789ms)
✔ edge case: an order that was never marked paid is still delivered without error, since the handler checks no state machine (1.5952ms)
✔ edge case: missing order produces 404 "Order not found" and never calls save (0.2768ms)
✔ happy path: an authenticated caller marks an order paid with a well-formed PayPal payload (2.5514ms)
✔ FIXED: a non-owner, non-admin user is rejected with 401 and the order is left untouched (0.4278ms)
✔ FIXED: an admin can still mark a different user's order paid (0.3746ms)
✔ edge case: missing order produces 404 "Order not found" and never calls save (0.3007ms)
✔ edge case: a body without `payer` throws a TypeError before save is ever called (0.4722ms)
✔ error path: order.save() rejecting is passed to next() with res left at 200 (0.2591ms)
✔ routing: GET /myorders is registered before the generic GET /:id route (0.7819ms)
✔ FIXED: an anonymous, unauthenticated request is rejected with 401 and no file is written (70.4802ms)
✔ FIXED: a 6MB file from an authenticated admin is rejected because it exceeds the 5MB upload limit (46.652ms)
✔ edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500 (11.0564ms)
✔ error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body (11.3797ms)
ℹ tests 31
ℹ suites 0
ℹ pass 31
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 703.4456
```
- Расхождения теста и кода, оставленные как находки: нет
- Мутационный прогон, если делали: не делал



## Где агент ушёл не туда

**Ревью.** все получилось с первого раза, агента не надо было поправлять

**Документация.** Что делали: писал project-index.js 

Что отправили: ```Напиши скрипт, который обновляет project-index.json. Язык бери тот, что уже есть
в проекте.

Что скрипт делает: читает существующий project-index.json, пересобирает поля
system_folders, root_files, tree и last_updated по фактическому состоянию
репозитория, а поля hard_rules, routing, name и description оставляет ровно такими,
какими они были.

Со списком модулей отдельное правило: новый каталог добавляется записью с пустым
описанием, исчезнувший удаляется, а уже заполненное описание не переписывается
никогда.

Что скрипт НЕ делает: не пишет файл заново с нуля, не трогает ручные поля,
не падает, если в репозитории ничего не изменилось.

Печатает одну строку о том, что обновилось.

Список каталогов, которые надо игнорировать при обходе: зависимости, сборка,
виртуальное окружение, кэши.

Верни скрипт и команду запуска. ``` 

Где ушло не туда: начал писать скрипт на пайтоне 

```
Now I'll write the script. Given the project already has standalone repo-maintenance utilities in Python at root (render-claude-log.py, sanitize-log.py), that's the established language for this kind of tooling script (as opposed to the Node.js app runtime).
```

**Тесты.** все получилось с первого раза, агента не надо было поправлять