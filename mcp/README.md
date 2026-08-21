# MCP-сервер: заказ ProShop

**Стек:** Node.js 24.19 (нужен >= 22.7.5), JavaScript в ESM, без шага сборки ·
`@modelcontextprotocol/sdk` линия v1, закреплена как `>=1.30.0 <2` · `zod` `^3.25.76`.
Версии зафиксированы в [package.json](package.json), установленные — в `package-lock.json`.

**Установка:**

    cd mcp
    npm install

**Запуск:**

    node mcp/order-server.js

Та же команда стоит в файле подключения [../.mcp.json](../.mcp.json) (Claude Code, project scope)
и запускается из корня репозитория. Абсолютного пути в конфиге нет намеренно: Claude Code стартует
stdio-сервер с рабочим каталогом проекта, а сам сервер ищет данные относительно собственного файла
(`import.meta.url`), а не относительно cwd.

**Inspector (линия V1, отсюда снят скриншот):**

    npx @modelcontextprotocol/inspector@1 node mcp/order-server.js

Пин `@1` обязателен: без него `npx` поднимет Inspector V2 с другим интерфейсом.

**Инструменты:** `read_order_state`, `set_order_payment_method`, `transition_order_status`

**Источник данных:** [data/orders.json](data/orders.json) — четыре заказа, написаны руками.
MongoDB для сервера не нужна: `backend/seeder.js` заказы удаляет и ни одного не создаёт, поэтому
брать их из наполнения проекта неоткуда. Изменяющие инструменты пишут в этот же файл, так что
после прогонов он меняется — вернуть исходное состояние можно через `git checkout mcp/data/orders.json`.

**Раскладка по файлам:**

| Файл | Что внутри |
|---|---|
| [orderLogic.js](orderLogic.js) | статусы, матрица переходов, проверки инвариантов, чтение и запись источника данных. Импортов из MCP SDK нет: модуль вызывается как обычный |
| [order-server.js](order-server.js) | MCP-обвязка: три `registerTool`, схемы на Zod и описания инструментов. Ни одной проверки перехода |

**Состояние заказа** отдельным полем не хранится: оно выводится из пары флагов `isPaid` /
`isDelivered` модели [../backend/models/orderModel.js](../backend/models/orderModel.js).
Статусы: `new` → `paid` → `delivered`. Перейти в `paid` можно только с проставленным
`paymentMethod` (`PayPal` или `Stripe`), `delivered` — терминальный. Полная таблица инвариантов —
в [../m3-report.md](../m3-report.md).
