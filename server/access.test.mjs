import assert from "node:assert/strict"
import { test } from "node:test"
import { authenticated, checkPassword, createAccess, createSession, ownerCookie, sessionSeconds, trustedOrigin } from "./access.mjs"

const origin = "https://diary.example.test"
const password = "df94bec830387f0910a1975bfde5c135"
const env = { MOY_PUT_PRIVATE_ORIGIN: origin, MOY_PUT_ACCESS_PASSWORD: password }

test("локальный предпросмотр доступен через loopback-хосты", () => {
  const access = createAccess(4180, {})
  assert.equal(trustedOrigin({ host: "127.0.0.1:4180" }, access), "http://127.0.0.1:4180")
  assert.equal(trustedOrigin({ host: "localhost:4180" }, access), "http://localhost:4180")
  assert.equal(trustedOrigin({ host: "other.example:4180" }, access), null)
})

test("хостинг требует HTTPS-адрес и пароль владельца", () => {
  const access = createAccess(4179, env)
  const proxy = { host: "diary.example.test", "x-forwarded-proto": "https" }
  assert.equal(trustedOrigin(proxy, access), origin)
  assert.equal(trustedOrigin({ ...proxy, host: "localhost:4179" }, access), null)
  assert.equal(trustedOrigin({ ...proxy, "x-forwarded-proto": "http" }, access), null)
  assert.throws(() => createAccess(4179, { MOY_PUT_BIND_ALL: "1" }))
  assert.throws(() => createAccess(4179, { ...env, MOY_PUT_PRIVATE_ORIGIN: "http://diary.example.test" }))
  assert.throws(() => createAccess(4179, { ...env, MOY_PUT_ACCESS_PASSWORD: "short" }))
})

test("доступ владельца ограничен подписанной сессией с конечным сроком", () => {
  const access = createAccess(4179, env)
  const now = Date.UTC(2026, 10, 25)
  assert.equal(checkPassword(password, access), true)
  assert.equal(checkPassword(password.toUpperCase(), access), false)
  assert.equal(authenticated({}, access, now), false)
  const token = createSession(access, now)
  const cookie = { cookie: `${ownerCookie}=${token}` }
  assert.equal(authenticated(cookie, access, now), true)
  assert.equal(authenticated(cookie, access, now + sessionSeconds * 1000), false)
  const fake = `${token.slice(0, -4)}bad0`
  assert.equal(authenticated({ cookie: `${ownerCookie}=${fake}` }, access, now), false)
  assert.equal(authenticated(cookie, createAccess(4179, { ...env, MOY_PUT_ACCESS_PASSWORD: `${password}x` }), now), false)
})
