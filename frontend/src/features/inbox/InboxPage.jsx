// S3 Inbox: pending signatures, select up to 20 and sign together (FR-SIGN-01, FR-SIGN-05).
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { CalendarClock, CheckCheck, FileSignature, Inbox, PenLine, Search, AlertTriangle } from 'lucide-react'
import { get } from '../../lib/api.js'
import { fmtDate, fmtDateTime, fmtRelative } from '../../lib/format.js'
import { useAuth } from '../../app/auth.jsx'
import { Alert, Badge, Button, Card, EmptyState, ErrorBox, PageHeader, Spinner } from '../../components/ui.jsx'
import SignModal from '../signing/SignModal.jsx'

const MAX_BATCH = 20

export default function InboxPage() {
  const { user } = useAuth()
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => get('/api/inbox'), refetchInterval: 30_000 })
  const [selected, setSelected] = useState([])
  const [signing, setSigning] = useState(null)
  const [filter, setFilter] = useState('')

  const items = useMemo(() => {
    const all = inbox.data?.items || []
    const f = filter.trim().toLowerCase()
    return f ? all.filter((i) => `${i.document.code} ${i.document.title} ${i.document.typeName} ${i.document.owner}`.toLowerCase().includes(f)) : all
  }, [inbox.data, filter])

  const selectable = items.filter((i) => !i.inProgress)
  const toggle = (id) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length >= MAX_BATCH ? s : [...s, id]))
  const allSelected = selectable.length > 0 && selectable.slice(0, MAX_BATCH).every((i) => selected.includes(i.slotId))

  return (
    <>
      <PageHeader
        tour="porfirmar"
        title="Por firmar"
        subtitle={inbox.data ? `${inbox.data.count} firma(s) pendiente(s)` : 'Documentos que esperan tu firma'}
        actions={
          <Button disabled={!selected.length} onClick={() => setSigning(selected)}>
            <CheckCheck size={16} aria-hidden /> Firmar seleccionados ({selected.length})
          </Button>
        }
      />

      {!user.hasSignature && (
        <Alert kind="warning" title="Aún no tienes firma guardada" className="mb-4">
          Dibuja o sube tu firma antes de firmar documentos.{' '}
          <Link to="/profile" className="font-semibold underline">
            Configurar mi firma
          </Link>
        </Alert>
      )}

      <Card className="!p-0">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3" data-tour="porfirmar-buscar">
          <label className="flex items-center gap-2 text-sm text-text-muted">
            <input
              type="checkbox"
              className="checkbox"
              checked={allSelected}
              disabled={!selectable.length}
              onChange={(e) => setSelected(e.target.checked ? selectable.slice(0, MAX_BATCH).map((i) => i.slotId) : [])}
              aria-label="Seleccionar todos"
            />
            Seleccionar {selectable.length > MAX_BATCH ? `primeros ${MAX_BATCH}` : 'todos'}
          </label>
          <div className="relative ml-auto w-full sm:w-72">
            <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-text-ghost" aria-hidden />
            <input className="input !pl-9" placeholder="Buscar código, título, solicitante…" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Buscar" />
          </div>
        </div>

        {inbox.isLoading && <Spinner />}
        <ErrorBox error={inbox.error} className="m-4" />
        {inbox.data && items.length === 0 && (
          <EmptyState icon={Inbox} title={filter ? 'Sin resultados' : 'No tienes firmas pendientes'}>
            {!filter && 'Cuando alguien te solicite una firma, aparecerá aquí y recibirás un mensaje en Teams.'}
          </EmptyState>
        )}

        <ul className="divide-y divide-[var(--divider)]" data-tour="porfirmar-lista">
          {items.map((i) => {
            const expiresSoon = i.document.expiresAt && new Date(i.document.expiresAt) - Date.now() < 2 * 86400_000
            return (
              <li key={i.slotId} className="flex items-start gap-3 px-4 py-3 hover:bg-[rgba(59,130,246,.04)]">
                <input
                  type="checkbox"
                  className="checkbox mt-1"
                  checked={selected.includes(i.slotId)}
                  disabled={i.inProgress || (!selected.includes(i.slotId) && selected.length >= MAX_BATCH)}
                  onChange={() => toggle(i.slotId)}
                  aria-label={`Seleccionar ${i.document.code}`}
                />
                <FileSignature size={20} className="mt-0.5 hidden shrink-0 text-accent sm:block" aria-hidden />
                <Link to={`/d/${i.document.id}?slot=${i.slotId}`} className="min-w-0 flex-1">
                  <p className="font-semibold text-text">{i.document.title}</p>
                  <p className="mt-0.5 text-xs text-text-faint">
                    <span className="mono">{i.document.code}</span> · {i.document.typeName} · Solicita {i.document.owner}
                  </p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                    <Badge color="blue">Firmas como: {i.roleLabel}</Badge>
                    <span className="text-text-faint" title={fmtDateTime(i.requestedAt)}>
                      Solicitado {fmtRelative(i.requestedAt)}
                    </span>
                    {i.document.expiresAt && (
                      <span className={`inline-flex items-center gap-1 ${expiresSoon ? 'font-semibold text-warning' : 'text-text-faint'}`}>
                        {expiresSoon ? <AlertTriangle size={12} aria-hidden /> : <CalendarClock size={12} aria-hidden />} Vence {fmtDate(i.document.expiresAt)}
                      </span>
                    )}
                    {i.inProgress && <Badge color="blue" icon="loader">Procesando</Badge>}
                  </div>
                </Link>
                <Button variant="secondary" size="sm" disabled={i.inProgress} onClick={() => setSigning([i.slotId])}>
                  <PenLine size={14} aria-hidden /> Firmar
                </Button>
              </li>
            )
          })}
        </ul>
      </Card>

      <SignModal
        open={Boolean(signing)}
        slotIds={signing || []}
        onClose={() => setSigning(null)}
        onDone={(job) => setSelected((s) => s.filter((id) => !job.items.some((x) => String(x.slotId) === id && x.status === 'signed')))}
      />
    </>
  )
}
