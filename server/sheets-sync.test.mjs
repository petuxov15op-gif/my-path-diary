import assert from "node:assert/strict"
import { test } from "node:test"
import { layout } from "./sheets-layout.mjs"
import { planSync, syncBooks } from "./sheets-sync.mjs"

const entered = value => ({ userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value } })
const date = "2026-11-24"
const journal = {
  plans: [],
  entries: [{ id: "test-meal", kind: "meal", date, category: "Обед", title: "Пример", grams: 100,
    nutrition: { kcal: 180, protein: 10, fat: 0, carbs: null }, notes: "" }],
}
const formula = { userEnteredValue: { formulaValue: "=G4" } }
function booksFixture() {
  const books = [{ sheets: [], developerMetadata: [] }, { sheets: [], developerMetadata: [] }]
  let sheetId = 1
  for (const [kind, spec] of Object.entries(layout)) {
    const rows = Array.from({ length: 22 }, () => ({ values: [] }))
    rows[spec.first ? spec.first - 1 : 0].values[spec.check] = entered(spec.header)
    if (kind === "meal") for (let i = 3; i < 22; i++) rows[i].values[7] = structuredClone(formula)
    if (kind === "weight") for (let i = 4; i < 22; i++) rows[i].values[5] = structuredClone(formula)
    if (kind === "nutrition") {
      for (const [index, name, value] of [
        [1, "Спокойный день", 2300], [2, "Тренировка", 2500], [3, "Тяжёлый монтаж", 2600],
        [15, "Белки, г/сутки (140–150)", 145], [16, "Жиры, г/сутки", 70],
      ]) rows[index].values = [entered(name), entered(value)]
    }
    if (kind === "target") {
      rows[6].values = [entered("Исходный вес"), entered(90)]
      rows[7].values = [entered("Целевой вес"), entered(75)]
    }
    books[spec.book].sheets.push({ properties: { title: spec.title, sheetId: sheetId++ }, data: [{ rowData: rows }] })
  }
  return books
}

function apply(books, book, requests) {
  for (const request of requests) {
    if (request.createDeveloperMetadata) {
      books[book].developerMetadata.push(request.createDeveloperMetadata.developerMetadata)
    } else {
      const { start, rows, fields } = request.updateCells
      const sheet = books[book].sheets.find(s => s.properties.sheetId === start.sheetId)
      const row = sheet.data[0].rowData[start.rowIndex] ??= { values: [] }
      const previous = row.values[start.columnIndex] ?? {}
      const value = rows[0].values[0][fields]
      if (fields === "userEnteredValue" && value === undefined) delete previous.userEnteredValue
      else row.values[start.columnIndex] = { ...previous, [fields]: value }
    }
  }
}

const item = plan => plan.entities.find(entry => entry.id === "test-meal")
const food = books => books[0].sheets.find(sheet => sheet.properties.title === layout.meal.title).data[0].rowData

test("потерянный ответ Google не пишет запись второй раз и сохраняет формулу", async () => {
  const books = booksFixture()
  let requestsSent = 0
  const provider = {
    read: async () => structuredClone(books),
    async write(book, requests) {
      requestsSent++
      apply(books, book, requests)
      if (requestsSent === 1) throw Error("Ответ прерван")
    },
  }
  await assert.rejects(syncBooks(provider, journal, {}, { write: true }), /Ответ прерван/)
  const retry = await syncBooks(provider, journal, {}, { write: true })
  assert.equal(requestsSent, 1)
  assert.equal(retry.sent, 0)
  assert.equal(item(retry).value.kcal, 180)
  assert.equal(item(retry).value.fat, 0)
  assert.equal(item(retry).value.carbs, null)
  assert.deepEqual(food(books)[3].values[7], formula)
})

test("объединяет разные поля и останавливает конфликт по одному и тому же полю", () => {
  const books = booksFixture()
  const initial = planSync(books, journal, {}, { write: true })
  apply(books, 0, initial.requests[0])
  const local = structuredClone(journal)
  local.entries[0].notes = "Добавил заметку"
  food(books)[3].values[6] = entered(225)
  const combined = planSync(books, local, { baseline: initial.baseline }, { write: true })
  assert.equal(combined.conflicts.length, 0)
  assert.equal(item(combined).value.kcal, 225)
  assert.equal(item(combined).value.notes, "Добавил заметку")

  local.entries[0].nutrition.kcal = 210
  const plan = planSync(books, local, { baseline: initial.baseline }, { write: true })
  const conflict = plan.conflicts[0]
  assert.equal(conflict.fields[0].label, "Калории")
  assert.equal(plan.requests[0].length, 0)
  const resolved = planSync(books, local, { baseline: initial.baseline }, {
    choices: { [conflict.key]: { token: conflict.token, side: "sheet" } },
  })
  assert.equal(item(resolved).value.kcal, 225)
})

test("исчезнувшая строка в Google не удаляет локальную запись", () => {
  const books = booksFixture()
  const initial = planSync(books, journal, {}, { write: true })
  apply(books, 0, initial.requests[0])
  food(books)[3].values = []
  const plan = planSync(books, journal, { baseline: initial.baseline }, { write: true })
  assert.equal(plan.conflicts[0].sheet, "Строка отсутствует")
  assert.equal(item(plan).value.kcal, 180)
  assert.equal(plan.requests[0].length, 0)
})

test("упражнение сохраняет связь с тренировкой при старой метке той же строки", () => {
  const books = booksFixture()
  const exercise = { id: "exercise-one", name: "Тяга", sets: 2, reps: "8", kilograms: null, minutes: null }
  const workout = { id: "workout-one", kind: "workout", date, title: "Тренировка", type: "solo",
    status: "open", minutes: null, exercises: [exercise] }
  const added = planSync(books, { entries: [workout], plans: [] }, {}, { write: true })
  apply(books, 1, added.requests[1])
  const metadata = books[1].developerMetadata
  const originalWorkout = metadata.find(mark => JSON.parse(mark.metadataValue).id === workout.id)
  const exerciseMark = metadata.find(mark => JSON.parse(mark.metadataValue).id === exercise.id)
  const provisional = "gs-workout-4-legacy"
  metadata.push({ ...originalWorkout, metadataValue: JSON.stringify({ id: provisional }) })
  exerciseMark.metadataValue = JSON.stringify({ id: exercise.id, parent: provisional })
  const imported = planSync(books, { entries: [], plans: [] })
  assert.equal(imported.issues.length, 0)
  assert.equal(imported.entities.find(item => item.id === exercise.id).value.workoutId, workout.id)
})
