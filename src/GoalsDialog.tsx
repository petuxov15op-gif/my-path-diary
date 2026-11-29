import { useState } from "react"
import type { FormEvent } from "react"
import { DecimalField, fieldNumber, fieldText, Modal, parseNumber } from "./Dialog"
import { dateLabel, dayTypes, number } from "./journal"
import type { DayPlan, DayType, Preferences } from "./journal"
import { Icon } from "./Visuals"

export function GoalsDialog({ day, plan, preferences, onSave, onClose }: {
  day: string; plan?: DayPlan; preferences: Preferences
  onSave: (preferences: Preferences, plan: DayPlan) => Promise<void>; onClose: () => void
}) {
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  const [type, setType] = useState<DayType>(plan?.type ?? "ordinary")
  const [manual, setManual] = useState(String(plan?.customKcal ?? ""))
  const [presets, setPresets] = useState({
    ordinary: String(preferences.kcal.ordinary), training: String(preferences.kcal.training), heavy: String(preferences.kcal.heavy),
  })
  const goal = parseNumber(manual) || parseNumber(presets[type])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (saving) return
    const data = new FormData(event.currentTarget)
    const customKcal = fieldNumber(data, "custom")
    const ordinary = fieldNumber(data, "ordinary")
    const training = fieldNumber(data, "training")
    const heavy = fieldNumber(data, "heavy")
    const proteinMin = fieldNumber(data, "protein-min")
    const proteinMax = fieldNumber(data, "protein-max")
    const fat = fieldNumber(data, "fat")
    const initialWeight = fieldNumber(data, "initial-weight")
    const targetWeight = fieldNumber(data, "target-weight")
    if (!ordinary || !training || !heavy || customKcal === 0) {
      setError("Цель по калориям должна быть больше нуля.")
      return
    }
    if (proteinMin === null || proteinMax === null || fat === null || proteinMin > proteinMax) {
      setError("Проверь диапазон белка и цель по жирам.")
      return
    }
    if (initialWeight === 0 || targetWeight === 0) {
      setError("Вес должен быть больше нуля.")
      return
    }
    setError("")
    setSaving(true)
    try {
      await onSave({ kcal: { ordinary, training, heavy }, proteinMin, proteinMax, fat, initialWeight, targetWeight },
        { date: day, type: fieldText(data, "type") as DayType, customKcal })
    } catch {
      setError("Цели не сохранились. Попробуй ещё раз.")
      setSaving(false)
    }
  }

  return <Modal title="Цели" onClose={() => { if (!saving) onClose() }}>
    <form className="jp-form" onSubmit={submit}>
      <p>{dateLabel(day)}</p>
      <label className="jp-field"><span>Тип дня</span>
        <select name="type" value={type} onChange={event => setType(event.target.value as DayType)}>
          {Object.entries(dayTypes).map(([value, text]) => <option key={value} value={value}>{text}</option>)}
        </select>
      </label>
      <DecimalField name="custom" label="Своя цель на этот день, ккал" value={manual} onChange={setManual}/>
      {goal ? <p>На выбранный день · {number(goal)} ккал</p> : null}

      <fieldset className="jp-form__nutrition">
        <legend>Ориентиры по типу дня</legend>
        {Object.entries(dayTypes).map(([key, label]) => <DecimalField key={key} name={key} label={`${label}, ккал`}
          value={presets[key as DayType]} onChange={value => setPresets(previous => ({ ...previous, [key]: value }))} required/>)}
      </fieldset>
      <fieldset className="jp-form__nutrition">
        <legend>БЖУ</legend>
        <DecimalField name="protein-min" label="Белки от, г" value={preferences.proteinMin} required/>
        <DecimalField name="protein-max" label="Белки до, г" value={preferences.proteinMax} required/>
        <DecimalField name="fat" label="Жиры, г" value={preferences.fat} required/>
      </fieldset>
      <p>Ориентир по углеводам рассчитывается из оставшихся калорий.</p>
      <fieldset className="jp-form__nutrition">
        <legend>Вес</legend>
        <DecimalField name="initial-weight" label="Исходный вес, кг" value={preferences.initialWeight}/>
        <DecimalField name="target-weight" label="Целевой вес, кг" value={preferences.targetWeight}/>
      </fieldset>
      {error && <p role="alert" className="jp-error">{error}</p>}
      <button className="jp-add" type="submit" disabled={saving}><Icon name="check"/><span>{saving ? "Сохраняем…" : "Сохранить цели"}</span></button>
    </form>
  </Modal>
}

