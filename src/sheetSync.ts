import type { DayPlan, Exercise, JournalEntry, Meal, MealSource, Preferences, Weight, Workout } from "./journal"
import { defaultPreferences, knownNutrition, nutritionFields } from "./journal"

export type SheetMode = "disabled" | "snapshot" | "live"
export interface SheetStatus { mode: SheetMode; scope?: string; capturedAt?: string }
export interface SheetIssue { tab: string; row?: number; message: string }
export interface SheetConflict {
  key: string; token: string; reason: string; app: string; sheet: string
  fields: Array<{ label: string; app: string; sheet: string }>
}
export interface SheetChoice { token: string; side: "app" | "sheet" | "detach" }
type Baseline = Record<string, { value: Record<string, unknown>; detached?: boolean }>
export interface SheetState {
  scope: string; baseline: Baseline; automatic: boolean; checkedAt: string; syncedRevision: number
  issues: SheetIssue[]; conflicts: SheetConflict[]; imported: number; sent: number; pending: number
}

type MealValue = Pick<Meal, "date" | "title" | "category" | "portionText" | "grams" | "notes"> & Meal["nutrition"] & {
  source: MealSource["kind"]; estimated: boolean; url: string
}
type Entity =
  | { kind: "meal"; id: string; value: MealValue }
  | { kind: "workout"; id: string; value: Omit<Workout, "id" | "kind" | "time" | "exercises"> }
  | { kind: "exercise"; id: string; value: Omit<Exercise, "id"> & { date: string; workoutId: string } }
  | { kind: "weight"; id: string; value: Omit<Weight, "id" | "kind"> }
  | { kind: "day"; id: string; value: DayPlan }
  | { kind: "pref"; id: string; value: { min: number; max: number } | { value: number | null } }

export interface SyncResult {
  scope: string; mode: SheetMode; baseline: Baseline; issues: SheetIssue[]; conflicts: SheetConflict[]
  imported: number; sent: number; pending: number; entities: Entity[]
}
type Data = { entries: JournalEntry[]; plans: DayPlan[]; preferences?: Preferences }

export async function sheetsStatus(): Promise<SheetStatus> {
  const response = await fetch("/api/sheets/status", { cache: "no-store" })
  if (!response.ok || !response.headers.get("content-type")?.startsWith("application/json")) return { mode: "disabled" }
  return response.json()
}

export async function exchangeSheets(data: Data, state: SheetState | undefined, write: boolean, choices?: Record<string, SheetChoice>) {
  const entries = data.entries.map(entry => {
    if (entry.kind !== "meal") return entry
    const { photo: _photo, photos: _photos, ...value } = entry
    return value
  })
  const response = await fetch("/api/sheets/sync", {
    method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(90000),
    body: JSON.stringify({ journal: { entries, plans: data.plans, preferences: data.preferences }, state, write, choices }),
  })
  const result = await response.json()
  if (!response.ok) throw Error(result.error ?? "Не удалось завершить обмен.")
  return result as SyncResult
}

export function applySheetEntities(data: Data, entities: Entity[]) {
  const entries = new Map(data.entries.map(item => [item.id, item]))
  const preferences: Preferences = { ...(data.preferences ?? defaultPreferences), kcal: { ...(data.preferences ?? defaultPreferences).kcal } }
  const plans = new Map(data.plans.map(item => [item.date, item]))
  const exercises = new Map<string, Exercise[]>()
  for (const entity of entities) {
    const { id } = entity
    const previous = entries.get(id)
    if (entity.kind === "meal") {
      const { kcal, protein, fat, carbs, source, estimated, url, ...value } = entity.value
      const old = previous?.kind === "meal" ? previous : undefined
      const nutrition = { kcal, protein, fat, carbs }
      const appEstimate = old?.source?.kind === "estimate" && source === "manual" && estimated
      const sameCalculation = old && old.title === value.title && old.grams === value.grams &&
        old.source && (old.source.kind === source || appEstimate) && (old.source.url ?? "") === url &&
        nutritionFields.every(({ key }) => old.nutrition[key] === nutrition[key])
      entries.set(id, { ...old, ...value, id, kind: "meal", time: old?.time ?? "", nutrition,
        nutritionPending: knownNutrition(nutrition) ? undefined : old?.nutritionPending,
        source: { kind: sameCalculation && appEstimate ? "estimate" : source, estimated, url: url || undefined, photoIsLabel: old?.source?.photoIsLabel,
          estimatedPortion: sameCalculation ? old.source?.estimatedPortion : undefined,
          photoEstimate: sameCalculation ? old.source?.photoEstimate : undefined,
          evidence: sameCalculation ? old.source?.evidence : undefined } })
    } else if (entity.kind === "workout") {
      const old = previous?.kind === "workout" ? previous : undefined
      entries.set(id, { ...old, ...entity.value, id, kind: "workout", time: old?.time ?? "" })
    } else if (entity.kind === "weight") {
      entries.set(id, { ...previous, ...entity.value, id, kind: "weight" })
    } else if (entity.kind === "exercise") {
      const { workoutId, date: _date, ...exercise } = entity.value
      const existing = exercises.get(workoutId) ?? []
      exercises.set(workoutId, [...existing, { ...exercise, id }])
    } else if (entity.kind === "day") {
      plans.set(id, entity.value)
    } else if ("min" in entity.value) {
      preferences.proteinMin = entity.value.min
      preferences.proteinMax = entity.value.max
    } else {
      const value = entity.value.value
      if (id === "initialWeight" || id === "targetWeight") preferences[id] = value
      else if (id === "fat" && value !== null) preferences.fat = value
      else if ((id === "ordinary" || id === "training" || id === "heavy") && value !== null) preferences.kcal[id] = value
    }
  }
  for (const [id, items] of exercises) {
    const workout = entries.get(id)
    if (workout?.kind === "workout") {
      const existing = new Map((workout.exercises ?? []).map(item => [item.id, item]))
      for (const item of items) existing.set(item.id, { ...existing.get(item.id), ...item })
      entries.set(id, { ...workout, exercises: [...existing.values()] })
    }
  }
  return { entries: [...entries.values()], plans: [...plans.values()], preferences }
}
