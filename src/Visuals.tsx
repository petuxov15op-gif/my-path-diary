import { useEffect, useState } from "react"
import type { ReactNode } from "react"
import { dailyNutrition, dateLabel, isMeal, morningWeight, number, nutritionFields, shiftDate, weightContexts,
  workoutStatuses } from "./journal"
import type { JournalEntry, Meal, Nutrition, Preferences, Section } from "./journal"

const icons = {
  left: <path d="m14.5 6-6 6 6 6"/>,
  right: <path d="m9.5 6 6 6-6 6"/>,
  calendar: <><rect x="4" y="6" width="16" height="14" rx="3"/><path d="M8 3.5v5m8-5v5M4 11h16m-11 4h2m3 0h2"/></>,
  photo: <><path d="M4 7.8h3.4l1.7-2.6h5.8l1.7 2.6H20a1 1 0 0 1 1 1V18a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8.8a1 1 0 0 1 1-1Z"/><circle cx="12" cy="13.2" r="3.1"/></>,
  plus: <path d="M12 5v14M5 12h14"/>,
  more: <><circle cx="5" cy="12" r=".85"/><circle cx="12" cy="12" r=".85"/><circle cx="19" cy="12" r=".85"/></>,
  chat: <path d="M5 4.5h14a2 2 0 0 1 2 2V15a2 2 0 0 1-2 2h-8l-5 4v-4H5a2 2 0 0 1-2-2V6.5a2 2 0 0 1 2-2Z"/>,
  send: <path d="M3 11.5 21 3l-4.8 18-4.3-7.2L3 11.5Zm8.9 2.3L21 3"/>,
  food: <path d="M5 3v6a3 3 0 0 0 6 0V3M8 3v18m11 0V3c-4 2.8-4 6-4 11h4"/>,
  train: <><path d="M7 12h10M2 12h2m16 0h2"/><rect x="4" y="7" width="3" height="10" rx="1"/><rect x="17" y="7" width="3" height="10" rx="1"/></>,
  close: <path d="m6 6 12 12M18 6 6 18"/>,
  check: <path d="m5 12 4 4L19 6"/>,
  spark: <path d="M12 2v20M2 12h20m-17-7 14 14M19 5 5 19"/>,
  weight: <><rect x="4.5" y="4.5" width="15" height="15" rx="3"/><path d="M8.5 12a3.5 3.5 0 0 1 7 0M12 12l1.5-2"/></>,
  settings: <><path d="M4 7h16M4 12h16M4 17h16"/><path d="M8 5v4m8 1v4m-6 1v4" strokeWidth="2.7"/></>,
  repeat: <path d="M4 9h14l-3-3m5 9H6l3 3M4 9l3-3m13 9-3 3"/>,
  search: <><circle cx="10.5" cy="10.5" r="5.5"/><path d="m15 15 5 5"/></>,
  sheets: <><rect x="4" y="4" width="16" height="16" rx="3"/><path d="M4 10h16m-16 5h16m-8-5v10"/></>,
} satisfies Record<string, ReactNode>

export function Icon({ name, size = 20 }: { name: keyof typeof icons; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icons[name]}</svg>
}

export function EntryPhoto({ photo, alt, className }: { photo?: Meal["photo"]; alt: string; className?: string }) {
  const [fileUrl, setFileUrl] = useState<string>()
  useEffect(() => {
    if (!(photo instanceof Blob)) return
    const url = URL.createObjectURL(photo)
    setFileUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])
  const url = typeof photo === "string" ? photo : fileUrl
  return photo && url ? <img className={className} src={url} alt={alt}/> : null
}

export function Balance({ meals, goals, dayType, proteinRange, ongoing }: {
  meals: Meal[]; goals: Record<keyof Nutrition, number>; dayType: string; proteinRange: string; ongoing: boolean
}) {
  const kcal = dailyNutrition(meals, "kcal")
  const kcalGoal = goals.kcal
  const remaining = kcal.total === null ? null : kcalGoal - kcal.total
  const estimated = meals.some(meal => meal.source?.estimated && meal.nutrition.kcal !== null)
  return (
    <section className="jp-balance" aria-label="Баланс калорий">
      <div className="jp-balance__top">
        <div>
          <p>Баланс калорий</p>
          <div className="jp-balance__big">{kcal.total === null ? "—" : `${estimated ? "≈ " : ""}${number(kcal.total)}`} <span>/ {number(kcalGoal)} ккал</span></div>
        </div>
        <div className="jp-balance__remaining">
          <b>{remaining === null ? "—" : `${estimated ? "≈ " : ""}${number(Math.abs(remaining))} ккал`}</b>
          <span>{remaining !== null && remaining < 0 ? "сверх ориентира" : "осталось"}</span>
        </div>
      </div>
      <div className="jp-macros">{nutritionFields.slice(1).map(({ key, label, unit }) => {
        const { total, partial, estimated } = dailyNutrition(meals, key)
        const goal = goals[key]
        const goalLabel = key === "protein" ? proteinRange : number(goal)
        return <div key={key} className="jp-macro">
          <div className="jp-macro__label">{label}{partial && <span className="jp-sr">, неполные данные</span>}</div>
          <div className="jp-macro__value">
            <strong>{total === null ? "—" : `${estimated ? "≈ " : ""}${number(total)}`}</strong>
            <span>/ {goalLabel} {unit}</span>
          </div>
          <div className="jp-macro__line" aria-hidden="true"><i style={{ width: `${goal > 0 ? Math.min(100, (total ?? 0) / goal * 100) : 0}%` }}/></div>
        </div>
      })}</div>
      <p className="jp-balance-foot"><span>{dayType}{ongoing && " · День идёт"}</span>
        {meals.length > 0 && nutritionFields.some(({ key }) => dailyNutrition(meals, key).partial) &&
          <span>КБЖУ заполнены частично</span>}
      </p>
    </section>
  )
}

export function WeightSummary({ entries, preferences }: { entries: JournalEntry[]; preferences: Preferences }) {
  const measure = morningWeight(entries)
  return <section className="jp-training-summary" aria-label="Утренний вес">
    <div><p>Утренний вес</p><strong>{measure ? number(measure.kilograms) : "—"}</strong> <span>кг</span></div>
    <div><Icon name="weight" size={24}/>
      {preferences.initialWeight !== null && <span>На старте {number(preferences.initialWeight)} кг</span>}
      {preferences.targetWeight !== null && <span>Цель {number(preferences.targetWeight)} кг</span>}
    </div>
  </section>
}

export function WeekChart({ end, day, today, entries, section, goalForDate, onSelect }: {
  end: string; day: string; today: string; entries: JournalEntry[]; section: Section; goalForDate: (date: string) => number; onSelect: (date: string) => void
}) {
  const food = section === "food"
  const label = food ? "Калории за неделю" : "Вес за неделю"
  const unit = food ? "ккал" : "кг"
  const data = Array.from({ length: 7 }, (_, i) => {
    const date = shiftDate(end, i - 6)
    const rows = entries.filter(entry => entry.date === date)
    const meals = rows.filter(isMeal)
    const kcal = dailyNutrition(meals, "kcal")
    const partial = food && nutritionFields.some(({ key }) => dailyNutrition(meals, key).partial)
    return { date, value: food ? kcal.total : morningWeight(rows)?.kilograms ?? null, partial, estimated: food && kcal.estimated }
  })
  const values = data.flatMap(({ value }) => value === null ? [] : [value])
  const maxKcal = Math.max(...data.map(({ date }) => goalForDate(date)), ...values)
  const minWeight = Math.min(...values) - 0.2
  const maxWeight = Math.max(...values) + 0.2
  const points = data.map(({ value, date }, i) => value === null ? null : ({
    date, x: (i + .5) * 48, y: 57 - (value - minWeight) / (maxWeight - minWeight) * 48,
  }))
  const first = data[0].date
  const startLabel = first.slice(0, 7) === end.slice(0, 7) ? Number(first.slice(-2)) : dateLabel(first)
  const range = `${startLabel} – ${dateLabel(end)}`
  return <section className="jp-chart" aria-label={label}>
    <div className="jp-section-head"><h2>{label}</h2><span>{range}</span></div>
    <div className="jp-plot">
      {!food && <svg viewBox="0 0 336 65" preserveAspectRatio="none" className="jp-line-chart" aria-hidden="true">
        <path d="M0 15H336M0 35H336M0 55H336" className="jp-grid"/>
        {points.map((point, i) => {
          const previous = points[i - 1]
          return previous && point ? <line key={point.date} x1={previous.x} y1={previous.y} x2={point.x} y2={point.y} className="jp-trend"/> : null
        })}
        {points.map(point => point && <circle key={point.date} cx={point.x} cy={point.y} r={point.date === day ? 4.2 : 3}
          className={point.date === day ? "jp-point jp-point--current" : "jp-point"}/>)}
      </svg>}
      <div className={food ? "jp-chart-days" : "jp-chart-days jp-chart-days--line"}>
        {data.map(({ date, value, partial, estimated }) => {
          const description = `${dateLabel(date)}, ${value === null ? "нет данных" : `${estimated ? "около " : ""}${number(value)} ${unit}`}${partial ? ", неполные данные" : ""}${date === today ? ", день идёт" : ""}`
          return <button key={date} onClick={() => onSelect(date)} aria-label={description} title={description} aria-pressed={day === date}
            data-missing={value === null || undefined} data-ongoing={date === today || undefined}>
            {food && <i className={value === null ? "jp-chart-mark--empty" : partial ? "jp-chart-mark--partial" : undefined}
              style={{ height: `${value === null ? 3 : Math.max(3, value / maxKcal * 40)}px` }}/>}
            <span>{Number(date.slice(-2))}</span>
          </button>
        })}
      </div>
    </div>
    {data.some(item => item.partial || item.value === null) && <p className="jp-chart-note">{data.some(item => item.partial) ? "Штриховка · неполные данные" : "Приглушённые даты · нет данных"}</p>}
  </section>
}

export function EntryCard({ entry, hero, onOpen }: { entry: JournalEntry; hero?: boolean; onOpen: () => void }) {
  const meal = entry.kind === "meal"
  const title = entry.kind === "weight" ? weightContexts[entry.context] : entry.title
  const group = meal ? entry.category : entry.kind === "workout" ? workoutStatuses[entry.status ?? "completed"] : "Вес"
  const detail = meal
    ? entry.nutritionPending ? "Черновик · нужны КБЖУ" : entry.nutrition.kcal === null ? "КБЖУ уточняются"
      : [entry.grams !== null && entry.source?.estimated ? `${entry.source.estimatedPortion ? "≈ " : ""}${number(entry.grams)} г` : "",
        `${entry.source?.estimated ? "≈ " : ""}${number(entry.nutrition.kcal)} ккал`].filter(Boolean).join(" · ")
    : entry.kind === "weight" ? `${number(entry.kilograms)} кг`
      : [entry.minutes === null ? "" : `${number(entry.minutes)} мин`, entry.exercises?.length ? `Упражнения · ${entry.exercises.length}` : ""].filter(Boolean).join(" · ")
  const symbol = meal ? "food" : entry.kind === "weight" ? "weight" : "train"
  return <button type="button" className={hero ? "jp-entry jp-entry--hero" : "jp-entry"} onClick={onOpen}>
    {meal && entry.photo ? <EntryPhoto photo={entry.photo} alt=""/> : <span className="jp-entry__badge"><Icon name={symbol}/></span>}
    <span className="jp-entry__text">
      <span className="jp-entry__meta">{group}{entry.time && <span> · {entry.time}</span>}</span>
      <strong>{title || "Приём пищи"}</strong>
      {detail && <span className="jp-entry__details">{detail}</span>}
    </span>
    <Icon name="right" size={17}/>
  </button>
}

