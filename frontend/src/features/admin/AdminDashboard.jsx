// Admin dashboard (FR-ADM-09) and system status (NFR-10).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from 'react-router'
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react'
import { get, post } from '../../lib/api.js'
import { fmtBytes, fmtDate, fmtDateTime } from '../../lib/format.js'
import { DOC_STATUS } from '../../lib/status.js'
import { Alert, Badge, Button, Card, ErrorBox, Field, Modal, PageHeader, Spinner } from '../../components/ui.jsx'

function Stat({ label, value, note, tone }) {
  const color = tone === 'warning' ? 'text-warning' : tone === 'danger' ? 'text-danger' : 'text-text'
  return (
    <Card className="!p-4">
      <p className="metric-label">{label}</p>
      <p className={`metric-value mt-1 ${color}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-text-faint">{note}</p>}
    </Card>
  )
}

/** One series, magnitude → single-hue bars, value labelled directly; the list doubles as the table view. */
function AreaBars({ rows }) {
  const max = Math.max(1, ...rows.map((r) => r.n))
  if (!rows.length) return <p className="text-sm text-text-faint">Sin firmas pendientes.</p>
  return (
    <ul className="space-y-2.5" aria-label="Firmas pendientes por área">
      {rows.map((r) => (
        <li key={r.area} className="grid grid-cols-[minmax(90px,140px)_1fr_auto] items-center gap-3 text-sm" title={`${r.area}: ${r.n} pendiente(s)`}>
          <span className="truncate text-text-muted">{r.area}</span>
          <span className="h-3 rounded-r bg-[rgba(0,0,0,.04)]">
            <span className="block h-3 rounded-r" style={{ width: `${(r.n / max) * 100}%`, background: 'var(--accent)' }} />
          </span>
          <span className="w-8 text-right font-semibold tabular-nums text-text">{r.n}</span>
        </li>
      ))}
    </ul>
  )
}

const ALERT_KIND = {
  file_hash_mismatch: 'El archivo publicado no coincide con su hash registrado',
  file_missing: 'Falta el archivo publicado en disco',
  audit_chain_break: 'La cadena del registro de auditoría está rota',
}

/** Open integrity alerts (spec §18.7): investigate, then resolve with a note that goes to the audit log. */
function IntegrityAlerts({ alerts }) {
  const qc = useQueryClient()
  const [resolving, setResolving] = useState(null)
  const [note, setNote] = useState('')
  const m = useMutation({
    mutationFn: () => post(`/api/admin/integrity-alerts/${resolving._id}/resolve`, { note }),
    onSuccess: () => {
      setResolving(null)
      setNote('')
      qc.invalidateQueries({ queryKey: ['admin-status'] })
      qc.invalidateQueries({ queryKey: ['admin-dashboard'] })
    },
  })
  return (
    <Alert kind="error" title={`${alerts.length} alerta(s) de integridad abiertas`}>
      <p className="mb-2">Las páginas de verificación de estos documentos muestran «Alerta de integridad» hasta que se resuelvan.</p>
      <ul className="space-y-1">
        {alerts.map((a) => (
          <li key={a._id} className="flex flex-wrap items-center gap-2">
            <span>
              {a.document ? (
                <Link to={`/d/${a.documentId}`} className="mono font-semibold underline">
                  {a.document.code}
                </Link>
              ) : (
                'Auditoría'
              )}
              {a.versionNumber ? ` v${a.versionNumber}` : ''} · {ALERT_KIND[a.kind] || a.kind} · {fmtDateTime(a.detectedAt)}
            </span>
            <button type="button" className="btn btn-ghost btn-sm" onClick={() => setResolving(a)}>
              Marcar resuelta
            </button>
          </li>
        ))}
      </ul>
      <Modal
        open={Boolean(resolving)}
        onClose={() => setResolving(null)}
        title="Resolver alerta de integridad"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setResolving(null)}>
              Cancelar
            </Button>
            <Button loading={m.isPending} disabled={note.trim().length < 5} onClick={() => m.mutate()}>
              Marcar resuelta
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-text-muted">Describe la causa y la acción tomada (p. ej. archivo restaurado desde respaldo). Queda en el registro de auditoría.</p>
        <Field label="Nota">{(id) => <textarea id={id} className="textarea" rows={3} value={note} onChange={(e) => setNote(e.target.value)} />}</Field>
        <ErrorBox error={m.error} className="mt-3" />
      </Modal>
    </Alert>
  )
}

export default function AdminDashboard() {
  const dash = useQuery({ queryKey: ['admin-dashboard'], queryFn: () => get('/api/admin/dashboard'), refetchInterval: 60_000 })
  const status = useQuery({ queryKey: ['admin-status'], queryFn: () => get('/api/admin/status'), refetchInterval: 60_000 })
  const d = dash.data
  const s = status.data
  const hours = (h) => (h === null || h === undefined ? '—' : h < 48 ? `${h.toFixed(1)} h` : `${(h / 24).toFixed(1)} días`)

  return (
    <>
      <PageHeader title="Tablero" subtitle="Estado de firmas y del sistema" />
      {(dash.isLoading || status.isLoading) && <Spinner />}
      <ErrorBox error={dash.error || status.error} />

      {s && (
        <div className="mb-4 space-y-2">
          {s.devOtpEcho && <Alert kind="warning">Modo desarrollo: los códigos se imprimen en la consola del servidor.</Alert>}
          {!s.teamsConfigured && !s.devOtpEcho && <Alert kind="error">El flujo de Teams para códigos (PA_OTP_FLOW_URL) no está configurado.</Alert>}
          {s.seal?.selfSigned && <Alert kind="warning">El certificado del sello es autofirmado (desarrollo). Instala el certificado emitido por ZF IT antes de producción.</Alert>}
          {s.openIntegrityAlerts?.length > 0 && <IntegrityAlerts alerts={s.openIntegrityAlerts} />}
        </div>
      )}

      {d && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6" data-tour="tablero-indicadores">
          <Stat label="Firmas pendientes" value={d.pendingSlots} />
          <Stat label="Vencen en ≤ 2 días" value={d.overdueSlots} tone={d.overdueSlots ? 'warning' : undefined} />
          <Stat label="Firmas (30 días)" value={d.signaturesLast30d} />
          <Stat label="Tiempo mediano" value={hours(d.signingHours.median)} note={`Promedio ${hours(d.signingHours.average)}`} />
          <Stat label="Códigos fallidos 24 h" value={d.otpDeliveryFailures24h} tone={d.otpDeliveryFailures24h ? 'danger' : undefined} />
          <Stat label="Alertas de integridad" value={d.openIntegrityAlerts} tone={d.openIntegrityAlerts ? 'danger' : undefined} />
        </div>
      )}

      <div className="mt-5 grid gap-5 lg:grid-cols-2" data-tour="tablero-detalle">
        {d && (
          <Card>
            <p className="section-title mb-4">Pendientes por área del firmante</p>
            <AreaBars rows={d.pendingByArea} />
          </Card>
        )}
        {d && (
          <Card>
            <p className="section-title mb-4">Documentos por estado</p>
            <ul className="space-y-2 text-sm">
              {Object.entries(d.documentsByStatus).map(([k, n]) => (
                <li key={k} className="flex items-center justify-between">
                  <Badge color={DOC_STATUS[k]?.color || 'gray'} icon={DOC_STATUS[k]?.icon}>
                    {DOC_STATUS[k]?.label || k}
                  </Badge>
                  <Link to={`/admin/documents?status=${k}`} className="font-semibold tabular-nums hover:text-accent">
                    {n}
                  </Link>
                </li>
              ))}
            </ul>
          </Card>
        )}
        {s && (
          <Card className="lg:col-span-2">
            <p className="section-title mb-4">Sistema</p>
            <div className="grid gap-4 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <p className="metric-label">Cola de trabajos</p>
                <p className="mt-1">
                  {s.queue.queued} en cola · {s.queue.running} en proceso
                </p>
                <p className={s.queue.failed ? 'text-danger' : 'text-text-faint'}>{s.queue.failed} fallido(s)</p>
              </div>
              <div>
                <p className="metric-label">Disco de datos</p>
                {s.disk ? (
                  <p className={`mt-1 ${s.disk.usedPct >= 80 ? 'font-semibold text-danger' : ''}`}>
                    {s.disk.usedPct}% usado · {fmtBytes(s.disk.freeBytes)} libres
                  </p>
                ) : (
                  <p className="mt-1 text-text-faint">No disponible</p>
                )}
              </div>
              <div>
                <p className="metric-label">Respaldos e integridad</p>
                <p className="mt-1">Último respaldo: {s.lastBackup ? fmtDateTime(s.lastBackup) : 'sin registro'}</p>
                <p className="flex items-center gap-1">
                  {s.lastIntegrityCheck ? (
                    s.lastIntegrityCheck.auditChain?.ok && !s.lastIntegrityCheck.mismatches ? (
                      <>
                        <CheckCircle2 size={14} className="text-success" aria-hidden /> Verificación {fmtDateTime(s.lastIntegrityCheck.at)}
                      </>
                    ) : (
                      <>
                        <ShieldAlert size={14} className="text-danger" aria-hidden /> Con hallazgos {fmtDateTime(s.lastIntegrityCheck.at)}
                      </>
                    )
                  ) : (
                    <span className="text-text-faint">Sin verificación nocturna aún</span>
                  )}
                </p>
              </div>
              <div>
                <p className="metric-label">Sello (certificado)</p>
                {s.seal?.error ? (
                  <p className="mt-1 flex items-center gap-1 text-danger">
                    <AlertTriangle size={14} aria-hidden /> {s.seal.error}
                  </p>
                ) : (
                  <>
                    <p className="mt-1 break-words">{s.seal?.subject}</p>
                    <p className="text-text-faint">Vence {fmtDate(s.seal?.notAfter)}</p>
                  </>
                )}
              </div>
            </div>
          </Card>
        )}
      </div>
    </>
  )
}
