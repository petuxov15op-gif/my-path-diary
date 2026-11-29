import assert from "node:assert/strict"
import test from "node:test"
import { analyzeIntake, extractLabel, readIntakeRequest } from "./intake.mjs"

test("съеденное с точным источником считается по указанному виду и порции", async () => {
  const food = text => analyzeIntake({ section: "food", text }, { model: async () => null })
  const cooked = await food("На обед съел 250 г варёного риса")
  const dry = await food("Съел 250 г сухого риса")
  assert.equal(cooked.nutrition.kcal, 325)
  assert.equal(dry.nutrition.kcal, 912.5)
  for (const text of ["Съел 250 г риса", "Съел рис 250 г и 50 г масла", "Съел 250 г риса с маслом", "Съел варёный рис"]) {
    const result = await food(text)
    assert.equal(result.kind, "mealDraft", text)
    assert.equal(result.nutrition, undefined)
  }
  for (const text of ["Буду есть 250 г варёного риса", "Сколько калорий в 250 г варёного риса?", "Не съел 250 г варёного риса"]) {
    assert.equal((await food(text)).kind, "question", text)
  }
  assert.deepEqual(await food("Съел банана 150 г как вчера"), { kind: "repeat", query: "банан", grams: 150, category: "Обед" })
})

test("без веса фото даёт помеченную оценку, а совпавшая позиция берёт калории из базы", async () => {
  const model = async () => ({ intent: "meal", title: "Рис", items: [{ name: "рис варёный", amount: 200, kcal: 500 }] })
  const result = await analyzeIntake({ section: "food", text: "", photo: "test" }, { model })
  assert.equal(result.kind, "meal")
  assert.equal(result.grams, 200)
  assert.equal(result.nutrition.kcal, 260)
  assert.deepEqual(result.source, { kind: "estimate", estimated: true, estimatedPortion: true, photoEstimate: true })
  const withCaption = await analyzeIntake({ section: "food", text: "250 г варёного риса", photo: "test" }, { model })
  assert.equal(withCaption.nutrition.kcal, 325)
  assert.equal(readIntakeRequest({ section: "food", photo: "http://localhost/image" }), null)
})

test("оценка сохраняет явно названный вес, а частично съеденную порцию берёт из смысла", async () => {
  const model = async () => ({ intent: "meal", title: "Макароны с сыром", items: [
    { name: "макароны с сыром", amount: 150, kcal: 200, fat: 8, protein: 8, carbs: 25 },
  ] })
  const photo = text => analyzeIntake({ section: "food", text, photo: "test" }, { model })
  const explicit = await photo("Съел 240 г накaрон с сыром")
  assert.equal(explicit.grams, 240)
  assert.equal(explicit.nutrition.kcal, 480)
  assert.equal(explicit.source.estimatedPortion, false)
  assert.equal((await photo("Было 300 г, съел половину")).grams, 150)
  const unclear = await analyzeIntake({ section: "food", text: "", photo: "test" }, { model: async () => ({ intent: "clarify", message: "Что это за блюдо?", items: [] }) })
  assert.equal(unclear.kind, "mealDraft")
  assert.equal(unclear.message, "Что это за блюдо?")
  const askedForWeight = await analyzeIntake({ section: "food", text: "", photo: "test" }, { model: async () => ({ intent: "clarify", message: "Сколько граммов в порции?", items: [] }) })
  assert.equal(askedForWeight.message, "Что ты ел на фото? Напиши название блюда или что было на тарелке.")
})

test("подпись к фото исключает оставленные продукты даже при смешанной оценке модели", async () => {
  const model = async () => ({ intent: "meal", title: "Куриная грудка с овощами", items: [
    { name: "куриная грудка запечённая", amount: 120 },
    { name: "рис варёный", amount: 120 },
    { name: "огурец", amount: 60, kcal: 15, protein: 0.7, fat: 0.2, carbs: 3.6 },
  ] })
  for (const text of ["Съел только курицу. Рис и овощи оставил.", "Куриная грудка, рис и овощи оставил."]) {
    const result = await analyzeIntake({ section: "food", text, photo: "test" }, { model })
    assert.equal(result.grams, 120)
    assert.equal(result.components, "куриная грудка запечённая")
    assert.equal(result.nutrition.kcal, 200)
  }
})

test("этикетка требует читаемой базы и изолированных цифр", async () => {
  const lines = ["Пищевая ценность на 100 г", "Белки 10 г", "Жиры 5 г", "165 ккал"]
  assert.deepEqual(extractLabel(lines), { kind: "per100g", nutrition: { kcal: 165, protein: 10, fat: 5, carbs: null } })
  assert.equal(extractLabel(lines.slice(1)), null)
  assert.equal(extractLabel([...lines, "На 1 порцию 20 г"]), null)
  assert.deepEqual(extractLabel(["Пищевая ценность на упаковку (280 г)", "315 ккал", "Белки 14 г", "Жиры 11 г", "Углеводы 40 г"]),
    { kind: "package", grams: 280, nutrition: { kcal: 315, protein: 14, fat: 11, carbs: 40 } })
  const input = { section: "food", text: "Батончик, съел 50 г", photo: "test", label: true }
  const result = await analyzeIntake(input, { ocr: async () => lines })
  assert.equal(result.kind, "label")
  assert.equal(result.quantity, 50)
  assert.equal(result.basis.nutrition.kcal, 165)
  const blurry = await analyzeIntake(input, { ocr: async () => [], model: async () => null })
  assert.equal(blurry.kind, "mealDraft")
  assert.match(blurry.message, /крупным планом/)
})

test("в свободном тексте о тренировке и весе пропуски сохраняются", async () => {
  const training = text => analyzeIntake({ section: "training", text })
  const lift = await training("Сделал жим лёжа 3 по 8 с 60 кг")
  assert.deepEqual(lift.exercises, [{ name: "жим лёжа", sets: 3, reps: "8", kilograms: 60, minutes: null }])
  assert.equal(lift.minutes, null)
  assert.equal((await training("Сделал жим лёжа 3 по 8")).exercises[0].kilograms, null)
  assert.deepEqual(await training("утром вес 83,4 кг"), { kind: "weight", kilograms: 83.4, context: "morning" })
  assert.deepEqual(await training("вес 83,4 кг"), { kind: "weight", kilograms: 83.4, context: "morning" })
  assert.deepEqual(await training("Мой вес сегодня 86.300"), { kind: "weight", kilograms: 86.3, context: "morning" })
  assert.deepEqual(await training("вес после тренировки: 86,315 кг"), { kind: "weight", kilograms: 86.315, context: "after" })
})

test("масса из подписи и КБЖУ с упаковки остаются отдельными величинами до сверки", async () => {
  const input = { section: "food", text: "Пюре с фрикадельками масса 280", photo: "test" }
  const model = async () => ({ intent: "label", title: "Пюре с фрикадельками", basis: { kind: "package", grams: 280,
    nutrition: { kcal: 315, protein: null, fat: null, carbs: null } } })
  const ocr = async () => []
  const result = await analyzeIntake(input, { model, ocr })
  assert.equal(result.kind, "label")
  assert.equal(result.quantity, 280)
  assert.equal(result.basis.nutrition.kcal, 315)
  assert.equal(result.basis.nutrition.protein, null)
  const draft = await analyzeIntake(input, { model: async () => null, ocr })
  assert.equal(draft.grams, 280)
  assert.doesNotMatch(draft.title, /масса|280/i)
})
