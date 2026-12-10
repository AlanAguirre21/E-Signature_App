// S15 Deletions: approve / reject / restore (spec §23.5). Requests start from the document page.
import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { get, post } from '../../lib/api.js'
import { fmtDateTime } from '../../lib/format.js'
import { useAuth } from '../../app/auth.jsx'
import { Alert, Badge, Button, Card, EmptyState, ErrorBox, Field, PageHeader, Spinner } from '../../components/ui.jsx'
import ReauthModal from '../../components/ReauthModal.jsx'

const STATE = {
  requested: { label: 'Por aprobar', color: 'orange' },
  scheduled: { label: 'Programada', color: 'red' },
  purged: { label: 'Archivos eliminados', color: 'gray' },
  rejected: { label: 'Rechazada', color: 'gray' },
  restored: { label: 'Restaurada', color: 'blue' },
  approved: { label: 'Aprobada', color: 'red' },
}

export default function DeletionsPage() {
  const { user } = useAuth()
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['deletions'], queryFn: () => get('/api/admin/deletions') })
  const [approving, setApproving] = useState(null)
  const [restoring, setRestoring] = useState(null)
  const [confirmCode, setConfirmCode] = useState('')
  const refresh = () => qc.invalidateQueries({ queryKey: ['deletions'] })
  const reject = useMutation({ mutationFn: (id) => post(`/api/admin/deletions/${id}/reject`, {}), onSuccess: refresh })
  const rule = q.data?.rule

  return (
    <>
      <PageHeader title="Eliminaciones" subtitle="Eliminación controlada de documentos" />
      {rule && (
        <Alert kind="info" className="mb-4">
          {rule.twoAdmins
            ? `Se requiere la aprobación de un segundo administrador. Los archivos se borran ${rule.softDeleteDays} días después de aprobar.`
            : `Solo hay un administrador activo: quien solicita confirma de nuevo al menos 24 h después. Los archivos se borran ${rule.softDeleteDays} días después.`}{' '}
          Para solicitar una eliminación, abre el documento y usa «Solicitar eliminación».
        </Alert>
      )}
      <Card className="!p-0" data-tour="eliminaciones-tabla">
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error || reject.error} className="m-4" />
        {q.data && q.data.items.length === 0 && <EmptyState title="No hay solicitudes de eliminación" />}
        {q.data && q.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th>Motivo</th>
                  <th>Solicitó</th>
                  <th>Estado</th>
                  <th aria-label="Acciones" />
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((r) => {
                  const mine = String(r.requestedBy?.id) === String(user.id)
                  const canApprove = r.state === 'requested' && (rule?.twoAdmins ? !mine : Date.now() - new Date(r.createdAt) >= 24 * 3600_000)
                  return (
                    <tr key={r.id}>
                      <td>
                        {r.document && (
                          <Link to={`/d/${r.document.id}`} className="font-medium hover:text-accent">
                            {r.document.title}
                          </Link>
                        )}
                        <p className="mono text-xs text-text-faint">{r.document?.code}</p>
                      </td>
                      <td className="max-w-[280px] text-sm text-text-muted" data-label="Motivo">{r.reason}</td>
                      <td className="text-sm" data-label="Solicitó">
                        {r.requestedBy?.fullName}
                        <p className="text-xs text-text-faint">{fmtDateTime(r.createdAt)}</p>
                      </td>
                      <td data-label="Estado">
                        <Badge color={STATE[r.state]?.color}>{STATE[r.state]?.label || r.state}</Badge>
                        {r.purgeAt && r.state === 'scheduled' && <p className="text-xs text-text-faint">Borrado {fmtDateTime(r.purgeAt)}</p>}
                        {r.approvals.map((a, i) => (
                          <p key={i} className="text-xs text-text-faint">
                            Aprobó {a.user?.fullName} · {fmtDateTime(a.at)}
                          </p>
                        ))}
                      </td>
                      <td className="text-right whitespace-nowrap" data-actions>
                        {r.state === 'requested' && (
                          <>
                            <Button variant="ghost" size="sm" loading={reject.isPending && reject.variables === r.id} onClick={() => window.confirm('¿Rechazar la solicitud? El documento vuelve a su estado anterior.') && reject.mutate(r.id)}>
                              {mine ? 'Retirar' : 'Rechazar'}
                            </Button>
                            <Button
                              variant="danger"
                              size="sm"
                              disabled={!canApprove}
                              title={canApprove ? '' : rule?.twoAdmins ? 'Debe aprobar otro administrador' : 'Disponible 24 h después de la solicitud'}
                              onClick={() => (setConfirmCode(''), setApproving(r))}
                            >
                              Aprobar
                            </Button>
                          </>
                        )}
                        {r.state === 'scheduled' && (
                          <Button variant="secondary" size="sm" onClick={() => setRestoring(r)}>
                            Restaurar
                          </Button>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <ReauthModal
        open={Boolean(approving)}
        onClose={() => setApproving(null)}
        title="Aprobar eliminación"
        action="deletion.approve"
        targetId={approving?.id}
        danger
        submitLabel="Aprobar eliminación"
        canSubmit={confirmCode.trim().toUpperCase() === approving?.document?.code}
        onSubmit={async (reauth) => {
          await post(`/api/admin/deletions/${approving.id}/approve`, { confirmCode, ...reauth })
          refresh()
        }}
      >
        <Alert kind="warning">
          El documento se oculta y sus descargas se bloquean. Los archivos se borran al terminar el periodo de gracia; la auditoría y los datos de firma se conservan.
        </Alert>
        <Field label={`Escribe ${approving?.document?.code} para confirmar`}>
          {(id) => <input id={id} className="input mono uppercase" value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)} autoComplete="off" />}
        </Field>
      </ReauthModal>

      <ReauthModal
        open={Boolean(restoring)}
        onClose={() => setRestoring(null)}
        title={`Restaurar ${restoring?.document?.code || ''}`}
        action="deletion.restore"
        targetId={restoring?.id}
        submitLabel="Restaurar documento"
        onSubmit={async (reauth) => {
          await post(`/api/admin/deletions/${restoring.id}/restore`, reauth)
          refresh()
        }}
      >
        <p className="text-sm text-text-muted">El documento vuelve al estado que tenía antes de la solicitud.</p>
      </ReauthModal>
    </>
  )
}
