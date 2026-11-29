const values = (kcal, protein, fat, carbs) => ({ kcal, protein, fat, carbs })
const per100g = (kcal, protein, fat, carbs) => ({ kind: "per100g", nutrition: values(kcal, protein, fat, carbs) })
const serving = (grams, kcal, protein, fat, carbs) => ({ kind: "serving", grams, nutrition: values(kcal, protein, fat, carbs) })

const burgerKing = {
  label: "Burger King Россия · таблица от 10.02.2026",
  url: "https://s3.burgerkingrus.ru/default/0001/78/255e0bdb78ebf5b6e9539f92fe84c1d34ebdee44.pdf",
}
const kulek = { label: "KULЁК Россия · официальная таблица", url: "https://kulekfood.ru/assets/pdf/KBGU.pdf" }

export const restaurants = [
  {
    id: "bk-ru-whopper-272g", title: "Воппер", variant: "Burger King · Россия · 272 г", source: burgerKing,
    aliases: ["whopper", "обычный", "классический", "бургер кинг"],
    bases: [per100g(260, 10, 15, 19), serving(272, 700, 27, 42, 53)],
  },
  {
    id: "bk-ru-whopper-298g", title: "Воппер", variant: "Burger King · Россия · 298 г", source: burgerKing,
    aliases: ["whopper", "обычный", "классический", "бургер кинг"],
    bases: [per100g(280, 10, 18, 17), serving(298, 830, 31, 55, 52)],
  },
  {
    id: "bk-ru-grill-double-cheese-whopper", title: "Двойной Воппер с сыром гриль", variant: "Burger King · Россия · 397 г", source: burgerKing,
    aliases: ["whopper", "бургер кинг"],
    bases: [per100g(300, 13, 22, 14), serving(397, 1200, 51, 87, 51)],
  },
  {
    id: "kulek-ru-perch", title: "Судак с соусом Берблан", variant: "KULЁК · Россия", source: kulek,
    aliases: ["кулёк", "kulek"],
    bases: [per100g(85, 9, 4.5, 2), serving(235, 200, 21, 10, 4)],
  },
  {
    id: "kulek-ru-burger-pdf", title: "Кулёк бургер", variant: "KULЁК · Россия", source: kulek,
    aliases: ["kulek", "burger"], conflict: "В карточке блюда и в таблице сети указаны разные БЖУ. Сверь источник у ресторана перед выбором.",
    bases: [per100g(250, 8.5, 19, 13), serving(220, 560, 18, 41, 28)],
  },
  {
    id: "kulek-ru-burger-card", title: "Кулёк бургер", variant: "KULЁК · Россия",
    source: { label: "KULЁК Россия · официальная карточка", url: "https://kulekfood.ru/menu/kulek/kulek-burger/" },
    aliases: ["kulek", "burger"], conflict: "В карточке блюда и в таблице сети указаны разные БЖУ. Сверь источник у ресторана перед выбором.",
    bases: [serving(220, 560, 18, 43, 25)],
  },
]

const fdc = id => ({ label: "USDA FoodData Central · SR Legacy", url: `https://fdc.nal.usda.gov/food-details/${id}/nutrients` })

export const ingredients = [
  {
    id: "fdc-168877", title: "Белый длиннозёрный рис, сухой", variant: "Обогащённый · USDA 168877", source: fdc(168877),
    aliases: ["рис белый длиннозерный сухой сырой", "rice raw dry"], bases: [per100g(365, 7.13, 0.66, 79.95)],
  },
  {
    id: "fdc-168878", title: "Белый длиннозёрный рис, варёный", variant: "Обогащённый · USDA 168878", source: fdc(168878),
    aliases: ["рис белый длиннозерный вареный готовый отварной", "rice cooked"], bases: [per100g(130, 2.69, 0.28, 28.17)],
  },
  {
    id: "fdc-173944", title: "Банан, свежий", variant: "USDA 173944", source: fdc(173944),
    aliases: ["бананы сырой", "banana bananas raw"], bases: [per100g(89, 1.09, 0.33, 22.84)],
  },
  {
    id: "fdc-171688", title: "Яблоко с кожурой, свежее", variant: "USDA 171688", source: fdc(171688),
    aliases: ["яблоки сырое", "apple apples raw"], bases: [per100g(52, 0.26, 0.17, 13.81)],
  },
  {
    id: "fdc-173904", title: "Овсяные хлопья, сухие", variant: "Обычные или быстрого приготовления · USDA 173904", source: fdc(173904),
    aliases: ["овсянка овес сухая геркулес", "oats oatmeal dry"], bases: [per100g(379, 13.15, 6.52, 67.7)],
  },
  {
    id: "fdc-171287", title: "Куриное яйцо целиком, сырое", variant: "Съедобная часть · USDA 171287", source: fdc(171287),
    aliases: ["яйца сырые куриные свежее", "egg eggs raw"], bases: [per100g(143, 12.56, 9.51, 0.72)],
  },
  {
    id: "fdc-171077", title: "Куриная грудка, сырая", variant: "Мясо без кожи и костей · USDA 171077", source: fdc(171077),
    aliases: ["курица курицы филе грудки", "chicken breast raw"], bases: [per100g(120, 22.5, 2.62, 0)],
  },
  {
    id: "fdc-171477", title: "Куриная грудка, запечённая", variant: "Только мясо · USDA 171477", source: fdc(171477),
    aliases: ["курица курицы филе грудки", "chicken breast cooked roasted"], bases: [per100g(165, 31.02, 3.57, 0)],
  },
  {
    id: "fdc-170685", title: "Гречка обжаренная, сухая", variant: "USDA 170685", source: fdc(170685),
    aliases: ["гречневая крупа гречи", "buckwheat dry"], bases: [per100g(346, 11.73, 2.71, 74.95)],
  },
  {
    id: "fdc-170686", title: "Гречка обжаренная, варёная", variant: "USDA 170686", source: fdc(170686),
    aliases: ["гречневая крупа отварная", "buckwheat cooked"], bases: [per100g(92, 3.38, 0.62, 19.94)],
  },
  {
    id: "fdc-171413", title: "Оливковое масло", variant: "Для салатов или готовки · USDA 171413", source: fdc(171413),
    aliases: ["olive oil"], bases: [per100g(884, 0, 100, 0)],
  },
  {
    id: "fdc-171705", title: "Авокадо, свежее", variant: "USDA 171705", source: fdc(171705),
    aliases: ["авокадо сырое", "avocado raw"], bases: [per100g(160, 2, 14.66, 8.53)],
  },
]
