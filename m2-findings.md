# Находки по проекту

Первая строка таблицы заполнена как пример формата, замените её своей находкой:
находки должны быть из вашего проекта. Минимум три строки, минимум одна находка
исправлена со ссылкой на коммит. Номера строк кода не указываются: только файл
и функция, для находок в зависимостях файл манифеста.


| #   | Severity | Where (file and function)                                      | What is wrong (briefly)                                                                     | How to fix                                                                                                              | Status |
| --- | -------- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- | ------ |
| 1   | critical | `backend/controllers/orderController.js`, `getOrderById`       | No ownership check; any authenticated user can read any order by ID                         | Require order.user._id.toString() === req.user._id.toString()                                                           |        |
| 2   | critical | `backend/controllers/orderController.js`, `addOrderItems`      | itemsPrice, taxPrice, shippingPrice, totalPrice are read from req.body and saved unverified | Recalculate all four server-side from DB product prices; ignore the client values entirely                              | opened |
| 3   | critical | `backend/controllers/orderController.js`, `addOrderItems`      | No stock check; items with countInStock: 0 can be ordered, and qty can exceed stock         | Verify product.countInStock >= item.qty for each line, 400 otherwise                                                    | opened |
| 4   | critical | `backend/controllers/orderController.js`, `addOrderItems`      | Inventory is never decremented after a successful order                                     | Atomically $inc countInStock by -qty per product as part of the order save                                              | opened |
| 5   | critical | `backend/models/orderModel.js`, `orderSchema`                  | Schema has no itemsPrice field, so the value the controller passes is silently dropped      | Add itemsPrice: { type: Number, required: true, default: 0.0 }                                                          | opened |
| 6   | critical | `backend/controllers/orderController.js` , `updateOrderToPaid` | No ownership check; any authenticated user can mark someone else's order paid               | Same ownership/admin guard before mutating                                                                              | opened |
| 7   | critical | `backend/controllers/orderController.js` , `updateOrderToPaid` | Already-paid orders can be re-marked, overwriting paidAt and paymentResult                  | Return 400 early if order.isPaid is already true                                                                        | opened |
| 8   | critical | `backend/controllers/orderController.js` , `updateOrderToPaid` | isPaid is set from an unverified request body; no PayPal confirmation                       | Verify the transaction ID against the PayPal API (and that the captured amount equals totalPrice) before setting isPaid | opened |


