export const TIME_ZONE = "Asia/Yekaterinburg"
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit" })
const clock = new Intl.DateTimeFormat("ru-RU", { timeZone: TIME_ZONE, hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
const displayDate = new Intl.DateTimeFormat("ru-RU", { timeZone: "UTC", day: "numeric", month: "long" })

export const today = () => calendar.format(new Date())
export const currentTime = () => clock.format(new Date())
export const dateLabel = (date: string) => displayDate.format(new Date(`${date}T12:00:00Z`))
export const number = (value: number) => value.toLocaleString("ru-RU", { maximumFractionDigits: 2 })

export function shiftDate(date: string, days: number) {
  const time = new Date(`${date}T12:00:00Z`)
  time.setUTCDate(time.getUTCDate() + days)
  return time.toISOString().slice(0, 10)
}

export const nutritionFields = [
  { key: "kcal", label: "Калории", unit: "ккал" },
  { key: "protein", label: "Белки", unit: "г" },
  { key: "fat", label: "Жиры", unit: "г" },
  { key: "carbs", label: "Углеводы", unit: "г" },
] as const
export type Nutrient = typeof nutritionFields[number]["key"]
export type Nutrition = Record<Nutrient, number | null>

export const mealTypes = ["Завтрак", "Обед", "Ужин", "Перекус", "Напиток"] as const
export type MealType = typeof mealTypes[number]
export const dayTypes = { ordinary: "Обычный день", training: "Тренировочный день", heavy: "Тяжёлый монтаж" } as const
export type DayType = keyof typeof dayTypes
export interface DayPlan { date: string; type: DayType; customKcal: number | null }

export interface Preferences {
  kcal: Record<DayType, number>
  proteinMin: number
  proteinMax: number
  fat: number
  initialWeight: number | null
  targetWeight: number | null
}

export const defaultPreferences: Preferences = {
  kcal: { ordinary: 2300, training: 2500, heavy: 2600 },
  proteinMin: 140, proteinMax: 150, fat: 70, initialWeight: null, targetWeight: null,
}

export function nutritionGoals(preferences: Preferences, plan?: DayPlan) {
  const kcal = plan?.customKcal ?? preferences.kcal[plan?.type ?? "ordinary"]
  const protein = (preferences.proteinMin + preferences.proteinMax) / 2
  return {
    kcal, protein: preferences.proteinMax, fat: preferences.fat,
    carbs: Math.max(0, Math.round((kcal - protein * 4 - preferences.fat * 9) / 4)),
  }
}

export const nutritionSources = { manual: "Введено вручную", label: "По этикетке", link: "По ссылке", estimate: "Оценка приложения" } as const
export type SourceKind = keyof typeof nutritionSources
export interface NutritionBasis {
  kind: "per100g" | "per100ml" | "serving" | "package"
  nutrition: Nutrition
  label?: string
  grams?: number | null
}
export interface NutritionEvidence {
  label: string
  basis: NutritionBasis
  quantity: number
  byWeight?: boolean
}
export interface MealSource {
  kind: SourceKind; estimated: boolean; url?: string; photoIsLabel?: boolean; evidence?: NutritionEvidence
  estimatedPortion?: boolean; photoEstimate?: boolean
}

export const weightContexts = {
  morning: "Утреннее взвешивание",
  before: "До тренировки",
  after: "После тренировки",
} as const
export type WeightContext = keyof typeof weightContexts
export type Section = "food" | "training"

interface RecordBase {
  id: string
  date: string
  time: string
  notes: string
  recordedAt?: number
}

export interface Meal extends RecordBase {
  kind: "meal"
  title: string
  category: MealType
  grams: number | null
  nutrition: Nutrition
  photo?: Blob | string
  photos?: Blob[]
  source?: MealSource
  variant?: string
  barcode?: string
  productId?: string
  portionText?: string
  nutritionPending?: string
}

export interface Product extends Pick<Meal, "title" | "variant" | "barcode" | "grams" | "nutrition" | "source" | "portionText"> {
  id: string
  labelPhoto?: Meal["photo"]
  portions: number[]
}

export type MealTemplate = Pick<Meal, "title" | "category" | "grams" | "nutrition" | "source" | "variant" | "barcode" | "productId" | "portionText" | "nutritionPending">

export const workoutTypes = { solo: "Самостоятельная", coach: "С тренером", other: "Другая" } as const
export const workoutStatuses = { open: "В процессе", completed: "Завершена" } as const
export type WorkoutType = keyof typeof workoutTypes
export type WorkoutStatus = keyof typeof workoutStatuses

export interface Exercise {
  id: string
  name: string
  sets: number | null
  reps: string
  kilograms: number | null
  minutes: number | null
  category?: string
  equipment?: string
  notes?: string
}

export interface Workout extends RecordBase {
  kind: "workout"
  title: string
  minutes: number | null
  type?: WorkoutType
  status?: WorkoutStatus
  cardioMinutes?: number | null
  beforeKg?: number | null
  afterKg?: number | null
  exercises?: Exercise[]
}

export interface Weight extends RecordBase {
  kind: "weight"
  kilograms: number
  context: WeightContext
}

export type JournalEntry = Meal | Workout | Weight

export function isMeal(entry: JournalEntry): entry is Meal {
  return entry.kind === "meal"
}

export function dailyNutrition(entries: Meal[], key: Nutrient) {
  const known = entries.flatMap(entry => {
    const value = entry.nutrition[key]
    return value === null ? [] : [value]
  })
  return {
    total: known.length ? known.reduce((sum, value) => sum + value, 0) : null,
    partial: known.length < entries.length,
    estimated: entries.some(entry => entry.source?.estimated && entry.nutrition[key] !== null),
  }
}

export function normalizeProduct(value: string | undefined) {
  return (value ?? "").trim().toLocaleLowerCase("ru").replaceAll("ё", "е").replace(/\s+/g, " ")
}

export function knownNutrition(nutrition: Nutrition) {
  return nutritionFields.some(({ key }) => nutrition[key] !== null)
}

export function scaleNutrient(value: number | null, from: number, to: number) {
  return value === null ? null : Math.round(value * to / from * 100) / 100
}

export function scaleNutrition(nutrition: Nutrition, from: number, to: number): Nutrition {
  return {
    kcal: scaleNutrient(nutrition.kcal, from, to), protein: scaleNutrient(nutrition.protein, from, to),
    fat: scaleNutrient(nutrition.fat, from, to), carbs: scaleNutrient(nutrition.carbs, from, to),
  }
}

export function resizeMeal(template: MealTemplate, grams: number): MealTemplate {
  const evidence = template.source?.evidence
  if (evidence && template.source) {
    const basisGrams = evidence.basis.kind === "per100g" ? 100 : evidence.basis.grams
    if (basisGrams) return { ...template, grams, portionText: undefined,
      nutrition: scaleNutrition(evidence.basis.nutrition, basisGrams, grams),
      source: { ...template.source, evidence: { ...evidence, quantity: grams, byWeight: true } } }
  }
  return template.grams ? { ...template, grams, nutrition: scaleNutrition(template.nutrition, template.grams, grams) } : template
}

export function rememberProduct(meal: Meal, products: Product[]): Product {
  const sameName = (item: Product) => normalizeProduct(item.title) === normalizeProduct(meal.title) &&
    normalizeProduct(item.variant) === normalizeProduct(meal.variant)
  const existing = products.find(item => meal.barcode && item.barcode === meal.barcode) ??
    products.find(item => item.id === meal.productId && sameName(item) &&
      (!meal.barcode || !item.barcode || meal.barcode === item.barcode)) ??
    products.find(item => sameName(item) && !item.barcode && !meal.barcode)
  const used = existing?.portions ?? []
  return {
    id: existing?.id ?? crypto.randomUUID(), title: meal.title, variant: meal.variant,
    barcode: meal.barcode || existing?.barcode, grams: meal.grams, nutrition: meal.nutrition, source: meal.source, portionText: meal.portionText,
    labelPhoto: meal.source?.photoIsLabel ? meal.photo ?? existing?.labelPhoto : existing?.labelPhoto,
    portions: meal.grams === null || used.includes(meal.grams) ? used : [...used, meal.grams],
  }
}

export function morningWeight(entries: JournalEntry[]) {
  return orderByTime(entries).find((entry): entry is Weight => entry.kind === "weight" && entry.context === "morning")
}

export function exerciseHistory(entries: JournalEntry[], name: string, until: string, equipment?: string) {
  const key = normalizeProduct(name)
  const gear = normalizeProduct(equipment)
  if (!key) return []
  return entries.flatMap(entry => {
    if (entry.kind !== "workout" || entry.date > until) return []
    return (entry.exercises ?? []).filter(exercise => normalizeProduct(exercise.name) === key &&
      (!gear || normalizeProduct(exercise.equipment) === gear)).map(exercise => ({ date: entry.date, time: entry.time, exercise }))
  }).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time))
}

export function orderByTime<T extends JournalEntry>(entries: T[]) {
  return [...entries].sort((a, b) => b.time.localeCompare(a.time) ||
    (b.recordedAt ?? 0) - (a.recordedAt ?? 0) || a.id.localeCompare(b.id))
}
