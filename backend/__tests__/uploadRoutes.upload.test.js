import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'
import jwt from 'jsonwebtoken'

import uploadRoutes from '../routes/uploadRoutes.js'
import { notFound, errorHandler } from '../middleware/errorMiddleware.js'
import User from '../models/userModel.js'

// Characterization tests for POST /api/upload
// (backend/routes/uploadRoutes.js:30-39, mounted at backend/server.js:29).
// They lock in the CURRENT behaviour of the route, including the behaviour that is wrong.
// No production code is touched: a real Express app wraps the real router (same multer
// disk storage the app uses in production), listening on an ephemeral port, so requests
// go through actual multipart parsing exactly as they would in production. Files this
// suite causes to be written under `uploads/` are deleted again in each test's cleanup.

const UPLOADS_DIR = path.resolve('uploads')

// The route now requires an authenticated admin (see m5/synthesis.md finding #3).
// `protect` verifies a real JWT, so we sign one with a fixed test secret rather than
// depending on `.env`; `User.findById(...).select(...)` is stubbed so no MongoDB
// connection is needed, matching the no-DB approach used for `Order` elsewhere in
// backend/__tests__.
const JWT_SECRET = 'uploadRoutes-test-secret'
const ADMIN_ID = '5f9a1b2c3d4e5f6a7b8c9d99'

const stubAdminUser = (t) => {
  process.env.JWT_SECRET = JWT_SECRET
  t.mock.method(User, 'findById', () => ({
    select: () => Promise.resolve({ _id: ADMIN_ID, isAdmin: true }),
  }))
}

const adminAuthHeader = () => {
  const token = jwt.sign({ id: ADMIN_ID }, JWT_SECRET, { expiresIn: '30d' })
  return `Bearer ${token}`
}

const buildApp = () => {
  const app = express()
  app.use('/api/upload', uploadRoutes)
  app.use(notFound)
  app.use(errorHandler)
  return app
}

const listen = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, () => resolve(server))
  })

const close = (server) => new Promise((resolve) => server.close(resolve))

// Deletes any file the route wrote under uploads/ whose name we captured from the response.
const cleanupUploaded = (relativePath) => {
  if (!relativePath) return
  const filename = path.basename(relativePath)
  const fullPath = path.join(UPLOADS_DIR, filename)
  if (fs.existsSync(fullPath)) fs.unlinkSync(fullPath)
}

// ---------------------------------------------------------------------------
// FIXED: see m5/synthesis.md finding #3 / m5/fixes/fix-3.md. The route now sits
// behind `protect, admin`, so an anonymous caller is rejected with 401 before
// multer ever runs, and no file reaches disk. This test used to assert the
// opposite (wrong) behaviour: a 200 with the file written.
// ---------------------------------------------------------------------------
test('FIXED: an anonymous, unauthenticated request is rejected with 401 and no file is written', async () => {
  const app = buildApp()
  const server = await listen(app)
  const before = fs.readdirSync(UPLOADS_DIR)
  try {
    const port = server.address().port
    const form = new FormData()
    form.append(
      'image',
      new Blob([Uint8Array.from([137, 80, 78, 71])], { type: 'image/png' }),
      'photo.png'
    )

    // No Authorization header, no cookies, nothing identifying a caller.
    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      body: form,
    })
    const body = await res.json()

    assert.equal(res.status, 401)
    assert.equal(body.message, 'Not authorized, no token')
    assert.deepEqual(fs.readdirSync(UPLOADS_DIR), before)
  } finally {
    await close(server)
  }
})

// ---------------------------------------------------------------------------
// FIXED: see m5/synthesis.md finding #3 / m5/fixes/fix-3.md. multer now has
// `limits.fileSize` (5MB), so a 6MB body from an authenticated admin is rejected
// instead of written in full. This test used to assert the opposite (wrong)
// behaviour: a 200 with the whole 6MB file on disk.
// ---------------------------------------------------------------------------
test('FIXED: a 6MB file from an authenticated admin is rejected because it exceeds the 5MB upload limit', async (t) => {
  stubAdminUser(t)
  const app = buildApp()
  const server = await listen(app)
  const before = fs.readdirSync(UPLOADS_DIR)
  try {
    const port = server.address().port
    const sixMb = 6 * 1024 * 1024
    const bigBuffer = Buffer.alloc(sixMb, 7)
    const form = new FormData()
    form.append('image', new Blob([bigBuffer], { type: 'image/png' }), 'big.png')

    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { Authorization: adminAuthHeader() },
      body: form,
    })
    const body = await res.json()

    assert.equal(res.status, 500)
    assert.equal(body.message, 'File too large')
    assert.deepEqual(fs.readdirSync(UPLOADS_DIR), before)
  } finally {
    await close(server)
  }
})

// Not one of the topN findings on its own; touched here only because `protect`/`admin`
// now sit in front of multer, so reaching this behaviour at all requires an authenticated
// admin caller (previously any anonymous request got this far).
test('edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500', async (t) => {
  stubAdminUser(t)
  const app = buildApp()
  const server = await listen(app)
  try {
    const port = server.address().port
    const form = new FormData()
    form.append('note', 'no file attached')

    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { Authorization: adminAuthHeader() },
      body: form,
    })
    const body = await res.json()

    assert.equal(res.status, 500)
    assert.equal(
      body.message,
      "Cannot read properties of undefined (reading 'path')"
    )
    assert.match(body.stack, /^TypeError: Cannot read properties of undefined/)
    assert.match(body.stack, /uploadRoutes\.js/)
  } finally {
    await close(server)
  }
})

// Not one of the topN findings on its own; touched here only because `protect`/`admin`
// now sit in front of multer, so reaching this behaviour at all requires an authenticated
// admin caller (previously any anonymous request got this far).
test('error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body', async (t) => {
  stubAdminUser(t)
  const app = buildApp()
  const server = await listen(app)
  try {
    const port = server.address().port
    const form = new FormData()
    form.append(
      'image',
      new Blob([Uint8Array.from([1, 2, 3])], { type: 'text/plain' }),
      'notes.txt'
    )

    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      headers: { Authorization: adminAuthHeader() },
      body: form,
    })
    const text = await res.text()

    assert.equal(res.status, 500)
    // checkFileType() calls cb('Images only!') with a plain string, not an Error.
    // errorHandler reads err.message/err.stack off it, both undefined, and
    // JSON.stringify drops undefined values, so the body degrades to "{}".
    assert.equal(text, '{}')
    assert.equal(fs.existsSync(path.join(UPLOADS_DIR, 'notes.txt')), false)
  } finally {
    await close(server)
  }
})
