import { useRef, useState } from "react"
import type { FormEvent } from "react"
import { DecimalField, fieldNumber, fieldText, Modal, parseNumber } from "./Dialog"
import {
  currentTime, dateLabel, exerciseHistory, knownNutrition, mealTypes, normalizeProduct, number, nutritionFields, nutritionSources,
  resizeMeal, weightContexts, workoutStatuses, workoutTypes,
} from "./journal"
import type {
  Exercise, JournalEntry, Meal, MealTemplate, MealType, Nutrient, Nutrition, Product, Section,
  SourceKind, WeightContext, WorkoutStatus, WorkoutType,
} from "./journal"
import { RepeatFoods } from "./RepeatFoods"
import { NutritionEvidenceLabel, NutritionLookup } from "./NutritionLookup"
import { emptyNutrition, QuickIntake } from "./QuickIntake"
import type { QuickTraining } from "./QuickIntake"
import { EntryPhoto, Icon } from "./Visuals"

type TrainingPrefill = Extract<QuickTraining, { kind: "weight" }> |
  (Omit<Extract<QuickTraining, { kind: "workout" }>, "exercises"> & { exercises: Exercise[] })

export function DateDialog({ selected, end, onSelect, onClose }: {
  selected: string; end: string; onSelect: (date: string) => void; onClose: () => void
}) {
  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const date = fieldText(new FormData(event.currentTarget), "date")
    if (date && date <= end) onSelect(date)
  }
  return <Modal title="Выбрать дату" onClose={onClose}>
    <form className="jp-form" onSubmit={apply}>
      <label htmlFor="jp-date-field">Дата дневника</label>
      <input id="jp-date-field" name="date" type="date" max={end} defaultValue={selected} required/>
      <button className="jp-add" type="submit"><Icon name="check"/><span>Открыть день</span></button>
    </form>
  </Modal>
}

export function DetailsDialog({ entry, history, justSaved, onClose, onEdit, onSave }: {
  entry: JournalEntry; history: JournalEntry[]; justSaved?: boolean; onClose: () => void; onEdit: () => void; onSave: (entry: JournalEntry) => Promise<void>
}) {
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const title = entry.kind === "weight" ? weightContexts[entry.context] : entry.title || "Приём пищи"
  async function completeWorkout() {
    if (entry.kind !== "workout" || saving) return
    setSaving(true)
    try {
      await onSave({ ...entry, status: "completed" })
    } catch {
      setError("Тренировка не сохранилась. Попробуй ещё раз.")
      setSaving(false)
    }
  }
  return <Modal title={title} onClose={() => { if (!saving) onClose() }}>
    <div className="jp-detail">
      {justSaved && <p className="jp-entry-saved" role="status"><Icon name="check" size={16}/>Добавлено в дневник</p>}
      {entry.kind === "meal" && (entry.photos?.length ? <div className="jp-detail-photos">
        {entry.photos.map((photo, index) => <EntryPhoto key={index} photo={photo} alt={`${title} · фото ${index + 1}`}/>)}
      </div> : <EntryPhoto photo={entry.photo} alt={entry.source?.photoIsLabel ? "Этикетка" : title}/>)}
      <div className="jp-detail__meta">{dateLabel(entry.date)}{entry.time && ` · ${entry.time}`}</div>
      {entry.kind === "meal" && <>
        <p>{entry.category}{entry.grams !== null && ` · ${entry.source?.estimatedPortion ? '≈ ' : ''}${number(entry.grams)} г`}</p>
        {entry.portionText && <p>{entry.portionText}</p>}
        {entry.variant && <p>{entry.variant}</p>}{entry.barcode && <p>Штрихкод {entry.barcode}</p>}
        <dl className="jp-food-details">{nutritionFields.map(({ key, label, unit }) => {
          const value = entry.nutrition[key]
          return <div key={key}><dt>{label}</dt><dd>{value === null ? "—" : `${entry.source?.estimated ? '≈ ' : ''}${number(value)} ${unit}`}</dd></div>
        })}</dl>
        {knownNutrition(entry.nutrition) && <p className="jp-detail__source">
          {entry.source?.evidence ? <NutritionEvidenceLabel evidence={entry.source.evidence}/>
            : entry.source?.kind === "estimate" ? entry.source.photoEstimate ? "Оценка по фото" : "Оценка по описанию"
            : nutritionSources[entry.source?.kind ?? "manual"]}{entry.source?.estimated && entry.source.kind !== "estimate" && " · Ориентировочно"}
          {entry.source?.url && <a href={entry.source.url} target="_blank" rel="noreferrer">Открыть источник</a>}
        </p>}
        {entry.nutritionPending && <p className="jp-empty">Черновик. {entry.nutritionPending}</p>}
      </>}
      {entry.kind === "weight" && <p className="jp-detail__value">{number(entry.kilograms)} кг</p>}
      {entry.kind === "workout" && <>
        <p>{workoutStatuses[entry.status ?? "completed"]}{entry.type && ` · ${workoutTypes[entry.type]}`}</p>
        {(entry.minutes !== null || entry.cardioMinutes != null) && <p className="jp-detail__source">
          {[entry.minutes === null ? "" : `${number(entry.minutes)} мин всего`,
            entry.cardioMinutes == null ? "" : `${number(entry.cardioMinutes)} мин кардио`].filter(Boolean).join(" · ")}
        </p>}
        {(entry.beforeKg != null || entry.afterKg != null) && <p>
          {[entry.beforeKg == null ? "" : `До тренировки ${number(entry.beforeKg)} кг`,
            entry.afterKg == null ? "" : `После тренировки ${number(entry.afterKg)} кг`].filter(Boolean).join(" · ")}
        </p>}
        {Boolean(entry.exercises?.length) && <div className="jp-exercises">
          <h3>Упражнения</h3>
          {entry.exercises?.map(exercise => {
            const progress = exerciseHistory(history, exercise.name, entry.date, exercise.equipment)
              .filter(point => point.date < entry.date || point.time <= entry.time).slice(-6)
            const values = [
              exercise.sets === null ? "" : `${number(exercise.sets)} подх.`, exercise.reps ? `Повторы ${exercise.reps}` : "",
              exercise.kilograms === null ? "" : `${number(exercise.kilograms)} кг`,
              exercise.minutes === null ? "" : `${number(exercise.minutes)} мин`,
            ].filter(Boolean)
            return <article key={exercise.id}><strong>{exercise.name || "Название не уточнено"}</strong>
              <p>{values.join(" · ") || "Подробности не указаны"}</p>
              {exercise.equipment && <p>{exercise.equipment}</p>}{exercise.notes && <p>{exercise.notes}</p>}
              {progress.length > 1 && <details className="jp-exercise-progress">
                <summary>Прогресс · {exercise.name}</summary>
                <ul>{progress.map(({ date, time, exercise: step }) => <li key={step.id}>
                  <span>{dateLabel(date)}{time && ` · ${time}`}</span>
                  <span>{[step.kilograms !== null ? `${number(step.kilograms)} кг` : "", step.sets !== null ? `${step.sets} подх.` : "",
                    step.reps ? `повторы ${step.reps}` : "", step.minutes !== null ? `${number(step.minutes)} мин` : ""].filter(Boolean).join(" · ") || "нет замеров"}</span>
                </li>)}</ul>
              </details>}
            </article>
          })}
        </div>}
      </>}
      {entry.notes && <p className="jp-detail__notes">{entry.notes}</p>}
    </div>
    <div className="jp-detail-actions">
      <button type="button" className="jp-add" onClick={onEdit} disabled={saving}><Icon name="right"/><span>Редактировать</span></button>
      {entry.kind === "workout" && entry.status === "open" && <button type="button" className="jp-photo-button"
        onClick={completeWorkout} disabled={saving}><Icon name="check"/>{saving ? "Сохраняем…" : "Завершить тренировку"}</button>}
      {error && <p role="alert" className="jp-error">{error}</p>}
    </div>
  </Modal>
}

function readExercise(data: FormData, id: string): Exercise {
  return {
    id, name: fieldText(data, `${id}-name`), sets: fieldNumber(data, `${id}-sets`),
    reps: fieldText(data, `${id}-reps`), kilograms: fieldNumber(data, `${id}-kg`),
    minutes: fieldNumber(data, `${id}-minutes`),
  }
}

export function EntryDialog({ entry, initialPhoto, selectedDate, section, yesterday, products, onClose, onSave }: {
  entry?: JournalEntry; initialPhoto?: File; selectedDate: string; section: Section; yesterday: Meal[]; products: Product[]
  onClose: () => void; onSave: (entry: JournalEntry, remember?: boolean, showResult?: boolean) => Promise<void>
}) {
  const meal = entry?.kind === "meal" ? entry : undefined
  const [quickTraining, setQuickTraining] = useState<TrainingPrefill>()
  const [quickTrainingDate, setQuickTrainingDate] = useState<string>()
  const workout = entry?.kind === "workout" ? entry : undefined
  const weight = entry?.kind === "weight" ? entry : undefined
  const workoutPrefill = quickTraining?.kind === "workout" ? quickTraining : undefined
  const weightPrefill = quickTraining?.kind === "weight" ? quickTraining : undefined
  const [kind, setKind] = useState<JournalEntry["kind"]>(entry?.kind ?? (section === "food" ? "meal" : "workout"))
  const [photo, setPhoto] = useState<Meal["photo"]>(meal?.photo)
  const [gramsInput, setGramsInput] = useState(String(meal?.grams ?? ""))
  const [manualValues, setManualValues] = useState<Partial<Record<Nutrient, string>>>({})
  const [source, setSource] = useState<SourceKind>(meal?.source?.kind ?? "manual")
  const [picked, setPicked] = useState<MealTemplate>()
  const [selection, setSelection] = useState(0)
  const [draftNotes, setDraftNotes] = useState(entry?.notes ?? "")
  const [repeat, setRepeat] = useState<{ query: string; yesterdayOnly: boolean; grams?: number | null; category?: MealType }>()
  const [lookup, setLookup] = useState<{ title: string; barcode: string }>()
  const [quick, setQuick] = useState<{ text: string; photo?: Blob } | undefined>(() => !entry && section === "food" ? { text: "", photo: initialPhoto } : undefined)
  const [exerciseIds, setExerciseIds] = useState(() => workout?.exercises?.map(exercise => exercise.id) ?? [])
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const photoPicker = useRef<HTMLInputElement>(null)
  const entryForm = useRef<HTMLFormElement>(null)
  const date = entry?.date ?? quickTrainingDate ?? selectedDate
  const heading = entry ? "Редактировать запись" : kind === "meal" ? "Добавить еду" : "Добавить запись"
  const template = picked ?? meal
  const grams = parseNumber(gramsInput)
  const portionChanged = Boolean(template && grams !== template.grams)
  const resized = template && portionChanged && grams ? resizeMeal(template, grams) : template
  const evidence = source !== "manual" && source === template?.source?.kind && !Object.keys(manualValues).length && (!portionChanged || resized !== template)
    ? resized?.source?.evidence : undefined
  const unknownMass = Boolean(evidence && evidence.basis.kind !== "per100g" && !evidence.basis.grams)
  const pendingReason = template?.nutritionPending ?? (template?.source?.evidence && portionChanged && resized === template
    ? "Укажи вес съеденной порции или вернись к расчёту." : undefined)

  function nutritionInput(key: Nutrient) {
    if (manualValues[key] !== undefined) return manualValues[key]
    if (portionChanged && resized === template) return ""
    return resized?.nutrition[key] ?? ""
  }
  const showDraft = pendingReason && nutritionFields.every(({ key }) => nutritionInput(key) === "")

  function selectPhoto(file?: File) {
    if (!file) return
    if (!file.type.startsWith("image/") || file.size > 10 * 1024 * 1024) {
      setError("Выбери изображение до 10 МБ.")
      return
    }
    setPhoto(file)
    if (evidence && source === "label") setSource("manual")
    setError("")
  }

  function applyTemplate(item: MealTemplate, preserveCategory = false) {
    if (entryForm.current) {
      const current = new FormData(entryForm.current)
      setDraftNotes(fieldText(current, "notes"))
      if (preserveCategory) item = { ...item, category: fieldText(current, "category") as MealType }
    }
    setPicked(item)
    setGramsInput(String(item.grams ?? ""))
    setManualValues({})
    setSource(item.source?.kind ?? "manual")
    setError("")
    setSelection(value => value + 1)
    setRepeat(undefined)
    setLookup(undefined)
    setQuick(undefined)
  }

  function pickRepeat(item: MealTemplate) {
    if (repeat?.category) item = { ...item, category: repeat.category }
    if (repeat?.grams && repeat.grams !== item.grams) {
      const resizedItem = resizeMeal(item, repeat.grams)
      item = resizedItem !== item ? resizedItem : { ...item, grams: repeat.grams, nutrition: emptyNutrition,
        source: undefined, nutritionPending: "Для пересчёта нужно знать исходную массу или найти источник КБЖУ." }
    }
    applyTemplate(item)
  }

  function applyQuickTraining(item: QuickTraining, date?: string) {
    if (entryForm.current) setDraftNotes(fieldText(new FormData(entryForm.current), "notes"))
    const exercises = item.kind === "workout" ? item.exercises.map(exercise => ({ ...exercise, id: crypto.randomUUID() })) : []
    setQuickTraining(item.kind === "workout" ? { ...item, exercises } : item)
    setQuickTrainingDate(date)
    setKind(item.kind)
    setExerciseIds(exercises.map(exercise => exercise.id))
    setSelection(value => value + 1)
    setError("")
    setQuick(undefined)
  }

  async function saveQuickMeal(item: MealTemplate, attachment?: Blob, notes?: string) {
    setSaving(true)
    try {
      await onSave({ ...item, kind: "meal", id: crypto.randomUUID(), date, time: currentTime(), recordedAt: Date.now(),
        photo: attachment, notes: notes ?? draftNotes }, false, Boolean(initialPhoto))
    } catch {
      setSaving(false)
      throw Error("Запись не сохранилась. Можно попробовать отправить ещё раз.")
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const data = new FormData(event.currentTarget)
    let title = fieldText(data, "title")
    const base = {
      id: entry?.id ?? crypto.randomUUID(), date, time: entry?.time ?? currentTime(),
      recordedAt: entry ? entry.recordedAt : Date.now(), notes: fieldText(data, "notes"),
    }
    let record: JournalEntry
    let remember = false
    if (kind === "meal") {
      const repeatSuffix = /(?:^|\s)как вчера[.!?]?$/iu
      if (!entry && repeatSuffix.test(title)) {
        setRepeat({ query: title.replace(repeatSuffix, "").trim(), yesterdayOnly: true })
        return
      }
      const nutrition = Object.fromEntries(nutritionFields.map(({ key }) => [key, fieldNumber(data, key)])) as Nutrition
      const pending = knownNutrition(nutrition) ? undefined : pendingReason
      const barcode = fieldText(data, "barcode") || undefined
      if (!title && pending && barcode) title = `Продукт со штрихкодом ${barcode}`
      if (!title && !photo) { setError("Добавь название или фото блюда."); return }
      if (grams === 0 || (grams !== null && evidence && grams > 100000)) { setError("Проверь вес порции."); return }
      const estimated = source === "estimate" || data.has("estimated")
      remember = data.has("remember")
      if (remember && (estimated || !title || !knownNutrition(nutrition))) {
        setError("Для базы нужны название и известные значения КБЖУ. Оценку можно сохранить только в дневнике.")
        return
      }
      const url = fieldText(data, "source-url")
      if (source === "link" && !/^https?:\/\//i.test(url)) { setError("Вставь ссылку на источник, начиная с http:// или https://."); return }
      const variant = fieldText(data, "variant") || undefined
      const sameProduct = template && normalizeProduct(template.title) === normalizeProduct(title) &&
        normalizeProduct(template.variant) === normalizeProduct(variant) && (!barcode || !template.barcode || barcode === template.barcode)
      if (evidence && source === "link" && (!sameProduct || barcode !== template?.barcode)) {
        setError("Название, вариант или штрихкод изменились. Сверь позицию в поиске или выбери ручной ввод."); return
      }
      record = {
        ...base, kind, title, grams, category: fieldText(data, "category") as MealType, nutrition, photo,
        photos: photo === meal?.photo ? meal?.photos : undefined, variant, barcode,
        portionText: portionChanged && resized !== template && evidence ? resized?.portionText : fieldText(data, "portion-description") || undefined,
        nutritionPending: pending,
        productId: sameProduct ? template.productId : undefined, source: {
          kind: source, estimated, url: source === "link" ? url : undefined, photoIsLabel: Boolean(photo && data.has("label-photo")),
          estimatedPortion: estimated && !portionChanged ? template?.source?.estimatedPortion : undefined,
          photoEstimate: source === "estimate" ? template?.source?.photoEstimate : undefined,
          evidence: evidence && (source === "label" ? photo && data.has("label-photo") : url === template?.source?.url) ? evidence : undefined,
        },
      }
    } else if (kind === "workout") {
      if (!title) { setError("Напиши, какая была тренировка."); return }
      const exercises = exerciseIds.map(id => ({ ...workout?.exercises?.find(item => item.id === id), ...readExercise(data, id) }))
        .filter(item => item.name || item.reps || item.sets !== null || item.kilograms !== null || item.minutes !== null)
      if (exercises.some(item => item.sets !== null && (!Number.isInteger(item.sets) || item.sets <= 0))) {
        setError("Количество подходов должно быть целым числом больше нуля.")
        return
      }
      record = {
        ...base, kind, title, minutes: fieldNumber(data, "minutes"), cardioMinutes: fieldNumber(data, "cardio"),
        beforeKg: workout?.beforeKg, afterKg: workout?.afterKg,
        type: fieldText(data, "workout-type") as WorkoutType, status: fieldText(data, "status") as WorkoutStatus, exercises,
      }
    } else {
      const kilograms = fieldNumber(data, "kilograms")
      if (kilograms === null || kilograms <= 0) { setError("Введи вес больше нуля."); return }
      record = { ...base, kind, kilograms, context: fieldText(data, "context") as WeightContext }
    }
    setSaving(true)
    setError("")
    try {
      await onSave(record, remember)
    } catch {
      setError("Запись не сохранилась. Попробуй ещё раз.")
      setSaving(false)
    }
  }

  return <Modal title={quick && section === "training" ? "Быстрая запись" : lookup ? "Найти КБЖУ" : repeat ? "Повторить продукт" : heading}
    onClose={() => { if (!saving) quick && section === "training" ? setQuick(undefined) : lookup ? setLookup(undefined) : onClose() }}>
    {quick && <QuickIntake section={section} initial={quick} photoFirst={Boolean(initialPhoto)} onBack={() => setQuick(undefined)}
      onMeal={(item, attachment) => { setPhoto(attachment); applyTemplate(item) }} onSaveMeal={saveQuickMeal} onTraining={applyQuickTraining}
      onRepeat={(item, yesterdayOnly, attachment) => { setPhoto(attachment); setRepeat({ ...item, yesterdayOnly }); setQuick(undefined) }}/>}
    {lookup && <NutritionLookup initial={lookup} onBack={() => setLookup(undefined)} onPick={item => applyTemplate(item, true)}
      onDraft={item => applyTemplate({ ...item, category: "Обед", grams, nutrition: emptyNutrition }, true)}/>}
    {repeat && <RepeatFoods yesterday={yesterday} products={products} initialQuery={repeat.query}
      yesterdayOnly={repeat.yesterdayOnly} onBack={() => setRepeat(undefined)} onPick={pickRepeat}/>}
    <div hidden={Boolean(repeat || lookup || quick)}>
      <form key={selection} ref={entryForm} className="jp-form" onSubmit={submit}>
        <p>{dateLabel(date)}</p>
        {!entry && <button type="button" className="jp-photo-button jp-quick-start" onClick={() => {
          if (!entryForm.current) return
          const current = new FormData(entryForm.current)
          setQuick({ text: fieldText(current, "title"), photo: photo instanceof Blob ? photo : undefined })
        }}><Icon name="spark"/>{section === "food" ? "Добавить текстом или по фото" : "Описать текстом"}</button>}
        {section === "training" && !entry && <label className="jp-field">
          <span>Тип записи</span>
          <select value={kind} onChange={event => { setKind(event.target.value as "workout" | "weight"); setError("") }}>
            <option value="workout">Тренировка</option><option value="weight">Взвешивание</option>
          </select>
        </label>}
        {kind === "meal" && <>
          <button type="button" className="jp-photo-button" onClick={() => {
            if (entryForm.current) {
              const current = new FormData(entryForm.current)
              setLookup({ title: fieldText(current, "title"), barcode: fieldText(current, "barcode") })
            }
          }}><Icon name="search"/>Найти КБЖУ</button>
          {!entry && <button type="button" className="jp-photo-button" onClick={() => setRepeat({ query: "", yesterdayOnly: false })}>
            <Icon name="repeat"/>Как вчера или из базы
          </button>}
          <label className="jp-field"><span>Что ты съел?</span>
            <input name="title" maxLength={160} defaultValue={template?.title ?? ""} placeholder="Например, рис с курицей"/>
          </label>
          <div className="jp-fields-pair">
            <label className="jp-field"><span>Приём пищи</span>
              <select name="category" defaultValue={template?.category ?? "Обед"}>{mealTypes.map(type => <option key={type}>{type}</option>)}</select>
            </label>
            <DecimalField name="grams" label="Порция, г" value={gramsInput} readOnly={unknownMass} onChange={value => {
              if (template && parseNumber(value) !== grams) setManualValues({})
              setGramsInput(value)
            }}/>
          </div>
          {template?.portionText && <label className="jp-field"><span>Описание порции или состава</span>
            <input name="portion-description" defaultValue={template.portionText} maxLength={2000}/>
          </label>}
          <input ref={photoPicker} className="jp-sr" type="file" accept="image/*" tabIndex={-1} aria-label="Фото блюда или этикетки"
            onChange={event => selectPhoto(event.target.files?.[0])}/>
          <button type="button" className="jp-photo-button" onClick={() => photoPicker.current?.click()}>
            <Icon name="photo"/>{photo ? "Заменить фото" : "Фото блюда или этикетки"}
          </button>
          <EntryPhoto photo={photo} alt="Фото к записи" className="jp-form-image"/>
          <fieldset className="jp-form__nutrition">
            <legend>КБЖУ на съеденную порцию</legend>
            {nutritionFields.map(({ key, label, unit }) => <DecimalField key={key} name={key} label={`${label}, ${unit}`}
              value={nutritionInput(key)} onChange={value => {
                if (evidence || source === "estimate") setSource("manual")
                setManualValues(values => ({ ...values, [key]: value }))
              }}/>)}
          </fieldset>
          {showDraft && <p className="jp-empty" role="status">Черновик. {pendingReason}</p>}
          <p>{portionChanged && resized && resized !== template && knownNutrition(resized.nutrition)
            ? "КБЖУ пересчитаны пропорционально весу. Значения можно поправить."
            : "Впиши известные значения. Остальные поля можно оставить пустыми."}</p>
          {evidence && <p className="jp-lookup-source"><NutritionEvidenceLabel evidence={evidence}/></p>}
          <label className="jp-field"><span>Источник КБЖУ</span>
            <select name="source" value={source} onChange={event => setSource(event.target.value as SourceKind)}>
              {Object.entries(nutritionSources).filter(([value]) => value !== "estimate" || source === "estimate")
                .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
          {source === "link" && <label className="jp-field"><span>Ссылка на источник</span>
            <input name="source-url" type="url" required readOnly={Boolean(evidence)} defaultValue={template?.source?.url} placeholder="https://"/>
          </label>}
          {source === "label" && photo && <label className="jp-check">
            <input type="checkbox" name="label-photo" defaultChecked={Boolean(template?.source?.photoIsLabel)}/>На этом фото этикетка
          </label>}
          <label className="jp-check"><input type="checkbox" name="estimated" disabled={source === "estimate"}
            defaultChecked={template?.source?.estimated}/>КБЖУ указаны приблизительно</label>
          <details className="jp-edit-extra" open={Boolean(template?.variant || template?.barcode) || undefined}>
            <summary>Вариант продукта и штрихкод</summary>
            <label className="jp-field"><span>Вариант продукта</span><input name="variant" maxLength={100} defaultValue={template?.variant}/></label>
            <label className="jp-field"><span>Штрихкод</span><input name="barcode" inputMode="numeric" pattern="[0-9]{8,14}" maxLength={14} defaultValue={template?.barcode}/></label>
          </details>
          <label className="jp-check"><input type="checkbox" name="remember"/>Запомнить в своей базе</label>
        </>}
        {kind === "workout" && <>
          <label className="jp-field"><span>Тренировка</span>
            <input name="title" required maxLength={160} defaultValue={workout?.title ?? workoutPrefill?.title ?? ""} placeholder="Например, тренировка с тренером"/>
          </label>
          <div className="jp-fields-pair">
            <label className="jp-field"><span>Вид тренировки</span>
              <select name="workout-type" defaultValue={workout?.type ?? "solo"}>
                {Object.entries(workoutTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <label className="jp-field"><span>Статус занятия</span>
              <select name="status" defaultValue={workout?.status ?? workoutPrefill?.status ?? (workout ? "completed" : "open")}>
                {Object.entries(workoutStatuses).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
            <DecimalField name="minutes" label="Длительность, мин" value={workout?.minutes ?? workoutPrefill?.minutes}/>
            <DecimalField name="cardio" label="Кардио, мин" value={workout?.cardioMinutes}/>
          </div>
          {exerciseIds.map((id, index) => {
            const exercise = workout?.exercises?.find(item => item.id === id) ?? workoutPrefill?.exercises.find(item => item.id === id)
            return <fieldset key={id} className="jp-form__nutrition jp-exercise-fields">
              <legend>Упражнение {index + 1}</legend>
              <label className="jp-field jp-wide"><span>Название или описание</span>
                <input name={`${id}-name`} maxLength={160} defaultValue={exercise?.name} placeholder="Например, жим гантелей"/>
              </label>
              <DecimalField name={`${id}-sets`} label="Подходы" value={exercise?.sets}/>
              <label className="jp-field"><span>Повторы</span>
                <input name={`${id}-reps`} maxLength={80} defaultValue={exercise?.reps} placeholder="Например, 5/3/3"/>
              </label>
              <DecimalField name={`${id}-kg`} label="Вес снаряда, кг" value={exercise?.kilograms}/>
              <DecimalField name={`${id}-minutes`} label="Время, мин" value={exercise?.minutes}/>
              <button type="button" className="jp-link jp-wide" onClick={() => setExerciseIds(ids => ids.filter(item => item !== id))}>
                Убрать упражнение {index + 1}
              </button>
            </fieldset>
          })}
          <button type="button" className="jp-photo-button" onClick={() => setExerciseIds(ids => [...ids, crypto.randomUUID()])}>
            <Icon name="plus"/>Добавить упражнение
          </button>
        </>}
        {kind === "weight" && <>
          <DecimalField name="kilograms" label="Вес, кг" value={weight?.kilograms ?? weightPrefill?.kilograms} precision={3} required/>
          <label className="jp-field"><span>Когда взвесился</span>
            <select name="context" defaultValue={weight?.context ?? weightPrefill?.context ?? "morning"}>
              {Object.entries(weightContexts).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
          </label>
        </>}
        <label className="jp-field"><span>Заметка</span>
          <textarea name="notes" rows={2} maxLength={2000} defaultValue={draftNotes} placeholder="Можно надиктовать через клавиатуру"/>
        </label>
        {error && <p className="jp-error" role="alert">{error}</p>}
        <button type="submit" className="jp-add" disabled={saving}><Icon name="check"/><span>{saving ? "Сохраняем…"
          : showDraft ? "Сохранить черновик" : "Сохранить"}</span></button>
      </form>
    </div>
  </Modal>
}
