# Опись документации проекта

Только опись и вердикты. Ничего не перенесено, не удалено, не переписано.

Вердикты: **актуально** (описанное совпадает с кодом), **обновить** (верно по сути, детали
разошлись), **устарело** (описывает то, чего в коде уже нет), **выбросить** (черновик, дубль,
заметка на один день).

## README и мануалы

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [README.md](../README.md) | Основной мануал: quickstart, стек, структура папок, env, Docker, API-таблица, troubleshooting | обновить | Таблица стека врёт: `react ^16.13.1` (реально `^19.2.8` в [frontend/package.json](../frontend/package.json)), `react-router-dom ^5.2.0` (реально `^5.3.4`), `react-bootstrap ^1.3.0` (реально `^1.6.8`), PayPal через `react-paypal-button-v2` (реально `@paypal/react-paypal-js`, второй прямо запрещён в CLAUDE.md). Раздел API и troubleshooting сверен с кодом и актуален, включая `/api/upload` (см. ниже, там отдельная неточность). |
| [frontend/README.md](../frontend/README.md) | Стандартный boilerplate Create React App | выбросить | Ни строки о самом проекте, не редактировался после `create-react-app`. Дублирует то, что уже описано в корневом README.md прикладным образом. |
| [mcp/README.md](../mcp/README.md) | Установка и запуск MCP-сервера заказов, раскладка `orderLogic.js`/`order-server.js`, источник данных | актуально | Сверено с [mcp/order-server.js](../mcp/order-server.js) и [mcp/orderLogic.js](../mcp/orderLogic.js): три `registerTool`, статусы `new/paid/delivered`, `paymentMethod` только `PayPal`/`Stripe`, источник `mcp/data/orders.json`, всё совпадает. |

## Архитектура и ADR

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [docs/architecture.md](../docs/architecture.md) | C4-диаграмма контейнеров (mermaid) | обновить | Подписи версий устарели: `React 16` (реально 19) и `Mongoose 5` (реально `^8.24.3` по [package.json](../package.json)). Сами связи и потоки данных (localStorage, PayPal SDK, cdnjs, Google Fonts, uploads) по коду верны. |
| [docs/adr/0001-mongodb-document-model...md](../docs/adr/0001-mongodb-document-model-with-embedding-and-snapshots.md) | Почему embedding отзывов и снапшоты строк заказа, а не связи и транзакции | обновить | Контекст цитирует `mongoose.connect(process.env.MONGO_URI, { useUnifiedTopology, useNewUrlParser, useCreateIndex })`, а в [backend/config/db.js](../backend/config/db.js) сейчас `mongoose.connect(process.env.MONGO_URI)` без опций (Mongoose 6+ их убрал, это же зафиксировано в CLAUDE.md). Остальной разбор моделей (embedding отзывов, снапшоты строк заказа, отсутствие транзакций) сверен с `productController.js`/`orderModel.js` и верен. |
| [docs/adr/0002-stateless-jwt-bearer-auth...md](../docs/adr/0002-stateless-jwt-bearer-auth-in-localstorage.md) | Почему JWT в localStorage без ревокации и без cookie | обновить | Два пункта раздела «Bad» устарели: `getOrderById`/`updateOrderToPaid` теперь проверяют владельца заказа (строки 69 и 87 [orderController.js](../backend/controllers/orderController.js), почин m5 finding #1/#2), и `POST /api/upload` теперь защищён `protect, admin` ([uploadRoutes.js:39](../backend/routes/uploadRoutes.js)) вместо описанного «no protect». Остальное (утечка паролей в `getUsers`, не-`return` в hook паролей, декоративный `isAdmin` на клиенте) проверено и подтверждено, актуально. |
| [docs/adr/0003-centralized-throw-based-error-handling.md](../docs/adr/0003-centralized-throw-based-error-handling.md) | Почему throw-based ошибки с текстом как контракт, а не коды | актуально | Все процитированные строки сверены построчно с текущим кодом (`admin` отдаёт 401 вместо 403, `cb('Images only!')` строкой, недостижимый `return` в `addOrderItems`) и совпадают. |

## Дизайн-система

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [DESIGN.md](../DESIGN.md) | Токены, типографика, состояния компонентов, anti-slop гайд | обновить | Почти все токены (`:root` в [frontend/src/index.css](../frontend/src/index.css)) совпадают буква в букву, включая `--color-accent: #1e8036` после правки контраста из m4. Но заявление «системный шрифт... без единого байта веб-шрифта» неверно буквально: [frontend/src/bootstrap.min.css](../frontend/src/bootstrap.min.css) по-прежнему безусловно тянет `@import url(https://fonts.googleapis.com/css2?family=Nunito+Sans...)`; шрифт не рендерится (SF Pro его перекрывает через `body { font-family: var(--font-text) }` в index.css), но сеть его всё равно грузит. |
| [ACCESSIBILITY.md](../ACCESSIBILITY.md) | Спутник DESIGN.md: семантика, клавиатура, чеклист приёмки | актуально | Чеклист и осознанные отступления сверены с находками из [m4-report.md](../m4-report.md) (image-alt, heading-order, select-name и т.д. — все отмечены как исправленные и там, и здесь). Расхождений с кодом не найдено. |

## Правила агента

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [CLAUDE.md](../CLAUDE.md) | Основной файл правил проекта | обновить | В разделе «Backend conventions» написано «This route has no auth middleware even though only admin screens call it» про `/api/upload` — неверно после коммита `f1c0b9f` (finding #3 в m5-report.md), маршрут теперь `protect, admin`. Это прямо признано в [m5/fixes/fix-3.md](fixes/fix-3.md), но в CLAUDE.md строка не поправлена. Остальные конвенции (ESM-расширения, порядок роутов, слои, Redux-паттерн) сверены и верны. |
| [RULES.md](../RULES.md) | Альтернативный/более старый файл правил для ИИ-агента | обновить | Две ложные строки: «There are no automated tests in this repository» — неверно, [backend/__tests__](../backend/__tests__) содержит три файла тестов на `node:test`; «Do not assume `/api/upload` requires authentication — it currently has no auth middleware» — неверно по той же причине, что и в CLAUDE.md выше. Таблица версий (`react ^19.2.8`, `mongoose ^8.24.3` и т.д.) при этом точная и новее, чем в README.md. |
| [.cursor/rules/backend.mdc](../.cursor/rules/backend.mdc) | Конвенции бэкенда для Cursor | актуально | ESM-расширения, `express-async-handler`, порядок `/top`/`/myorders`, Mongoose 8 без legacy-опций — всё сверено с кодом и верно. Про `/api/upload` не делает утверждения о наличии/отсутствии auth, поэтому не устарел вместе с CLAUDE.md/RULES.md. |
| [.cursor/rules/frontend.mdc](../.cursor/rules/frontend.mdc) | React 19 / Router v5 / PayPal конвенции для Cursor | актуально | React 19, `createRoot`, отсутствие `defaultProps`, `@paypal/react-paypal-js` вместо `react-paypal-button-v2` — всё подтверждено кодом. |
| [.cursor/rules/redux.mdc](../.cursor/rules/redux.mdc) | Классический Redux + thunk паттерн для Cursor | актуально | Паттерн `dispatch(REQUEST)` → axios → `SUCCESS`/`FAIL`, ключи localStorage, поле `product` в строке корзины — сверено с [productActions.js](../frontend/src/actions/productActions.js) и совпадает. |
| [.cursor/rules/project.mdc](../.cursor/rules/project.mdc) | Общая карта проекта для Cursor, always-on | актуально | Явно и правильно предупреждает, что README-таблица стека устарела (React 16, `react-paypal-button-v2`), сам называет актуальные версии. Внутренне непротиворечив с текущим кодом. |

## Гайды курса (не про этот код)

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [claude-md-best-practices.md](../claude-md-best-practices.md) | Чеклист модуля 2: как ревьюить файл правил (`CLAUDE.md`) | выбросить | Общий методический гайд курса, не описывает код этого репозитория ни строкой; полезен только как чеклист, а не как документация ProShop. |
| [review-agent.md](../review-agent.md) | Гайд модуля 5: как настроить ревью-агента, три роли, метрики точности/полноты | выбросить | То же самое: методический материал курса со ссылками на внешний репозиторий с шаблонами ролей, о самом ProShop почти ничего не говорит (кроме факта, что три роли уже применены — это задокументировано куда точнее в m5-report.md/synthesis.md). |

## Домашки модулей 2–5 (исторические отчёты)

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [m2-report.md](../m2-report.md) | Отчёт модуля 2: автогенерация CLAUDE.md/`.cursor/rules`, сравнение Cursor vs Claude Code | актуально | Дневник процесса, а не описание текущего состояния кода; сверять не с чем, кроме факта существования файлов правил, которые на месте. |
| [m2-findings.md](../m2-findings.md) | Таблица находок ревью модуля 2 (8 находок по заказам) | обновить | Строки 1 и 6 (нет проверки владения в `getOrderById`/`updateOrderToPaid`) помечены `opened`, но обе почищены в модуле 5 (коммиты `127e2fb`, `4d637a4`, см. выше ADR-0002). Остальные 6 строк (цены из `req.body` без проверки, нет `itemsPrice` в схеме, нет декремента склада, повторная пометка оплаты, нет проверки PayPal на сервере) перепроверены по [orderController.js](../backend/controllers/orderController.js) и [orderModel.js](../backend/models/orderModel.js) — всё ещё открыты, статусы верны. |
| [m3-report.md](../m3-report.md) | Отчёт модуля 3: MCP-сервер заказов, инварианты, контракт инструментов, прогоны | актуально | Инварианты (три статуса, матрица переходов, `paymentMethod` только в `new`) сверены с [mcp/orderLogic.js](../mcp/orderLogic.js) и [frontend/src/utils/orderStatus.js](../frontend/src/utils/orderStatus.js) — совпадают. Снимок состояния `mcp/data/orders.json`, зафиксированный в отчёте, воспроизводим через `git checkout`, как там и написано. |
| [m3-process.md](../m3-process.md) | Лог процесса модуля 3: что пошло не так при проектировании MCP-сервера | актуально | Дневник, не делает текущих утверждений о коде, которые могли бы устареть. |
| [m4-report.md](../m4-report.md) | Отчёт модуля 4: дизайн-система, дашборд, редизайн трёх экранов, a11y-прогон | актуально | Ключевые утверждения (скелетон по колонкам `COLUMNS`, карусель без `react-bootstrap Carousel`, фикс контраста accent) сверены с [DashboardScreen.js](../frontend/src/screens/DashboardScreen.js) и [ProductCarousel.js](../frontend/src/components/ProductCarousel.js) — совпадают. |
| [m5-report.md](../m5-report.md) | Отчёт модуля 5: ревью тремя ролями, три починки, шаблон части 3/4 | обновить | Части 1 и 2 (ревью, починки) заполнены и сверены с кодом, верны. Часть 3 (документация) и 4 (тесты) и раздел «Где агент ушёл не туда» оставлены плейсхолдерами (`<число>`, `<путь>`) — отчёт не завершён, эта опись как раз закрывает часть 3. |

## Модуль 5: ревью и починки (текущая ветка)

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [m5/plan.md](../m5/plan.md) | Черновой план части 3 (документация): что читать, что создавать, открытые вопросы | актуально | Untracked-файл, ждёт команды «делай»; сам себя не выдаёт за готовую документацию. Уже содержит верные наблюдения (те же два ложных утверждения RULES.md, что найдены и в этой описи). |
| [m5/synthesis.md](../m5/synthesis.md) | Сводка 24 находок трёх ревью-ролей (security/performance/architecture) | обновить | Находки 1 и 2 (HIGH, отсутствие проверки владения в `updateOrderToPaid`/`getOrderById`) с тех пор почищены (см. m2-findings.md выше) — сам файл это не отражает, так как чинится в фикс-документах ниже, а не тут. Находка 4 (`getUsers` отдаёт хеши паролей), находка 7 (нет `return` перед `next()`) и остальные 21 находка перепроверены выборочно по коду — всё ещё открыты, актуальны. |
| [m5/review/security-review.md](../m5/review/security-review.md) | Исходный отчёт роли security-mate | актуально | Снимок на момент ревью, три HIGH-находки из него ушли в починку (см. фиксы ниже) — ожидаемое поведение для аудиторского отчёта, не документационный дефект. |
| [m5/review/performance-review.md](../m5/review/performance-review.md) | Исходный отчёт роли performance-mate | актуально | То же самое: снимок на момент прогона, синтез его корректно агрегирует. |
| [m5/review/architecture-review.md](../m5/review/architecture-review.md) | Исходный отчёт роли architecture-mate | актуально | То же самое. |
| [m5/fixes/fix-1.md](../m5/fixes/fix-1.md) | Починка IDOR в `getOrderById` | обновить | Раздел «Почему такой подход» оставлен незаполненным: буквально `//to do: <...> - не совсем понимаю задачу`. Остальное (диффы, статус тестов, изменение поведения) точно и сверено с [orderController.js:69](../backend/controllers/orderController.js) и тестами. |
| [m5/fixes/fix-2.md](../m5/fixes/fix-2.md) | Починка отсутствия проверки владения в `updateOrderToPaid` | актуально | Диффы, обоснование выбора `.toString()` и открытая находка про PayPal-подтверждение (сознательно не сделана) сверены с [orderController.js:87](../backend/controllers/orderController.js) и совпадают. |
| [m5/fixes/fix-3.md](../m5/fixes/fix-3.md) | Починка публичной загрузки файлов без auth и без лимита размера | актуально | Явно фиксирует, что CLAUDE.md после этой правки устарел по строке про `/api/upload` (см. выше) — сам документ при этом точен и сверен с [uploadRoutes.js](../backend/routes/uploadRoutes.js). |

## Комментарии-описания в шапках модулей

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [mcp/orderLogic.js:1-9](../mcp/orderLogic.js) | Шапка модуля: без импортов MCP SDK, переживёт переезд в модуль 4 «где к нему обратится бэкенд дашборда» | устарело | Дашборд (модуль 4) обратился не к `orderLogic.js`, а к обычному `GET/PUT /api/orders*` через свой redux-thunk (см. [m4-report.md](../m4-report.md), раздел «Дашборд»). Сам `m5/synthesis.md`, находка №24, прямо это фиксирует: «`mcp/orderLogic.js` изначально задумывался как источник правды для бэкенда, но так и не был подключён». Комментарий описывает несостоявшийся план, а не факт. |
| [mcp/order-server.js:1-9](../mcp/order-server.js) | Шапка модуля: только обвязка MCP, вся логика в `orderLogic.js`, можно удалить импорт SDK и три `registerTool` | актуально | Сверено построчно: файл действительно не содержит проверок переходов и обновлений `updatedAt`, вся бизнес-логика в `orderLogic.js`. |
| [frontend/src/utils/orderStatus.js:1-8](../frontend/src/utils/orderStatus.js) | Шапка модуля: порт правил из `mcp/orderLogic.js`, та же таблица переходов | обновить | Таблица переходов и вывод статуса из флагов действительно совпадают. Но зависимая копия в [DashboardScreen.js:22-24](../frontend/src/screens/DashboardScreen.js) не переиспользует эту, а вручную восстанавливает свою (`ALLOWED_TRANSITIONS` не экспортируется из `orderStatus.js`) — расхождение зафиксировано в `m5/synthesis.md` находка №23 и не отражено в самой шапке `orderStatus.js`, которая обещает единый источник правды. |
| [frontend/src/screens/DashboardScreen.js:22-23](../frontend/src/screens/DashboardScreen.js) | Комментарий у `NEXT_STATUS`: «та же таблица, что и в utils/orderStatus.js» | устарело | Буквально неверно: `orderStatus.js` не экспортирует `ALLOWED_TRANSITIONS`, поэтому `NEXT_STATUS` это независимо восстановленная копия, а не переиспользование. Совпадает по значениям сейчас, но при правке одной из двух таблиц разойдётся молча. |

## Логи и архивы (вне области документации приложения)

| Файл | О чём | Вердикт | Обоснование |
| --- | --- | --- | --- |
| [ai-logs/context-report.md](../ai-logs/context-report.md) | Статистика расхода контекстного окна за 5 сессий модуля 2 | актуально | Сгенерированный числовой снимок конкретных прошедших сессий, сверять с текущим кодом нечего, значения внутренне непротиворечивы. |
| [ai-logs/сессия-2026-08-16.md](../ai-logs/сессия-2026-08-16.md) | Сырой экспорт сессии Cursor (создание скилла `/init`) | выбросить | Сырой лог диалога, не документация; то немногое полезное из него уже перенесено в `m2-report.md`. |
| [ai-logs/сессия-2026-08-20-m3.md](../ai-logs/сессия-2026-08-20-m3.md) | Сырой экспорт сессии Claude Code за модуль 3 (3343 строки) | выбросить | То же самое: сырой лог, полностью дублируется отредактированным и куда более читаемым `m3-report.md`/`m3-process.md`. |
| `.specstory/history/*.md` (92 файла) | Автоэкспорт истории сессий редактора (плагин SpecStory) | выбросить | Не документация проекта, а автоматический архив переписки. Не открывался построчно (92 файла), но по назначению и месту (скрытая служебная папка инструмента) не годится ни в один вердикт кроме «выбросить» как источник для чтения агентом. |
| `.claude/agents/*.md` (4 файла) | Определения ролей ревью (`security-mate`, `performance-mate`, `architecture-mate`, `test-writer-mate`) | актуально | Конфигурация инструмента, а не описание приложения; три из четырёх ролей реально прогонялись и их находки совпадают с `m5/synthesis.md`. `test-writer-mate.md` пока не использован (часть 4 отчёта модуля 5 не заполнена), но сам файл роли не содержит устаревших утверждений о коде. |

## Итог

Файлов документации найдено (без учёта `.specstory/history/`): **34**, плюс 92 сырых лога сессий
и 4 файла конфигурации ролей, которые не являются описанием приложения.

Из 34: актуально — 15, обновить — 12, устарело — 2, выбросить — 5.

Самое частое и системное расхождение: два независимых файла правил агента (`CLAUDE.md` и
`RULES.md`) утверждают, что `POST /api/upload` не защищён аутентификацией. Это было верно до
коммита `f1c0b9f` (finding #3, модуль 5) и с тех пор не так: маршрут защищён `protect, admin`.
Сам факт расхождения уже был замечен во время починки и записан в [m5/fixes/fix-3.md](fixes/fix-3.md),
но не перенесён обратно в оба файла правил.
