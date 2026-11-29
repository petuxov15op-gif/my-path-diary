import { ingredients, restaurants } from "./nutrition-catalog.mjs"

const kinds = new Set(["barcode", "ingredient", "menu"])
const barcodePattern = /^(?:\d{8}|\d{12,14})$/
const nutrients = ["kcal", "protein", "fat", "carbs"]
const amount = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null
const hasValues = nutrition => nutrients.some(key => nutrition[key] !== null)
const clean = value => typeof value === "string" ? value.trim() : ""
const words = value => value.toLowerCase().replaceAll("ё", "е").match(/[\p{L}\p{N}]+/gu) ?? []

export function parseNutritionQuery(kind, query) {
  const value = clean(query)
  if (!kinds.has(kind) || !value || value.length > 160 || (kind === "barcode" ? !barcodePattern.test(value) : !words(value).length)) return null
  return { kind, query: value }
}

export function calculateNutrition(basis, quantity) {
  if (!basis?.nutrition || typeof quantity !== "number" || !Number.isFinite(quantity) || quantity <= 0) return null
  const metric = basis.kind === "per100g" || basis.kind === "per100ml"
  if (!metric && basis.kind !== "serving" && basis.kind !== "package") return null
  if (quantity > (metric ? 100000 : 1000) || (basis.grams != null && !(amount(basis.grams) > 0))) return null
  const grams = basis.kind === "per100g" ? quantity : basis.kind === "per100ml" || basis.grams == null ? null : basis.grams * quantity
  if (grams !== null && (!Number.isFinite(grams) || grams > 100000)) return null
  const factor = metric ? quantity / 100 : quantity
  const nutrition = Object.fromEntries(nutrients.map(key => {
    const value = amount(basis.nutrition[key])
    const scaled = value === null ? null : amount(Math.round(value * factor * 100) / 100)
    return [key, scaled]
  }))
  if (!hasValues(nutrition)) return null
  return { grams: grams === null ? null : Math.round(grams * 100) / 100, nutrition }
}

async function readBarcode(code, fetcher) {
  const endpoint = new URL(`https://world.openfoodfacts.org/api/v3/product/${code}`)
  endpoint.searchParams.set("fields", "code,product_name,product_name_ru,brands,quantity,product_quantity_unit,serving_size,serving_quantity,serving_quantity_unit,nutriments")
  const response = await fetcher(endpoint, {
    headers: { "User-Agent": "MoyPutPersonalJournal/0.1 (personal nutrition diary)", Accept: "application/json" },
    signal: AbortSignal.timeout(8000), redirect: "error",
  })
  if (!response.ok && response.status !== 404) throw Error("Open Food Facts unavailable")
  const result = await response.json()
  if (result.status === "failure" && result.result?.id === "product_not_found") return []
  const item = result.product
  const exactCode = clean(item?.code || result.code)
  if (!response.ok || result.status !== "success" || result.result?.id !== "product_found" || !item ||
    !barcodePattern.test(exactCode) || exactCode.padStart(14, "0") !== code.padStart(14, "0")) {
    throw Error("Unverified barcode response")
  }
  const title = clean(item.product_name_ru) || clean(item.product_name)
  const name = clean(item.brands)
  const size = clean(item.quantity)
  const serving = clean(item.serving_size)
  const unitOf = value => /^(?:g|kg|mg|oz|lb)$/i.test(value) ? "g" : /^(?:ml|cl|dl|l|fl\s*oz)$/i.test(value) ? "ml" : null
  const declaredUnit = label => unitOf(clean(label).match(/\d\s*(fl\s*oz|[a-z]+)\b/i)?.[1] ?? "")
  const packUnit = unitOf(item.product_quantity_unit || "") ?? declaredUnit(size)
  const servingUnit = unitOf(item.serving_quantity_unit || "") ?? declaredUnit(serving)
  const matchingUnit = packUnit && servingUnit && packUnit !== servingUnit ? null : packUnit ?? servingUnit
  const servingGrams = item.serving_quantity_unit === "g" && amount(item.serving_quantity) > 0 ? item.serving_quantity : null
  const keys = { kcal: "energy-kcal", protein: "proteins", fat: "fat", carbs: "carbohydrates" }
  const read = suffix => Object.fromEntries(nutrients.map(key => [key, amount(item.nutriments?.[`${keys[key]}_${suffix}`])]))
  const bases = matchingUnit ? [{ kind: matchingUnit === "ml" ? "per100ml" : "per100g", nutrition: read("100g") }] : []
  if (serving) bases.push({ kind: "serving", nutrition: read("serving"), label: serving, grams: servingGrams })
  return [{
    id: `off-${exactCode}`, title, variant: [name, size].filter(Boolean).join(" · "), barcode: code,
    source: { label: "Open Food Facts · данные базы", url: `https://world.openfoodfacts.org/product/${exactCode}` },
    bases: bases.filter(basis => hasValues(basis.nutrition)),
  }]
}

function searchCatalog(catalog, query) {
  const tokens = words(query)
  // Whole words and explicit aliases keep different ingredients and menu variants distinct.
  return catalog.filter(item => {
    const terms = new Set(words([item.title, item.variant, ...item.aliases].join(" ")))
    return tokens.every(token => terms.has(token))
  }).map(({ aliases: _aliases, ...item }) => item)
}

export async function lookupNutrition({ kind, query }, fetcher = fetch) {
  if (kind === "barcode") return readBarcode(query, fetcher)
  return searchCatalog(kind === "ingredient" ? ingredients : restaurants, query)
}
