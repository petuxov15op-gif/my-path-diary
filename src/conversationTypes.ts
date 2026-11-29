import type { JournalEntry, Preferences, DayPlan } from "./journal"

export interface ConversationMessage {
  id: string
  role: "user" | "assistant"
  text: string
  photos?: Blob[]
  createdAt: number
  status?: "pending" | "complete" | "error"
  error?: string
  replyTo?: string
  records?: string[]
  photoContext?: string
}
export interface ConversationChange {
  entry: JournalEntry
  photoIndexes: number[]
  operation: "create" | "update"
}
export interface ConversationResult { text: string; changes: ConversationChange[] }
export interface ConversationJournal { entries: JournalEntry[]; preferences: Preferences; plans: DayPlan[] }
