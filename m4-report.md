# Домашка модуля 4

Уровень: normal
Ветка: A, фронтенд был 

## Карта проекта

- Фронтенд: React 19 на Create React App (`react-scripts` 3.4.3, webpack 4), не Vite и не Next.
React Router v5, классический Redux (`createStore` + `redux-thunk`), код в `frontend/src/`
- Стилизация: Bootstrap 4, вендорённый файл темы [frontend/src/bootstrap.min.css](frontend/src/bootstrap.min.css)
(подключён в [frontend/src/index.js:5](frontend/src/index.js:5)) плюс свои правила в
[frontend/src/index.css](frontend/src/index.css). Ни Tailwind, ни CSS-модулей, ни CSS-переменных сейчас нет
- Библиотека компонентов: `react-bootstrap` 1.6.x (API Bootstrap 4) плюс свои обёртки в
`frontend/src/components/` (`Loader`, `Message`, `Paginate`, `Rating`, `FormContainer`, …)
- Маршрут админки: своего дашборда нет, будет создан `/admin/dashboard`. Существующие
админские экраны: `/admin/orderlist`, `/admin/productlist`, `/admin/userlist`
([frontend/src/App.js:37](frontend/src/App.js:37))
- Проверка прав администратора: `userInfo.isAdmin` из `state.userLogin` (гидрируется из
localStorage в `store.js`); экраны редиректят на `/login`, если флага нет
([frontend/src/screens/OrderListScreen.js:19](frontend/src/screens/OrderListScreen.js:19)).
На бэкенде цепочка `protect` + `admin` из
[backend/middleware/authMiddleware.js](backend/middleware/authMiddleware.js)
- Где лежит файл правил агента: [CLAUDE.md](CLAUDE.md) в корне (основной), рядом
[RULES.md](RULES.md) и четыре файла Cursor: [.cursor/rules/](.cursor/rules/)
(`project.mdc`, `backend.mdc`, `frontend.mdc`, `redux.mdc`). `AGENTS.md` и
`.github/copilot-instructions.md` в проекте нет
- Файлы агентов-ролей: нет, каталога `.claude/` в репозитории пока не существует
- Только advanced, где лежат скиллы агента: `.claude/skills/` (среда Claude Code, каталог
будет создан; на normal-треке скиллы не обязательны)
- Сущность из модуля 3: заказ `Order` ([backend/models/orderModel.js](backend/models/orderModel.js)).
Три статуса: `new` / `paid` / `delivered`, отдельного поля нет, статус вычисляется из пары
флагов `isPaid` / `isDelivered`. Сверх ядра взята зависимость `paymentMethod` (`PayPal` /
`Stripe`), менять и снимать её можно только пока заказ в `new`. Подробности и таблицы
инвариантов в [m3-report.md](m3-report.md)
- Откуда дашборд берёт данные: тот же бэкенд, `GET /api/orders` (`protect` + `admin`,
[backend/routes/orderRoutes.js:13](backend/routes/orderRoutes.js:13)) через обычный
redux-thunk. JSON-файл `mcp/data/orders.json` служит источником только для MCP-сервера
модуля 3 и в дашборде не используется



## Инструменты

Чем собирали: Claude Code. Почему: У меня на него подписка.

## Формат дизайн-системы

- Что выбрали: Гибридный шаблон
- Чего в выбранном формате не хватило под мой проект: Добавил 
- Что дописал руками: <...>



## Дизайн-система

- Референс: не было
- Ответ агента на проверочный пересказ трёх правил из DESIGN.md: <дословно>
- Пункт блока запретов, которого не было в готовом списке, и экран, где вы его нашли: <...>
- Файлы агентов-ролей, в которые добавлена ссылка на DESIGN.md: ролей нет
- Вывод `npx -y @google/design.md lint DESIGN.md`: 
{
  "findings": [
    {
      "severity": "info",
      "message": "Design system defines 6 colors, 3 typography scales, 2 rounding levels, 4 spacing tokens.",
      "rule": "token-summary"
    },
    {
      "severity": "info",
      "path": "omitted.components",
      "message": "components intentionally omitted — no components tokens will be validated",
      "rule": "declared-omission"
    }
  ],
  "summary": {
    "errors": 0,
    "warnings": 0,
    "infos": 2
  }
}



## Дашборд

- Откуда берёт данные и почему выбран этот вариант: <одна строка>
- Третий интерактивный элемент: <ползунок или проверка зависимости> и как он связан
с моделью данных из третьего модуля: <одна строка>
- Что взяли готовым из библиотеки компонентов, что написали сами: <две-три строки>
- Где в коде лежат скелетон загрузки и состояние ошибки: <файл и строки>
- Интерактивные элементы дашборда и их метки ARIA: <список>
- Только advanced: запрос по доступности и его находки, что с каждой сделали: <список>

Снимки экрана:

<дашборд в обычном состоянии>
<дашборд с пустым результатом фильтра>
<любой интерактивный элемент в состоянии фокуса, рамка видна>

## Редизайн существующих страниц

Ветка A: переделанные страницы: <список, минимум две-три>.
Ветка A: где пришлось отойти от DESIGN.md и почему: <одна-две строки>.

Снимки:

<страница 1, до>  <страница 1, после>
<страница 2, до>  <страница 2, после>
<страница 3, до>  <страница 3, после>

## Лог работы

Только на normal, на advanced этот раздел заменяет m4-process.md.

**Дизайн-система.** Что делали: <...> Что отправили агенту: <промпт дословно>
Где ушло не туда: <...>

**Дашборд.** Что делали: <...> Что отправили агенту: <промпт дословно>
Где ушло не туда: <...>

**Редизайн.** Что делали: <...> Что отправили агенту: <промпт дословно>
Где ушло не туда: <...>