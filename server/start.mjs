import { createServer } from "node:http"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import { extname, resolve, sep } from "node:path"
import { googleProvider, snapshotProvider } from "./google-sheets.mjs"
import { syncBooks } from "./sheets-sync.mjs"
import { calculateNutrition, lookupNutrition, parseNutritionQuery } from "./nutrition.mjs"
import { analyzeIntake, isJpeg, readIntakeRequest } from "./intake.mjs"
import { logModelError } from "./intake-model.mjs"
import { answerJournalQuestion } from "./chat.mjs"
import { authenticated, createAccess, trustedOrigin } from "./access.mjs"
import { login, redirect } from "./login.mjs"
import { converse, readConversation } from "./conversation.mjs"

const port = Number(process.env.PORT ?? process.env.MOY_PUT_PORT ?? 4179)
const access = createAccess(port)
const bind = process.env.MOY_PUT_BIND_ALL === "1" ? "0.0.0.0" : "127.0.0.1"
const root = fileURLToPath(new URL("../dist/", import.meta.url))
const ids = [process.env.MOY_PUT_FOOD_SHEET_ID, process.env.MOY_PUT_TRAINING_SHEET_ID]
const key = process.env.GOOGLE_APPLICATION_CREDENTIALS
const snapshot = process.env.MOY_PUT_SHEETS_SNAPSHOT
const provider = key && ids.every(Boolean) ? await googleProvider(ids, key) : snapshot ? await snapshotProvider(snapshot) : null
const media = new Map([
  [".html","text/html; charset=utf-8"], [".css","text/css; charset=utf-8"], [".js","text/javascript; charset=utf-8"],
  [".png","image/png"], [".jpg","image/jpeg"], [".webmanifest","application/manifest+json"],
])
let exchange = Promise.resolve()

function json(response, status, payload) {
  response.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" })
  response.end(JSON.stringify(payload))
}

async function bodyOf(request, limit = 4 * 1024 * 1024) {
  if (!request.headers["content-type"]?.startsWith("application/json")) throw Error("Ожидался запрос JSON.")
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > limit) throw Error("Слишком большой запрос.")
    chunks.push(chunk)
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"))
}

async function handle(req, res) {
  if ((req.method === "GET" || req.method === "HEAD") && req.url === "/healthz") {
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" })
    res.end(req.method === "HEAD" ? undefined : "ok")
    return
  }
  const origin = trustedOrigin(req.headers, access)
  if (!origin) { json(res, 403, { error: "Доступ к дневнику ограничен." }); return }
  const { pathname, searchParams } = new URL(req.url, origin)
  if ((pathname.startsWith("/api/") || (pathname === "/login" && req.method !== "GET" && req.method !== "HEAD")) && (req.headers["sec-fetch-site"] === "cross-site" ||
    (req.headers.origin && req.headers.origin !== origin))) {
    json(res, 403, { error: "Запрос с другого сайта." }); return
  }
  if (access.origin && pathname === "/login") { await login(req, res, access, searchParams.has("retry"), searchParams.get("access")); return }
  if (!authenticated(req.headers, access)) {
    if ((req.method === "GET" || req.method === "HEAD") && (pathname === "/" || pathname === "/index.html")) redirect(res, "/login")
    else json(res, 401, { error: "Войди в дневник." })
    return
  }
  if (req.method === "POST" && pathname === "/api/conversation") {
    const input = readConversation(await bodyOf(req, 18 * 1024 * 1024).catch(() => null))
    if (!input) { json(res, 400, { error: "Не удалось прочитать сообщение. Можно отправить текст до 12 000 знаков и до 8 фото." }); return }
    try { json(res, 200, await converse(input)) }
    catch (error) {
      logModelError("conversation", error)
      json(res, 503, { error: error.message.startsWith("Чат не подключён") || error.message.startsWith("Помощник вернул")
        ? error.message : "Помощник сейчас не ответил. Сообщение и фото остались в чате — нажми «Повторить»." })
    }
    return
  }
  if (req.method === "POST" && pathname === "/api/chat/intent") {
    const data = await bodyOf(req, 2200000).catch(() => null)
    const text = typeof data?.text === "string" ? data.text.trim() : ""
    const photo = data?.photo
    if ((!text && !photo) || text.length > 1200 || (photo !== undefined && !isJpeg(photo))) {
      json(res, 400, { error: "Добавь вопрос до 1200 знаков или фотографию." }); return
    }
    const history = Array.isArray(data.history) ? data.history.slice(-8)
      .filter(item => ["user", "assistant"].includes(item?.role) && typeof item.content === "string" && item.content.trim())
      .map(({ role, content }) => ({ role, content: content.slice(0, 1200) })) : []
    const journal = typeof data.journal === "string" ? data.journal.slice(0, 4800) : ""
    const result = await answerJournalQuestion({ text: text || "Что на фото?", history, journal, estimate: data.estimate === true, photo })
      .catch(error => { logModelError("chat", error); return null })
    if (!result) { json(res, 503, { error: "Помощник сейчас не отвечает. Попробуй отправить сообщение ещё раз." }); return }
    json(res, 200, result)
    return
  }
  if (req.method === "POST" && pathname === "/api/intake") {
    const input = readIntakeRequest(await bodyOf(req, 2200000).catch(() => null))
    if (!input) { json(res, 400, { error: "Добавь описание до 1200 знаков или фотографию." }); return }
    json(res, 200, await analyzeIntake(input))
    return
  }
  if (req.method === "GET" && pathname === "/api/nutrition/lookup") {
    const query = parseNutritionQuery(searchParams.get("kind"), searchParams.get("query"))
    if (!query) { json(res, 400, { error: "Проверь название или введи штрихкод целиком." }); return }
    try {
      json(res, 200, { items: await lookupNutrition(query) })
    } catch {
      json(res, 503, { error: "Open Food Facts сейчас недоступна. Можно повторить поиск или свериться с этикеткой." })
    }
    return
  }
  if (req.method === "POST" && pathname === "/api/nutrition/calculate") {
    const data = await bodyOf(req, 4096).catch(() => null)
    const portion = data && calculateNutrition(data.basis, data.quantity)
    if (!portion) { json(res, 400, { error: "Проверь количество и основу расчёта." }); return }
    json(res, 200, portion)
    return
  }
  if (req.method === "GET" && pathname === "/api/sheets/status") {
    json(res, 200, provider ? { mode: provider.mode, scope: provider.scope, capturedAt: provider.capturedAt } : { mode: "disabled" })
    return
  }
  if (req.method === "POST" && pathname === "/api/sheets/sync") {
    if (!provider) { json(res, 503, { error: "На сервере пока не подключены Google Таблицы." }); return }
    const { journal, state, write, choices } = await bodyOf(req)
    if (!journal || !Array.isArray(journal.entries) || !Array.isArray(journal.plans)) {
      json(res, 400, { error: "Проверь данные для обмена." }); return
    }
    if (state?.scope && state.scope !== provider.scope) {
      json(res, 409, { error: "Подключена другая пара таблиц. Используй отдельный профиль браузера для тестовых копий." })
      return
    }
    const operation = exchange.then(() => syncBooks(provider, journal, state, { write: provider.mode === "live" && write === true, choices }))
    exchange = operation.catch(() => {})
    const result = await operation
    json(res, 200, { ...result, scope: provider.scope, mode: provider.mode })
    return
  }
  if (req.method !== "GET" && req.method !== "HEAD") { json(res, 405, { error: "Метод недоступен." }); return }
  const file = resolve(root, "." + (pathname === "/" ? "/index.html" : decodeURIComponent(pathname)))
  if (!file.startsWith(root.endsWith(sep) ? root : root + sep) || !media.has(extname(file))) {
    json(res, 404, { error: "Файл не найден." }); return
  }
  try {
    const bytes = await readFile(file)
    res.writeHead(200, { "content-type": media.get(extname(file)), "cache-control": "no-cache", "x-content-type-options": "nosniff",
      "content-security-policy": "frame-ancestors 'none'", "referrer-policy": "no-referrer" })
    res.end(req.method === "HEAD" ? undefined : bytes)
  } catch {
    json(res, 404, { error: "Файл не найден." })
  }
}
createServer((req, res) => {
  handle(req, res).catch(error => {
    if (!res.headersSent) json(res, 502, { error: /^(fetch failed|This operation was aborted|Unexpected token)/.test(error.message)
      ? "Не удалось завершить обмен. Локальные записи сохранены." : error.message })
    else res.end()
  })
}).listen(port, bind, () => console.log(`Мой путь — ${access.origin?.href ?? `http://127.0.0.1:${port}/`} (Google Таблицы: ${provider?.mode ?? "не подключены"})`))
