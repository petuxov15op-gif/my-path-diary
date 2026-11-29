import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { DecimalField, parseNumber } from "./Dialog"
import { number, nutritionFields } from "./journal"
import type { MealTemplate, Nutrition, NutritionBasis, NutritionEvidence } from "./journal"
import { Icon } from "./Visuals"

const modes = {
  barcode: { label: "Штрихкод", field: "Штрихкод с упаковки", placeholder: "Например, 3017624010701",
    missing: "В Open Food Facts такого штрихкода нет. Проверь код или добавь цифры с этикетки." },
  ingredient: { label: "Ингредиент", field: "Название ингредиента", placeholder: "Например, рис",
    missing: "В подключённой выборке FoodData Central такого ингредиента нет. Уточни название или найди карточку продукта с КБЖУ." },
  menu: { label: "Меню ресторана", field: "Блюдо и ресторан", placeholder: "Например, Воппер Burger King",
    missing: "В подключённых российских меню такой позиции нет. Уточни сеть, страну и размер или найди официальную карточку блюда." },
}
type Mode = keyof typeof modes
type Item = {
  id: string; title: string; variant?: string; barcode?: string; conflict?: string
  source: { label: string; url: string }; bases: NutritionBasis[]
}
type Portion = { grams: number | null; nutrition: Nutrition }

export function basisLabel(basis: NutritionBasis) {
  if (basis.kind === "per100g") return "На 100 г"
  if (basis.kind === "per100ml") return "На 100 мл"
  const title = basis.kind === "package" ? "На упаковку" : "На порцию"
  return basis.label ? `${title} · ${basis.label}` : basis.grams ? `${title} · ${number(basis.grams)} г` : title
}

function portionDescription(evidence: NutritionEvidence) {
  const { basis, quantity, byWeight } = evidence
  if (byWeight || basis.kind === "per100g") return `${number(quantity)} г`
  if (basis.kind === "per100ml") return `${number(quantity)} мл`
  return `Количество ${basis.kind === "package" ? "упаковок" : "порций"} · ${number(quantity)}`
}

export function NutritionEvidenceLabel({ evidence }: { evidence: NutritionEvidence }) {
  return <span>{evidence.label} · {basisLabel(evidence.basis).toLowerCase()} · {portionDescription(evidence)}</span>
}

function MacroValues({ nutrition }: { nutrition: Nutrition }) {
  return <dl className="jp-food-details jp-lookup-values">{nutritionFields.map(({ key, label, unit }) => <div key={key}>
    <dt>{label}</dt><dd>{nutrition[key] === null ? "—" : `${number(nutrition[key])} ${unit}`}</dd>
  </div>)}</dl>
}

async function nutritionRequest<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await fetch(`/api/nutrition/${path}`, { ...init, cache: "no-store" }).catch(() => {
    throw Error("Сервер поиска сейчас недоступен. Можно вернуться к записи и сохранить черновик.")
  })
  if (!response.headers.get("content-type")?.startsWith("application/json")) {
    throw Error("Сервер поиска сейчас недоступен. Можно вернуться к записи и сохранить черновик.")
  }
  const payload = await response.json()
  if (!response.ok) throw Error(payload.error ?? "Сервер поиска сейчас недоступен.")
  return payload as T
}

export function NutritionLookup({ initial, onBack, onPick, onDraft }: {
  initial: { title: string; barcode: string }; onBack: () => void; onPick: (template: MealTemplate) => void
  onDraft: (template: Pick<MealTemplate, "title" | "variant" | "barcode" | "nutritionPending">) => void
}) {
  const [mode, setMode] = useState<Mode>(initial.barcode ? "barcode" : "ingredient")
  const [query, setQuery] = useState(initial.barcode || initial.title)
  const [items, setItems] = useState<Item[]>()
  const [selected, setSelected] = useState<Item>()
  const [choice, setChoice] = useState("")
  const [quantity, setQuantity] = useState("")
  const [confirmed, setConfirmed] = useState(false)
  const [status, setStatus] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])

  const basis = choice === "" ? undefined : selected?.bases[Number(choice)]
  const amount = parseNumber(quantity)
  const metric = basis?.kind === "per100g" || basis?.kind === "per100ml"
  const validPortion = amount !== null && amount > 0 && amount <= (metric ? 100000 : 1000) &&
    (!basis?.grams || amount * basis.grams <= 100000)
  const quantityLabel = basis?.kind === "per100g" ? "Съедено, г" : basis?.kind === "per100ml" ? "Выпито, мл"
    : basis?.kind === "package" ? "Количество упаковок" : "Количество порций"

  function pick(item?: Item) {
    setSelected(item)
    setChoice(item?.bases.length === 1 ? "0" : "")
    setQuantity("")
    setConfirmed(false)
    setError("")
  }

  async function run<T>(path: string, init?: RequestInit) {
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError("")
    try {
      const result = await nutritionRequest<T>(path, { ...init, signal: controller.signal })
      return controller.signal.aborted ? undefined : result
    } catch (issue) {
      if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Не удалось получить данные.")
    } finally {
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setItems(undefined)
    setStatus("")
    const params = new URLSearchParams({ kind: mode, query: query.trim() })
    const result = await run<{ items: Item[] }>(`lookup?${params}`)
    if (!result) return
    setItems(result.items)
    if (!result.items.length) setStatus(modes[mode].missing)
  }

  async function usePortion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy || !selected?.title || !basis || !validPortion || amount === null || (selected.conflict && !confirmed)) return
    const result = await run<Portion>("calculate", { method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({ basis, quantity: amount }) })
    if (!result) return
    const evidence = { label: selected.source.label, basis, quantity: amount }
    onPick({ title: selected.title, variant: selected.variant, barcode: selected.barcode, category: "Обед", ...result,
      portionText: basis.kind === "per100g" ? undefined : portionDescription(evidence),
      source: { kind: "link", estimated: false, url: selected.source.url, evidence } })
  }

  function saveDraft(reason: string) {
    onDraft({ title: selected?.title || initial.title || (mode !== "barcode" ? query.trim().slice(0, 160) : ""),
      variant: selected?.variant,
      barcode: selected?.barcode || (mode === "barcode" && /^(?:\d{8}|\d{12,14})$/.test(query.trim()) ? query.trim() : undefined),
      nutritionPending: reason })
  }

  const draftReason = error || (selected ? !selected.title || !selected.bases.length ? "Сверь название, состав и КБЖУ с этикеткой."
    : selected.conflict && !confirmed ? selected.conflict
    : !basis || !validPortion ? "Уточни, сколько съел, и выбери основу расчёта." : "" : status)

  return <div className="jp-form jp-lookup">
    <button type="button" className="jp-back" disabled={busy} onClick={selected ? () => pick() : onBack}>
      <Icon name="left" size={16}/>{selected ? "К результатам" : "Вернуться к записи"}
    </button>
    {!selected ? <>
      <form className="jp-form" onSubmit={search}>
        <label className="jp-field"><span>Где искать</span>
          <select value={mode} disabled={busy} onChange={event => {
            const next = event.target.value as Mode
            setMode(next)
            setQuery(next === "barcode" ? initial.barcode : initial.title)
            setItems(undefined)
            setStatus("")
            setError("")
          }}>{Object.entries(modes).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}</select>
        </label>
        <label className="jp-field"><span>{modes[mode].field}</span>
          <input value={query} required disabled={busy} maxLength={mode === "barcode" ? 14 : 160}
            inputMode={mode === "barcode" ? "numeric" : "search"} pattern={mode === "barcode" ? "([0-9]{8}|[0-9]{12,14})" : undefined}
            placeholder={modes[mode].placeholder} onChange={event => {
              setQuery(event.target.value)
              setItems(undefined)
              setStatus("")
              setError("")
            }}/>
        </label>
        <button className="jp-add" type="submit" disabled={busy}><Icon name="search"/><span>{busy ? "Ищем…" : "Найти"}</span></button>
      </form>
      {items && items.length > 0 && <section className="jp-repeat-list" aria-label="Подходящие позиции">
        <h3>{items.length > 1 ? "Выбери точную позицию и источник" : "Сверь продукт"}</h3>
        {items.map(item => <button key={item.id} type="button" className="jp-repeat-item" onClick={() => pick(item)}>
          <span><strong>{item.title || "В базе нет названия"}</strong>{item.variant && <small>{item.variant}</small>}
            <small>{item.source.label}</small></span><Icon name="right" size={17}/>
        </button>)}
      </section>}
      {status && <p role="status" className="jp-empty">{status}</p>}
    </> : <form className="jp-form" onSubmit={usePortion}>
      <div className="jp-lookup-source">
        <h3>{selected.title || "Название не указано"}</h3>
        {selected.variant && <p>{selected.variant}</p>}
        <a href={selected.source.url} target="_blank" rel="noreferrer">{selected.source.label} ↗</a>
        {selected.barcode && <p>Штрихкод {selected.barcode}. Сверь продукт, размер и значения с упаковкой.</p>}
      </div>
      {selected.conflict && <label className="jp-check"><input type="checkbox" checked={confirmed} disabled={busy}
        onChange={event => setConfirmed(event.target.checked)}/>{selected.conflict} Я сверил.</label>}
      {selected.title && selected.bases.length > 0 ? <>
        <label className="jp-field"><span>Основа расчёта</span>
          <select value={choice} disabled={busy} onChange={event => { setChoice(event.target.value); setQuantity(""); setError("") }}>
            {selected.bases.length > 1 && <option value="">Выбери, к чему относятся цифры</option>}
            {selected.bases.map((item, index) => <option key={item.kind} value={index}>{basisLabel(item)}</option>)}
          </select>
        </label>
        {basis && <>
          <MacroValues nutrition={basis.nutrition}/>
          <DecimalField name="quantity" label={quantityLabel} value={quantity} onChange={setQuantity} readOnly={busy} required/>
        </>}
        <button className="jp-add" type="submit" disabled={busy || !basis || !validPortion || Boolean(selected.conflict && !confirmed)}>
          <Icon name="check"/><span>{busy ? "Считаем…" : "Пересчитать и подставить"}</span>
        </button>
      </> : <p className="jp-empty" role="status">Данных для расчёта не хватает. {draftReason}</p>}
    </form>}
    {error && <p role="alert" className="jp-error">{error}</p>}
    {draftReason && !busy && <button type="button" className="jp-photo-button" onClick={() => saveDraft(draftReason)}>Оставить черновик</button>}
  </div>
}
