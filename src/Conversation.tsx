import { useEffect, useRef, useState } from "react"
import type { FormEvent } from "react"
import { currentTime, dailyNutrition, isMeal, number, today, weightContexts } from "./journal"
import type { JournalEntry } from "./journal"
import type { ConversationJournal, ConversationMessage, ConversationResult } from "./conversationTypes"
import { commitConversation, readConversationDraft, readConversationMessages, readJournal, saveConversationDraft, saveConversationMessage } from "./storage"
import { photoData, photoIssue } from "./QuickIntake"
import { EntryPhoto, Icon } from "./Visuals"

function receipt(entries: JournalEntry[], operations: string[]) {
  return entries.map((entry, index) => {
    const verb = operations[index] === "update" ? "Обновил" : "Записал"
    if (entry.kind === "weight") return `${verb}: ${weightContexts[entry.context].toLowerCase()} — ${number(entry.kilograms)} кг · ${entry.date}.`
    if (entry.kind === "workout") return `${verb}: ${entry.title} · ${entry.exercises?.length ?? 0} упр. · ${entry.date}.`
    const amount = entry.grams === null ? "" : ` · ${entry.source?.estimatedPortion ? "≈ " : ""}${number(entry.grams)} г`
    const kcal = entry.nutrition.kcal === null ? "КБЖУ пока неизвестны" : `${entry.source?.estimated ? "≈ " : ""}${number(entry.nutrition.kcal)} ккал`
    return `${verb}: ${entry.title}${amount} · ${kcal} · ${entry.date}.`
  }).join("\n")
}

export function Conversation({ journal, demo, onApply, onOpen }: {
  journal: ConversationJournal; demo: boolean; onApply: (entries: JournalEntry[]) => void; onOpen: (id: string) => void
}) {
  const [messages, setMessages] = useState<ConversationMessage[]>([])
  const [text, setText] = useState("")
  const [photos, setPhotos] = useState<Blob[]>([])
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string>()
  const [error, setError] = useState("")
  const running = useRef(false)
  const log = useRef<HTMLDivElement>(null)
  const picker = useRef<HTMLInputElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const alive = useRef(true)

  useEffect(() => {
    alive.current = true
    if (demo) { setLoaded(true); return }
    Promise.all([readConversationMessages(), readConversationDraft()]).then(([history, draft]) => {
      if (!alive.current) return
      setMessages(history)
      if (draft) { setText(draft.text); setPhotos(draft.photos) }
      setLoaded(true)
    }).catch(() => setError("Не удалось открыть переписку на устройстве. Обнови страницу — отправка пока недоступна."))
    return () => { alive.current = false }
  }, [demo])

  useEffect(() => {
    if (!loaded || demo) return
    const timer = window.setTimeout(() => {
      void saveConversationDraft({ text, photos }).catch(() => setError("Не удалось сохранить черновик. Не закрывай страницу до отправки."))
    }, 300)
    return () => window.clearTimeout(timer)
  }, [text, photos, loaded, demo])

  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight
  }, [messages, busy])

  const update = (message: ConversationMessage) => setMessages(previous => {
    const found = previous.some(item => item.id === message.id)
    return found ? previous.map(item => item.id === message.id ? message : item) : [...previous, message]
  })

  async function send(retry?: ConversationMessage) {
    if (running.current || !loaded || (!retry && !text.trim() && !photos.length)) return
    running.current = true
    setError("")
    const user: ConversationMessage = retry ? { ...retry, status: "pending", error: undefined } : {
      id: crypto.randomUUID(), role: "user", text: text.trim(), photos, createdAt: Date.now(), status: "pending",
    }
    setBusy(user.id)
    let persisted = demo
    try {
      if (!demo) await saveConversationMessage(user)
      persisted = true
      update(user)
      if (!retry) { setText(""); setPhotos([]) }
      const current = demo ? { ...journal, revision: 0 } : await readJournal()
      // Reuse a recent photo only when continuing a clarification, not after a completed recording.
      const previous = messages.slice(0, retry ? messages.findIndex(item => item.id === retry.id) : messages.length)
      const lastAssistant = [...previous].reverse().find(item => item.role === "assistant")
      const recentPhoto = lastAssistant?.records?.length === 0 && lastAssistant.photoContext
        ? previous.find(item => item.id === lastAssistant.photoContext && item.status === "complete") : undefined
      const photoContext = user.photos?.length ? user.id : recentPhoto?.id
      const attachments = user.photos?.length ? user.photos : recentPhoto?.photos ?? []
      const encoded = await Promise.all(attachments.map(photo => photoData(photo).catch(() => {
        throw Error("Не удалось открыть одно из фото. Попробуй JPG или PNG. Сообщение осталось в чате.")
      })))
      const entries = current.entries.map(entry => {
        if (!isMeal(entry)) return entry
        const { photo: _photo, photos: _photos, ...value } = entry
        return value
      })
      const response = await fetch("/api/conversation", {
        method: "POST", headers: { "content-type": "application/json" }, signal: AbortSignal.timeout(125000),
        body: JSON.stringify({ id: user.id, text: user.text, photos: encoded, today: today(), time: currentTime(),
          history: previous.filter(item => item.status !== "error" && item.status !== "pending").slice(-30)
            .map(item => ({ role: item.role, content: item.text || `Фото: ${item.photos?.length ?? 0}` })),
          entries, preferences: current.preferences ?? journal.preferences, plans: current.plans }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => null)
        throw Error(data?.error ?? `Сервис вернул ошибку ${response.status}. Сообщение осталось в чате.`)
      }
      const result: ConversationResult = await response.json()
      if (!Array.isArray(result.changes) || typeof result.text !== "string") throw Error("Не удалось прочитать ответ помощника. Повтори отправку.")
      const saved = result.changes.map(({ entry, photoIndexes }) => {
        const old = current.entries.find(item => item.id === entry.id)
        if (!isMeal(entry)) return entry
        const attached = photoIndexes.map(index => attachments[index]).filter(Boolean)
        return { ...(old?.kind === "meal" ? old : undefined), ...entry,
          ...(attached.length ? { photos: attached, photo: attached[0] } : {}) }
      })
      const confirmation = receipt(saved, result.changes.map(change => change.operation))
      const assistant: ConversationMessage = { id: `reply-${user.id}`, replyTo: user.id, role: "assistant",
        text: [confirmation, result.text].filter(Boolean).join("\n\n"), createdAt: Date.now(), records: saved.map(entry => entry.id), status: "complete", photoContext }
      if (!demo) await commitConversation(saved, user, assistant, current.revision)
      if (alive.current) {
        onApply(saved)
        update({ ...user, status: "complete" })
        update(assistant)
      }
    } catch (issue) {
      const message = issue instanceof Error && !["Failed to fetch", "Load failed"].includes(issue.message) && issue.name !== "TimeoutError"
        ? issue.message : "Не удалось получить ответ. Текст и фото сохранены в чате — повтори отправку, когда появится связь."
      if (persisted) {
        const failed = { ...user, status: "error" as const, error: message }
        if (!demo) await saveConversationMessage(failed).catch(() => {})
        if (alive.current) update(failed)
      } else if (alive.current) setError("Не удалось сохранить сообщение на устройстве. Текст и фото остались в поле ввода.")
    } finally {
      running.current = false
      if (alive.current) { setBusy(undefined); input.current?.focus() }
    }
  }

  function submit(event: FormEvent) { event.preventDefault(); void send() }
  const meals = journal.entries.filter(isMeal).filter(entry => entry.date === today())
  const total = dailyNutrition(meals, "kcal")
  return <section className="jp-conversation" aria-label="Общий чат дневника">
    <div className="jp-conversation-log" role="log" aria-label="Переписка дневника" ref={log} aria-busy={Boolean(busy)}>
      {!loaded && !error && <p role="status">Открываю переписку…</p>}
      {loaded && !messages.length && <div className="jp-conversation-welcome">
        <span className="jp-brandmark"><Icon name="spark" size={28}/></span>
        <h1>Как проходит твой день?</h1>
        <p>Пиши про еду, тренировки и вес. Присылай фото — запишу в дневник и посчитаю итоги.</p>
      </div>}
      {messages.map(message => <article key={message.id} className={`jp-chat-message jp-chat-message--${message.role}`}>
        {Boolean(message.photos?.length) && <div className="jp-message-photos">
          {message.photos!.map((photo, index) => <EntryPhoto key={index} photo={photo} alt={`Фото ${index + 1} из сообщения`}/>)}
        </div>}
        {message.text && <p>{message.text}</p>}
        {message.role === "assistant" && Boolean(message.records?.length) && <div className="jp-saved-links">
          {message.records!.map((id, i) => <button key={id} type="button" className="jp-link" onClick={() => onOpen(id)}>
            <Icon name="check" size={15}/>{message.records!.length === 1 ? "Запись в дневнике" : `Запись ${i + 1}`}
          </button>)}
        </div>}
        {message.role === "user" && message.status !== "complete" && busy !== message.id && <div className="jp-message-error">
          <p role="alert">{message.error ?? "Отправка прервалась. Сообщение и фото сохранены, можно повторить."}</p>
          <button type="button" className="jp-photo-button" disabled={Boolean(busy)} onClick={() => void send(message)}>Повторить</button>
        </div>}
        {busy === message.id && <p className="jp-chat-pending" role="status">Разбираю сообщение и готовлю ответ…</p>}
      </article>)}
    </div>
    <div className="jp-composer-area">
      {total.total !== null && <p className="jp-today-total">Сегодня · {total.estimated || total.partial ? "≈ " : ""}{number(total.total)} ккал{total.partial ? " · есть неполные записи" : ""}</p>}
      {demo && <p className="jp-today-total">Пример · записи в этом режиме временные</p>}
      {error && <p className="jp-error" role="alert">{error}</p>}
      <form className="jp-composer" onSubmit={submit}>
        {photos.length > 0 && <div className="jp-composer-photos">
          {photos.map((photo, i) => <div key={i}><EntryPhoto photo={photo} alt={`Прикреплённое фото ${i + 1}`}/>
            <button type="button" aria-label={`Убрать фото ${i + 1}`} onClick={() => setPhotos(items => items.filter((_, index) => index !== i))}><Icon name="close" size={16}/></button>
          </div>)}
        </div>}
        <label className="jp-field"><span className="jp-sr">Сообщение дневнику</span>
          <textarea ref={input} rows={2} value={text} maxLength={12000} disabled={!loaded}
            onChange={event => setText(event.target.value)} placeholder="Напиши что-нибудь или добавь фото"
            onKeyDown={event => {
              if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing && !window.matchMedia("(pointer: coarse)").matches) {
                event.preventDefault(); void send()
              }
            }}/>
        </label>
        <input ref={picker} type="file" className="jp-sr" accept="image/*" multiple tabIndex={-1} aria-label="Выбрать фотографии"
          onChange={event => {
            const files = Array.from(event.target.files ?? [])
            event.target.value = ""
            if (!files.length) return
            const issue = files.map(file => photoIssue(file)).find(Boolean)
            if (issue) { setError(issue); return }
            if (photos.length + files.length > 8) { setError("Можно прикрепить до 8 фото к одному сообщению."); return }
            setPhotos(previous => [...previous, ...files]); setError("")
          }}/>
        <div className="jp-composer-actions">
          <button type="button" className="jp-icon-button" aria-label="Добавить фотографии" disabled={!loaded || photos.length >= 8} onClick={() => picker.current?.click()}><Icon name="plus" size={23}/></button>
          <span>{photos.length ? `${photos.length} фото` : "Еда, тренировки, вес — всё сюда"}</span>
          <button type="submit" className="jp-send" aria-label="Отправить сообщение" disabled={!loaded || Boolean(busy) || (!text.trim() && !photos.length)}><Icon name="send" size={21}/></button>
        </div>
      </form>
    </div>
  </section>
}
