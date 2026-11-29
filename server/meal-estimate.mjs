import { calculateNutrition, lookupNutrition } from "./nutrition.mjs"

const clean = (value, limit = 120) => typeof value === "string" ? value.trim().slice(0, limit) : ""
const finite = (value, minimum, maximum) => Number.isFinite(value) && value >= minimum && value <= maximum
const fields = ["kcal", "protein", "fat", "carbs"]

async function estimateBasis(item, metric) {
  if (metric === "per100g") {
    const found = await lookupNutrition({ kind: "ingredient", query: item.name })
    const basis = found.length === 1 && found[0].bases.find(value => value.kind === metric)
    if (basis) return basis
  }
  const { kcal, protein, fat, carbs } = item
  if (!finite(kcal, 0, 950) || ![protein, fat, carbs].every(value => finite(value, 0, 100)) || protein + fat + carbs > 105) return null
  return { kind: metric, nutrition: { kcal, protein, fat, carbs } }
}

export async function estimateMeal(proposal, measure, category, photo) {
  if (proposal?.intent !== "meal" || !Array.isArray(proposal.items) || proposal.items.length < 1 || proposal.items.length > 8) return null
  const items = proposal.items.map(item => ({ ...item, name: clean(item?.name) }))
  if (items.some(item => !item.name || (!measure || items.length > 1) && !finite(item.amount, 1, 3000))) return null
  const total = items.reduce((sum, item) => sum + (Number.isFinite(item.amount) ? item.amount : 0), 0)
  if (!measure && !finite(total, 1, 3000)) return null
  const metric = measure?.metric ?? "per100g"
  const quantity = measure?.quantity ?? (total >= 20 ? Math.round(total / 10) * 10 : Math.round(total))
  const portions = await Promise.all(items.map(async item => {
    const basis = await estimateBasis(item, metric)
    if (!basis) return null
    const amount = items.length === 1 ? quantity : item.amount / total * quantity
    return calculateNutrition(basis, amount)
  }))
  if (portions.some(portion => !portion)) return null
  const nutrition = Object.fromEntries(fields.map(key => {
    const values = portions.map(portion => portion.nutrition[key])
    if (values.some(value => value === null)) return [key, null]
    const sum = values.reduce((total, value) => total + value, 0)
    return [key, key === "kcal" && sum >= 20 ? Math.round(sum / 5) * 5 : Math.round(sum * 10) / 10]
  }))
  if (nutrition.kcal === null) return null
  const components = items.map(item => item.name).join(", ")
  return { kind: "meal", title: clean(proposal.title, 160) || components.slice(0, 160), category,
    grams: metric === "per100g" ? quantity : null, nutrition, portionText: metric === "per100ml" ? `${quantity} мл` : undefined,
    source: { kind: "estimate", estimated: true, estimatedPortion: !measure || measure.approximate, photoEstimate: Boolean(photo) }, components }
}
