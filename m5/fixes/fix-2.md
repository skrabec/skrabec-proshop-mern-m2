# Починка N2: `updateOrderToPaid` / `PUT /api/orders/:id/pay` без проверки владельца и без admin-гейта

## Исходная находка

`updateOrderToPaid` / маршрут `PUT /api/orders/:id/pay` без проверки владельца и без admin-гейта
Файл: `backend/controllers/orderController.js:79-99`, `backend/routes/orderRoutes.js:16`,
клиентская сторона `frontend/src/actions/orderActions.js:202-247`
Роли: security-mate (HIGH #2), architecture-mate (HIGH #2)

Маршрут защищён только `protect`, без `admin` и без сверки `order.user` с `req.user._id`.
Любой авторизованный пользователь (не обязательно админ) мог пометить чужой заказ оплаченным
произвольными данными из `req.body`.

Записанный подход к починке: добавить проверку `order.user.toString() === req.user._id` или
`req.user.isAdmin`; полноценно проверять капчу PayPal на сервере.

## Что изменил

```diff
   if (order) {
+    if (order.user.toString() !== req.user._id.toString() && !req.user.isAdmin) {
+      res.status(401)
+      throw new Error('Not authorized to update this order')
+    }
+
     order.isPaid = true
     order.paidAt = Date.now()
```

## Почему такой подход, и что осталось не сделано

Из двух частей записанного подхода в этом проходе сделана только первая: проверка владения.
Она укладывается в ограничения задачи (один файл контроллера, без новых зависимостей, без
смены публичного контракта) и закрывает практический эксплойт — присвоение чужого заказа
себе.

Вторая часть, полноценная серверная проверка капчи PayPal, сознательно не сделана в этом
проходе. Она требует: новый секрет `PAYPAL_CLIENT_SECRET` в `.env` (сейчас в проекте есть
только `PAYPAL_CLIENT_ID`), исходящий HTTP-вызов к OAuth- и Orders-эндпоинтам PayPal из
контроллера, и решение по обработке сетевых ошибок/таймаутов этого вызова. Сам синтез-отчёт
(`m5/synthesis.md`) оценивает эту часть отдельно, «до дня», в отличие от «под часа» на проверку
владения. Это не укладывается ни в лимит 200 строк на один файл, ни в «не трогай другие файлы»
для этой задачи, поэтому я оставляю её отдельной находкой на будущий проход, а не делаю
частично (частичная проверка капчи без обработки её отказов была бы хуже, чем открыто
незакрытая находка).

Альтернатива, от которой отказался: сравнивать `order.user` без `.toString()`, полагаясь на то,
что Mongoose сам приводит `ObjectId` к строке при сравнении. `order.user` здесь не
популяризирован (`Order.findById` без `.populate('user')`), то есть это `ObjectId`, а
`req.user._id` тоже `ObjectId` из middleware `protect`; сравнение `===` без явного `.toString()`
с двух сторон сравнивало бы объекты по ссылке и было бы всегда `false`, ломая легитимных
владельцев. Тот же приём (`.toString()` с обеих сторон) уже использован в починке finding #1
(`getOrderById`, см. `m5/fixes/fix-1.md`), только там `order.user` был популяризирован до
`{ _id, name, email }`, поэтому сравнение шло через `order.user._id`.

## Статус тестов

```
node --test "backend/__tests__/**/*.test.js"
✔ happy path: the owner requests their own order and gets it back
✔ FIXED: a different authenticated, non-admin user is rejected with 401
✔ FIXED: an admin can still read a different user's order
✔ FIXED: a missing req.user throws a TypeError instead of being ignored
✔ edge case: missing record produces 404 "Order not found"
✔ edge case: an empty :id segment is still forwarded to findById verbatim
✔ error path: a database failure is passed to next() with res left at 200
✔ happy path: an authenticated caller marks an order paid with a well-formed PayPal payload
✔ FIXED: a non-owner, non-admin user is rejected with 401 and the order is left untouched
✔ FIXED: an admin can still mark a different user's order paid
✔ edge case: missing order produces 404 "Order not found" and never calls save
✔ edge case: a body without `payer` throws a TypeError before save is ever called
✔ error path: order.save() rejecting is passed to next() with res left at 200
✔ CURRENT (WRONG) BEHAVIOUR: an anonymous, unauthenticated request is accepted and the file is written to disk
✔ boundary: a 6MB file is accepted in full because no upload size limit is configured
✔ edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500
✔ error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

## Изменение поведения

Менялся `backend/__tests__/orderController.updateOrderToPaid.test.js`, тест
`CURRENT (WRONG) BEHAVIOUR: a non-owner, non-admin user can mark someone else's order paid`
(целевой) переписан в `FIXED: a non-owner, non-admin user is rejected with 401 and the order
is left untouched`. Добавлен один новый нецелевой тест, `FIXED: an admin can still mark a
different user's order paid`, чтобы зафиксировать, что admin-обход сохранён.

Контракт менялся: появился новый достижимый код ответа 401 для случая «чужой заказ, не админ».
Раньше такой запрос получал 200 и заказ помечался оплаченным чужими данными из тела запроса.
Форма успешного ответа (200, тело заказа) и остальные коды состояний (404, проброс ошибок
`save()` в `next()`) не менялись.
