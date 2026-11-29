import assert from "node:assert/strict"
import test from "node:test"
import { converse, normalizeChanges, readConversation } from "./conversation.mjs"
const base = { id: "message-1", text: "Завтрак и вес", today: "2026-11-28", time: "09:15", photos: [], entries: [], history: [], plans: [] }
const meal = { kind: "meal", title: "Овсянка", grams: 200, nutrition: { kcal: 250, protein: 10, fat: 5, carbs: 40 } }

test("один ответ сохраняет еду, вес и тренировку без выбора раздела", async () => {
  const result = await converse(base, { model: async () => ({ text: "Принял.", changes: [
    { operation: "create", entry: meal },
    { operation: "create", entry: { kind: "weight", kilograms: 86.1 } },
    { operation: "create", entry: { kind: "workout", title: "Жим", exercises: [{ name: "Жим лёжа", sets: 3, reps: "8" }] } },
  ] }) })
  assert.deepEqual(result.changes.map(item => item.entry.kind), ["meal", "weight", "workout"])
  assert.equal(result.changes[1].entry.context, "morning")
  assert.equal(result.changes[2].entry.exercises[0].kilograms, null)
  assert.equal(result.changes[0].entry.source.estimated, true)
})

test("повтор того же сообщения имеет стабильные ID, новая порция — другой ID", () => {
  const changes = [{ operation: "create", entry: meal }]
  assert.deepEqual(normalizeChanges(changes, base), normalizeChanges(changes, base))
  assert.notEqual(normalizeChanges(changes, base)[0].entry.id, normalizeChanges(changes, { ...base, id: "message-2" })[0].entry.id)
})

test("правка порции пересчитывает прежние КБЖУ и сохраняет неизвестные значения", () => {
  const original = normalizeChanges([{ operation: "create", entry: { ...meal, nutrition: { kcal: 250, protein: null, fat: 0 } } }], base)[0].entry
  const result = normalizeChanges([{ operation: "update", id: original.id, entry: { grams: 100 } }], { ...base, entries: [original] })[0].entry
  assert.equal(result.id, original.id)
  assert.deepEqual(result.nutrition, { kcal: 125, protein: null, fat: 0, carbs: null })
})

test("изменение неизвестного ID и некорректные данные отклоняют весь ответ", () => {
  for (const entry of [{ kind: "weight", kilograms: -1 }, { ...meal, date: "2026-02-30" }, { ...meal, nutrition: { kcal: "250" } }]) {
    assert.throws(() => normalizeChanges([{ operation: "create", entry: meal }, { operation: "create", entry }], base))
  }
  assert.throws(() => normalizeChanges([{ operation: "update", id: "missing", entry: { grams: 100 } }], base))
})

test("упаковка пересчитывается по основе, пустые КБЖУ не превращаются в нули", () => {
  const result = normalizeChanges([{ operation: "create", entry: { ...meal, estimated: false,
    basis: { kind: "per100g", nutrition: { kcal: 170, protein: 15, fat: 11, carbs: null } }, quantity: 75 } }], base)[0].entry
  assert.equal(result.grams, 75)
  assert.deepEqual(result.nutrition, { kcal: 127.5, protein: 11.25, fat: 8.25, carbs: null })
  assert.equal(result.source.estimated, false)
})

test("свободная беседа и уточнения возвращают ответ без изменений дневника", async () => {
  const result = await converse({ ...base, text: "Что можно на ужин?" }, { model: async () => ({ text: "Можешь приготовить рыбу.", changes: [] }) })
  assert.deepEqual(result.changes, [])
  await assert.rejects(converse(base, { model: async () => null }), /не подключён к AI/)
})

test("несколько фото передаются в одном запросе, история и факты доступны модели", async () => {
  const photos = ["/9j/AAAA", "/9j/BBBB"]
  const input = readConversation({ ...base, photos, entries: [{ ...meal, id: "old-meal", date: "2026-11-27", photo: "private" }],
    history: [{ role: "assistant", content: "Сколько съел?" }, { role: "user", content: "Половину" }] })
  assert.ok(input)
  const result = await converse(input, { model: async (messages, _format, _tokens, images) => {
    assert.deepEqual(images, photos)
    assert.equal(messages.at(-2).content, "Половину")
    assert.doesNotMatch(messages[1].content, /private/)
    assert.match(messages[1].content, /old-meal/)
    return { text: "Оценил порцию.", changes: [{ operation: "create", entry: meal, photoIndexes: [0, 1] }] }
  } })
  assert.deepEqual(result.changes[0].photoIndexes, [0, 1])
  assert.equal(readConversation({ ...base, photos: Array(9).fill(photos[0]) }), null)
})

test("введённые человеком точные КБЖУ имеют ручной источник", () => {
  const entry = normalizeChanges([{ operation: "create", entry: { ...meal, estimated: false, estimatedPortion: false } }], base)[0].entry
  assert.equal(entry.source.kind, "manual")
  assert.equal(entry.source.estimated, false)
  assert.equal(entry.source.estimatedPortion, false)
})

test("правка импортированной записи без времени сохраняет прежние данные", () => {
  const old = { ...meal, id: "imported", date: "2026-11-27", time: "", category: "Обед", notes: "Из таблицы", source: { kind: "manual", estimated: false } }
  const entry = normalizeChanges([{ operation: "update", id: old.id, entry: { grams: 100 } }], { ...base, entries: [old] })[0].entry
  assert.equal(entry.time, base.time)
  assert.equal(entry.notes, old.notes)
  assert.equal(entry.date, old.date)
  assert.equal(entry.nutrition.kcal, 125)
})
