import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { DecimalField, parseNumber } from "./Dialog"
import { basisLabel } from "./NutritionLookup"
import { number, nutritionFields, today, weightContexts } from "./journal"
import type { Exercise, Meal, MealTemplate, MealType, Nutrition, NutritionBasis, Section, WeightContext } from "./journal"
import { EntryPhoto, Icon } from "./Visuals"

type MealDraft = { kind: "mealDraft"; title: string; category: MealType; grams: number | null; message: string }
type Label = { kind: "label"; title: string; category: MealType; basis: NutritionBasis; quantity: number | null }
export type QuickTraining = { kind: "weight"; kilograms: number; context: WeightContext }
  | { kind: "workout"; title: string; minutes: number | null; status: "completed"; exercises: Omit<Exercise, "id">[] }
type Repeat = { kind: "repeat"; query: string; grams: number | null; category: MealType }
type QuickMeal = { kind: "meal"; components?: string } & MealTemplate
type QuickResult = QuickMeal | MealDraft | Label | QuickTraining | Repeat
  | { kind: "question" | "clarify"; message: string }

export const emptyNutrition: Nutrition = { kcal: null, protein: null, fat: null, carbs: null }

export function photoIssue(file: File) {
  if (file.size > 10 * 1024 * 1024) return "Выбери фото до 10 МБ."
  if (!file.size || (file.type && !file.type.startsWith("image/"))) return "Не удалось открыть файл как фото."
  return ""
}

export async function photoData(photo: Blob) {
  const url = URL.createObjectURL(photo)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const scale = Math.min(1, 1600 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    const context = canvas.getContext("2d")
    if (!context) throw Error("Canvas unavailable")
    context.fillStyle = "white"
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.drawImage(image, 0, 0, canvas.width, canvas.height)
    const content = canvas.toDataURL("image/jpeg", .86).split(",")[1]
    if (!content || content.length > 2000000) throw Error("Photo too large")
    return content
  } finally {
    URL.revokeObjectURL(url)
  }
}

async function post<T>(path: string, body: unknown, signal: AbortSignal): Promise<T> {
  const response = await fetch(path, { method: "POST", headers: { "content-type": "application/json" }, signal, body: JSON.stringify(body) })
  const data = response.headers.get("content-type")?.startsWith("application/json") ? await response.json() : null
  if (!response.ok || !data) throw Error(data?.error || "Не удалось разобрать запись. Повтори отправку или заполни вручную.")
  return data
}

function MacroPreview({ nutrition }: { nutrition: Nutrition }) {
  return <dl className="jp-food-details jp-lookup-values">{nutritionFields.map(({ key, label, unit }) => <div key={key}>
    <dt>{label}</dt><dd>{nutrition[key] === null ? "—" : `${number(nutrition[key])} ${unit}`}</dd>
  </div>)}</dl>
}

export function QuickIntake({ section, initial, photoFirst, onBack, onMeal, onSaveMeal, onTraining, onRepeat }: {
  section: Section; initial: { text: string; photo?: Blob }; photoFirst: boolean
  onBack: () => void; onMeal: (item: MealTemplate, photo?: Meal["photo"]) => void
  onSaveMeal: (item: MealTemplate, photo?: Blob, notes?: string) => Promise<void>
  onTraining: (item: QuickTraining, date?: string) => void
  onRepeat: (item: Pick<Repeat, "query" | "grams" | "category">, yesterdayOnly: boolean, photo?: Blob) => void
}) {
  const [text, setText] = useState(initial.text)
  const [photo, setPhoto] = useState(initial.photo)
  const [photoMode, setPhotoMode] = useState<"dish" | "label">("dish")
  const [result, setResult] = useState<QuickResult>()
  const [labelTitle, setLabelTitle] = useState("")
  const [quantity, setQuantity] = useState("")
  const [reviewed, setReviewed] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const picker = useRef<HTMLInputElement>(null)
  const active = useRef<AbortController | null>(null)
  useEffect(() => () => active.current?.abort(), [])

  async function run(task: (signal: AbortSignal) => Promise<void>) {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setBusy(true)
    setError("")
    try { await task(controller.signal) }
    catch (issue) { if (!controller.signal.aborted) setError(issue instanceof Error ? issue.message : "Не удалось разобрать запись.") }
    finally {
      active.current = null
      if (!controller.signal.aborted) setBusy(false)
    }
  }

  function changePhoto(file?: File) {
    if (!file) return
    const issue = photoIssue(file)
    if (issue) { setError(issue); return }
    setPhoto(file)
    setResult(undefined)
    setError("")
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!text.trim() && !photo) return
    setResult(undefined)
    setReviewed(false)
    void run(async signal => {
      const encoded = photo ? await photoData(photo).catch(() => { throw Error("Фото не удалось открыть. Выбери JPG или PNG.") }) : undefined
      if (signal.aborted) return
      const next = await post<QuickResult>("/api/intake", { section, text, photo: encoded, photoMode }, signal)
      if (signal.aborted) return
      if (next.kind === "meal") {
        const { kind: _kind, components, ...meal } = next
        await onSaveMeal(meal, photo, components ? `Оценка состава · ${components}` : undefined)
        return
      }
      setResult(next)
      if (next.kind === "label") {
        setQuantity(String(next.quantity ?? ""))
        setLabelTitle(next.title)
      }
    })
  }

  const amount = parseNumber(quantity)
  function applyLabel(label: Label) {
    if (!reviewed || !labelTitle.trim() || amount === null || amount <= 0 || amount > 100000) return
    void run(async signal => {
      const quantity = labelPortion && label.basis.grams ? amount / label.basis.grams : amount
      const portion = await post<{ grams: number | null; nutrition: Nutrition }>("/api/nutrition/calculate", { basis: label.basis, quantity }, signal)
      if (signal.aborted) return
      await onSaveMeal({ ...portion, title: labelTitle.trim(), category: label.category,
        portionText: label.basis.kind === "per100ml" ? `${number(amount)} мл` : undefined,
        source: { kind: "label", estimated: false, photoIsLabel: true, evidence: { label: "Фото этикетки", basis: label.basis,
          quantity: labelPortion && label.basis.grams ? amount : quantity, byWeight: Boolean(labelPortion && label.basis.grams) } } }, photo)
    })
  }

  const labelBasis = result?.kind === "label" ? result.basis : undefined
  const labelPortion = labelBasis?.kind === "serving" || labelBasis?.kind === "package"
  const labelQuantity = labelBasis?.kind === "per100ml" ? "Выпито, мл"
    : !labelPortion || labelBasis?.grams ? "Съедено, г" : labelBasis?.kind === "package" ? "Количество упаковок" : "Количество порций"
  const draft = result?.kind === "mealDraft" ? {
    title: result.title || "Приём пищи", category: result.category, grams: result.grams, nutrition: emptyNutrition,
    nutritionPending: result.message, source: photoMode === "label" && photo ? { kind: "label" as const, estimated: false, photoIsLabel: true } : undefined,
  } : undefined

  return <div className={photoFirst ? "jp-form jp-quick jp-quick--photo" : "jp-form jp-quick"}>
    {section === "training" && <button type="button" className="jp-back" onClick={onBack}><Icon name="left" size={16}/>К ручной записи</button>}
    <form className="jp-form" onSubmit={submit}>
      {photoFirst && <>
        <EntryPhoto photo={photo} alt="Фото еды" className="jp-form-image"/>
      </>}
      <label className="jp-field"><span>{photoFirst ? "Подпись к фото (по желанию)" : "Что записать?"}</span>
        <textarea rows={photoFirst ? 2 : 3} maxLength={1200} value={text} disabled={busy} onChange={event => { setText(event.target.value); setResult(undefined) }}
          placeholder={photoFirst ? "Например, рис с курицей, соус не ел" : section === "food" ? "Например, съел рис с курицей" : "Сделал жим лёжа 3 по 8 с 60 кг"}/>
      </label>
      {!photoFirst && <p>{section === "food" ? "Опиши, что съел, или добавь фото." : "Можешь надиктовать текст кнопкой микрофона на клавиатуре."}</p>}
      {section === "food" && <>
        <input ref={picker} className="jp-sr" type="file" accept="image/*" tabIndex={-1} aria-label="Прикрепить фото"
          onChange={event => { changePhoto(event.target.files?.[0]); event.target.value = "" }}/>
        <button type="button" className={photoFirst ? "jp-back jp-replace-photo" : "jp-photo-button"} disabled={busy} onClick={() => picker.current?.click()}>
          <Icon name="photo"/>{photo ? "Заменить фото" : "Добавить фото"}
        </button>
        {photo && <>
          {!photoFirst && <EntryPhoto photo={photo} alt="Фото для разбора" className="jp-form-image"/>}
          <div className="jp-fields-pair">
            <button type="button" className="jp-back" aria-pressed={photoMode === "label"} disabled={busy} onClick={() => {
              setPhotoMode(mode => mode === "label" ? "dish" : "label"); setResult(undefined)
            }}>{photoMode === "label" ? "Этикетка выбрана" : "Это этикетка"}</button>
            {!photoFirst && <button type="button" className="jp-back" disabled={busy}
              onClick={() => { setPhoto(undefined); setPhotoMode("dish"); setResult(undefined) }}>Убрать фото</button>}
          </div>
        </>}
      </>}
      <button type="submit" className="jp-add" disabled={busy || (!text.trim() && !photo)}>
        <Icon name="check"/><span>{busy ? photoFirst ? "Считаю по фото…" : "Разбираем…" : section === "food" ? "Отправить" : "Разобрать"}</span>
      </button>
    </form>
    {error && <p className="jp-error" role="alert">{error}</p>}
    {result?.kind === "label" && <div className="jp-form jp-quick-result">
      <h3>Проверь этикетку</h3>
      <p>{basisLabel(result.basis)}</p>
      <MacroPreview nutrition={result.basis.nutrition}/>
      <label className="jp-field"><span>Название продукта</span>
        <input value={labelTitle} maxLength={160} disabled={busy} onChange={event => setLabelTitle(event.target.value)}/>
      </label>
      <DecimalField name="label-quantity" label={labelQuantity}
        value={quantity} readOnly={busy} onChange={setQuantity}/>
      <label className="jp-check"><input type="checkbox" checked={reviewed} disabled={busy} onChange={event => setReviewed(event.target.checked)}/>
        Сверил цифры и основу расчёта с этикеткой</label>
      <button type="button" className="jp-photo-button" disabled={busy || !reviewed || !labelTitle.trim() || !amount || amount > 100000}
        onClick={() => applyLabel(result)}>Пересчитать и подставить</button>
      <button type="button" className="jp-back" onClick={() => onMeal({ title: labelTitle.trim(), category: result.category,
        grams: result.basis.kind === "per100g" || labelPortion && result.basis.grams ? amount : null, nutrition: emptyNutrition,
        nutritionPending: "Сверь цифры с этикеткой.", source: { kind: "label", estimated: false, photoIsLabel: true } }, photo)} disabled={busy}>Ввести цифры с этикетки вручную</button>
    </div>}
    {result?.kind === "mealDraft" && draft && <div className="jp-form jp-quick-result">
      <p role="status">{result.message}</p>
      {result.title && photoMode === "dish" && <button type="button" className="jp-back" onClick={() => onRepeat({
        query: result.title, grams: result.grams, category: result.category,
      }, false, photo)}><Icon name="search" size={16}/>Поискать в моей базе</button>}
      <button type="button" className="jp-photo-button" disabled={busy} onClick={() => void run(() => onSaveMeal(draft, photo))}>Сохранить без КБЖУ</button>
      <button type="button" className="jp-back" disabled={busy} onClick={() => onMeal(draft, photo)}>Ввести КБЖУ вручную</button>
    </div>}
    {result?.kind === "repeat" && <button type="button" className="jp-photo-button" onClick={() => onRepeat(result, true, photo)}>Выбрать запись за вчера</button>}
    {(result?.kind === "weight" || result?.kind === "workout") && <div className="jp-form jp-quick-result">
      <h3>{result.kind === "weight" ? `${weightContexts[result.context]} · ${number(result.kilograms)} кг` : result.title}</h3>
      {result.kind === "workout" && <p>{result.minutes !== null ? `${number(result.minutes)} мин` : result.exercises.map(exercise => [exercise.name,
        `${exercise.sets} × ${exercise.reps}`, exercise.kilograms === null ? "" : `${number(exercise.kilograms)} кг`].filter(Boolean).join(" · ")).join(", ")}</p>}
      <button type="button" className="jp-photo-button" onClick={() =>
        onTraining(result, /(?:^|[^\p{L}])сегодня(?!\p{L})/iu.test(text) ? today() : undefined)}>Подставить в запись</button>
    </div>}
    {(result?.kind === "question" || result?.kind === "clarify") && <p role="status" className="jp-empty">{result.message}</p>}
    {section === "food" && !photoFirst && <button type="button" className="jp-back jp-quick-manual" disabled={busy} onClick={onBack}>Ввести вручную</button>}
  </div>
}
