import { calculateNutrition, lookupNutrition } from "./nutrition.mjs"
import { logModelError, suggestEntry, suggestTraining } from "./intake-model.mjs"
import { readLabel } from "./label-ocr.mjs"
import { estimateMeal } from "./meal-estimate.mjs"

const explicitNumber = String.raw`\d{1,5}(?:[.,]\d{1,2})?`
const weightNumber = String.raw`\d{1,3}(?:[.,]\d{1,3})?`
const numeric = value => value == null ? null : Number(value.replace(",", "."))
const words = text => text.toLowerCase().replaceAll("ё", "е").match(/[\p{L}\p{N}]+/gu) ?? []
const weightUnit = String.raw`(?:кг|килограммов|килограмма|килограмм|г|граммов|грамма|грамм|мл|миллилитров|миллилитра|миллилитр)(?!\p{L})`
const quantityPattern = new RegExp(`(?<![\\p{L}\\d.,-])(${explicitNumber})\\s*(${weightUnit})`, "giu")
const nutrientKeys = ["kcal", "protein", "fat", "carbs"]
const clean = (value, size = 160) => typeof value === "string" ? value.trim().slice(0, size) : ""
const valid = (value, min, max) => Number.isFinite(value) && value >= min && value <= max ? value : null
export const isJpeg = photo => typeof photo === "string" && photo.length <= 2000000 && /^\/9j\/[A-Za-z0-9+/]*={0,2}$/.test(photo)

export function readIntakeRequest(body) {
  if (body?.section !== "food" && body?.section !== "training") return null
  const text = typeof body.text === "string" ? body.text.trim() : ""
  const photo = body.photo ?? ""
  if ((!text && !photo) || text.length > 1200 || typeof photo !== "string" || photo.length > 2000000) return null
  if (photo && (body.section !== "food" || !isJpeg(photo))) return null
  return { section: body.section, text, photo, label: Boolean(photo && body.photoMode === "label") }
}

function readQuantity(text) {
  if (/половин|четверть|треть|оставил|поделил|разделил|на\s+(?:двоих|троих)/iu.test(text)) return null
  const matches = [...text.matchAll(quantityPattern)]
  if (!matches.length) {
    const match = text.match(new RegExp(`(?:^|[^\\p{L}])((?:масса|вес|порция)\\s*[:—=]?\\s*(${explicitNumber}))(?![\\p{L}\\d.,])`, "iu"))
    const quantity = numeric(match?.[2])
    return match && quantity > 0 && quantity <= 100000
      ? { literal: match[1], metric: "per100g", quantity, approximate: false } : null
  }
  if (matches.length !== 1 || /(?:^|[^\p{L}])(?:на|по)\s*$/iu.test(text.slice(0, matches[0].index))) return null
  const [literal, value, unit] = matches[0]
  const metric = /^м/iu.test(unit) ? "per100ml" : "per100g"
  const quantity = numeric(value) * (/^к/iu.test(unit) ? 1000 : 1)
  return quantity > 0 && quantity <= 100000 ? { literal, metric, quantity,
    approximate: /(?:примерно|около|где-то|приблизительно)\s*$/iu.test(text.slice(0, matches[0].index)) } : null
}

const foodWords = {
  риса: "рис", вареного: "вареный", вареное: "вареный", отварного: "отварной", готового: "готовый", сухого: "сухой",
  белого: "белый", длиннозерного: "длиннозерный", гречки: "гречка", гречневой: "гречневая", крупы: "крупа",
  банана: "банан", бананов: "банан", яблока: "яблоко", яблок: "яблоко", овсянки: "овсянка", хлопьев: "хлопья",
  яйца: "яйцо", грудки: "грудка", куриной: "куриная", сырой: "сырая", запеченной: "запеченная", масла: "масло",
  оливкового: "оливковое", воппера: "воппер",
}
const framing = new Set(["я", "съел", "съела", "поел", "поела", "выпил", "выпила", "добавь", "запиши",
  "на", "обед", "завтрак", "ужин", "перекус", "сегодня", "утром", "штрихкод", "штрих", "код", "примерно", "около", "приблизительно"])
function foodInfo(text, measure) {
  const description = measure ? text.replace(measure.literal, " ") : text
  const query = words(description.replace(/(?:^|\s)с\s+утра(?!\p{L})/giu, " ")).filter(word => !framing.has(word)).join(" ").slice(0, 160)
  const category = text.match(/(?:^|\s)на\s+(завтрак|обед|ужин|перекус)(?!\p{L})/iu)?.[1]
  return { query, category: category ? category[0].toUpperCase() + category.slice(1).toLowerCase()
    : /(?:^|\s)(?:с\s+утра|утром)(?!\p{L})/iu.test(text) ? "Завтрак" : "Обед" }
}

function respectPhotoCaption(proposal, text) {
  if (proposal?.intent !== "meal" || !Array.isArray(proposal.items)) return proposal
  const only = text.match(/(?:съел[а]?|поел[а]?|ел[а]?|выпил[а]?)\s+только\s+([^.!?,;]+)/iu)?.[1] ?? ""
  const omitted = [...text.matchAll(/(?:^|[.!?,;])\s*([^.!?,;]+?)\s+(?:оставил[а]?|не\s+(?:ел[а]?|съел[а]?|пил[а]?))(?!\p{L})/giu)]
    .map(match => match[1]).join(" ")
  if (!only && !omitted) return proposal
  const anchors = value => words(value).filter(word => word.length >= 3 && !framing.has(word)).map(word => word.slice(0, 4))
  const included = anchors(only)
  const excluded = anchors(omitted)
  if (excluded.includes("овощ")) excluded.push("огур", "помидор", "томат", "перец", "перц", "паприк", "баклаж", "морков", "кабач", "капуст")
  const hasName = (name, candidates) => words(name).some(word => candidates.some(candidate => word.startsWith(candidate)))
  const items = proposal.items.filter(item => {
    if (typeof item?.name !== "string" || hasName(item.name, excluded)) return false
    return !included.length || item.name.split(/\s+(?:с|и)\s+|[,;+]/iu).every(part => hasName(part, included))
  })
  return { ...proposal, items, title: items.map(item => item.name.trim()).join(", ").replace(/^./u, first => first.toUpperCase()) }
}

export function extractLabel(lines, minimumNutrients = 2) {
  const text = lines.join("\n").toLowerCase().replace(/\u00a0/g, " ")
  const perGrams = /(?:на|в|per)\s*100\s*(?:г|g)(?!\p{L})/iu.test(text)
  const perMl = /(?:на|в|per)\s*100\s*(?:мл|ml)(?!\p{L})/iu.test(text)
  const serving = /(?:на|в)\s*(?:1\s*)?порци[юи]|per\s+serving/iu
  const pack = /(?:на\s+(?:всю\s+)?упаковку|per\s+(?:pack|package)|вся\s+упаковка)(?!\p{L})/iu
  const bases = [perGrams, perMl, serving.test(text), pack.test(text)]
  if (bases.filter(Boolean).length !== 1) return null
  const row = names => new RegExp(`(?:^|[^\\p{L}])(?:${names})\\s*[:—-]?\\s*(${explicitNumber})\\s*(?:г|g)?(?![\\p{L}\\d.,])`, "giu")
  const fields = {
    kcal: new RegExp(`(?<![\\d.,-])(${explicitNumber})\\s*(?:ккал|kcal)(?!\\p{L})`, "giu"),
    protein: row("белки|белок|protein"), fat: row("жиры|жир|fat"), carbs: row("углеводы|carbohydrates?"),
  }
  const nutrition = Object.fromEntries(Object.entries(fields).map(([key, regex]) => {
    const matches = [...new Set([...text.matchAll(regex)].map(match => numeric(match[1])))];
    const limit = (key === "kcal" ? 1000 : 100) * (perGrams || perMl ? 1 : 10)
    return [key, matches.length === 1 && matches[0] <= limit ? matches[0] : null]
  }))
  if (Object.values(nutrition).filter(value => value !== null).length < minimumNutrients) return null
  const kind = perGrams ? "per100g" : perMl ? "per100ml" : bases[2] ? "serving" : "package"
  if (perGrams || perMl) return { kind, nutrition }
  const basisLine = text.split("\n").find(line => (kind === "package" ? pack : serving).test(line))
  const grams = basisLine && readQuantity(basisLine)
  return { kind, nutrition, ...(grams?.metric === "per100g" ? { grams: grams.quantity } : {}) }
}

function readTraining(text) {
  const lower = text.toLowerCase()
  const context = /после\s+тренировк/iu.test(text) ? "after" : /до\s+тренировк/iu.test(text) ? "before"
    : /утром|утренн|натощак/iu.test(text) ? "morning" : null
  const when = String.raw`(?:сегодня|утром|натощак|(?:до|после)\s+тренировки)`
  const bodyWeight = lower.match(new RegExp(`^(?:(?:мой|я|утренний|${when})\\s+)*(?:весил[а]?|вес|взвесил(?:ся|ась)|взвешивание)(?:\\s+${when})*\\s*[:—]?\\s*(${weightNumber})(?![.,]\\d)(?=\\s|[.!]|кг|$)\\s*(?:кг\\s*)?(?:${when}\\s*)*[.!]?$`, "iu"))
  const kilograms = numeric(bodyWeight?.[1])
  if (kilograms > 0 && kilograms <= 500) return { kind: "weight", kilograms, context: context ?? "morning" }

  const lift = text.match(new RegExp(`^(?:сделал[а]?|выполнил[а]?|сегодня)?\\s*([^\\d?]+?)\\s*\\s(${explicitNumber})\\s*(?:[хx×]|по|подход(?:а|ов)?\\s+по)\\s*(${explicitNumber})(?:\\s*(?:повтор(?:а|ов)?\\s*)?(?:с\\s+|по\\s+)?(${explicitNumber})\\s*кг)?[.!]?\\s*$`, "iu"))
  if (lift && !/(?:^|\s)(?:и|затем|потом)(?:\s|$)/iu.test(lift[1])) {
    const sets = numeric(lift[2]), reps = numeric(lift[3]), load = numeric(lift[4])
    if (sets > 0 && sets <= 100 && Number.isInteger(sets) && reps > 0 && Number.isInteger(reps) && (load === null || load <= 1000)) {
      return { kind: "workout", title: "Тренировка", status: "completed", minutes: null,
        exercises: [{ name: lift[1].trim().slice(0, 160), sets, reps: String(reps), kilograms: load, minutes: null }] }
    }
  }
  const duration = text.match(new RegExp(`^(?:была\\s+|закончил[а]?\\s+)?(тренировка|тренировку|кардио|бег)\\s*[,—:-]?\\s*(${explicitNumber})\\s*(?:минут[аы]?|мин)(?!\\p{L})[.!]?$`, "iu"))
  if (duration && numeric(duration[2]) > 0 && numeric(duration[2]) <= 1440) {
    const name = duration[1].toLowerCase().replace(/тренировку/u, "тренировка")
    const minutes = numeric(duration[2])
    return { kind: "workout", title: name[0].toUpperCase() + name.slice(1), status: "completed", minutes, exercises: [] }
  }
  return null
}

function trainingResult(proposal) {
  if (proposal?.intent === "weight" && valid(proposal.kilograms, 1, 500) !== null &&
    ["morning", "before", "after"].includes(proposal.context)) {
    return { kind: "weight", kilograms: proposal.kilograms, context: proposal.context }
  }
  if (proposal?.intent !== "workout" || !clean(proposal.title) || !Array.isArray(proposal.exercises) || proposal.exercises.length > 16) return null
  const exercises = proposal.exercises.filter(exercise => clean(exercise?.name)).map(exercise => ({
    name: clean(exercise.name), sets: Number.isInteger(exercise.sets) ? valid(exercise.sets, 1, 100) : null,
    reps: clean(exercise.reps, 60), kilograms: valid(exercise.kilograms, 0, 1000), minutes: valid(exercise.minutes, 1, 1440),
  }))
  return { kind: "workout", title: clean(proposal.title), minutes: valid(proposal.minutes, 1, 1440), status: "completed", exercises }
}

function labelResult(basis, title, measure, category) {
  if (!["per100g", "per100ml", "serving", "package"].includes(basis?.kind)) return null
  const per100 = basis.kind === "per100g" || basis.kind === "per100ml"
  const nutrition = Object.fromEntries(nutrientKeys.map(key =>
    [key, valid(basis.nutrition?.[key], 0, key === "kcal" ? (per100 ? 1000 : 10000) : (per100 ? 100 : 1000))]))
  if (Object.values(nutrition).every(value => value === null)) return null
  const grams = per100 ? null : valid(basis.grams, 1, 10000)
  const byWeight = !per100 && grams !== null
  const quantity = (byWeight ? measure?.metric === "per100g" : measure?.metric === basis.kind) ? measure.quantity : null
  return { kind: "label", title, category, basis: { kind: basis.kind, nutrition, ...(grams !== null ? { grams } : {}) }, quantity }
}

export async function analyzeIntake({ section, text, photo, label }, { model = suggestEntry, training = suggestTraining, ocr = readLabel } = {}) {
  const tokens = words(text)
  const recording = tokens.some(word => ["съел", "съела", "поел", "поела", "выпил", "выпила", "запиши", "добавь"].includes(word))
    || Boolean(photo && tokens.some(word => ["прикинь", "посчитай", "засчитай"].includes(word)))
  const question = text.includes("?") || ["кбжу", "калорийность"].includes(tokens[0]) ||
    tokens.some(word => ["сколько", "посоветуй", "можно", "надо"].includes(word))
  const future = tokens.some(word => ["планирую", "собираюсь", "буду"].includes(word)) || (!recording && tokens.includes("хочу"))
  const refused = /^(?:я\s+)?не\s+(?:ел[аи]?|поел[аи]?|съел[аи]?|выпил[аи]?|делал[аи]?|тренировался|взвешивался)(?!\p{L})/iu.test(text)
    && !/половин|четверть|треть|часть/iu.test(text) && !photo
  if ((!recording && question) || future || refused) {
    return { kind: "question", message: "Это вопрос или план. Для записи отправь, что уже съел, сделал или измерил." }
  }
  const repeat = section === "food" && /(?:^|\s)как вчера[.!]?$/iu.test(text)
  if (!repeat && tokens.some(word => ["вчера", "позавчера", "завтра"].includes(word))) {
    return { kind: "clarify", message: "Выбери дату записи в дневнике и отправь описание без относительной даты." }
  }
  if (section === "training") {
    const known = readTraining(text)
    if (known) return known
    const proposal = await training(text).catch(error => { logModelError("training", error); return null })
    return trainingResult(proposal) ?? { kind: proposal?.intent === "question" ? "question" : "clarify",
      message: clean(proposal?.message, 220) || "Напиши, например, «утром вес 83,4 кг» или «сделал жим лёжа 3 по 8 с 60 кг»." }
  }

  const measure = readQuantity(text)
  const { query, category } = foodInfo(repeat ? text.replace(/(?:^|\s)как вчера[.!]?$/iu, "") : text, measure)
  const draft = message => ({ kind: "mealDraft", title: query.replace(/^(этикетка|упаковка)\s*/u, ""), category,
    grams: measure?.metric === "per100g" ? measure.quantity : null, message })
  const askModel = (image, isLabel) => Promise.resolve().then(() => model(section, text, image, isLabel)).catch(error => {
    logModelError(isLabel ? "label" : "food", error)
    return null
  })
  if (repeat) return { kind: "repeat", query: words(query).map(word => foodWords[word] ?? word).join(" "),
    grams: measure?.metric === "per100g" ? measure.quantity : null, category }

  if (label || photo && /(?:^|[^\p{L}])(?:масса|этикетк\p{L}*|упаковк\p{L}*)(?!\p{L})/iu.test(text)) {
    let lines
    try { lines = await ocr(photo) } catch { lines = null }
    const title = query.replace(/^(этикетка|упаковка)\s*/u, "")
    const local = labelResult(lines && extractLabel(lines), title, measure, category)
    if (local) return local
    if (label) {
      const proposal = await askModel(photo, true)
      return (proposal?.intent === "label" && labelResult(proposal.basis, clean(proposal.title) || title, measure, category))
        || draft(lines ? "Сними таблицу КБЖУ крупным планом. В кадре должны быть цифры и основа расчёта." :
          "Не смог прочитать этикетку. Введи цифры вручную или пришли другой снимок.")
    }
  }

  if (measure && query) {
    const key = words(query).map(word => foodWords[word] ?? word).join(" ")
    const barcode = /^(?:\d{8}|\d{12,14})$/.test(key)
    const kinds = barcode ? ["barcode"] : ["ingredient", "menu"]
    const items = (await Promise.all(kinds.map(kind => lookupNutrition({ kind, query: key }).catch(() => [])))).flat()
    const item = items.length === 1 ? items[0] : null
    const basis = item?.bases.find(basis => basis.kind === measure.metric)
    const portion = basis && calculateNutrition(basis, measure.quantity)
    if (item?.title && !item.conflict && portion) return { kind: "meal", title: item.title, category, variant: item.variant, barcode: item.barcode,
      ...portion, source: { kind: "link", url: item.source.url, estimated: measure.approximate, estimatedPortion: measure.approximate,
        evidence: { label: item.source.label, basis, quantity: measure.quantity } },
      portionText: measure.metric === "per100ml" ? `${measure.quantity} мл` : undefined }
  }

  const suggestion = await askModel(photo, false)
  if (photo && suggestion?.intent === "label") {
    const decoded = labelResult(suggestion.basis, clean(suggestion.title) || query, measure, category)
    if (decoded) return decoded
  }
  if (suggestion?.intent === "question") return { kind: "question", message: "Похоже, это вопрос или план. Напиши, что уже съел, если хочешь записать." }
  const estimate = await estimateMeal(photo ? respectPhotoCaption(suggestion, text) : suggestion, measure, category, photo)
  if (estimate) return estimate
  if (photo && query && suggestion) {
    const captionEstimate = await estimateMeal(await askModel(undefined, false), measure, category)
    if (captionEstimate) return captionEstimate
  }
  const questionText = suggestion?.intent === "clarify" && typeof suggestion.message === "string" ? suggestion.message.trim().slice(0, 170) : ""
  const clarification = photo && /грамм|взвес|(?:^|\s)(?:вес|масс)/iu.test(questionText)
    ? "Что ты ел на фото? Напиши название блюда или что было на тарелке." : questionText
  const message = clarification || (!suggestion ? "Не получил ответ от помощника. Можешь повторить, ввести КБЖУ вручную или сохранить фото и описание."
    : photo ? "Не разобрал, что на фото. Напиши название блюда или пришли снимок сверху при хорошем свете."
    : "Не разобрал, что записать. Напиши название блюда своими словами.")
  return draft(message)
}
