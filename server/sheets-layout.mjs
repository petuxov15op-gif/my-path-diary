import { createHash } from "node:crypto"

export const rowKey = "moy_put_row_v1"
export const layout = {
  meal: { book: 0, title: "Питание", end: 253, width: 13, first: 3, header: "Продукт / блюдо", check: 2 },
  day: { book: 0, title: "Итоги", end: 1000, width: 8, first: 4, header: "Тип дня", check: 1 },
  nutrition: { book: 0, title: "Настройки", end: 20, width: 2, first: 0, header: "Ориентиры питания", check: 0 },
  workout: { book: 1, title: "🏋️ История тренировок", end: 700, width: 13, first: 4, header: "Тип тренировки", check: 1 },
  exercise: { book: 1, title: "💪 Прогресс упражнений", end: 700, width: 15, first: 4, header: "Упражнение", check: 1 },
  weight: { book: 1, title: "⚖️ История веса", end: 700, width: 8, first: 4, header: "Контекст", check: 3 },
  target: { book: 1, title: "⚙️ Настройки и цели", end: 20, width: 2, first: 4, header: "ПАРАМЕТР", check: 0 },
}

export function rangesFor(book) {
  return Object.values(layout).filter(item => item.book === book)
    .map(item => `'${item.title}'!A1:${String.fromCharCode(64 + item.width)}${item.end}`)
}

const epoch = Date.UTC(1899, 11, 30)
const dayMs = 86400000
const compact = value => String(value ?? "").trim()
const decimal = value => {
  if (value == null || compact(value) === "") return null
  if (typeof value !== "number" && !/^\d+(?:[.,]\d+)?$/.test(compact(value))) return NaN
  const result = Number(compact(value).replace(",", "."))
  return Number.isFinite(result) && result >= 0 ? result : NaN
}
const isPositive = value => value == null || value > 0
const hash = value => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16)
const valueOf = cell => {
  const entry = cell?.effectiveValue ?? cell?.userEnteredValue
  return entry?.numberValue ?? entry?.stringValue ?? entry?.boolValue ?? null
}
const entered = cell => Object.keys(cell?.userEnteredValue ?? {}).length > 0

function dateOf(value) {
  const formatted = compact(value)
  const parts = formatted.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/)
  const iso = typeof value === "number" ? new Date(epoch + Math.floor(value) * dayMs).toISOString().slice(0, 10) :
    parts ? `${parts[3]}-${parts[2].padStart(2, "0")}-${parts[1].padStart(2, "0")}` : formatted
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null
  const timestamp = new Date(`${iso}T00:00:00Z`)
  return isNaN(timestamp.getTime()) || timestamp.toISOString().slice(0, 10) !== iso ? null : iso
}
const serial = date => (new Date(`${date}T00:00:00Z`).getTime() - epoch) / dayMs
function timeOf(value) {
  if (value == null || value === "") return ""
  if (typeof value === "number" && value >= 0 && value < 1) {
    const minutes = Math.round(value * 1440) % 1440
    return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`
  }
  const match = compact(value).match(/^(\d{1,2}):([0-5]\d)(?::[0-5]\d)?$/)
  return match && Number(match[1]) < 24 ? `${match[1].padStart(2, "0")}:${match[2]}` : null
}

function rowsOf(raw, spec) {
  const sheet = raw.sheets?.find(item => item.properties?.title === spec.title)
  if (!sheet) throw Error(`В Google Таблице нет вкладки «${spec.title}».`)
  const rows = []
  for (const block of sheet.data ?? []) {
    for (const [offset, row] of (block.rowData ?? []).entries()) {
      rows[(block.startRow ?? 0) + offset] = row.values ?? []
    }
  }
  const probe = valueOf(rows[spec.first ? spec.first - 1 : 0]?.[spec.check])
  if (probe !== spec.header) throw Error(`Изменились заголовки вкладки «${spec.title}».`)
  const candidates = new Map()
  for (const item of [...(sheet.developerMetadata ?? []), ...(raw.developerMetadata ?? [])]) {
    const position = item.location?.dimensionRange
    if (item.metadataKey !== rowKey || position?.sheetId !== sheet.properties.sheetId || position.dimension !== "ROWS") continue
    try {
      const mark = JSON.parse(item.metadataValue)
      if (typeof mark.id !== "string" || !/^[\w:-]{1,140}$/.test(mark.id)) continue
      const index = position.startIndex ?? 0
      const marks = candidates.get(index) ?? []
      if (!marks.some(previous => previous.id === mark.id)) marks.push(mark)
      candidates.set(index, marks)
    } catch { /* Ignore foreign or malformed metadata. */ }
  }
  const metadata = new Map()
  const aliases = new Map()
  for (const [index, marks] of candidates) {
    const original = marks.find(mark => !mark.id.startsWith("gs-")) ?? marks[0]
    metadata.set(index, original)
    aliases.set(index, marks.filter(mark => mark.id !== original.id).map(mark => mark.id))
  }
  return { spec, rows, metadata, aliases, sheetId: sheet.properties.sheetId }
}

const mealTypes = ["Завтрак", "Обед", "Ужин", "Перекус", "Напиток"]
const weightTypes = { "Утро": "morning", "Утреннее взвешивание": "morning", "До тренировки": "before", "После тренировки": "after" }
const weightLabels = { morning: "Утро", before: "До тренировки", after: "После тренировки" }
const dayTypes = { "Отдых": "ordinary", "Обычный": "ordinary", "Тренировка": "training", "Баскетбол": "training", "Тяжёлый монтаж": "heavy" }
const dayLabels = { ordinary: "Обычный", training: "Тренировка", heavy: "Тяжёлый монтаж" }
const trainingTypes = { solo: "Самостоятельная", coach: "С тренером", other: "Другая" }
const extractSource = notes => {
  const lines = compact(notes).split("\n")
  const last = lines.at(-1)
  if (last?.startsWith("Источник КБЖУ · ") && /^https?:\/\//i.test(last.slice(16))) {
    return { notes: lines.slice(0, -1).join("\n").trim(), url: last.slice(16).trim() }
  }
  return { notes: compact(notes), url: "" }
}
function writeSource(notes, url) {
  return [notes, url ? `Источник КБЖУ · ${url}` : ""].filter(Boolean).join("\n")
}
const qualityOf = (quality, url) => ({
  source: url ? "link" : /этикет|упаковк/i.test(quality) ? "label" : "manual",
  estimated: /приблиз|по фото|оцен/i.test(quality),
})
const qualityLabel = item => item.estimated ? "Приблизительно" : item.source === "label" ? "По этикетке" : "По продукту"

function parseRow(kind, cells, mark) {
  const at = index => valueOf(cells[index])
  const date = dateOf(at(0))
  if (!date) throw Error("нужна календарная дата")
  const t = index => compact(at(index))
  const n = index => decimal(at(index))
  if (kind === "meal") {
    if (!t(2)) throw Error("нет названия блюда")
    const category = t(1) || "Обед"
    if (!mealTypes.includes(category)) throw Error("неизвестный приём пищи")
    const { notes, url } = extractSource(at(12))
    const macros = { kcal: n(7) ?? n(6), protein: n(8), fat: n(9), carbs: n(10) }
    if (Object.values(macros).some(Number.isNaN) || !isPositive(n(5))) throw Error("проверь вес порции и КБЖУ")
    return { date, category, title: t(2), portionText: t(3), grams: n(5), ...macros, ...qualityOf(t(11), url), notes, url }
  }
  if (kind === "day") {
    const type = dayTypes[t(1)] ?? (t(1) ? null : "ordinary")
    const customKcal = n(2)
    if (!type || !isPositive(customKcal)) throw Error("проверь тип дня и лимит")
    return { date, type, customKcal }
  }
  if (kind === "workout") {
    if (!t(1)) throw Error("нет описания тренировки")
    const tag = Object.entries(trainingTypes).find(([, label]) => t(1).startsWith(`${label} · `))
    const title = tag ? t(1).slice(tag[1].length + 3) : t(1)
    const status = { "Завершена": "completed", "В процессе": "open" }[t(2)] ?? (!t(2) ? "open" : null)
    const numeric = { minutes: n(3), beforeKg: n(4), afterKg: n(5), cardioMinutes: n(7) }
    if (!status || Object.values(numeric).some(Number.isNaN)) throw Error("проверь статус и длительность")
    return { date, title, type: tag?.[0] ?? (/тренер/i.test(t(1)) ? "coach" : "solo"), status, ...numeric, notes: t(11) }
  }
  if (kind === "exercise") {
    const numeric = { sets: n(4), kilograms: n(8), minutes: n(9) }
    if (Object.values(numeric).some(Number.isNaN) || (numeric.sets != null && (!Number.isInteger(numeric.sets) || numeric.sets < 1))) {
      throw Error("проверь подходы, вес и время")
    }
    if (!t(1) && !t(5) && Object.values(numeric).every(value => value === null)) throw Error("нет данных об упражнении")
    return { date, workoutId: mark?.parent ?? "", name: t(1), ...numeric, reps: t(5), category: t(2), equipment: t(3), notes: t(14) }
  }
  const kilograms = n(1)
  const context = weightTypes[t(3)]
  const time = timeOf(at(2))
  if (!context || !kilograms || time === null) throw Error("проверь вес, время и контекст")
  return { date, kilograms, context, time, notes: t(7) }
}

const inputColumns = {
  meal: [0,1,2,3,4,5,6,8,9,10,11,12], day: [1,2], workout: [0,1,2,3,4,5,6,7,8,9,11,12],
  exercise: Array.from({ length: 15 }, (_, index) => index), weight: [0,1,2,3,7],
}

function filled(kind, cells) {
  return inputColumns[kind].some(index => entered(cells[index]))
}

const settings = [
  ["ordinary", "nutrition", 1, /^Спокойный день/], ["training", "nutrition", 2, /^Тренировка/],
  ["heavy", "nutrition", 3, /^Тяжёлый монтаж/], ["protein", "nutrition", 15, /^Белки/],
  ["fat", "nutrition", 16, /^Жиры/], ["initialWeight", "target", 6, /^Исходный вес/],
  ["targetWeight", "target", 7, /^Целевой вес/],
]
const proteinTag = /(?:^|\n)Мой путь · белок ([\d.]+)–([\d.]+) г(?=\n|$)/u

export function readLayout(books) {
  const tables = Object.fromEntries(Object.entries(layout).map(([kind, spec]) => [kind, rowsOf(books[spec.book], spec)]))
  const rows = []
  const issues = []
  for (const [kind, tab] of Object.entries(tables)) {
    if (!(kind in inputColumns)) continue
    for (let index = tab.spec.first; index < tab.rows.length; index++) {
      const cells = tab.rows[index] ?? []
      if (!filled(kind, cells)) continue
      const mark = tab.metadata.get(index)
      try {
        const value = parseRow(kind, cells, mark)
        const id = kind === "day" ? value.date : mark?.id ?? `gs-${kind}-${index}-${hash(value)}`
        rows.push({ kind, id, value, index, tab, tagged: Boolean(mark), cells })
      } catch (error) {
        issues.push({ tab: tab.spec.title, row: index + 1, message: error.message })
      }
    }
  }
  for (const [id, kind, index, name] of settings) {
    const tab = tables[kind]
    const cells = tab.rows[index] ?? []
    if (!name.test(compact(valueOf(cells[0])))) throw Error(`Переместился параметр настроек на вкладке «${tab.spec.title}».`)
    const current = decimal(valueOf(cells[1]))
    const optional = id.endsWith("Weight")
    if (!(current >= 0) || (current == null && !optional) || (current === 0 && id !== "fat" && id !== "protein")) {
      issues.push({ tab: tab.spec.title, row: index + 1, message: "проверь числовой ориентир" })
      continue
    }
    let value = { value: current }
    if (id === "protein") {
      const range = cells[1]?.note?.match(proteinTag)?.slice(1).map(Number) ??
        compact(valueOf(cells[0])).match(/(\d+)\s*[–-]\s*(\d+)/)?.slice(1).map(Number)
      value = range && (range[0] + range[1]) / 2 === current ? { min: range[0], max: range[1] } : { min: current, max: current }
    }
    rows.push({ kind: "pref", id, value, index, tab, cells, tagged: true })
  }
  const workouts = rows.filter(row => row.kind === "workout")
  const workoutAliases = new Map()
  for (const workout of workouts) {
    for (const alias of workout.tab.aliases.get(workout.index) ?? []) {
      workoutAliases.set(alias, workoutAliases.has(alias) ? null : workout.id)
    }
  }
  for (const row of rows.filter(row => row.kind === "exercise")) {
    if (row.value.workoutId && workouts.some(item => item.id === row.value.workoutId)) continue
    const alias = workoutAliases.get(row.value.workoutId)
    if (alias) {
      row.value.workoutId = alias
      continue
    }
    const matches = workouts.filter(item => item.value.date === row.value.date)
    if (!row.value.workoutId && matches.length === 1) row.value.workoutId = matches[0].id
    else {
      row.unlinked = true
      issues.push({ tab: row.tab.spec.title, row: row.index + 1, message: "нужна однозначная связь с тренировкой" })
    }
  }
  return { rows: rows.filter(row => !row.unlinked), tables, issues }
}

export function fieldsFor(kind, value, previous) {
  const v = value
  if (kind === "meal") {
    const patch = [[0, serial(v.date)], [1, v.category], [2, v.title], [3, v.portionText], [5, v.grams],
      [8, v.protein], [9, v.fat], [10, v.carbs], [11, qualityLabel(v)], [12, writeSource(v.notes, v.url)]]
    if (!previous || v.kcal !== previous.value.kcal || v.grams !== previous.value.grams) {
      const per100 = decimal(valueOf(previous?.cells[4]))
      const usePer100 = per100 !== null && v.grams > 0 && Math.round(per100 * v.grams / 100) === v.kcal
      if (!usePer100) patch.push([4, null], [6, v.kcal])
    }
    return patch
  }
  if (kind === "day") return [[0, serial(v.date)], [1, dayLabels[v.type]], [2, v.customKcal]]
  if (kind === "workout") return [[0, serial(v.date)], [1, `${trainingTypes[v.type]} · ${v.title}`],
    [2, v.status === "completed" ? "Завершена" : "В процессе"], [3, v.minutes], [4, v.beforeKg], [5, v.afterKg],
    [7, v.cardioMinutes], [10, serial(v.date) - ((new Date(`${v.date}T00:00:00Z`).getUTCDay() + 6) % 7)], [11, v.notes]]
  if (kind === "exercise") return [[0, serial(v.date)], [1, v.name], [2, v.category], [3, v.equipment],
    [4, v.sets], [5, v.reps], [8, v.kilograms], [9, v.minutes], [14, v.notes]]
  if (kind === "weight") return [[0, serial(v.date)], [1, v.kilograms], [2, v.time], [3, weightLabels[v.context]], [7, v.notes]]
  return [[1, "min" in v ? (v.min + v.max) / 2 : v.value]]
}

export function slotFor(kind, tab, requested, reserved) {
  if (kind === "day") {
    const index = tab.rows.findIndex((cells, row) => row >= tab.spec.first && dateOf(valueOf(cells[0])) === requested.date)
    if (index >= 0) return index
    throw Error(`Для ${requested.date} в «Итоги» нет строки с формулами.`)
  }
  let last = tab.spec.first - 1
  for (let i = tab.spec.first; i < tab.rows.length; i++) {
    if (filled(kind, tab.rows[i] ?? []) || tab.metadata.has(i)) last = i
  }
  while (reserved.has(last + 1)) last++
  const index = last + 1
  if (index >= tab.spec.end) throw Error(`На вкладке «${tab.spec.title}» закончились подготовленные строки.`)
  if (kind === "meal" && !tab.rows[index]?.[7]?.userEnteredValue?.formulaValue ||
    kind === "weight" && !tab.rows[index]?.[5]?.userEnteredValue?.formulaValue) {
    throw Error(`На вкладке «${tab.spec.title}» нет формул для следующей строки.`)
  }
  return index
}

const asValue = value => value == null || value === "" ? {} : {
  userEnteredValue: typeof value === "number" ? { numberValue: value } : { stringValue: value },
}
const editCell = (tab, index, column, value, fields = "userEnteredValue") => ({
  updateCells: { start: { sheetId: tab.sheetId, rowIndex: index, columnIndex: column },
    rows: [{ values: [value] }], fields },
})

export function rowRequests(row, tab, index, entity, { saveValue, tag }) {
  const requests = []
  if (saveValue) {
    const oldProjection = new Map(row ? fieldsFor(entity.kind, row.value, row) : [])
    for (const [column, next] of fieldsFor(entity.kind, entity.value, row)) {
      if (row && oldProjection.has(column) && (oldProjection.get(column) ?? "") === (next ?? "")) continue
      const cell = tab.rows[index]?.[column]
      if (cell?.userEnteredValue?.formulaValue) throw Error(`В «${tab.spec.title}» строка ${index + 1} использует формулу вместо поля ввода.`)
      if ((valueOf(cell) ?? "") === (next ?? "")) continue
      requests.push(editCell(tab, index, column, asValue(next)))
      if (!row && entity.kind !== "pref" && (column === 0 || entity.kind === "workout" && column === 10)) {
        requests.push(editCell(tab, index, column, {
          userEnteredFormat: { numberFormat: { type: "DATE", pattern: "dd.mm.yyyy" } },
        }, "userEnteredFormat.numberFormat"))
      }
    }
    if (entity.kind === "pref" && entity.id === "protein") {
      const { min, max } = entity.value
      const legacy = tab.rows[index]?.[1]?.note ?? ""
      const note = [legacy.replace(proteinTag, "").trim(), `Мой путь · белок ${min}–${max} г`].filter(Boolean).join("\n")
      requests.push(editCell(tab, index, 1, { note }, "note"))
    }
  }
  if (tag && !["day", "pref"].includes(entity.kind)) {
    requests.push({ createDeveloperMetadata: { developerMetadata: {
      metadataKey: rowKey, metadataValue: JSON.stringify({ id: entity.id, parent: entity.value.workoutId }),
      visibility: "DOCUMENT", location: { dimensionRange: {
        sheetId: tab.sheetId, dimension: "ROWS", startIndex: index, endIndex: index + 1,
      } },
    } } })
  }
  return requests
}
