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
- Что вне области проверки: <каталог тестов, сборка, статика, зависимости, сгенерированный код>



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

- Файл роли автора тестов: <путь>
- Модули и пути к тестам: <два пути>
- Тестов написано: <число на модуль>
- Вывод прогона: <вставьте вывод команды>
- Расхождения теста и кода, оставленные как находки: <список или «нет»>
- Мутационный прогон, если делали: было <число>, стало <число>, что оказалось
непроверенным: <абзац>



## Где агент ушёл не туда

**Ревью.** Что делали: <...> Что отправили: <промпт дословно> Где ушло не туда: <...>

**Документация.** Что делали: <...> Что отправили: <промпт дословно> Где ушло не туда: <...>

**Тесты.** Что делали: <...> Что отправили: <промпт дословно> Где ушло не туда: <...>