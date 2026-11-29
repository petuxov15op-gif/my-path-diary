import { currentTime, dailyNutrition, dateLabel, exerciseHistory, isMeal, morningWeight, normalizeProduct,
  number, nutritionFields, nutritionGoals, orderByTime, resizeMeal, scaleNutrition, shiftDate, weightContexts } from "./journal"
import type { DayPlan, JournalEntry, Meal, MealTemplate, Nutrient, Nutrition, NutritionBasis, Preferences, Product, Section, Workout } from "./journal"
import { photoData } from "./QuickIntake"
import type { QuickTraining } from "./QuickIntake"

type Action = "balance" | "meals" | "dinner" | "weight" | "workouts" | "exercise" | "lookup" | "unknown"
type Intent = { action: Action; query?: string }
type ModelReply = Intent & { text?: string }
type Source = { label: string; url: string }
type CatalogItem = { title: string; variant?: string; source: Source; bases: NutritionBasis[] }
type Reply = { text: string; links?: Source[]; record?: JournalEntry; intent?: Intent }
export type ChatMessage = Omit<Reply, "record"> & { id: string; role: "user" | "assistant"; record?: Pick<JournalEntry, "id" | "kind"> }
export type ChatJournal = { entries: JournalEntry[]; products: Product[]; plans: DayPlan[]; preferences: Preferences }
type Context = ChatJournal & { section: Section; day: string; today: string; history: ChatMessage[] }

const numberPattern = String.raw`(?<![\d.,\-])(\d{1,5}(?:[.,]\d{1,3})?)(?![\d.,])`
const quantity = (text: string, unit: string) => {
  const match = text.match(new RegExp(`${numberPattern}\\s*(?:${unit})(?!\\p{L})`, "iu"))
  return match ? Number(match[1].replace(",", ".")) : 0
}
const grams = (text: string) => quantity(text, "г|грамм(?:а|ов)?")
const metricLabel = (value: number | null, unit: string) => value === null ? "—" : `${number(value)} ${unit}`
const fieldText = (value: string) => value.trim().replace(/[.!?]+$/u, "").trim()
const words = (value: string): string[] => normalizeProduct(value).match(/[\p{L}\p{N}]+/gu) ?? []

async function jsonRequest<T>(url: string, signal: AbortSignal, body?: object): Promise<T> {
  const response = await fetch(url, body ? { method: "POST", signal, headers: { "content-type": "application/json" }, body: JSON.stringify(body) }
    : { signal, cache: "no-store" })
  const data = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : null
  if (!response.ok || !data) throw Error(data?.error || "Сервис расчёта недоступен. Попробуй ещё раз.")
  return data
}

const inflections: Record<string, string> = { рисе: "рис", риса: "рис", вареном: "вареный", вареного: "вареный", сухом: "сухой", сухого: "сухой",
  отварном: "отварной", отварного: "отварной", готовом: "готовый", куриной: "куриная", грудке: "грудка", грудки: "грудка",
  запеченной: "запеченная", банане: "банан", банана: "банан", яблоке: "яблоко", яблока: "яблоко", гречке: "гречка", гречки: "гречка",
  курицу: "курица", тренировку: "тренировка",
  воппере: "воппер", воппера: "воппер", батончике: "батончик", батончика: "батончик" }
function lookupName(text: string) {
  const clean = normalizeProduct(text).replace(new RegExp(`${numberPattern}\\s*(?:грамм(?:а|ов)?|г)(?!\\p{L})`, "gu"), " ")
  const ignored = new Set(["сколько", "кбжу", "калорийность", "калорий", "калории", "ккал", "белка", "бжу", "покажи", "найди", "посчитай", "в", "на", "у", "для"])
  return (clean.match(/[\p{L}\p{N}]+/gu) ?? []).filter(word => !ignored.has(word)).map(word => inflections[word] ?? word).join(" ").slice(0, 160)
}

function directIntent(text: string, section: Section): Intent | undefined {
  if (/^(?:почему|зачем|объясни|что такое|чем отличается|как (?:правильно|рассчитать|посчитать))(?!\p{L})/iu.test(text)) return undefined
  if (/что.*(?:на ужин|на обед|на завтрак|поесть)|что.*(?:остат|добрать)|(?:предложи|посоветуй).*поесть/iu.test(text)) return { action: "dinner" }
  if (/что.*(?:ел|съел|поел)|покажи.*(?:еду|приемы пищи|питание)/iu.test(text)) return { action: "meals" }
  const exercise = text.match(/(?:прогресс|динамик[аиу]|рабочий вес)\s+(?:(?:в|по)\s+)?(.+)/iu)?.[1]
  if (exercise && section === "training" && !/утрен|^вес|масса тела|взвеш/iu.test(exercise)) return { action: "exercise", query: fieldText(exercise) }
  if (/утрен.*вес|вес.*(?:меня|за недел|динамик)|динамик.*вес|сколько.*вешу|взвешиван/iu.test(text)) return { action: "weight" }
  if (/какие.*трениров|тренировки.*(?:вчера|сегодня|за недел)|покажи.*трениров/iu.test(text)) return { action: "workouts" }
  if (/(?:кбжу|калорийност|калори|ккал|бжу|белк)/iu.test(text) && /\s(?:в|у|на)\s+(?!сегодня|вчера|день|неделю|вечер)/iu.test(text) &&
    !/остал|остат|съел|съела|за день|лимит/iu.test(text)) return { action: "lookup", query: lookupName(text) }
  if (/остал|остат|итог.*(?:кбжу|калори|дня)|сколько.*(?:съел|набрал|употребил|за день)|^(?:итог|баланс)$/iu.test(text)) return { action: "balance" }
  if (/^(?:кбжу|калорийность|бжу)\s+\S/iu.test(text)) return { action: "lookup", query: lookupName(text) }
  return undefined
}

function dateOf(text: string, context: Context) {
  if (/позавчера/iu.test(text)) return shiftDate(context.today, -2)
  if (/вчера/iu.test(text)) return shiftDate(context.today, -1)
  if (/сегодня/iu.test(text)) return context.today
  return context.day
}

function summary(nutrition: Nutrition, estimated = false) {
  return nutritionFields.filter(({ key }) => nutrition[key] !== null)
    .map(({ key, label, unit }) => `${label} ${estimated ? "≈ " : ""}${metricLabel(nutrition[key], unit)}`).join(" · ")
}

function askAssistant(text: string, day: string, context: Context, signal: AbortSignal, options: { estimate?: boolean; photo?: string } = {}) {
  const history = context.history.slice(-8).map(({ role, text }) => ({ role, content: text.slice(0, 1200) }))
  const dates = { section: context.section, day, today: context.today }
  const usesJournal = !options.photo && !options.estimate &&
    /(?:^|[^\p{L}])(?:мой|моя|мо[еиё]|мо(?:его|ему|им|их|ем|ём)|у меня|дневник\p{L}*|по записям|я\s+(?:ел|съел|вешу|тренировал\p{L}*))(?!\p{L})/iu.test(text)
  let journal = JSON.stringify(dates)
  if (usesJournal) {
    const rows = context.entries.filter(entry => entry.date >= shiftDate(day, -6) && entry.date <= day)
    const meals = rows.filter(isMeal)
    const week = Array.from({ length: 7 }, (_, i) => {
      const date = shiftDate(day, i - 6)
      const daily = rows.filter(entry => entry.date === date)
      return context.section === "food" ? { date,
        totals: Object.fromEntries(nutritionFields.map(({ key }) => [key, dailyNutrition(daily.filter(isMeal), key)])) }
        : { date, morningKg: morningWeight(daily)?.kilograms ?? null }
    })
    journal = JSON.stringify(context.section === "food" ? { ...dates, week,
      goals: nutritionGoals(context.preferences, context.plans.find(plan => plan.date === day)),
      meals: meals.filter(meal => meal.date === day).slice(-8).map(({ title, grams, nutrition, source }) =>
        ({ title: title.slice(0, 80), grams, nutrition, estimated: source?.estimated })) } : { ...dates, week,
      workouts: rows.filter((entry): entry is Workout => entry.kind === "workout").slice(-8)
        .map(({ date, title, minutes, status }) => ({ date, title: title.slice(0, 80), minutes, status })) })
  }
  return jsonRequest<ModelReply>("/api/chat/intent", signal, { text, history, journal, ...options })
}

function balance(text: string, day: string, meals: Meal[], context: Context): Reply {
  const goals = nutritionGoals(context.preferences, context.plans.find(plan => plan.date === day))
  const remaining = /остал|остат|добрать/iu.test(text)
  const specified = [ /калори|ккал/iu, /бел(?:ок|ка|ки|ков)/iu, /жир/iu, /углевод/iu ]
  const fields = nutritionFields.filter((_, i) => specified[i].test(text))
  const lines = (fields.length ? fields : nutritionFields).map(({ key, label, unit }) => {
    const { total, partial, estimated } = dailyNutrition(meals, key)
    const goal = key === "protein" ? `${number(context.preferences.proteinMin)}–${number(goals.protein)} ${unit}` : metricLabel(goals[key], unit)
    if (total === null) return `${label} · пока нет данных. Ориентир ${goal}.`
    const prefix = estimated || partial ? "≈ " : ""
    let rest = ""
    if (remaining) {
      const needed = Math.max(0, goals[key] - total)
      const low = key === "protein" ? Math.max(0, context.preferences.proteinMin - total) : needed
      rest = total >= goals[key] ? " Верхний ориентир достигнут." : ` Осталось ${prefix}${number(low)}${low !== needed ? `–${number(needed)}` : ""} ${unit}.`
    }
    return `${label} · учтено ${prefix}${number(total)} ${unit} из ${goal}.${rest}${partial ? " В части записей нет значений." : ""}`
  })
  return { text: [dateLabel(day), ...lines, day === context.today ? "День ещё идёт." : ""].filter(Boolean).join("\n") }
}

function weightProgress(day: string, context: Context): Reply {
  const points = Array.from({ length: 7 }, (_, i) => shiftDate(day, i - 6))
    .flatMap(date => morningWeight(context.entries.filter(entry => entry.date === date)) ?? [])
  if (!points.length) return { text: "За эту неделю утренних взвешиваний пока нет." }
  const first = points[0], last = points[points.length - 1]
  const delta = last.kilograms - first.kilograms
  return { text: (points.length > 1 ? `Утренний вес за неделю · ${number(first.kilograms)} → ${number(last.kilograms)} кг (${delta > 0 ? "+" : ""}${number(delta)} кг).` :
    `Есть одно утреннее взвешивание · ${dateLabel(last.date)}, ${number(last.kilograms)} кг.`) +
    (points.length < 7 ? `\nЗамеры есть за ${points.length} из 7 дней.` : "") }
}

function exerciseProgress(query: string, day: string, entries: JournalEntry[]): Reply {
  const names = [...new Set(entries.flatMap(entry => entry.kind === "workout" ? (entry.exercises ?? []).map(exercise => exercise.name).filter(Boolean) : []))]
  const needle = normalizeProduct(query).replace(/\s+за\s+неделю$/u, "").trim()
  const name = names.find(item => normalizeProduct(item) === needle) ?? names.find(item => needle && (normalizeProduct(item).includes(needle) || needle.includes(normalizeProduct(item))))
  const history = name ? exerciseHistory(entries, name, day).slice(-6) : []
  if (!history.length) return { text: `Упражнение «${query || "укажи название"}» в этой истории не нашёл.` }
  return { text: [name, ...history.map(({ date, exercise }) => [dateLabel(date), exercise.kilograms !== null ? `${number(exercise.kilograms)} кг` : "",
    exercise.sets !== null ? `${exercise.sets} подх.` : "", exercise.reps ? `повторы ${exercise.reps}` : "", exercise.equipment ?? ""].filter(Boolean).join(" · "))].join("\n") }
}

async function search(kind: string, query: string, signal: AbortSignal) {
  const response = await jsonRequest<{ items: CatalogItem[] }>(`/api/nutrition/lookup?${new URLSearchParams({ kind, query })}`, signal)
  return response.items
}

async function lookup(query: string, text: string, context: Context, signal: AbortSignal): Promise<Reply> {
  if (!query) return { text: "Напиши название блюда или штрихкод. Для круп уточни, сухие они или варёные." }
  const portion = grams(text)
  const known = context.products.filter(product => normalizeProduct(product.title) === normalizeProduct(query))
  if (known.length === 1 && (!portion || known[0].grams) && known[0].nutrition.kcal !== null) {
    const product = known[0]
    const values = portion ? resizeMeal({ ...product, category: "Обед" }, portion).nutrition : product.nutrition
    const knownPortion = portion || product.grams
    return { text: `${product.title}${knownPortion ? ` · ${number(knownPortion)} г` : product.portionText ? ` · ${product.portionText}` : " · сохранённая порция"}\n${summary(values, product.source?.estimated)}\nИсточник · твои продукты.`,
      links: product.source?.url ? [{ label: product.source.evidence?.label ?? "Источник в записи", url: product.source.url }] : undefined }
  }
  const barcode = /^(?:\d{8}|\d{12,14})$/u.test(query)
  const items = (await Promise.all((barcode ? ["barcode"] : ["ingredient", "menu"]).map(kind => search(kind, query, signal)))).flat().slice(0, 5)
  const found = items.flatMap(item => {
    const basis = item.bases.find(basis => basis.kind === "per100g") ?? (portion ? item.bases.find(basis => basis.grams) : item.bases[0])
    const divisor = basis?.kind === "per100g" ? 100 : basis?.grams
    if (!basis || (portion && !divisor)) return []
    const base = portion ? `${number(portion)} г` : basis.kind === "per100g" ? "на 100 г" : basis.kind === "per100ml" ? "на 100 мл" : "на указанную порцию"
    const values = portion && divisor ? scaleNutrition(basis.nutrition, divisor, portion) : basis.nutrition
    return [{ ...item, text: `${item.title}${item.variant ? ` · ${item.variant}` : ""} · ${base}\n${summary(values)}\nИсточник · ${item.source.label}` }]
  })
  if (!found.length) {
    const estimate = await askAssistant(text, dateOf(text, context), context, signal, { estimate: true }).catch(() => null)
    return { text: estimate?.text ? `Проверенных данных для «${query}» в базе нет.\n${estimate.text}`
      : `Для «${query}» не нашёл проверенных данных. Уточни название, марку или способ приготовления.` }
  }
  return { text: found.map(item => item.text).join("\n\n"), links: [...new Map(found.map(item => [item.source.url, item.source])).values()] }
}

async function dinner(day: string, meals: Meal[], context: Context, signal: AbortSignal): Promise<Reply> {
  const goals = nutritionGoals(context.preferences, context.plans.find(plan => plan.date === day))
  const used = Object.fromEntries(nutritionFields.map(({ key }) => [key, dailyNutrition(meals, key)])) as Record<Nutrient, ReturnType<typeof dailyNutrition>>
  if (meals.length && nutritionFields.some(({ key }) => used[key].partial)) return { text: "В записях за этот день часть КБЖУ пустая. Уточни их, чтобы я мог подобрать ужин под остаток." }
  const budget = goals.kcal - (used.kcal.total ?? 0)
  const protein = Math.max(0, context.preferences.proteinMin - (used.protein.total ?? 0))
  if (budget <= 0) return { text: `За ${dateLabel(day)} учтено ${number(used.kcal.total ?? 0)} ккал. Дневной ориентир уже достигнут.` }
  const mealFits = (nutrition: Nutrition) => nutrition.kcal !== null && nutrition.kcal <= budget &&
    nutrition.fat !== null && nutrition.fat <= goals.fat - (used.fat.total ?? 0) && nutrition.carbs !== null && nutrition.carbs <= goals.carbs - (used.carbs.total ?? 0)
  const known = [...context.products, ...context.entries.filter(isMeal).filter(item => item.date <= day && item.category !== "Перекус")]
    .filter(item => item.title && item.grams && item.nutrition.kcal !== null && item.nutrition.kcal >= 200 && item.nutrition.protein !== null && mealFits(item.nutrition))
    .sort((a, b) => Math.abs(a.nutrition.protein! - protein) - Math.abs(b.nutrition.protein! - protein))[0]
  const prefix = `Остаток по дневнику · ${used.kcal.estimated ? "≈ " : ""}${number(budget)} ккал${protein ? `, до нижней цели по белку ${used.protein.estimated ? "≈ " : ""}${number(protein)} г` : ""}.`
  if (known) return { text: `${prefix}\nИз знакомого подойдёт «${known.title}» · ${metricLabel(known.grams, "г")}.\n${summary(known.nutrition, known.source?.estimated)}\nИсточник · твой дневник.`,
    links: known.source?.url ? [{ label: known.source.evidence?.label ?? "Источник в записи", url: known.source.url }] : undefined }
  const candidates = await Promise.all([search("ingredient", "куриная грудка запеченная", signal), search("ingredient", "рис вареный", signal)])
  const chicken = candidates[0][0], rice = candidates[1][0]
  const chickenBasis = chicken?.bases.find(basis => basis.kind === "per100g"), riceBasis = rice?.bases.find(basis => basis.kind === "per100g")
  if (chickenBasis && riceBasis) for (const weight of [150, 100, 75]) {
    const serving = [scaleNutrition(chickenBasis.nutrition, 100, weight), scaleNutrition(riceBasis.nutrition, 100, weight)]
    const combined = Object.fromEntries(nutritionFields.map(({ key }) => [key,
      serving.every(part => part[key] !== null) ? (serving[0][key] ?? 0) + (serving[1][key] ?? 0) : null])) as Nutrition
    if (mealFits(combined)) return { text: `${prefix}\nМожно запечённую куриную грудку и варёный рис, по ${weight} г готового продукта.\n${summary(combined)}`,
      links: [chicken.source, rice.source] }
  }
  return { text: `${prefix}\nИз знакомых продуктов и справочных вариантов пока не нашёл подходящую порцию под этот остаток.` }
}

function correction(text: string, day: string, context: Context): Reply {
  const rows = context.entries.filter(entry => entry.date === day)
  const name = normalizeProduct(text).replace(/^(?:исправь|поправь|измени|замени)\s*/u, "").split(/\s+на\s+\d/u)[0]
    .replace(/(?:^|\s)(?:вчера|позавчера|сегодня|порцию|запись)(?=\s|$)/gu, " ").trim()
    .split(/\s+/u).map(word => inflections[word] ?? word).join(" ")
  if (context.section === "food") {
    const amount = grams(text)
    const last = [...context.history].reverse().find(message => message.record?.kind === "meal")?.record?.id
    const tokens = words(name)
    const candidates = rows.filter(isMeal).filter(entry => name && name !== "последнюю"
      ? tokens.length > 0 && tokens.every(token => words(entry.title).includes(token)) : entry.id === last)
    if (!amount || candidates.length !== 1) return { text: "Укажи одну запись и новый вес. Например, «Исправь рис с курицей на 200 г»." }
    const original = candidates[0], resized = resizeMeal(original, amount)
    if (resized.grams !== amount) return { text: "У этой записи нет данных, чтобы пересчитать её порцию. Открой запись и уточни источник или КБЖУ." }
    const source = resized.source ? { ...resized.source, estimatedPortion: false } : undefined
    return { text: `Исправил «${original.title}» · ${number(amount)} г.${resized.nutrition.kcal !== null ? ` ${source?.estimated ? "≈ " : ""}${number(resized.nutrition.kcal)} ккал.` : ""}`,
      record: { ...original, ...resized, source } }
  }
  const weight = quantity(text, "кг")
  const contextKey = /утрен/iu.test(name) ? "morning" : /до тренировки/iu.test(name) ? "before" : /после тренировки/iu.test(name) ? "after" : undefined
  if (weight && weight <= 500 && /вес|взвеш/iu.test(name)) {
    const candidates = rows.filter(entry => entry.kind === "weight" && (!contextKey || entry.context === contextKey))
    const target = candidates.length === 1 ? candidates[0] : undefined
    if (target?.kind === "weight") return { text: `Исправил запись «${weightContexts[target.context]}» на ${number(weight)} кг.`, record: { ...target, kilograms: weight } }
  }
  const minutes = quantity(text, "мин(?:ут[аы]?)?")
  const workout = rows.filter((entry): entry is Workout => entry.kind === "workout" && normalizeProduct(entry.title).includes(name))
  if (name && minutes && minutes <= 1440 && workout.length === 1) return { text: `Исправил длительность «${workout[0].title}» на ${number(minutes)} мин.`, record: { ...workout[0], minutes } }
  return { text: "Укажи конкретную запись. Например, «Исправь утренний вес на 86,2 кг» или «Исправь тренировку в зале на 50 минут»." }
}

async function recordText(text: string, day: string, context: Context, signal: AbortSignal, photo?: Blob, encoded?: string): Promise<Reply> {
  type IntakeResult = QuickTraining | ({ kind: "meal"; components?: string } & MealTemplate) | { kind: "mealDraft" | "clarify" | "question" | "repeat" | "label"; message?: string }
  const raw = await jsonRequest<IntakeResult>("/api/intake", signal, { section: context.section,
    text: text.replace(/(?:^|[^\p{L}])(?:вчера|позавчера|сегодня)(?!\p{L})/giu, " ").trim(), photo: encoded })
  const base = { id: crypto.randomUUID(), date: day, time: currentTime(), recordedAt: Date.now(), notes: "" }
  if (raw.kind === "meal") {
    const { components, ...meal } = raw
    return { text: `Записал «${meal.title}» за ${dateLabel(day)}.\n${summary(meal.nutrition, meal.source?.estimated)}`,
      record: { ...base, ...meal, photo, notes: components ? `Оценка состава · ${components}` : "" } }
  }
  if (raw.kind === "weight") return { text: `Записал · ${weightContexts[raw.context].toLowerCase()}, ${number(raw.kilograms)} кг.`, record: { ...base, ...raw } }
  if (raw.kind === "workout") return { text: `Записал тренировку за ${dateLabel(day)}${raw.exercises.length ? ` · ${raw.exercises.map(item => item.name).join(", ")}` : ""}.`,
    record: { ...base, ...raw, exercises: raw.exercises.map(exercise => ({ ...exercise, id: crypto.randomUUID() })) } }
  if (raw.kind === "label") return { text: "На фото видна этикетка. Отправь её через «Добавить еду», чтобы сверить цифры и порцию перед сохранением." }
  return { text: raw.message ?? "Уточни, что именно записать. Для повтора из дневника можно открыть вчерашнюю запись." }
}

const relativeDayOnly = /^(?:а\s+)?(?:сегодня|вчера|позавчера)[?.!]*$/iu

export async function answerChat(text: string, context: Context, signal: AbortSignal, photo?: Blob): Promise<Reply> {
  const clean = normalizeProduct(text)
  const day = dateOf(clean, context)
  const rows = context.entries.filter(entry => entry.date === day)
  const meals = rows.filter(isMeal)
  const consultation = /\?|^(?:сколько|какой|какая|что|как|можно|подскажи|посоветуй|покажи|найди)(?!\p{L})/iu.test(clean) ||
    /(?:^|\s)(?:буду|планирую|собираюсь|хочу)(?!\p{L})/iu.test(clean)
  if (!consultation && /^(?:исправь|поправь|измени|замени)(?!\p{L})/iu.test(clean)) return correction(text, day, context)
  const factual = context.section === "food" ? /(?:^|\s)(?:съел[а]?|поел[а]?|выпил[а]?|ел[а]?|запиши)(?!\p{L})/iu
    : /(?:^|\s)(?:сделал[а]?|выполнил[а]?|пробежал[а]?|потренировался|взвесил(?:ся|ась)|весил[а]?|вес\s+(?:сегодня\s+)?\d|кардио\s+\d|тренировка\s+\d)(?!\p{L})/iu
  const recording = !consultation && factual.test(clean) && !/(?:^|\s)не\s+(?:съел|ел|выпил|взвесил|делал|сделал)/iu.test(clean)
  if (photo) {
    const encoded = await photoData(photo).catch(() => { throw Error("Фото не удалось открыть. Выбери JPG или PNG.") })
    // Keep package label verification in the food form and make photo questions read-only.
    if (recording && context.section === "food") return recordText(text, day, context, signal, photo, encoded)
    const answer = await askAssistant(text, day, context, signal, { photo: encoded })
    return { text: answer.text || "Не смог разобрать фото. Напиши, что на нём нужно проверить." }
  }
  if (recording) return recordText(text, day, context, signal)
  const followup = relativeDayOnly.test(clean)
  const previous = [...context.history].reverse().find(item => item.intent)?.intent
  const intent: ModelReply = directIntent(clean, context.section) ?? (followup ? previous : undefined) ??
    await askAssistant(text, day, context, signal)
  const lastQuestion = followup ? [...context.history].reverse()
    .find(item => item.role === "user" && !relativeDayOnly.test(normalizeProduct(item.text)))?.text ?? text : text
  let reply: Reply
  switch (intent.action) {
    case "balance": reply = balance(lastQuestion, day, meals, context); break
    case "meals": reply = { text: meals.length ? [`${dateLabel(day)} · ${day === context.today ? "день ещё идёт" : "записи питания"}`,
      ...orderByTime(meals).reverse().map(meal => `${meal.category} · ${meal.title || "Приём пищи"}${meal.nutrition.kcal !== null ? ` · ${meal.source?.estimated ? "≈ " : ""}${number(meal.nutrition.kcal)} ккал` : " · КБЖУ пока нет"}`)].join("\n")
      : `За ${dateLabel(day)} записей о еде пока нет.` }; break
    case "dinner": reply = await dinner(day, meals, context, signal); break
    case "lookup": reply = await lookup(intent.query || lookupName(text), lastQuestion, context, signal); break
    case "weight": reply = weightProgress(day, context); break
    case "exercise": reply = exerciseProgress(intent.query ?? "", day, context.entries); break
    case "workouts": {
      const start = /недел/iu.test(text) ? shiftDate(day, -6) : day
      const workouts = context.entries.filter((entry): entry is Workout => entry.kind === "workout" && entry.date >= start && entry.date <= day)
        .sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
      reply = { text: workouts.length ? workouts.map(item => `${dateLabel(item.date)} · ${item.title}${item.minutes !== null ? ` · ${number(item.minutes)} мин` : ""}${item.status === "open" ? " · в процессе" : ""}`).join("\n") : "За выбранный период записей о тренировках пока нет." }
      break
    }
    default: reply = { text: intent.text || "Уточни, что хочешь узнать про питание, тренировки или дневник." }
  }
  return { ...reply, intent: intent.action === "unknown" ? undefined : { action: intent.action, query: intent.query } }
}
