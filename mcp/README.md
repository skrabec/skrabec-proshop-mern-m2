# MCP-сервер: заказ ProShop

**Стек:** Node.js 24.19 (нужен >= 22.7.5), JavaScript в ESM, без шага сборки ·
`@modelcontextprotocol/sdk` линия v1, закреплена как `>=1.30.0 <2` · `zod` `^3.25.76` ·
`mongoose` `^8.24.3` · `dotenv` `^8.2.0`.
Версии зафиксированы в [package.json](package.json), установленные — в `package-lock.json`.

**Установка:**

    cd mcp
    npm install

**Запуск:**

    node mcp/order-server.js

Запускается из корня репозитория как отдельный процесс — так `dotenv.config()` находит
корневой `.env` (`MONGO_URI`) тем же способом, что и `backend/server.js`. Сервер слушает
TCP-порт (потоковый HTTP, без сессий) и отвечает на `POST/GET/DELETE /mcp`, поэтому его нужно
держать запущенным отдельно, а не поднимать по запросу клиента. Адрес: `http://127.0.0.1:3001/mcp`
(`HOST` и `PORT` переопределяются переменными окружения `MCP_HTTP_HOST` и `MCP_HTTP_PORT`;
по умолчанию сервер слушает `0.0.0.0`, чтобы быть доступным извне контейнера, например по
`host.docker.internal` из n8n в Docker). Тот же адрес стоит в файле подключения
[../.mcp.json](../.mcp.json) (Claude Code, project scope, `"type": "http"`). Без подключения
к MongoDB сервер не стартует: ошибка подключения пишется в лог, процесс завершается кодом 1.

**Inspector (линия V1, отсюда снят скриншот, сделан ещё на stdio-транспорте):**

    npx @modelcontextprotocol/inspector@1

Пин `@1` обязателен: без него `npx` поднимет Inspector V2 с другим интерфейсом. Сервер должен уже
слушать порт (см. «Запуск» выше); в UI Inspector выбрать транспорт Streamable HTTP и указать
`http://127.0.0.1:3001/mcp`.

**Инструменты:** `read_order_state`, `set_order_payment_method`, `transition_order_status`

**Источник данных:** та же MongoDB, что у приложения и дашборда — `orderLogic.js` читает и
пишет через `Order` из [../backend/models/orderModel.js](../backend/models/orderModel.js),
подключение поднимается в `order-server.js` при старте (`mongoose.connect(process.env.MONGO_URI)`
из корневого `.env`). Своей копии данных сервер с модуля 6 не держит: изменение, сделанное
инструментом, сразу видно дашборду и наоборот.

`backend/seeder.js` заказы удаляет и ни одного не создаёт, поэтому после `npm run data:import`
заказов в базе нет — их нужно завести самостоятельно (реальным чекаутом в приложении или через
`POST /api/orders`).

[data/orders.json](data/orders.json) — исторический артефакт до модуля 6: четыре заказа,
написаны руками, использовались как источник данных, пока сервер жил на файле, а не на общей
базе (см. [../m3-report.md](../m3-report.md)). Код его больше не читает и не пишет.

**Раскладка по файлам:**

| Файл | Что внутри |
|---|---|
| [orderLogic.js](orderLogic.js) | статусы, матрица переходов, проверки инвариантов, чтение и запись через Mongoose. Импортов из MCP SDK нет: модуль вызывается как обычный |
| [order-server.js](order-server.js) | MCP-обвязка: подключение к MongoDB при старте, три `registerTool`, схемы на Zod и описания инструментов. Ни одной проверки перехода |

**Состояние заказа** отдельным полем не хранится: оно выводится из пары флагов `isPaid` /
`isDelivered` модели [../backend/models/orderModel.js](../backend/models/orderModel.js).
Статусы: `new` → `paid` → `delivered`. Перейти в `paid` можно только с проставленным
`paymentMethod` (`PayPal` или `Stripe`), `delivered` — терминальный. Полная таблица инвариантов —
в [../m3-report.md](../m3-report.md).
