import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"

export const ownerCookie = "__Host-moy-put"
export const sessionSeconds = 30 * 24 * 60 * 60
const digest = value => createHash("sha256").update(value).digest()

export function createAccess(port, env = process.env) {
  const configuredOrigin = env.MOY_PUT_PRIVATE_ORIGIN?.trim()
  const password = env.MOY_PUT_ACCESS_PASSWORD
  if (!configuredOrigin && !password && env.MOY_PUT_BIND_ALL !== "1") {
    return { localHosts: new Set([`127.0.0.1:${port}`, `localhost:${port}`]) }
  }
  const origin = URL.canParse(configuredOrigin ?? "") ? new URL(configuredOrigin) : null
  if (!origin || origin.protocol !== "https:" || origin.href !== `${origin.origin}/` || !password || password.length < 24 || password.length > 200) {
    throw Error("Для хостинга задай HTTPS-адрес и пароль владельца длиной 24–200 символов.")
  }
  return { origin, passwordDigest: digest(password), sessionKey: createHmac("sha256", password).update("moy-put:session:v1").digest() }
}

export function trustedOrigin(headers, access) {
  if (access.localHosts) return access.localHosts.has(headers.host) ? `http://${headers.host}` : null
  return headers.host === access.origin.host && headers["x-forwarded-proto"] === "https"
    ? access.origin.origin : null
}

export function checkPassword(password, access) {
  return Boolean(access.passwordDigest && typeof password === "string" && timingSafeEqual(digest(password), access.passwordDigest))
}

function signature(payload, access) {
  return createHmac("sha256", access.sessionKey).update(payload).digest()
}

export function createSession(access, now = Date.now()) {
  const payload = `${Math.floor(now / 1000) + sessionSeconds}.${randomBytes(18).toString("base64url")}`
  return `${payload}.${signature(payload, access).toString("base64url")}`
}

export function authenticated(headers, access, now = Date.now()) {
  if (!access.origin) return true
  const cookie = headers.cookie?.split(/;\s*/u).find(part => part.startsWith(`${ownerCookie}=`))?.slice(ownerCookie.length + 1)
  const match = cookie?.match(/^(\d{10})\.([\w-]{24})\.([\w-]{43})$/u)
  if (!match || Number(match[1]) <= Math.floor(now / 1000)) return false
  return timingSafeEqual(signature(`${match[1]}.${match[2]}`, access), Buffer.from(match[3], "base64url"))
}
