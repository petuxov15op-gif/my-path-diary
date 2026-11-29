import type { ChatMessage } from "./chat"
import type { DayPlan, JournalEntry, Preferences, Product, Section } from "./journal"
import type { SheetState } from "./sheetSync"
import type { ConversationMessage } from "./conversationTypes"

let connection: Promise<IDBDatabase> | undefined

function openJournal() {
  if (!connection) {
    connection = new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("moy-put", 4)
      request.onupgradeneeded = event => {
        const db = request.result
        if (event.oldVersion < 1) db.createObjectStore("entries", { keyPath: "id" })
        if (event.oldVersion < 2) {
          db.createObjectStore("products", { keyPath: "id" })
          db.createObjectStore("plans", { keyPath: "date" })
          db.createObjectStore("preferences")
        }
        if (event.oldVersion < 3) db.createObjectStore("sheets")
        if (event.oldVersion < 4) {
          const messages = db.createObjectStore("conversation", { keyPath: "id" })
          for (const section of ["food", "training"]) {
            const previous = request.transaction!.objectStore("preferences").get(`chat-${section}`)
            previous.onsuccess = () => (previous.result ?? []).forEach((message: ChatMessage, index: number) =>
              messages.put({ id: message.id, role: message.role, text: message.text,
                createdAt: (section === "food" ? 0 : 100000) + index, status: "complete" }))
          }
        }
      }
      request.onsuccess = () => {
        const db = request.result
        db.onversionchange = () => { db.close(); connection = undefined }
        resolve(db)
      }
      request.onerror = () => reject(request.error)
    }).catch(error => {
      connection = undefined
      throw error
    })
  }
  return connection
}

function result<T>(request: IDBRequest<T>) {
  return new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

function completed(transaction: IDBTransaction) {
  return new Promise<void>((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error)
  })
}

export async function readJournal() {
  const db = await openJournal()
  const transaction = db.transaction(["entries", "products", "plans", "preferences", "sheets"])
  const sync = transaction.objectStore("sheets")
  const [entries, products, plans, preferences, sheetState, revision] = await Promise.all([
    result<JournalEntry[]>(transaction.objectStore("entries").getAll()),
    result<Product[]>(transaction.objectStore("products").getAll()),
    result<DayPlan[]>(transaction.objectStore("plans").getAll()),
    result<Preferences | undefined>(transaction.objectStore("preferences").get("goals")),
    result<SheetState | undefined>(sync.get("state")),
    result<number | undefined>(sync.get("revision")),
  ])
  return { entries, products, plans, preferences, sheetState, revision: revision ?? 0 }
}

export async function readChats() {
  const db = await openJournal()
  const store = db.transaction("preferences").objectStore("preferences")
  const [food, training] = await Promise.all([
    result<ChatMessage[] | undefined>(store.get("chat-food")),
    result<ChatMessage[] | undefined>(store.get("chat-training")),
  ])
  return { food: food ?? [], training: training ?? [] }
}

export async function saveChatMessage(section: Section, message: ChatMessage) {
  const db = await openJournal()
  const transaction = db.transaction("preferences", "readwrite")
  const done = completed(transaction)
  const store = transaction.objectStore("preferences")
  const key = `chat-${section}`
  const write = result<ChatMessage[] | undefined>(store.get(key)).then(messages =>
    store.put([...(messages ?? []).slice(-99), message], key))
  await Promise.all([write, done])
}

async function bump(transaction: IDBTransaction) {
  const sheets = transaction.objectStore("sheets")
  const current = await result<number | undefined>(sheets.get("revision"))
  sheets.put((current ?? 0) + 1, "revision")
}

export async function saveEntry(entry: JournalEntry, product?: Product) {
  const db = await openJournal()
  const transaction = db.transaction(product ? ["entries", "products", "sheets"] : ["entries", "sheets"], "readwrite")
  const done = completed(transaction)
  transaction.objectStore("entries").put(entry)
  if (product) transaction.objectStore("products").put(product)
  await Promise.all([bump(transaction), done])
}

export async function saveGoals(preferences: Preferences, plan: DayPlan) {
  const db = await openJournal()
  const transaction = db.transaction(["preferences", "plans", "sheets"], "readwrite")
  const done = completed(transaction)
  transaction.objectStore("preferences").put(preferences, "goals")
  transaction.objectStore("plans").put(plan)
  await Promise.all([bump(transaction), done])
}

export async function saveSynced(
  data: { entries: JournalEntry[]; plans: DayPlan[]; preferences: Preferences },
  state: SheetState, revision: number,
) {
  const db = await openJournal()
  const tx = db.transaction(["entries", "plans", "preferences", "sheets"], "readwrite")
  const done = completed(tx)
  const sheets = tx.objectStore("sheets")
  const current = await result<number | undefined>(sheets.get("revision"))
  if ((current ?? 0) !== revision) {
    tx.abort()
    await done.catch(() => {})
    throw Error("Дневник изменился во время обмена. Запусти синхронизацию ещё раз.")
  }
  for (const entry of data.entries) tx.objectStore("entries").put(entry)
  for (const plan of data.plans) tx.objectStore("plans").put(plan)
  tx.objectStore("preferences").put(data.preferences, "goals")
  sheets.put(state, "state")
  sheets.put(revision + 1, "revision")
  await done
}

export async function readConversationMessages(): Promise<ConversationMessage[]> {
  const db = await openJournal()
  const messages = await result<ConversationMessage[]>(db.transaction("conversation").objectStore("conversation").getAll())
  return messages.sort((a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id))
}

export async function saveConversationMessage(message: ConversationMessage) {
  const db = await openJournal()
  const tx = db.transaction("conversation", "readwrite")
  const done = completed(tx)
  tx.objectStore("conversation").put(message)
  await done
}

// Journal updates and their confirmation either commit together or do not commit at all.
export async function commitConversation(entries: JournalEntry[], user: ConversationMessage, assistant: ConversationMessage, revision: number) {
  const db = await openJournal()
  const tx = db.transaction(["entries", "conversation", "sheets"], "readwrite")
  const done = completed(tx)
  try {
    const current = await result<number | undefined>(tx.objectStore("sheets").get("revision"))
    if ((current ?? 0) !== revision) throw Error("Дневник обновился во время ответа. Повтори сообщение — учту новые записи.")
    for (const entry of entries) tx.objectStore("entries").put(entry)
    tx.objectStore("conversation").put({ ...user, status: "complete", error: undefined })
    tx.objectStore("conversation").put(assistant)
    if (entries.length) tx.objectStore("sheets").put(revision + 1, "revision")
    await done
  } catch (error) {
    try { tx.abort() } catch { /* Already aborted by IndexedDB. */ }
    await done.catch(() => {})
    throw error
  }
}

export async function readConversationDraft(): Promise<{ text: string; photos: Blob[] } | undefined> {
  const db = await openJournal()
  return result(db.transaction("preferences").objectStore("preferences").get("conversation-draft"))
}

export async function saveConversationDraft(draft: { text: string; photos: Blob[] }) {
  const db = await openJournal()
  const tx = db.transaction("preferences", "readwrite")
  const done = completed(tx)
  tx.objectStore("preferences").put(draft, "conversation-draft")
  await done
}
