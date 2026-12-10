// S12 Signature roles: holder, delegate + dates (FR-ADM-03, FR-SIGN-09); stale pending slots (FR-ADM-10, FR-SIGN-10).
import { useState } from 'react'
import { Link } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus, Shuffle } from 'lucide-react'
import { get, post, put } from '../../lib/api.js'
import { fmtDate, fmtDateTime, toLocalInput } from '../../lib/format.js'
import { Alert, Badge, Button, Card, EmptyState, ErrorBox, Field, Modal, PageHeader, Spinner } from '../../components/ui.jsx'
import { ActiveBadge, UserPicker } from './common.jsx'

function RoleForm({ role, onClose }) {
  const qc = useQueryClient()
  const [f, setF] = useState({
    key: role.key || '',
    label: role.label || '',
    holder: role.holder || null,
    delegate: role.delegate || null,
    delegateFrom: toLocalInput(role.delegateFrom),
    delegateUntil: toLocalInput(role.delegateUntil),
    active: role.active ?? true,
  })
  const save = useMutation({
    mutationFn: () => {
      const body = {
        label: f.label,
        holderUserId: f.holder?.id,
        delegateUserId: f.delegate?.id || null,
        delegateFrom: f.delegate && f.delegateFrom ? new Date(f.delegateFrom).toISOString() : null,
        delegateUntil: f.delegate && f.delegateUntil ? new Date(f.delegateUntil).toISOString() : null,
        active: f.active,
      }
      return role.id ? put(`/api/admin/roles/${role.id}`, body) : post('/api/admin/roles', { ...body, key: f.key })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-roles'] })
      qc.invalidateQueries({ queryKey: ['stale-slots'] })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={role.id ? `Editar rol ${role.key}` : 'Nuevo rol de firma'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} disabled={!f.holder || !f.label || (!role.id && !f.key)} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Clave" hint="Se usa en las etiquetas: {{firma:clave}}">
            {(id) => (
              <input
                id={id}
                className="input mono"
                value={f.key}
                disabled={Boolean(role.id)}
                onChange={(e) => setF({ ...f, key: e.target.value.toLowerCase().replace(/[^a-z0-9_]/g, '_') })}
                placeholder="gerente_calidad"
              />
            )}
          </Field>
          <Field label="Nombre visible">{(id) => <input id={id} className="input" value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="Gerente de Calidad" />}</Field>
        </div>
        <UserPicker label="Titular" value={f.holder} onChange={(u) => setF({ ...f, holder: u })} />
        {role.id && (role.holder?.id !== f.holder?.id) && (
          <Alert kind="info">Las firmas pendientes ya asignadas al titular anterior no cambian; reasígnalas desde «Firmas por reasignar».</Alert>
        )}
        <div className="rounded-xl border border-border p-3">
          <p className="section-title mb-2">Suplente (opcional)</p>
          <UserPicker label="Suplente" value={f.delegate} onChange={(u) => setF({ ...f, delegate: u })} hint="Mientras la suplencia esté vigente, las nuevas solicitudes van al suplente." />
          {f.delegate && (
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              <Field label="Desde">{(id) => <input id={id} type="datetime-local" className="input" value={f.delegateFrom} onChange={(e) => setF({ ...f, delegateFrom: e.target.value })} />}</Field>
              <Field label="Hasta">{(id) => <input id={id} type="datetime-local" className="input" value={f.delegateUntil} onChange={(e) => setF({ ...f, delegateUntil: e.target.value })} />}</Field>
            </div>
          )}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activo
        </label>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  )
}

function ReassignOne({ slot, onClose }) {
  const qc = useQueryClient()
  const [user, setUser] = useState(slot.currentHolder ? { id: slot.currentHolder.id, z: slot.currentHolder.z, fullName: slot.currentHolder.fullName } : null)
  const [reason, setReason] = useState('')
  const m = useMutation({
    mutationFn: () => post(`/api/admin/slots/${slot.slotId}/reassign`, { userId: user.id, reason }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stale-slots'] })
      qc.invalidateQueries({ queryKey: ['admin-roles'] })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Reasignar firma · ${slot.document.code}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={m.isPending} disabled={!user || reason.trim().length < 5} onClick={() => m.mutate()}>
            Reasignar
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <UserPicker label="Nuevo firmante" value={user} onChange={setUser} />
        <Field label="Motivo (queda en auditoría)">{(id) => <input id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <ErrorBox error={m.error} />
      </div>
    </Modal>
  )
}

function StaleSlots() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['stale-slots'], queryFn: () => get('/api/admin/slots/stale') })
  const [one, setOne] = useState(null)
  const bulk = useMutation({
    mutationFn: () => post('/api/admin/slots/reassign-stale', { reason: 'Cambio de titular del rol' }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['stale-slots'] })
      qc.invalidateQueries({ queryKey: ['admin-roles'] })
    },
  })
  return (
    <Card className="!p-0" data-tour="roles-reasignar">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-4 py-3">
        <div>
          <p className="section-title">Firmas por reasignar</p>
          <p className="text-xs text-text-faint">Pendientes cuyo firmante ya no es el titular actual del rol o está inactivo.</p>
        </div>
        <Button size="sm" disabled={!q.data?.some((s) => s.currentHolder)} loading={bulk.isPending} onClick={() => bulk.mutate()}>
          <Shuffle size={14} aria-hidden /> Reasignar todas al titular actual
        </Button>
      </div>
      {q.isLoading && <Spinner />}
      <ErrorBox error={q.error || bulk.error} className="m-4" />
      {bulk.data && (
        <Alert kind={bulk.data.failed.length ? 'warning' : 'success'} className="m-4">
          {bulk.data.reassigned} reasignada(s){bulk.data.failed.length ? `, ${bulk.data.failed.length} sin titular activo` : ''}.
        </Alert>
      )}
      {q.data && q.data.length === 0 && <EmptyState title="Nada por reasignar">Todas las firmas pendientes están con el titular vigente.</EmptyState>}
      {q.data && q.data.length > 0 && (
        <div className="overflow-x-auto">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>Documento</th>
                <th>Rol</th>
                <th>Asignada a</th>
                <th>Titular actual</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {q.data.map((s) => (
                <tr key={s.slotId}>
                  <td>
                    <Link to={`/d/${s.document.id}`} className="font-medium hover:text-accent">
                      {s.document.title}
                    </Link>
                    <p className="mono text-xs text-text-faint">
                      {s.document.code} · {fmtDateTime(s.requestedAt)}
                    </p>
                  </td>
                  <td className="mono text-xs" data-label="Rol">{s.roleKey}</td>
                  <td data-label="Asignada a">
                    {s.assigned?.fullName} {s.assigned && !s.assigned.active && <Badge color="red">Inactivo</Badge>}
                  </td>
                  <td data-label="Titular actual">{s.currentHolder?.fullName || <Badge color="red">Sin titular</Badge>}</td>
                  <td className="text-right" data-actions>
                    <Button variant="secondary" size="sm" onClick={() => setOne(s)}>
                      Reasignar
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {one && <ReassignOne slot={one} onClose={() => setOne(null)} />}
    </Card>
  )
}

export default function RolesPage() {
  const q = useQuery({ queryKey: ['admin-roles'], queryFn: () => get('/api/admin/roles') })
  const [editing, setEditing] = useState(null)
  const now = Date.now()
  return (
    <>
      <PageHeader
        title="Roles de firma"
        subtitle="Las apps y las etiquetas nombran roles; el portal decide quién firma"
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus size={16} aria-hidden /> Nuevo rol
          </Button>
        }
      />
      <Card className="mb-5 !p-0" data-tour="roles-tabla">
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error} className="m-4" />
        {q.data && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Rol</th>
                  <th>Titular</th>
                  <th>Suplente</th>
                  <th>Pendientes</th>
                  <th>Estado</th>
                  <th aria-label="Acciones" />
                </tr>
              </thead>
              <tbody>
                {q.data.map((r) => {
                  const delegating = r.delegate && new Date(r.delegateFrom) <= now && new Date(r.delegateUntil) >= now
                  return (
                    <tr key={r.id}>
                      <td>
                        <p className="font-medium">{r.label}</p>
                        <p className="mono text-xs text-text-faint">{`{{firma:${r.key}}}`}</p>
                      </td>
                      <td data-label="Titular">
                        {r.holder?.fullName} {r.holder && !r.holder.active && <Badge color="red">Inactivo</Badge>}
                      </td>
                      <td data-label="Suplente">
                        {r.delegate ? (
                          <>
                            {r.delegate.fullName}
                            <p className="text-xs text-text-faint">
                              {fmtDate(r.delegateFrom)} – {fmtDate(r.delegateUntil)} {delegating && <Badge color="orange">Vigente</Badge>}
                            </p>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td data-label="Pendientes">
                        {r.pendingSlots}
                        {r.staleSlots > 0 && (
                          <p>
                            <Badge color="orange">{r.staleSlots} por reasignar</Badge>
                          </p>
                        )}
                      </td>
                      <td data-label="Estado">
                        <ActiveBadge active={r.active} />
                      </td>
                      <td className="text-right" data-actions>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(r)} aria-label="Editar">
                          <Pencil size={14} />
                        </Button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <StaleSlots />
      {editing && <RoleForm role={editing} onClose={() => setEditing(null)} />}
    </>
  )
}
