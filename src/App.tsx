import { useCallback, useEffect, useRef, useState } from "react"
import { exampleJournal } from "./demo"
import { Conversation } from "./Conversation"
import { Modal } from "./Dialog"
import { DateDialog, DetailsDialog, EntryDialog } from "./EntryDialog"
import { GoalsDialog } from "./GoalsDialog"
import { SheetsDialog } from "./SheetsDialog"
import { dateLabel, dayTypes, defaultPreferences, isMeal, number, nutritionGoals, orderByTime, rememberProduct, shiftDate, today } from "./journal"
import type { DayPlan, JournalEntry, Preferences, Product, Section } from "./journal"
import { readJournal, saveEntry, saveGoals, saveSynced } from "./storage"
import { applySheetEntities, exchangeSheets, sheetsStatus } from "./sheetSync"
import type { SheetChoice, SheetState, SheetStatus } from "./sheetSync"
import { Balance, EntryCard, Icon, WeekChart, WeightSummary } from "./Visuals"

type Dialog = { kind: "calendar" } | { kind: "goals" } | { kind: "sheets" } | { kind: "settings" }
  | { kind: "details"; entry: JournalEntry; justSaved?: boolean }
  | { kind: "entry"; entry?: JournalEntry; initialPhoto?: File }
interface Journal {
  entries: JournalEntry[]
  products: Product[]
  plans: DayPlan[]
  preferences: Preferences
}

export function App() {
  const [currentDate, setCurrentDate] = useState(today)
  const [section, setSection] = useState<Section>("food")
  const [day, setDay] = useState(currentDate)
  const [journal, setJournal] = useState<Journal>({ entries: [], products: [], plans: [], preferences: defaultPreferences })
  const [demo, setDemo] = useState(() => new URLSearchParams(location.search).has("demo"))
  const [samples, setSamples] = useState<Journal>(() => exampleJournal(currentDate))
  const [dialog, setDialog] = useState<Dialog | null>(null)
  const [view, setView] = useState<"chat" | "journal">("chat")
  const [loading, setLoading] = useState(true)
  const [storageError, setStorageError] = useState(false)
  const [notice, setNotice] = useState("")
  const [sheetService, setSheetService] = useState<SheetStatus>({ mode: "disabled" })
  const [sheetState, setSheetState] = useState<SheetState>()
  const [sheetDirty, setSheetDirty] = useState(false)
  const [sheetError, setSheetError] = useState("")
  const [sheetRunning, setSheetRunning] = useState(false)
  const exchangeActive = useRef(false)
  const main = useRef<HTMLElement>(null)

  useEffect(() => {
    function refreshDate() {
      const next = today()
      if (currentDate === next) return
      setCurrentDate(next)
      setDay(selected => selected === currentDate ? next : selected)
    }
    window.addEventListener("focus", refreshDate)
    document.addEventListener("visibilitychange", refreshDate)
    const timer = window.setInterval(refreshDate, 30_000)
    return () => {
      window.removeEventListener("focus", refreshDate)
      document.removeEventListener("visibilitychange", refreshDate)
      window.clearInterval(timer)
    }
  }, [currentDate])

  useEffect(() => {
    let active = true
    readJournal().then(data => {
      if (active) {
        setJournal({ ...data, preferences: data.preferences ?? defaultPreferences })
        setSheetState(data.sheetState)
        setSheetDirty(Boolean(data.sheetState && data.revision > data.sheetState.syncedRevision))
      }
    }).catch(() => {
      if (active) setStorageError(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    sheetsStatus().then(status => { if (active) setSheetService(status) }).catch(() => {})
    return () => { active = false }
  }, [])

  const sync = useCallback(async (write: boolean, choices?: Record<string, SheetChoice>) => {
    if (demo || exchangeActive.current) return
    exchangeActive.current = true
    setSheetRunning(true)
    setSheetError("")
    try {
      const current = await readJournal()
      const response = await exchangeSheets(current, current.sheetState, write, choices)
      const next = applySheetEntities(current, response.entities)
      const { mode, scope, baseline, issues, conflicts, imported, sent, pending } = response
      const state = {
        scope, baseline, issues, conflicts, imported, sent, pending,
        automatic: mode === "live" && (write || Boolean(current.sheetState?.automatic)),
        checkedAt: new Date().toISOString(), syncedRevision: current.revision + 1,
      }
      await saveSynced(next, state, current.revision)
      setJournal({ ...next, products: current.products })
      setSheetState(state)
      setSheetDirty(false)
    } catch (error) {
      setSheetError(error instanceof Error && error.message !== "Failed to fetch" ?
        error.message : "Не удалось связаться с сервером. Локальные записи сохранены.")
    } finally {
      setSheetRunning(false)
      exchangeActive.current = false
    }
  }, [demo])

  const automatic = Boolean(sheetState?.automatic)
  useEffect(() => {
    if (demo || !automatic || sheetService.mode !== "live") return
    const timer = window.setInterval(() => { if (navigator.onLine) void sync(true) }, 60000)
    return () => window.clearInterval(timer)
  }, [automatic, demo, sheetService.mode, sync])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(""), 3100)
    return () => window.clearTimeout(timer)
  }, [notice])

  const { entries: records, products, plans, preferences } = demo ? samples : journal
  const plan = plans.find(item => item.date === day)
  const goals = nutritionGoals(preferences, plan)
  const dayType = plan?.customKcal == null ? dayTypes[plan?.type ?? "ordinary"] : "Своя цель на день"
  const proteinRange = preferences.proteinMin === preferences.proteinMax ? number(preferences.proteinMax) :
    `${number(preferences.proteinMin)}–${number(preferences.proteinMax)}`
  const daily = orderByTime(records.filter(record => record.date === day))
  const meals = daily.filter(isMeal)
  const regularEntries = section === "food" ? [...meals].reverse() : daily.filter(entry => !isMeal(entry))
  const hero = section === "food" ? meals.filter(meal => meal.photo)
    .sort((a, b) => (b.nutrition.kcal ?? 0) - (a.nutrition.kcal ?? 0))[0] : undefined
  const visible = hero ? [hero, ...regularEntries.filter(entry => entry.id !== hero.id)] : regularEntries
  const weekEnd = day < shiftDate(currentDate, -6) ? day : currentDate
  const close = () => setDialog(null)

  function switchSection(next: Section) {
    setSection(next)
    main.current?.scrollTo({ top: 0 })
  }

  function toggleDemo() {
    const next = !demo
    if (next) setSamples(exampleJournal(currentDate))
    const url = new URL(location.href)
    if (next) url.searchParams.set("demo", "1")
    else url.searchParams.delete("demo")
    history.replaceState(null, "", url)
    setDay(currentDate)
    setDemo(next)
    setNotice("")
    main.current?.scrollTo({ top: 0 })
  }

  async function store(record: JournalEntry, remember = false, showResult = false, keepChat = false) {
    let product: Product | undefined
    if (isMeal(record)) {
      const meal = record
      if (remember) product = rememberProduct(record, products)
      else {
        const linked = products.find(item => item.id === meal.productId)
        if (linked && meal.grams !== null && !linked.portions.includes(meal.grams)) {
          product = { ...linked, portions: [...linked.portions, meal.grams] }
        }
      }
      if (product) record = { ...record, productId: product.id }
    }
    const updatedProduct = product
    const update = (existing: Journal): Journal => ({
      ...existing,
      entries: [...existing.entries.filter(item => item.id !== record.id), record],
      products: updatedProduct ? [...existing.products.filter(item => item.id !== updatedProduct.id), updatedProduct] : existing.products,
    })
    if (demo) setSamples(update)
    else {
      await saveEntry(record, product)
      setJournal(update)
      setSheetDirty(true)
    }
    if (keepChat) return
    if (record.date !== day) setDay(record.date)
    setDialog(showResult ? { kind: "details", entry: record, justSaved: true } : null)
    setNotice(isMeal(record) && record.source?.estimated && record.nutrition.kcal !== null
      ? `Записано${record.grams === null ? "" : ` · ${record.source.estimatedPortion ? "≈ " : ""}${number(record.grams)} г`} · ≈ ${number(record.nutrition.kcal)} ккал`
      : demo ? "Записано в примере" : isMeal(record) && record.nutritionPending ? "Черновик сохранён"
      : remember ? "Запись сохранена и продукт в базе" : "Запись сохранена")
  }

  function applyConversation(entries: JournalEntry[]) {
    if (!entries.length) return
    const update = (existing: Journal): Journal => ({ ...existing,
      entries: [...existing.entries.filter(item => !entries.some(entry => entry.id === item.id)), ...entries] })
    if (demo) setSamples(update)
    else { setJournal(update); setSheetDirty(true) }
  }

  async function storeGoals(next: Preferences, updated: DayPlan) {
    const update = (existing: Journal): Journal => ({
      ...existing, preferences: next, plans: [...existing.plans.filter(item => item.date !== updated.date), updated],
    })
    if (demo) setSamples(update)
    else {
      await saveGoals(next, updated)
      setJournal(update)
      setSheetDirty(true)
    }
    close()
    setNotice("Цели сохранены")
  }

  return <div className="jp">
    <header className="jp-top">
      <div className="jp-brand"><span className="jp-brandmark"><Icon name="spark" size={18}/></span>Мой путь</div>
      <div className="jp-top-actions">
        {demo && <button type="button" className="jp-sample-mode" onClick={toggleDemo} aria-label="Выйти из примера">
          Демо <Icon name="close" size={13}/>
        </button>}
        <button type="button" className="jp-view-button" onClick={() => setView(view === "chat" ? "journal" : "chat")}>
          <Icon name={view === "chat" ? "sheets" : "chat"} size={18}/>{view === "chat" ? "Дневник" : "Чат"}
        </button>
        <button type="button" className="jp-icon-button" onClick={() => setDialog({ kind: "settings" })}
          disabled={!demo && (loading || storageError)} aria-label="Настройки"><Icon name="more" size={20}/></button>
      </div>
    </header>
    <div className="jp-chat-screen" hidden={view !== "chat"}>
      {storageError ? <p className="jp-empty jp-error" role="alert">Хранилище недоступно. Попробуй обновить страницу.</p> :
        <Conversation key={demo ? "demo" : "personal"} journal={{ entries: records, preferences, plans }} demo={demo}
          onApply={applyConversation} onOpen={id => {
            const entry = records.find(item => item.id === id)
            if (entry) setDialog({ kind: "details", entry })
            else setNotice("Запись не найдена в дневнике")
          }}/>} 
    </div>
    <main className="jp-main" ref={main} hidden={view !== "journal"}>
      <div className="jp-journal-tabs">
        <button type="button" aria-pressed={section === "food"} onClick={() => switchSection("food")}>Питание</button>
        <button type="button" aria-pressed={section === "training"} onClick={() => switchSection("training")}>Тренировки и вес</button>
        <button type="button" className="jp-icon-button" aria-label="Выбрать дату" onClick={() => setDialog({ kind: "calendar" })}><Icon name="calendar"/></button>
      </div>
      <section className="jp-dayhead" aria-label="Выбранный день">
        <div><p>{section === "food" ? "Дневник питания" : "Тренировки и вес"}</p><h1>{day === currentDate ? "Сегодня" : dateLabel(day)}</h1></div>
        <div className="jp-date">
          <button type="button" onClick={() => setDay(shiftDate(day, -1))} aria-label="Предыдущий день"><Icon name="left" size={16}/></button>
          <span>{dateLabel(day)}</span>
          <button type="button" onClick={() => setDay(shiftDate(day, 1))} disabled={day === currentDate} aria-label="Следующий день"><Icon name="right" size={16}/></button>
        </div>
      </section>
      {section === "food" ? <Balance meals={meals} goals={goals} dayType={dayType} proteinRange={proteinRange} ongoing={day === currentDate}/>
        : <WeightSummary entries={daily} preferences={preferences}/>}
      <section className="jp-records">
        <div className="jp-section-head">
          <h2>{section === "food" ? "Приёмы пищи" : "Тренировки и взвешивания"}</h2>
          {visible.length > 0 && <span>{visible.length} за день</span>}
        </div>
        {!demo && loading && <p className="jp-empty" role="status">Открываем дневник…</p>}
        {!demo && storageError && <p className="jp-empty jp-error" role="alert">Хранилище недоступно. Попробуй обновить страницу.</p>}
        {visible.length ? <div className={section === "food" ? "jp-photo-list" : "jp-list"}>
          {visible.map(entry => <EntryCard key={entry.id} entry={entry} hero={entry === hero} onOpen={() => setDialog({ kind: "details", entry })}/>)}
        </div> : (demo || (!loading && !storageError)) && <div className="jp-empty-card">
          <span className="jp-entry__badge"><Icon name={section === "food" ? "food" : "train"} size={21}/></span>
          <div>
            <strong>За этот день записей пока нет</strong>
            <p>{section === "food" ? "Добавь, что ты съел, или приложи фото блюда." : "Добавь тренировку или взвешивание."}</p>
            {!demo && journal.entries.length === 0 && <button type="button" className="jp-link" onClick={toggleDemo}>Посмотреть пример</button>}
          </div>
        </div>}
      </section>
      <WeekChart end={weekEnd} day={day} today={currentDate} entries={records} section={section}
        goalForDate={date => nutritionGoals(preferences, plans.find(item => item.date === date)).kcal} onSelect={setDay}/>
    </main>
    {notice && <div className="jp-toast" role="status"><Icon name="check" size={18}/>{notice}</div>}
    {dialog?.kind === "calendar" && <DateDialog selected={day} end={currentDate} onClose={close} onSelect={date => { setDay(date); close() }}/>}
    {dialog?.kind === "goals" && <GoalsDialog day={day} plan={plan} preferences={preferences} onSave={storeGoals} onClose={close}/>}
    {dialog?.kind === "settings" && <Modal title="Настройки" onClose={close}>
      <div className="jp-form">
        <button type="button" className="jp-photo-button" onClick={() => setDialog({ kind: "goals" })}><Icon name="settings"/>Цели питания и веса</button>
        {!demo && <button type="button" className="jp-photo-button" onClick={() => setDialog({ kind: "sheets" })}><Icon name="sheets"/>Google Таблицы</button>}
      </div>
    </Modal>}
    {dialog?.kind === "sheets" && <SheetsDialog service={sheetService} state={sheetState} dirty={sheetDirty}
      running={sheetRunning} error={sheetError} onSync={sync} onClose={close}/>}
    {dialog?.kind === "details" && <DetailsDialog entry={dialog.entry} history={records} justSaved={dialog.justSaved} onClose={close}
      onEdit={() => setDialog({ kind: "entry", entry: dialog.entry })} onSave={store}/>}
    {dialog?.kind === "entry" && <EntryDialog entry={dialog.entry} initialPhoto={dialog.initialPhoto} selectedDate={day} section={section}
      yesterday={orderByTime(records.filter(item => item.date === shiftDate(day, -1))).filter(isMeal)}
      products={products} onClose={close} onSave={store}/>}
  </div>
}

