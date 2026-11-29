import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { answerChat } from "./chat"
import type { ChatJournal, ChatMessage } from "./chat"
import { Modal } from "./Dialog"
import { photoIssue } from "./QuickIntake"
import { dateLabel } from "./journal"
import type { JournalEntry, Section } from "./journal"
import { EntryPhoto, Icon } from "./Visuals"

const prompts = {
  food: ["Сколько белка осталось?", "Что я ел вчера?", "Что можно на ужин?"],
  training: ["Как меняется утренний вес?", "Покажи тренировки за неделю"],
}

export function ChatDialog({ journal, section, day, today, messages, onMessage, onSave, onClose }: {
  journal: ChatJournal; section: Section; day: string; today: string; messages: ChatMessage[]
  onMessage: (message: ChatMessage) => void; onSave: (entry: JournalEntry) => Promise<void>; onClose: () => void
}) {
  const [input, setInput] = useState("")
  const [photo, setPhoto] = useState<File>()
  const [photoError, setPhotoError] = useState("")
  const [busy, setBusy] = useState(false)
  const request = useRef<AbortController | null>(null)
  const saving = useRef(false)
  const log = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)

  useEffect(() => () => request.current?.abort(), [])
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, busy])

  async function send(value: string, attachment?: File) {
    const text = value.trim()
    if ((!text && !attachment) || text.length > 1200 || request.current) return
    const active = new AbortController()
    request.current = active
    onMessage({ id: crypto.randomUUID(), role: "user", text: attachment ? [text, "📎 Фото"].filter(Boolean).join("\n") : text })
    setInput("")
    setPhoto(undefined)
    setPhotoError("")
    setBusy(true)
    try {
      const { record, ...reply } = await answerChat(text, { ...journal, section, day, today, history: messages }, active.signal, attachment)
      if (active.signal.aborted) return
      if (record) {
        saving.current = true
        await onSave(record)
      }
      onMessage({ ...reply, id: crypto.randomUUID(), role: "assistant", record: record && { id: record.id, kind: record.kind } })
    } catch (error) {
      if (!active.signal.aborted) {
        setInput(text)
        setPhoto(attachment)
        onMessage({ id: crypto.randomUUID(), role: "assistant",
          text: saving.current ? "Запись не сохранилась. Отправь её ещё раз." : error instanceof Error && error.message !== "Failed to fetch"
            ? error.message : "Не удалось получить ответ. Попробуй ещё раз." })
      }
    } finally {
      request.current = null
      saving.current = false
      if (!active.signal.aborted) setBusy(false)
    }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void send(input, photo)
  }

  return <Modal title={section === "food" ? "Чат о питании" : "Чат о тренировках и весе"} onClose={() => { if (!saving.current) onClose() }}>
    <div className="jp-chat">
      <p className="jp-chat-date">{day === today ? "Сегодня" : dateLabel(day)}</p>
      <div className="jp-chat-log" ref={log} role="log" aria-label="Сообщения">
        {messages.map(message => <div key={message.id} className={`jp-chat-message jp-chat-message--${message.role}`}>
          <p>{message.text}</p>
          {message.links?.map(link => /^https?:\/\//i.test(link.url) && <a key={link.url} href={link.url} target="_blank" rel="noreferrer">{link.label} ↗</a>)}
        </div>)}
        {busy && <p role="status" className="jp-chat-pending">Готовлю ответ…</p>}
      </div>
      {!messages.length && <div className="jp-chat-prompts">
        {prompts[section].map(text => <button type="button" key={text} onClick={() => void send(text)}>{text}</button>)}
      </div>}
      <form className="jp-form jp-chat-form" onSubmit={submit}>
        <label className="jp-field"><span className="jp-sr">Сообщение чату</span>
          <textarea rows={2} maxLength={1200} value={input} disabled={busy} onChange={event => setInput(event.target.value)}
            placeholder={section === "food" ? "Например, сколько белка осталось?" : "Например, утром вес 86,2 кг"}/>
        </label>
        {photo && <EntryPhoto photo={photo} alt="Фото для чата" className="jp-form-image"/>}
        {photoError && <p className="jp-error" role="alert">{photoError}</p>}
        <input ref={picker} className="jp-sr" type="file" accept="image/*" tabIndex={-1} aria-label="Прикрепить фото к сообщению"
          onChange={event => {
            const file = event.target.files?.[0]
            event.target.value = ""
            if (!file) return
            const issue = photoIssue(file)
            setPhotoError(issue)
            if (!issue) setPhoto(file)
          }}/>
        <div className="jp-chat-actions">
          <button type="button" className="jp-icon-button" aria-label={photo ? "Убрать фото из сообщения" : "Добавить фото к сообщению"}
            disabled={busy} onClick={() => { if (photo) setPhoto(undefined); else picker.current?.click(); setPhotoError("") }}>
            <Icon name={photo ? "close" : "photo"} size={20}/>
          </button>
          <button className="jp-add" type="submit" disabled={busy || (!input.trim() && !photo)}><Icon name="send"/><span>Отправить</span></button>
        </div>
      </form>
    </div>
  </Modal>
}
