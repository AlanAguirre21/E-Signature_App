// S16 Audit log viewer with filters, CSV export and chain verification (FR-ADM-08).
import { useState } from 'react'
import { useMutation, useQuery, keepPreviousData } from '@tanstack/react-query'
import { Download, ShieldCheck } from 'lucide-react'
import { download, get, post, qs } from '../../lib/api.js'
import { fmtDateTime } from '../../lib/format.js'
import { AUDIT_ACTIONS } from '../../lib/status.js'
import { Alert, Button, Card, ErrorBox, PageHeader, Pagination, Spinner } from '../../components/ui.jsx'

export default function AuditPage() {
  const [f, setF] = useState({ action: '', actorZ: '', targetId: '', from: '', to: '' })
  const [applied, setApplied] = useState(f)
  const [page, setPage] = useState(1)
  const params = { ...applied, to: applied.to ? `${applied.to}T23:59:59` : '' }
  const q = useQuery({
    queryKey: ['audit', applied, page],
    queryFn: () => get(`/api/admin/audit${qs({ ...params, page, pageSize: 50 })}`),
    placeholderData: keepPreviousData,
  })
  const verify = useMutation({ mutationFn: () => post('/api/admin/audit/verify', {}) })

  return (
    <>
      <PageHeader
        tour="auditoria"
        title="Auditoría"
        subtitle="Registro de solo inserción con cadena de hashes"
        actions={
          <>
            <Button variant="secondary" loading={verify.isPending} onClick={() => verify.mutate()}>
              <ShieldCheck size={16} aria-hidden /> Verificar cadena
            </Button>
            <Button variant="secondary" onClick={() => download(`/api/admin/audit/export.csv${qs(params)}`, 'audit-log.csv')}>
              <Download size={16} aria-hidden /> Exportar CSV
            </Button>
          </>
        }
      />
      {verify.data &&
        (verify.data.ok ? (
          <Alert kind="success" className="mb-4">
            Cadena íntegra: {verify.data.checked} entradas verificadas.
          </Alert>
        ) : (
          <Alert kind="error" className="mb-4">
            La cadena está rota en la entrada {verify.data.brokenAt}.
          </Alert>
        ))}
      <ErrorBox error={verify.error} className="mb-4" />
      <Card className="!p-0">
        <form
          data-tour="auditoria-filtros"
          className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault()
            setApplied(f)
            setPage(1)
          }}
        >
          <input className="input" list="audit-actions" placeholder="Acción (p. ej. signature.)" value={f.action} onChange={(e) => setF({ ...f, action: e.target.value })} aria-label="Acción" />
          <datalist id="audit-actions">
            {Object.keys(AUDIT_ACTIONS).map((a) => (
              <option key={a} value={a} />
            ))}
          </datalist>
          <input className="input mono uppercase" placeholder="Z del actor" value={f.actorZ} onChange={(e) => setF({ ...f, actorZ: e.target.value })} aria-label="Z del actor" />
          <input className="input mono" placeholder="ID del objeto" value={f.targetId} onChange={(e) => setF({ ...f, targetId: e.target.value })} aria-label="ID del objeto" />
          <input type="date" className="input" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} aria-label="Desde" />
          <input type="date" className="input" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} aria-label="Hasta" />
          <Button type="submit">Filtrar</Button>
        </form>
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} className="m-4" />
        {q.data && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Fecha</th>
                  <th>Actor</th>
                  <th>Acción</th>
                  <th>Objeto</th>
                  <th>Detalles</th>
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((e) => (
                  <tr key={e.seq}>
                    <td className="mono text-xs text-text-faint" data-label="#">{e.seq}</td>
                    <td className="whitespace-nowrap text-xs" data-label="Fecha">{fmtDateTime(e.ts)}</td>
                    <td className="text-xs" data-label="Actor">
                      {e.actor?.type === 'user' ? <span className="mono">{e.actor.z}</span> : e.actor?.type}
                      {e.ip && <p className="mono text-text-faint">{e.ip}</p>}
                    </td>
                    <td className="text-xs" data-label="Acción">
                      <p className="font-medium">{AUDIT_ACTIONS[e.action] || e.action}</p>
                      <p className="mono text-text-faint">{e.action}</p>
                    </td>
                    <td className="mono text-xs text-text-faint" data-label="Objeto">
                      {e.target?.type}
                      {e.target?.id && <p>{e.target.id}</p>}
                    </td>
                    <td className="mono max-w-[320px] truncate text-[11px] text-text-muted" data-label="Detalles" title={JSON.stringify(e.details)}>
                      {JSON.stringify(e.details)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} pageSize={50} total={q.data.total} onPage={setPage} />
          </div>
        )}
      </Card>
    </>
  )
}
