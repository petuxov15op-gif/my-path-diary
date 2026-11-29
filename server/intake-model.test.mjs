import assert from "node:assert/strict"
import test from "node:test"

process.env.MOY_PUT_OLLAMA_MODEL = ""
process.env.MOY_PUT_AI_BASE_URL = "https://fixture.invalid/v1"
process.env.MOY_PUT_AI_KEY = "fixture"
process.env.MOY_PUT_AI_MODEL = "fixture"

const { suggestEntry } = await import("./intake-model.mjs")
const { answerJournalQuestion } = await import("./chat.mjs")

test("провайдер может обернуть JSON для фото в Markdown", async t => {
  const expected = { intent: "meal", title: "Омлет", items: [], message: "" }
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url.pathname, "/v1/chat/completions")
    const body = JSON.parse(init.body)
    assert.equal(body.messages.at(-1).content[1].image_url.url, "data:image/jpeg;base64,test-photo")
    return Response.json({ choices: [{ message: { content: "Результат:\n\x60\x60\x60json\n" + JSON.stringify(expected) + "\n\x60\x60\x60" } }] })
  })
  assert.deepEqual(await suggestEntry("food", "", "test-photo"), expected)
})

test("свободный ответ принимается как текст и не превращается в действие", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({
    choices: [{ message: { content: "Клетчатка — это пищевые волокна." } }],
  }))
  assert.deepEqual(await answerJournalQuestion({ text: "Что такое клетчатка?" }),
    { action: "unknown", query: "", text: "Клетчатка — это пищевые волокна." })
})

test("чат передаёт предыдущие реплики и принимает свободный ответ после отказа в JSON mode", async t => {
  const calls = []
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body)
    calls.push(body)
    if (body.response_format) return new Response(null, { status: 400 })
    return Response.json({ choices: [{ message: { content: JSON.stringify({ action: "unknown", query: "", text: "Короткий ответ на вопрос." }) } }] })
  })
  const history = [{ role: "user", content: "Что такое клетчатка?" }, { role: "assistant", content: "Это пищевые волокна." }]
  const result = await answerJournalQuestion({ text: "А где она есть?", history })
  assert.equal(result.text, "Короткий ответ на вопрос.")
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[1].messages.slice(1, -1), history)
})

test("по фото упаковки чат спрашивает количество и считает после ответа", async t => {
  const request = "Смотри, это котлеты, я съем одну, посчитай примерно"
  const portion = { pieces: 1, grams: 240, packPieces: 1, packGrams: 240, basis: "per100g",
    nutrition: { kcal: 170, protein: 15, fat: 11, carbs: null } }
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const { messages } = JSON.parse(init.body)
    const last = messages.at(-1).content
    if (Array.isArray(last)) {
      assert.equal(last[0].text, request)
      assert.equal(last[1].image_url.url, "data:image/jpeg;base64,test-photo")
    } else {
      assert.equal(last, "4 штуки")
      assert.match(messages.at(-2).content, /Сколько штук.*\nИзвестно · вес упаковки 240 г, порция 1 шт\.\nС упаковки на 100 г · 170 ккал/s)
    }
    const content = JSON.stringify({ action: "package_portion", query: "", text: "Одна котлета весит 60 г.", portion })
    return Response.json({ choices: [{ message: { content } }] })
  })

  const question = await answerJournalQuestion({ text: request, photo: "test-photo" }, { ocr: async () => [
    "Масса нетто 240 г", "Пищевая ценность на 100 г", "170 ккал, Белки 15 г, Жиры 11 г",
  ] })
  assert.match(question.text, /^Сколько штук в упаковке\?/)
  assert.doesNotMatch(question.text, /60 г|102 ккал/)
  const answer = await answerJournalQuestion({ text: "4 штуки", history: [
    { role: "user", content: request },
    { role: "assistant", content: question.text },
  ] })
  assert.equal(answer.action, "unknown")
  assert.match(answer.text, /^1 шт\. · ≈ 60 г — ≈ 102 ккал, белки 9 г, жиры 6,6 г\./)
  assert.match(answer.text, /Нет данных по КБЖУ · углеводы/)
})

test("чат считает указанную массу порции без количества штук в пачке", async t => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ choices: [{ message: {
    content: JSON.stringify({ action: "package_portion", query: "", text: "", portion: {
      pieces: 1, grams: 75, packGrams: 240, basis: "per100g", nutrition: { kcal: 170, protein: 15, fat: 11, carbs: 0 },
    } }),
  } }] }))
  const answer = await answerJournalQuestion({ text: "Посчитай одну котлету из пачки. Я взвесил её, 75 г.", photo: "test-photo" },
    { ocr: async () => ["Пищевая ценность на 100 г", "170 ккал, Белки 15 г, Жиры 11 г, Углеводы 0 г"] })
  assert.match(answer.text, /^1 шт\. · 75 г — 127,5 ккал, белки 11,25 г, жиры 8,25 г, углеводы 0 г\.$/)
})

test("единый запрос модели передаёт все прикреплённые фото", async t => {
  const { requestStructured } = await import("./intake-model.mjs")
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const body = JSON.parse(init.body)
    const content = body.messages.at(-1).content
    assert.equal(content[0].text, "Два блюда")
    assert.deepEqual(content.slice(1).map(part => part.image_url.url), ["data:image/jpeg;base64,photo-one", "data:image/jpeg;base64,photo-two"])
    return Response.json({ choices: [{ message: { content: '{"text":"Принял","changes":[]}' } }] })
  })
  await requestStructured([{ role: "user", content: "Два блюда" }], {}, 100, ["photo-one", "photo-two"])
})
