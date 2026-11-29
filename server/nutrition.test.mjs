import assert from "node:assert/strict"
import test from "node:test"
import { calculateNutrition, lookupNutrition, parseNutritionQuery } from "./nutrition.mjs"

test("barcode lookup checks the code and keeps missing nutrients blank", async () => {
  const query = parseNutritionQuery("barcode", " 3017624010701 ")
  const found = {
    status: "success", result: { id: "product_found" }, code: "3017624010701",
    product: { product_name: "Nutella", quantity: "400 g", product_quantity_unit: "g",
      nutriments: { "energy-kcal_100g": 539, proteins_100g: 6.3, fat_100g: 30.9, carbohydrates_100g: 57.5 } },
  }
  const [item] = await lookupNutrition(query, async url => {
    assert.equal(url.origin + url.pathname, "https://world.openfoodfacts.org/api/v3/product/3017624010701")
    return Response.json(found)
  })
  assert.equal(item.title, "Nutella")
  assert.deepEqual(calculateNutrition(item.bases[0], 30), { grams: 30, nutrition: { kcal: 161.7, protein: 1.89, fat: 9.27, carbs: 17.25 } })
  delete found.product.nutriments.carbohydrates_100g
  const [partial] = await lookupNutrition(query, async () => Response.json(found))
  assert.equal(calculateNutrition(partial.bases[0], 30).nutrition.carbs, null)
  found.code = "3017624010702"
  await assert.rejects(lookupNutrition(query, async () => Response.json(found)), /Unverified barcode/)
})

test("missing products differ from network errors and ambiguous nutrition units", async () => {
  const query = parseNutritionQuery("barcode", "2096312472589")
  assert.deepEqual(await lookupNutrition(query, async () => Response.json({ status: "failure", result: { id: "product_not_found" } }, { status: 404 })), [])
  await assert.rejects(lookupNutrition(query, async () => new Response("Unavailable", { status: 503 })), /unavailable/)
  const found = {
    status: "success", result: { id: "product_found" }, code: query.query,
    product: { product_name: "Тестовый продукт", nutriments: { "energy-kcal_100g": 45 } },
  }
  const [ambiguous] = await lookupNutrition(query, async () => Response.json(found))
  assert.deepEqual(ambiguous.bases, [])
  found.product.product_quantity_unit = "ml"
  const [liquid] = await lookupNutrition(query, async () => Response.json(found))
  assert.equal(liquid.bases[0].kind, "per100ml")
  assert.deepEqual(calculateNutrition(liquid.bases[0], 200), { grams: null, nutrition: { kcal: 90, protein: null, fat: null, carbs: null } })
  assert.equal(parseNutritionQuery("barcode", "https://example.com"), null)
})

test("catalog keeps preparation variants and menu portions distinct", async () => {
  const rice = await lookupNutrition(parseNutritionQuery("ingredient", "рис"))
  assert.deepEqual(rice.map(item => item.id), ["fdc-168877", "fdc-168878"])
  assert.equal(calculateNutrition(rice[1].bases[0], 150).nutrition.kcal, 195)
  assert.equal(calculateNutrition(rice[1].bases[0], 0), null)
  const menu = await lookupNutrition(parseNutritionQuery("menu", "Воппер Burger King"))
  assert.deepEqual(menu.map(item => item.bases[1].grams), [272, 298, 397])
  assert.equal(calculateNutrition(menu[0].bases[0], 272).nutrition.kcal, 707.2)
  assert.equal(calculateNutrition(menu[0].bases[1], 1).nutrition.kcal, 700)
  const conflicting = await lookupNutrition(parseNutritionQuery("menu", "кулёк бургер"))
  assert.equal(conflicting.length, 2)
  assert.ok(conflicting.every(item => item.conflict))
  assert.notEqual(conflicting[0].bases[1].nutrition.fat, conflicting[1].bases[0].nutrition.fat)
  assert.deepEqual(await lookupNutrition(parseNutritionQuery("menu", "бургеры неизвестной сети")), [])
})
