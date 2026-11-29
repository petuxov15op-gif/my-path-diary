import { useState } from "react"
import { normalizeProduct, number, resizeMeal } from "./journal"
import type { Meal, MealTemplate, Product } from "./journal"
import { EntryPhoto, Icon } from "./Visuals"

function Quantity({ item }: { item: MealTemplate }) {
  const values = [
    item.grams === null ? "" : `${number(item.grams)} г`,
    item.nutrition.kcal === null ? "" : `${number(item.nutrition.kcal)} ккал`,
  ].filter(Boolean)
  return <small>{values.join(" · ") || "Количество и КБЖУ не указаны"}</small>
}

export function RepeatFoods({ yesterday, products, initialQuery, yesterdayOnly, onPick, onBack }: {
  yesterday: Meal[]; products: Product[]; initialQuery: string; yesterdayOnly: boolean
  onPick: (template: MealTemplate) => void; onBack: () => void
}) {
  const [query, setQuery] = useState(initialQuery)
  const tokens = normalizeProduct(query).split(" ").filter(Boolean)
  const match = (item: MealTemplate | Product) => {
    const label = normalizeProduct(`${item.title} ${item.variant ?? ""} ${item.barcode ?? ""}`)
    return tokens.every(token => label.includes(token))
  }
  const previous = yesterday.filter(match)
  const saved = yesterdayOnly ? [] : products.filter(match).sort((a, b) => a.title.localeCompare(b.title, "ru"))

  return <div className="jp-form">
    <button type="button" className="jp-back" onClick={onBack}><Icon name="left" size={16}/>Вернуться к записи</button>
    <label className="jp-field"><span>Продукт или штрихкод</span>
      <input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Например, батончик" autoFocus/>
    </label>
    {previous.length > 0 && <section className="jp-repeat-list" aria-label="За предыдущий день">
      <h3>За предыдущий день</h3>
      {previous.map(item => <button type="button" key={item.id} className="jp-repeat-item" onClick={() => onPick(item)}>
        <span><strong>{item.title || "Приём пищи"}</strong>{item.variant && <small>{item.variant}</small>}
          <small>{item.category} · {item.time}</small><Quantity item={item}/></span>
        <Icon name="right" size={17}/>
      </button>)}
    </section>}
    {saved.length > 0 && <section className="jp-repeat-list" aria-label="Моя база продуктов">
      <h3>Моя база продуктов</h3>
      {saved.map(product => {
        const template: MealTemplate = { ...product, category: "Обед", productId: product.id }
        return <div key={product.id} className="jp-repeat-card">
          <button type="button" className="jp-repeat-item" onClick={() => onPick(template)}>
            {product.labelPhoto && <EntryPhoto className="jp-repeat-label" photo={product.labelPhoto} alt="Этикетка"/>}
            <span><strong>{product.title}</strong>{product.variant && <small>{product.variant}</small>}
              {product.barcode && <small>Штрихкод {product.barcode}</small>}<Quantity item={template}/></span>
            <Icon name="right" size={17}/>
          </button>
          {product.portions.some(grams => grams !== product.grams) && <div className="jp-portions">
            {product.portions.filter(grams => grams !== product.grams).map(grams =>
              <button key={grams} type="button" onClick={() => {
                if (product.grams) onPick(resizeMeal(template, grams))
              }} disabled={!product.grams} aria-label={`${product.title}, выбрать порцию ${number(grams)} г`}>{number(grams)} г</button>)}
          </div>}
        </div>
      })}
    </section>}
    {!previous.length && !saved.length && <p className="jp-empty" role="status">
      {yesterdayOnly ? "За предыдущий день такого продукта нет. Проверь название или внеси его вручную."
        : "Совпадений нет. Продукт можно добавить вручную и запомнить в своей базе."}
    </p>}
  </div>
}

