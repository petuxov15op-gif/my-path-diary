import { useEffect, useRef } from "react"
import type { ReactNode } from "react"
import { Icon } from "./Visuals"

export function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
  }, [])
  return <dialog className="jp-dialog" ref={dialog} aria-labelledby="jp-dialog-title"
    onCancel={event => { event.preventDefault(); onClose() }}>
    <header className="jp-dialog__header">
      <h2 id="jp-dialog-title">{title}</h2>
      <button type="button" className="jp-icon-button" onClick={onClose} aria-label="Закрыть"><Icon name="close"/></button>
    </header>
    {children}
  </dialog>
}

export function fieldText(data: FormData, name: string) {
  return String(data.get(name) ?? "").trim()
}

export function fieldNumber(data: FormData, name: string): number | null {
  return parseNumber(fieldText(data, name))
}

export function parseNumber(value: string): number | null {
  if (!value) return null
  const parsed = Number(value.replace(",", "."))
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null
}

export function DecimalField({ name, label, value, onChange, required = false, readOnly = false, precision = 2 }: {
  name: string; label: string; value?: number | string | null; onChange?: (value: string) => void; required?: boolean; readOnly?: boolean; precision?: number
}) {
  return <label className="jp-field">
    <span>{label}</span>
    <input name={name} inputMode="decimal" pattern={`[0-9]+([.,][0-9]{1,${precision}})?`} required={required} maxLength={12} readOnly={readOnly}
      {...(onChange ? { value: value ?? "", onChange: event => onChange(event.target.value) } : { defaultValue: value ?? "" })}/>
  </label>
}
