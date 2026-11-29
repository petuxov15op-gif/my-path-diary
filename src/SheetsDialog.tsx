import { Modal } from "./Dialog"
import type { SheetChoice, SheetState, SheetStatus } from "./sheetSync"
import { Icon } from "./Visuals"
import { TIME_ZONE } from "./journal"

const dateLabel = new Intl.DateTimeFormat("ru-RU", { timeZone: TIME_ZONE, dateStyle: "short", timeStyle: "short" })

export function SheetsDialog({ service, state, dirty, running, error, onClose, onSync }: {
  service: SheetStatus; state?: SheetState; dirty: boolean; running: boolean; error: string
  onClose: () => void; onSync: (write: boolean, choices?: Record<string, SheetChoice>) => void
}) {
  const connected = service.mode !== "disabled"
  const snapshot = service.mode === "snapshot"
  return <Modal title="Google Таблицы" onClose={onClose}>
    <div className="jp-form jp-sheets">
      {!connected && <p>На сервере пока нет доступа к двум таблицам. Дневник сохраняет записи на устройстве.</p>}
      {snapshot && <div className="jp-sheets-message">
        <strong>Снимок двух дневников</strong>
        <p>Можно импортировать историю{service.capturedAt && ` на ${dateLabel.format(new Date(service.capturedAt))}`}.
          Для новых правок из таблиц и отправки записей нужен серверный доступ Google.</p>
      </div>}
      {service.mode === "live" && <p>{state?.automatic
        ? "Обмен повторяется, пока приложение открыто."
        : "Сначала можно импортировать историю. Двусторонний обмен включается отдельно."}</p>}
      {state && <div className="jp-sheets-message" role="status">
        <strong>{state.conflicts.length || state.issues.length ? "Нужно сверить записи" :
          dirty || state.pending > 0 ? "Есть изменения для обмена" : snapshot ? "История импортирована" : "Последний обмен проверен"}</strong>
        <p>{dateLabel.format(new Date(state.checkedAt))} · Получено {state.imported} · Отправлено {state.sent}</p>
      </div>}
      {error && <p className="jp-error" role="alert">{error}</p>}
      {state?.conflicts.map(conflict => {
        function resolve(side: SheetChoice["side"]) {
          onSync(service.mode === "live" && Boolean(state?.automatic), { [conflict.key]: { side, token: conflict.token } })
        }
        return <section className="jp-sheets-message" key={conflict.key}>
          <strong>{conflict.reason}</strong><p>В приложении · {conflict.app}</p><p>В таблице · {conflict.sheet}</p>
          {conflict.fields.map(field => <p key={field.label}>{field.label} · {field.app} / {field.sheet}</p>)}
          <div className="jp-sheet-actions">
            {service.mode === "live" && state.automatic && conflict.app !== "Строка отсутствует" &&
              <button type="button" className="jp-photo-button" disabled={running} onClick={() => resolve("app")}>
              {conflict.sheet === "Строка отсутствует" ? "Восстановить из приложения" : "Оставить версию приложения"}
            </button>}
            {conflict.sheet === "Строка отсутствует"
              ? <button type="button" className="jp-photo-button" disabled={running} onClick={() => resolve("detach")}>Оставить только в приложении</button>
              : <button type="button" className="jp-photo-button" disabled={running} onClick={() => resolve("sheet")}>Взять версию таблицы</button>}
            {conflict.app === "Строка отсутствует" && <button type="button" className="jp-photo-button" disabled={running}
              onClick={() => resolve("detach")}>Оставить только в таблице</button>}
          </div>
        </section>
      })}
      {Boolean(state?.issues.length) && <details className="jp-edit-extra">
        <summary>Строки для проверки · {state?.issues.length}</summary>
        {state?.issues.map((issue, index) => <p key={index}>{issue.tab}{issue.row ? ` · строка ${issue.row}` : ""} · {issue.message}</p>)}
      </details>}
      {connected && <>
        {!state?.automatic && <button type="button" className="jp-photo-button" onClick={() => onSync(false)} disabled={running}>
          <Icon name="sheets"/>{running ? "Проверяем записи…" : state ? "Повторить импорт" : "Импортировать историю"}
        </button>}
        {service.mode === "live" && <button type="button" className="jp-add" onClick={() => onSync(true)} disabled={running}>
          <Icon name="repeat"/><span>{running ? "Проверяем записи…" : state?.automatic ? "Синхронизировать" : "Включить двусторонний обмен"}</span>
        </button>}
      </>}
    </div>
  </Modal>
}
