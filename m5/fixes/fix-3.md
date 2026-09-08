# Починка N3: Загрузка файлов без аутентификации и без ограничения размера

## Исходная находка

Загрузка файлов без аутентификации и без ограничения размера
Файл: `backend/routes/uploadRoutes.js:30-39`
Роль: security-mate (HIGH #3)

В отличие от всех остальных админских write-маршрутов у `POST /api/upload` нет `protect`/`admin`,
и у `multer` не задан `limits.fileSize`. Любой анонимный клиент может писать файлы на диск сервера
без ограничений, DoS через исчерпание диска.

Починка: добавить `protect, admin` на маршрут и `limits: { fileSize: <N> }` в конфигурацию multer.

Тот же файл отмечен и в CLAUDE.md: "This route has no auth middleware even though only admin
screens call it", то есть отсутствие защиты было известным, задокументированным несоответствием
между тем, кто маршрут реально вызывает, и тем, кто может его вызвать.

## Что изменил

```diff
 import path from 'path'
 import express from 'express'
 import multer from 'multer'
+import { protect, admin } from '../middleware/authMiddleware.js'
 const router = express.Router()

 ...

 const upload = multer({
   storage,
+  limits: { fileSize: 5 * 1024 * 1024 },
   fileFilter: function (req, file, cb) {
     checkFileType(file, cb)
   },
 })

-router.post('/', upload.single('image'), (req, res) => {
+router.post('/', protect, admin, upload.single('image'), (req, res) => {
   res.send(`/${req.file.path}`)
 })
```

## Почему такой подход, и что осталось не сделано

Обе части записанного подхода (`protect, admin` и `limits.fileSize`) сделаны в одном проходе, в
отличие от находки N2: это одна небольшая правка одного файла, укладывается во все ограничения
задачи, разносить не было причины.

Взял `admin`, а не только `protect`. Маршрут реально вызывается только с админских экранов
(`ProductEditScreen`), и остальные write-маршруты, которые трогают состояние магазина, идут через
`protect, admin` парой, а не одним `protect` (см. `backend/routes/productRoutes.js`,
`backend/routes/userRoutes.js`). Альтернатива, от которой отказался: оставить только `protect`, то
есть пускать любого залогиненного покупателя. Это закрыло бы дыру "анонимный клиент пишет на диск",
но не закрыло бы вторую половину той же находки, DoS через исчерпание диска, потому что любой
зарегистрированный аккаунт (включая только что созданный) всё ещё мог бы заливать файлы без
ограничений.

Значение `limits.fileSize` (5MB, `5 * 1024 * 1024`) не взято из документа. Ни в синтезе, ни в
`CLAUDE.md`, ни в `DESIGN.md`, ни во фронтенде (искал по `fileSize`, `MB`, `maxSize`) нет
зафиксированного числа для лимита загрузки изображения товара. 5MB, это самостоятельная оценка под
фотографию товара, не задокументированное требование продукта. Если у продукта есть другой ответ,
значение стоит вынести в переменную окружения или именованную константу, а не оставлять сырым
числом в конфигурации multer, как оно есть сейчас.

Не стал добавлять `express-rate-limit` или похожее троттлинг поверх `fileSize`. Записанный подход
прямо называет `limits.fileSize`, троттлинг логинов и регистрации, отдельная находка N8 (MEDIUM) в
`m5/synthesis.md`, про другой маршрут и вне области этой находки.

Не трогал форму ответа об ошибке. Когда multer отклоняет файл по размеру, он вызывает
`next(err)` с `err.message === 'File too large'`, это идёт через тот же `errorHandler`, что и
строковая ошибка `checkFileType`'s `cb('Images only!')`, и в обоих случаях тело ответа не самое
информативное для клиента (для multer, JSON с `message`/`stack`, для `checkFileType`, пустой `{}`
из-за строки вместо `Error`). Это existing поведение `errorHandler`, находка N3 про него не
говорит, а инструкция задачи прямо запрещает трогать обработку ошибок, если находка не про неё,
поэтому оставил как есть.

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
✔ FIXED: an anonymous, unauthenticated request is rejected with 401 and no file is written
✔ FIXED: a 6MB file from an authenticated admin is rejected because it exceeds the 5MB upload limit
✔ edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500
✔ error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body
ℹ tests 17
ℹ pass 17
ℹ fail 0
```

## Изменение поведения

Менялись четыре теста в `backend/__tests__/uploadRoutes.upload.test.js`.

Целевые (переписаны под новое, правильное поведение):
- `CURRENT (WRONG) BEHAVIOUR: an anonymous, unauthenticated request is accepted and the file is
  written to disk` → `FIXED: an anonymous, unauthenticated request is rejected with 401 and no
  file is written`.
- `boundary: a 6MB file is accepted in full because no upload size limit is configured` →
  `FIXED: a 6MB file from an authenticated admin is rejected because it exceeds the 5MB upload
  limit`.

Нецелевые, но задетые тем же изменением: `edge case: a request with no \`image\` field at all
crashes with an unhandled TypeError, mapped to 500` и `error path: a non-image file is rejected by
the file filter, but the string error swallows the message and yields an empty {} body`. Оба не
про аутентификацию и не про размер, но `protect`/`admin` теперь стоят перед multer и отклоняют
любой запрос без токена ещё до того, как дойдёт до `checkFileType` или до отсутствующего
`req.file`. Без правки оба теста стабильно получали бы 401 вместо поведения, которое они должны
фиксировать. Правка: подписал настоящий JWT фиксированным тестовым секретом и застабил
`User.findById(...).select(...)` (без обращения к MongoDB, тем же приёмом, что уже использован
для `Order` в остальных тестах этого каталога), и добавил заголовок `Authorization` в запрос.
Сама проверяемая логика (краш на отсутствующем `req.file`, отклонение не-картинки) не менялась.

Контракт менялся: `POST /api/upload` теперь требует `Authorization: Bearer <token>` от
администратора, раньше маршрут был публичным. Тело больше 5MB теперь отклоняется с 500 и
`{ message: 'File too large' }`, раньше принималось целиком до тех пор, пока хватало места на
диске.
