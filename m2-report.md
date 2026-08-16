# Отчёт по домашке модуля 2

<!-- Ориентир по объёму: до 300 слов, не считая карты проекта и блока про автогенерацию -->

**Трек:** normal

## Карта проекта

- Язык и менеджер пакетов: JavaScript (Node.js + React), npm
- Файл манифеста: package.json
- Тест-раннер, если тесты есть: Тестов нет
- Файл правил моего инструмента: .cursor/rules/project.mdc
- Ключевая сущность с состоянием: Order

## IDE

Основная: Cursor. Дополнительные, если были: <...>

## Запуск

<одна строка: как подняли проект локально и обо что споткнулись>

## Правила руками

1. **After adding new MongoDB model** — update seed scripts in `backend/data/users.js` or `backend/data/products.js` and run `npm run data:destroy && npm run data:import`. Without this, test data won't load and local dev breaks. Not documented anywhere, only learned by broken dev env.
 Откуда я это знаю и почему агент не выведет это из кода: видно только при ошибке, в коде не записано
2. **Redux thunk pattern: always dispatch both start and success/error actions** — `useSelector` tracks loading state from reducer, but code never writes it explicitly. Check `frontend/src/actions/` for thunk pattern (dispatch start → await API → dispatch success). New features break if thunk doesn't follow this.
То же самое: В коде есть паттерн, но он не очевиден и не задокументирован. Если не пройти все 3 actions, то приложение сломается или зависнет.
3. --- То же самое: <...>

## Три вопроса

1. Сколько времени эта работа заняла бы вручную: <...>
2. Какая функция IDE удивила больше всего и ощутимее всего сэкономила время: <...>
3. Где агент что-то сломал и как вы это починили: <...>

## Разбор автогенерации (если делали эту задачу из EXTRA)

- Что автоген нашёл правильно: <...>
- Что упустил или выдумал: <...>
- Что пришлось добавить руками: <...>
