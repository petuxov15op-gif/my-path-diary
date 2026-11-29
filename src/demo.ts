import { defaultPreferences, shiftDate } from "./journal"
import type { JournalEntry, Meal, Product, Weight, Workout } from "./journal"

const bar: Product = {
  id: "demo-product-bar", title: "Батончик к чаю", variant: "Шоколадный", grams: 45,
  nutrition: { kcal: 111, protein: 6, fat: 6, carbs: 3 }, source: { kind: "label", estimated: false }, portions: [45],
}

export function exampleJournal(date: string) {
  return {
    entries: exampleEntries(date),
    products: [bar],
    plans: [],
    preferences: { ...defaultPreferences, initialWeight: 90, targetWeight: 75 },
  }
}

export function exampleEntries(date: string): JournalEntry[] {
  const meals: Meal[] = [
    {
      id: "demo-lunch", kind: "meal", date, time: "13:20", title: "Рис с курицей", category: "Обед",
      grams: 340, nutrition: { kcal: 608, protein: 44, fat: 18, carbs: 68 },
      notes: "Рис, курица и овощи.", photo: "/demo/lunch.jpg",
    },
    {
      id: "demo-breakfast", kind: "meal", date, time: "09:10", title: "Тост с яйцами", category: "Завтрак",
      grams: 160, nutrition: { kcal: 365, protein: 21, fat: 15, carbs: 41 },
      notes: "", photo: "/demo/breakfast.jpg",
    },
    {
      id: "demo-snack", kind: "meal", date, time: "15:45", title: "Батончик к чаю", category: "Перекус",
      variant: bar.variant, grams: bar.grams, nutrition: bar.nutrition, source: bar.source,
      notes: "Одна упаковка.", photo: "/demo/snack.jpg", productId: bar.id,
    },
  ]
  const pastMeals: Meal[] = [1910, 2060, 1770, 2220, 1940, 1959].map((kcal, index) => ({
    kind: "meal", id: `demo-meal-${index}`, date: shiftDate(date, index - 6), time: "19:00",
    title: "Сводка питания", category: "Ужин", grams: null, notes: "",
    nutrition: { kcal, protein: null, fat: null, carbs: null },
  }))
  const weights: Weight[] = [87.2, 87, 87.15, 86.75, 86.82, 86.4, 86.1].map((kilograms, index) => ({
    kind: "weight", id: `demo-weight-${index}`, date: shiftDate(date, index - 6),
    time: "08:35", notes: "", context: "morning", kilograms,
  }))
  const pastWorkouts: Workout[] = ["3/3/2", "4/3/3"].map((reps, index) => ({
    kind: "workout", id: `demo-workout-${index}`, date: shiftDate(date, index * 2 - 5), time: "12:10", title: "Тренировка в зале",
    minutes: 45, type: "coach", status: "completed", notes: "",
    exercises: [{ id: `demo-pullups-${index}`, name: "Подтягивания", sets: 3, reps, kilograms: null, minutes: null }],
  }))
  return [...meals, ...pastMeals, ...weights, ...pastWorkouts, {
    ...meals[2], id: "demo-yesterday-snack", date: shiftDate(date, -1),
  }, {
    id: "demo-training", kind: "workout", date, time: "12:10",
    title: "Тренировка в зале", minutes: 45, type: "coach", status: "open", cardioMinutes: 25,
    notes: "Разминка и силовые упражнения.",
    exercises: [{ id: "demo-exercise", name: "Подтягивания", sets: 3, reps: "5/3/3", kilograms: null, minutes: null }],
  }]
}
