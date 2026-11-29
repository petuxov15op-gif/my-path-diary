import { authenticated, checkPassword, createSession, ownerCookie, sessionSeconds } from "./access.mjs"
import { randomBytes } from "node:crypto"

const privateHeaders = { "cache-control": "no-store", "referrer-policy": "no-referrer", "x-content-type-options": "nosniff" }

export function redirect(res, location, headers = {}) {
  res.writeHead(303, { ...privateHeaders, ...headers, location })
  res.end()
}

export async function login(req, res, access, failed, linkKey) {
  if (authenticated(req.headers, access)) { redirect(res, "/#"); return }
  if (req.method === "GET" && checkPassword(linkKey, access)) {
    redirect(res, "/#", { "set-cookie": `${ownerCookie}=${createSession(access)}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Lax` })
    return
  }
  if (req.method === "POST") {
    if (!req.headers["content-type"]?.startsWith("application/x-www-form-urlencoded")) {
      redirect(res, "/login?retry=1"); return
    }
    const parts = []
    let size = 0
    for await (const part of req) {
      size += part.length
      if (size > 4096) { redirect(res, "/login?retry=1"); return }
      parts.push(part)
    }
    const password = new URLSearchParams(Buffer.concat(parts).toString("utf8")).get("password")
    if (!checkPassword(password, access)) { redirect(res, "/login?retry=1"); return }
    redirect(res, "/", { "set-cookie": `${ownerCookie}=${createSession(access)}; Path=/; Max-Age=${sessionSeconds}; HttpOnly; Secure; SameSite=Lax` })
    return
  }
  if (req.method !== "GET" && req.method !== "HEAD") { res.writeHead(405, privateHeaders); res.end(); return }
  const nonce = randomBytes(18).toString("base64")
  res.writeHead(200, { ...privateHeaders, "content-type": "text/html; charset=utf-8", "referrer-policy": "same-origin",
    "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'` })
  res.end(req.method === "HEAD" ? undefined : `<!doctype html>
<html lang="ru"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="theme-color" content="#f8f4eb">
<title>Вход · Мой путь</title>
<style>
body{margin:0;display:grid;min-height:100dvh;place-items:center;background:#f8f4eb;color:#211832;font:16px system-ui,sans-serif}
main{width:min(380px,calc(100% - 64px));padding:24px;border:1px solid #e2d7ee;border-radius:20px;background:#fffaf2}
h1{margin:0 0 16px;font-size:30px}form,label{display:grid;gap:10px}input,button{font:inherit;border:1px solid #c9badb;border-radius:10px;padding:12px;min-width:0}
button{background:#513c71;color:#fff;border-color:#513c71;font-weight:700}p{margin:0;color:#922d56}
</style>
<main><h1>Мой путь</h1><form method="post" action="/login"><label>Пароль дневника<input type="password" name="password" autocomplete="current-password" required maxlength="200"></label>
${failed ? '<p role="alert">Пароль не подошёл.</p>' : ''}<button>Войти</button></form></main>
<script nonce="${nonce}">
const access = new URLSearchParams(location.hash.slice(1)).get("access");
if (access) {
  history.replaceState(null, "", location.pathname + location.search);
  document.querySelector("main").hidden = true;
  document.querySelector('input[name="password"]').value = access;
  document.querySelector("form").requestSubmit();
}
</script></html>`)
}
