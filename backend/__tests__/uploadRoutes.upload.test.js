import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import express from 'express'

import uploadRoutes from '../routes/uploadRoutes.js'
import { notFound, errorHandler } from '../middleware/errorMiddleware.js'

// Characterization tests for POST /api/upload
// (backend/routes/uploadRoutes.js:30-39, mounted at backend/server.js:29).
// They lock in the CURRENT behaviour of the route, including the behaviour that is wrong.
// No production code is touched: a real Express app wraps the real router (same multer
// disk storage the app uses in production), listening on an ephemeral port, so requests
// go through actual multipart parsing exactly as they would in production. Files this
// suite causes to be written under `uploads/` are deleted again in each test's cleanup.

const UPLOADS_DIR = path.resolve('uploads')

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
// THIS IS THE TEST FOR THE BEHAVIOUR I AM ABOUT TO CHANGE (missing authentication).
// It asserts today's behaviour, not the desired one: a request with no Authorization
// header at all, and no `protect`/`admin` middleware on the route, still writes the
// file to disk and returns 200. After the fix this test must fail and be rewritten to
// expect 401 for an unauthenticated caller.
// ---------------------------------------------------------------------------
test('CURRENT (WRONG) BEHAVIOUR: an anonymous, unauthenticated request is accepted and the file is written to disk', async () => {
  const app = buildApp()
  const server = await listen(app)
  let savedPath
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
    const text = await res.text()
    savedPath = text

    assert.equal(res.status, 200)
    assert.match(text, /^\/uploads[\\/]image-\d+\.png$/)
    const writtenFile = path.join(UPLOADS_DIR, path.basename(text))
    assert.equal(fs.existsSync(writtenFile), true)
    assert.equal(fs.statSync(writtenFile).size, 4)
  } finally {
    cleanupUploaded(savedPath)
    await close(server)
  }
})

// ---------------------------------------------------------------------------
// THIS IS ALSO A TEST FOR THE BEHAVIOUR I AM ABOUT TO CHANGE (missing size limit).
// It asserts today's behaviour, not the desired one: multer is configured with no
// `limits.fileSize`, so a multi-megabyte body is accepted in full. After the fix
// (adding a fileSize limit) this test must fail and be rewritten to expect a 413/500
// rejection for a payload over the new limit.
// ---------------------------------------------------------------------------
test('boundary: a 6MB file is accepted in full because no upload size limit is configured', async () => {
  const app = buildApp()
  const server = await listen(app)
  let savedPath
  try {
    const port = server.address().port
    const sixMb = 6 * 1024 * 1024
    const bigBuffer = Buffer.alloc(sixMb, 7)
    const form = new FormData()
    form.append('image', new Blob([bigBuffer], { type: 'image/png' }), 'big.png')

    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
      body: form,
    })
    const text = await res.text()
    savedPath = text

    assert.equal(res.status, 200)
    assert.match(text, /^\/uploads[\\/]image-\d+\.png$/)
    const writtenFile = path.join(UPLOADS_DIR, path.basename(text))
    assert.equal(fs.statSync(writtenFile).size, sixMb)
  } finally {
    cleanupUploaded(savedPath)
    await close(server)
  }
})

test('edge case: a request with no `image` field at all crashes with an unhandled TypeError, mapped to 500', async () => {
  const app = buildApp()
  const server = await listen(app)
  try {
    const port = server.address().port
    const form = new FormData()
    form.append('note', 'no file attached')

    const res = await fetch(`http://127.0.0.1:${port}/api/upload`, {
      method: 'POST',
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

test('error path: a non-image file is rejected by the file filter, but the string error swallows the message and yields an empty {} body', async () => {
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
