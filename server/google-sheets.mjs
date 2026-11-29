import { createHash, sign } from "node:crypto"
import { readFile } from "node:fs/promises"
import { rangesFor, rowKey } from "./sheets-layout.mjs"

const tokenUrl = "https://oauth2.googleapis.com/token"
const sheetOrigin = "https://sheets.googleapis.com/v4/spreadsheets/"
const scope = "https://www.googleapis.com/auth/spreadsheets"
const fields = "spreadsheetId,sheets(properties(sheetId,title),data(startRow,startColumn,rowData(values(userEnteredValue,effectiveValue,note))))"
const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url")
const identify = ids => createHash("sha256").update(ids.join("|")).digest("hex").slice(0, 24)

function googleError(status) {
  if (status === 401 || status === 403) return "Google отклонил доступ. Проверь права серверного аккаунта у обеих таблиц."
  if (status === 429 || status >= 500) return "Google временно не отвечает. Локальные записи сохранены."
  if (status === 404) return "Google не нашёл одну из заданных таблиц."
  return `Google отклонил операцию (HTTP ${status}).`
}

export async function googleProvider(ids, keyPath) {
  if (!ids.every(id => /^[A-Za-z0-9_-]{20,120}$/.test(id)) || ids[0] === ids[1]) {
    throw Error("Укажи идентификаторы двух разных таблиц в переменных сервера.")
  }
  const credentials = JSON.parse(await readFile(keyPath, "utf8"))
  if (credentials.type !== "service_account" || !credentials.client_email || !credentials.private_key) {
    throw Error("Файл Google не содержит реквизиты сервисного аккаунта.")
  }
  let cache
  let refreshing
  async function refreshToken(now) {
    const claims = encode({ iss: credentials.client_email, scope, aud: tokenUrl, iat: now, exp: now + 3600 })
    const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${claims}`
    const assertion = `${unsigned}.${sign("RSA-SHA256", Buffer.from(unsigned), credentials.private_key).toString("base64url")}`
    const response = await fetch(tokenUrl, {
      method: "POST", body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }),
      signal: AbortSignal.timeout(15000),
    })
    if (!response.ok) throw Error(googleError(response.status))
    const result = await response.json()
    if (!result.access_token || !result.expires_in) throw Error("Google не выдал серверный токен.")
    cache = { token: result.access_token, expires: now + result.expires_in }
    return cache.token
  }
  async function accessToken() {
    const now = Math.floor(Date.now() / 1000)
    if (cache && cache.expires > now + 120) return cache.token
    refreshing ??= refreshToken(now).finally(() => { refreshing = undefined })
    return refreshing
  }
  async function google(path, options) {
    const response = await fetch(new URL(`./${path}`, sheetOrigin), {
      ...options, headers: { ...options?.headers, authorization: `Bearer ${await accessToken()}` },
      signal: AbortSignal.timeout(25000),
    })
    if (!response.ok) throw Error(googleError(response.status))
    return response.json()
  }
  return {
    mode: "live", scope: identify(ids),
    read: () => Promise.all(ids.map(async (id, i) => {
      const query = new URLSearchParams({ includeGridData: "true", fields })
      for (const range of rangesFor(i)) query.append("ranges", range)
      // The A1 requests read only the populated columns. Row-wide identities are looked up separately.
      const [spreadsheet, metadata] = await Promise.all([
        google(`${id}?${query}`),
        google(`${id}/developerMetadata:search`, {
          method: "POST", headers: { "content-type": "application/json" },
          body: JSON.stringify({ dataFilters: [{ developerMetadataLookup: { metadataKey: rowKey } }] }),
        }),
      ])
      return {
        ...spreadsheet,
        developerMetadata: (metadata.matchedDeveloperMetadata ?? []).map(match => match.developerMetadata),
      }
    })),
    async write(index, requests) {
      await google(`${ids[index]}:batchUpdate`, {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ requests }),
      })
    },
  }
}

export async function snapshotProvider(path) {
  const { books, capturedAt } = JSON.parse(await readFile(path, "utf8"))
  if (books?.length !== 2 || !books.every(book => book.spreadsheetId && book.sheets)) {
    throw Error("Снимок должен содержать обе таблицы.")
  }
  return {
    mode: "snapshot", scope: identify(books.map(book => book.spreadsheetId)), capturedAt,
    read: async () => books,
  }
}
