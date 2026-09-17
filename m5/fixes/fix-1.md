# Починка N1: Любой авторизованный пользователь может прочитать чужой заказ (IDOR)

## Исходная находка

Любой авторизованный пользователь может прочитать чужой заказ (IDOR)
Файл: backend/controllers/orderController.js:62-74 (маршрут backend/routes/orderRoutes.js:15) Роль: security-mate (HIGH #1)

getOrderById защищён только protect, сравнения order.user с req.user._id нет. Любой залогиненный клиент, знающий или подобравший ObjectId, читает чужой адрес доставки, состав заказа и статус оплаты.

Починка: после загрузки заказа отклонять запрос (401/404), если заказ не принадлежит текущему пользователю и он не админ, по аналогии с getMyOrders.

## Что изменил

```diff
 if (order) {
+  if (order.user._id.toString() !== req.user._id.toString() && !req.user.isAdmin) {
+    res.status(401)
+    throw new Error('Not authorized to view this order')
+  }
   res.json(order)
 } else {
   res.status(404)
   throw new Error('Order not found')
 }
```

## Почему такой подход

//to do:
<две-три фразы. Обязательно назовите альтернативу, от которой отказались, и почему> - не совсем понимаю задачу. 

## Статус тестов

```
PS  skrabec-proshop-mern-m2> node --test "backend/__tests__/**/*.test.js"
✔ happy path: the owner requests their own order and gets it back (1.7762ms)
✔ FIXED: a different authenticated, non-admin user is rejected with 401 (0.2775ms)
✔ FIXED: an admin can still read a different user's order (0.1843ms)
✔ FIXED: a missing req.user throws a TypeError instead of being ignored (0.3122ms)
✔ edge case: missing record produces 404 "Order not found" (0.2103ms)
✔ edge case: an empty :id segment is still forwarded to findById verbatim (0.2106ms)
✔ error path: a database failure is passed to next() with res left at 200 (0.2115ms)
✔ happy path: an authenticated caller marks an order paid with a well-formed PayPal payload (1.9746ms)
✔ CURRENT (WRONG) BEHAVIOUR: a non-owner, non-admin user can mark someone else's order paid (0.2928ms)
✔ edge case: missing order produces 404 "Order not found" and never calls save (0.248ms)
✔ edge case: a body without `payer` throws a TypeError before save is ever called (0.3159ms)
✔ error path: order.save() rejecting is passed to next() with res left at 200 (0.3159ms)
✔ CURRENT (WRONG) BEHAVIOUR: an anonymous, unauthenticated request is accepted and the file is written to disk (47.2262ms)
✔ boundary: a 6MB file is accepted in full because no upload size limit is configured (30.1957ms)
✔ edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500 (6.3509ms)
✔ error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body (7.511ms)
ℹ tests 16
ℹ suites 0
ℹ pass 16
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 315.9915
```

## Изменение поведения

менялись тесты orderController.getOrderById.test.js:107 (целевой)  и orderController.getOrderById.test.js:136
Нецелевой тест менялся потому, что задет тем же изменением: он вызывает хендлер с req = { params: { id: ORDER_ID } } без user вовсе. Раньше это работало (баг: req.user не читался). Теперь req.user._id бросает TypeError: Cannot read properties of undefined, что оборачивается в next(err) вместо ожидаемого 200. Тест ожидал nextCalls === 0, получил 1

Контакт менялся: Появился новый достижимый код ответа 401 для случая "чужой заказ, не админ". Раньше такой запрос получал 200 с полным телом заказа.