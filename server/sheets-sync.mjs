import { createHash } from "node:crypto"
import { readLayout, rowRequests, slotFor } from "./sheets-layout.mjs"

const keyOf = item => `${item.kind}:${item.id}`
const stable = value => value == null || typeof value !== "object" ? JSON.stringify(value) :
  JSON.stringify(Object.keys(value).sort().map(key => [key, value[key]]))
const equal = (first, second) => stable(first) === stable(second)
const tokenOf = (...values) => createHash("sha256").update(values.map(stable).join("|")).digest("hex").slice(0, 20)
const text = value => typeof value === "string" ? value.trim() : ""
const nullable = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null

export function fromJournal(journal) {
  const rows = []
  for (const record of journal.entries ?? []) {
    const { id, kind, date } = record
    if (!/^[\w:-]{1,140}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(date)) throw Error("В дневнике есть некорректная запись.")
    const notes = text(record.notes)
    if (kind === "meal" && text(record.title)) {
      const { kcal, protein, fat, carbs } = record.nutrition
      rows.push({ kind, id, value: {
        date, title: text(record.title), category: record.category, portionText: text(record.portionText), grams: nullable(record.grams),
        kcal: nullable(kcal), protein: nullable(protein), fat: nullable(fat), carbs: nullable(carbs),
        source: record.source?.kind === "estimate" ? "manual" : record.source?.kind ?? "manual", estimated: Boolean(record.source?.estimated),
        url: text(record.source?.url), notes,
      } })
    }
    if (kind === "workout") {
      rows.push({ kind, id, value: {
        date, title: text(record.title), type: record.type ?? "solo", status: record.status ?? "completed",
        minutes: nullable(record.minutes), beforeKg: nullable(record.beforeKg), afterKg: nullable(record.afterKg),
        cardioMinutes: nullable(record.cardioMinutes), notes,
      } })
      for (const exercise of record.exercises ?? []) {
        rows.push({ kind: "exercise", id: exercise.id, value: {
          workoutId: id, date, name: text(exercise.name), sets: nullable(exercise.sets), kilograms: nullable(exercise.kilograms),
          minutes: nullable(exercise.minutes), reps: text(exercise.reps), category: text(exercise.category),
          equipment: text(exercise.equipment), notes: text(exercise.notes),
        } })
      }
    }
    if (kind === "weight") {
      rows.push({ kind, id, value: { date, kilograms: record.kilograms, context: record.context, time: text(record.time), notes } })
    }
  }
  for (const plan of journal.plans ?? []) rows.push({ kind: "day", id: plan.date, value: plan })
  if (journal.preferences) {
    const p = journal.preferences
    for (const [id, number] of Object.entries({ ...p.kcal, fat: p.fat, initialWeight: p.initialWeight, targetWeight: p.targetWeight })) {
      rows.push({ kind: "pref", id, value: { value: number } })
    }
    rows.push({ kind: "pref", id: "protein", value: { min: p.proteinMin, max: p.proteinMax } })
  }
  return rows
}

function describe(row) {
  if (!row) return "Строка отсутствует"
  const v = row.value
  if (row.kind === "meal") return `${v.date} · ${v.title} · ${v.grams === null ? "вес не указан" : v.grams + " г"} · ${v.kcal === null ? "ккал не указаны" : v.kcal + " ккал"}`
  if (row.kind === "weight") return `${v.date} · ${v.kilograms} кг · ${{ morning: "Утро", before: "До тренировки", after: "После тренировки" }[v.context]}`
  if (row.kind === "workout" || row.kind === "exercise") return `${v.date} · ${v.title ?? v.name}`
  if (row.kind === "day") return `${v.date} · ${{ ordinary: "Обычный день", training: "Тренировочный день", heavy: "Тяжёлый монтаж" }[v.type]}${v.customKcal == null ? "" : " · " + v.customKcal + " ккал"}`
  return row.id === "protein" ? `${v.min}–${v.max} г` : v.value == null ? "—" : String(v.value)
}
const fieldNames = {
  date: "Дата", title: "Название", name: "Название", grams: "Порция, г", kcal: "Калории", protein: "Белки", fat: "Жиры",
  carbs: "Углеводы", notes: "Заметка", source: "Источник", estimated: "Приблизительно", url: "Ссылка", time: "Время",
  category: "Категория", type: "Тип", customKcal: "Свой лимит", minutes: "Длительность", kilograms: "Вес",
  status: "Статус", context: "Контекст", reps: "Повторения", min: "Минимум", max: "Максимум", value: "Значение",
  portionText: "Порция или состав", cardioMinutes: "Кардио", sets: "Подходы", beforeKg: "Вес до", afterKg: "Вес после",
  equipment: "Техника и оборудование", workoutId: "Связь с тренировкой",
}
const shown = value => value === null || value === "" || value === undefined ? "—" : typeof value === "boolean" ? value ? "Да" : "Нет" : String(value)

function mergeValues(base, local, remote) {
  const result = {}
  const conflicts = []
  for (const key of Object.keys({ ...base, ...local, ...remote })) {
    if (equal(local[key], remote[key])) result[key] = local[key]
    else if (base && equal(local[key], base[key])) result[key] = remote[key]
    else if (base && equal(remote[key], base[key])) result[key] = local[key]
    else conflicts.push({ label: fieldNames[key] ?? key, app: shown(local[key]), sheet: shown(remote[key]) })
  }
  return { result, conflicts }
}

function conflictOf(key, local, remote, reason, fields = []) {
  return { key, token: tokenOf(local?.value, remote?.value, reason), reason, app: describe(local), sheet: describe(remote), fields }
}

export function planSync(books, journal, state = {}, { write = false, choices = {} } = {}) {
  const { rows, tables, issues } = readLayout(books)
  const baseline = state.baseline ?? {}
  const previousValues = new Map()
  for (const [key, record] of Object.entries(baseline)) {
    if (!record.detached) previousValues.set(`${key.split(":")[0]}:${stable(record.value)}`, key)
  }
  const local = new Map(fromJournal(journal).map(row => [keyOf(row), row]))
  const remote = new Map()
  const blockers = new Set()
  for (const row of rows) {
    const key = keyOf(row)
    if (remote.has(key)) {
      blockers.add(key)
      issues.push({ tab: row.tab.spec.title, row: row.index + 1, message: "повторяется идентификатор записи или дата" })
    } else remote.set(key, row)
  }
  const next = new Map(local)
  const remembered = { ...baseline }
  const conflicts = []
  const expected = new Map()
  const requests = [[], []]
  const slots = new Map()
  let imported = 0
  let sent = 0
  let pending = 0
  const keys = [...new Set([...remote.keys(), ...local.keys()])]

  for (const key of keys) {
    if (blockers.has(key)) continue
    const app = local.get(key)
    const sheet = remote.get(key)
    const old = baseline[key]
    let chosen = app ?? sheet
    let conflict
    if ((!app || !sheet) && old?.detached) continue
    if (app && !sheet && old && !old.detached) {
      conflict = conflictOf(key, app, null, "Ранее сохранённая строка пропала или стала нечитаемой.")
    } else if (!app && sheet && old && !["pref", "day"].includes(sheet.kind)) {
      conflict = conflictOf(key, null, sheet, "Запись убрали из приложения. В таблице она сохранилась.")
    } else if (app && sheet) {
      const merged = mergeValues(old?.value, app.value, sheet.value)
      const other = previousValues.get(`${sheet.kind}:${stable(sheet.value)}`)
      const swapped = other && other !== key && old && !equal(sheet.value, old.value) && equal(remote.get(other)?.value, old.value)
      if (swapped) conflict = conflictOf(key, app, sheet, "Похоже, значения двух строк поменялись местами. Проверь обе версии.")
      else if (merged.conflicts.length) conflict = conflictOf(key, app, sheet, "Разные значения в приложении и таблице.", merged.conflicts)
      else chosen = { ...app, value: merged.result }
    }

    if (conflict) {
      const resolution = choices[key]
      if (resolution?.token !== conflict.token) {
        conflicts.push(conflict)
        continue
      }
      if (resolution.side === "sheet" && sheet) chosen = sheet
      else if (resolution.side === "app" && app) chosen = app
      else if (resolution.side === "detach" && (!sheet || !app)) {
        remembered[key] = { value: chosen.value, detached: true }
        continue
      } else {
        conflicts.push(conflict)
        continue
      }
    }
    if (!chosen) continue
    const saveValue = !sheet || !equal(chosen.value, sheet.value)
    if (saveValue && !write) {
      if (sheet && app && !equal(chosen.value, app.value)) {
        next.set(key, chosen)
        imported++
      }
      pending++
      continue
    }

    if (write && (saveValue || (sheet && !sheet.tagged && !["pref", "day"].includes(chosen.kind)))) {
      const tab = sheet?.tab ?? tables[chosen.kind]
      if (!tab) {
        pending++
        issues.push({ tab: "Настройки", message: "нужна действующая строка параметра" })
        continue
      }
      try {
        const used = slots.get(tab) ?? new Set()
        const index = sheet ? sheet.index : slotFor(chosen.kind, tab, chosen.value, used)
        const additions = rowRequests(sheet, tab, index, chosen, { saveValue, tag: !sheet?.tagged })
        used.add(index)
        slots.set(tab, used)
        requests[tab.spec.book].push(...additions)
        if (additions.length) expected.set(key, chosen)
        if (saveValue) sent++
      } catch (error) {
        pending++
        issues.push({ tab: tab.spec.title, row: sheet && sheet.index + 1, message: error.message })
        continue
      }
    }
    if (!app || !equal(chosen.value, app.value)) imported++
    next.set(key, chosen)
    remembered[key] = { value: chosen.value }
  }

  const entities = [...next.values()].map(({ kind, id, value }) => ({ kind, id, value }))
  return { entities, baseline: remembered, issues, conflicts, requests, expected, imported, sent, pending }
}

export async function syncBooks(provider, journal, state, options) {
  // Serialize on the server, then refresh the optimistic view before applying cell requests.
  let plan = planSync(await provider.read(), journal, state, options)
  if (plan.requests.some(requests => requests.length)) {
    plan = planSync(await provider.read(), journal, state, options)
    for (const [book, requests] of plan.requests.entries()) {
      if (requests.length) await provider.write(book, requests)
    }
    const actual = new Map(readLayout(await provider.read()).rows.map(row => [keyOf(row), row.value]))
    for (const [key, row] of plan.expected) {
      if (!equal(actual.get(key), row.value)) throw Error("Таблица изменилась во время обмена. Открой синхронизацию ещё раз.")
    }
  }
  const { requests, expected, ...result } = plan
  return result
}
