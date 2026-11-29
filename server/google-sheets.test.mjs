import assert from "node:assert/strict"
import { generateKeyPairSync } from "node:crypto"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { test } from "node:test"
import { googleProvider } from "./google-sheets.mjs"
import { rowKey } from "./sheets-layout.mjs"

test("вместе с ограниченными диапазонами читает метки строк отдельным запросом", async t => {
  const dir = await mkdtemp(join(tmpdir(), "moy-put-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 })
  const keyPath = join(dir, "test-account.json")
  await writeFile(keyPath, JSON.stringify({
    type: "service_account", client_email: "example@example.test",
    private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
  }), { mode: 0o600 })
  const ids = ["ExampleFoodSheetForTesting01", "ExampleTrainingSheetForTesting02"]
  let tokens = 0
  let searches = 0
  const writes = []
  const mark = { metadataKey: rowKey, metadataValue: "{\"id\":\"sample\"}" }
  t.mock.method(globalThis, "fetch", async (endpoint, options) => {
    const url = new URL(endpoint)
    if (url.host === "oauth2.googleapis.com") {
      tokens++
      return Response.json({ access_token: "test-token", expires_in: 3600 })
    }
    assert.equal(url.host, "sheets.googleapis.com")
    assert.equal(options.headers.authorization, "Bearer test-token")
    if (url.pathname.endsWith("/developerMetadata:search")) {
      searches++
      assert.deepEqual(JSON.parse(options.body), { dataFilters: [{ developerMetadataLookup: { metadataKey: rowKey } }] })
      return Response.json({ matchedDeveloperMetadata: [{ developerMetadata: mark }] })
    }
    if (url.pathname.endsWith(":batchUpdate")) {
      writes.push(url.pathname)
      return Response.json({})
    }
    assert(url.searchParams.getAll("ranges").length > 0)
    return Response.json({ spreadsheetId: url.pathname.split("/").at(-1), sheets: [] })
  })

  const provider = await googleProvider(ids, keyPath)
  const books = await provider.read()
  assert.deepEqual(books.map(book => book.spreadsheetId), ids)
  assert(books.every(book => book.developerMetadata[0].metadataValue === mark.metadataValue))
  assert.equal(tokens, 1)
  assert.equal(searches, 2)
  await provider.write(0, [])
  assert.deepEqual(writes, ["/v4/spreadsheets/" + ids[0] + ":batchUpdate"])
})

