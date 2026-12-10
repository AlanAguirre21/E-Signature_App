// S11 Admin users: CRUD, CSV/XLSX import, PIN reset, deactivate (FR-ADM-01, FR-AUTH-07).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { FileSpreadsheet, KeyRound, Pencil, Plus, Search } from 'lucide-react'
import { api, get, post, put, qs } from '../../lib/api.js'
import { Alert, Badge, Button, Card, ErrorBox, Field, Modal, PageHeader, Pagination, Spinner } from '../../components/ui.jsx'
import { ActiveBadge, UserPicker } from './common.jsx'

const EMPTY = { z: '', fullName: '', email: '', teamsUpn: '', positionId: '', areaId: '', manager: null, globalRole: 'user', active: true }

function UserForm({ user, onClose }) {
  const qc = useQueryClient()
  const positions = useQuery({ queryKey: ['positions'], queryFn: () => get('/api/admin/positions') })
  const areas = useQuery({ queryKey: ['areas'], queryFn: () => get('/api/admin/areas') })
  const [f, setF] = useState(() =>
    user.id
      ? { ...EMPTY, ...user, positionId: user.position?.id || '', areaId: user.area?.id || '', manager: user.manager ? { id: user.manager.id, z: user.manager.z, fullName: user.manager.fullName } : null }
      : EMPTY,
  )
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value })
  const save = useMutation({
    mutationFn: () => {
      const body = {
        fullName: f.fullName,
        email: f.email,
        teamsUpn: f.teamsUpn || f.email,
        positionId: f.positionId,
        areaId: f.areaId,
        managerUserId: f.manager?.id || null,
        globalRole: f.globalRole,
        active: f.active,
      }
      return user.id ? put(`/api/admin/users/${user.id}`, body) : post('/api/admin/users', { ...body, z: f.z })
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['admin-users'] })
      onClose()
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={user.id ? `Editar ${user.z}` : 'Nuevo usuario'}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button loading={save.isPending} onClick={() => save.mutate()}>
            Guardar
          </Button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Z">{(id) => <input id={id} className="input mono uppercase" value={f.z} onChange={set('z')} disabled={Boolean(user.id)} />}</Field>
        <Field label="Nombre completo">{(id) => <input id={id} className="input" value={f.fullName} onChange={set('fullName')} />}</Field>
        <Field label="Correo">{(id) => <input id={id} className="input" type="email" value={f.email} onChange={set('email')} />}</Field>
        <Field label="UPN de Teams" hint="Normalmente igual al correo">
          {(id) => <input id={id} className="input" value={f.teamsUpn} onChange={set('teamsUpn')} placeholder={f.email} />}
        </Field>
        <Field label="Puesto">
          {(id) => (
            <select id={id} className="select" value={f.positionId} onChange={set('positionId')}>
              <option value="">Selecciona…</option>
              {(positions.data || []).filter((p) => p.active || p._id === f.positionId).map((p) => (
                <option key={p._id} value={p._id}>
                  {p.title}
                </option>
              ))}
            </select>
          )}
        </Field>
        <Field label="Área">
          {(id) => (
            <select id={id} className="select" value={f.areaId} onChange={set('areaId')}>
              <option value="">Selecciona…</option>
              {(areas.data || []).filter((a) => a.active || a._id === f.areaId).map((a) => (
                <option key={a._id} value={a._id}>
                  {a.name}
                </option>
              ))}
            </select>
          )}
        </Field>
        <div className="sm:col-span-2">
          <UserPicker label="Jefe directo (para @manager)" value={f.manager} onChange={(m) => setF({ ...f, manager: m })} />
        </div>
        <Field label="Rol en el portal">
          {(id) => (
            <select id={id} className="select" value={f.globalRole} onChange={set('globalRole')}>
              <option value="user">Usuario</option>
              <option value="admin">Administrador</option>
            </select>
          )}
        </Field>
        <label className="flex items-center gap-2 self-end pb-2 text-sm">
          <input type="checkbox" className="checkbox" checked={f.active} onChange={set('active')} /> Activo
        </label>
      </div>
      <ErrorBox error={save.error} className="mt-3" />
    </Modal>
  )
}

function ImportUsers({ onClose }) {
  const qc = useQueryClient()
  const [file, setFile] = useState(null)
  const [report, setReport] = useState(null)
  const run = useMutation({
    mutationFn: (dryRun) => {
      const form = new FormData()
      form.append('file', file)
      return api(`/api/admin/users/import${qs({ dryRun })}`, { method: 'POST', form })
    },
    onSuccess: (r) => {
      setReport(r)
      if (!r.dryRun) qc.invalidateQueries({ queryKey: ['admin-users'] })
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title="Importar usuarios"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cerrar
          </Button>
          <Button variant="secondary" disabled={!file} loading={run.isPending} onClick={() => run.mutate(true)}>
            Revisar
          </Button>
          <Button disabled={!file || !report?.dryRun} loading={run.isPending} onClick={() => run.mutate(false)}>
            Importar
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-sm">
        <p className="text-text-muted">
          CSV o XLSX con encabezados: <span className="mono">Z, Nombre, Correo, Teams UPN, Puesto, Área, Jefe Z</span>. Puesto y Área son códigos que ya existen en Catálogos. Los usuarios nuevos crean su PIN en «Primer ingreso».
        </p>
        <input
          type="file"
          accept=".csv,.xlsx"
          className="input"
          onChange={(e) => {
            setFile(e.target.files?.[0] || null)
            setReport(null)
          }}
        />
        <ErrorBox error={run.error} />
        {report && (
          <Alert kind={report.errors.length ? 'warning' : 'success'} title={report.dryRun ? 'Revisión (sin cambios todavía)' : 'Importación terminada'}>
            {report.created} nuevo(s), {report.updated} actualizado(s), {report.errors.length} con error.
            {report.errors.length > 0 && (
              <ul className="mt-2 max-h-48 list-disc overflow-y-auto pl-4">
                {report.errors.map((e, i) => (
                  <li key={i}>
                    Fila {e.row} {e.z && `(${e.z})`}: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </Alert>
        )}
      </div>
    </Modal>
  )
}

function ResetPin({ user, onClose }) {
  const [reason, setReason] = useState('')
  const m = useMutation({ mutationFn: () => post(`/api/admin/users/${user.id}/reset-pin`, { reason }), onSuccess: onClose })
  return (
    <Modal
      open
      onClose={onClose}
      title={`Restablecer PIN de ${user.fullName}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button variant="danger" loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>
            Restablecer
          </Button>
        </>
      }
    >
      <p className="mb-3 text-sm text-text-muted">Se cierran sus sesiones y deberá crear un PIN nuevo con «Primer ingreso» y un código de Teams.</p>
      <Field label="Motivo">{(id) => <input id={id} className="input" value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      <ErrorBox error={m.error} className="mt-3" />
    </Modal>
  )
}

export default function UsersPage() {
  const qc = useQueryClient()
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [editing, setEditing] = useState(null)
  const [importing, setImporting] = useState(false)
  const [resetting, setResetting] = useState(null)
  const list = useQuery({
    queryKey: ['admin-users', q, page],
    queryFn: () => get(`/api/admin/users${qs({ q, page, pageSize: 50 })}`),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader
        tour="usuarios"
        title="Usuarios"
        subtitle="Empleados con Z registrados en el portal"
        actions={
          <>
            <Button variant="secondary" onClick={() => setImporting(true)}>
              <FileSpreadsheet size={16} aria-hidden /> Importar
            </Button>
            <Button onClick={() => setEditing({})}>
              <Plus size={16} aria-hidden /> Nuevo usuario
            </Button>
          </>
        }
      />
      <Card className="!p-0" data-tour="usuarios-tabla">
        <div className="border-b border-border p-4">
          <div className="relative max-w-md">
            <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-text-ghost" aria-hidden />
            <input
              className="input !pl-9"
              placeholder="Buscar por Z, nombre o correo"
              value={q}
              onChange={(e) => {
                setQ(e.target.value)
                setPage(1)
              }}
              aria-label="Buscar usuarios"
            />
          </div>
        </div>
        {list.isLoading && <Spinner />}
        <ErrorBox error={list.error} className="m-4" />
        {list.data && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Z</th>
                  <th>Nombre</th>
                  <th>Puesto / Área</th>
                  <th>Estado</th>
                  <th aria-label="Acciones" />
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((u) => (
                  <tr key={u.id}>
                    <td className="mono" data-label="Z">{u.z}</td>
                    <td data-label="Nombre">
                      <p className="font-medium">{u.fullName}</p>
                      <p className="text-xs text-text-faint">{u.email}</p>
                    </td>
                    <td className="text-text-muted" data-label="Puesto / Área">
                      {u.position?.title}
                      <p className="text-xs text-text-faint">{u.area?.name}</p>
                    </td>
                    <td data-label="Estado">
                      <div className="flex flex-wrap gap-1">
                        <ActiveBadge active={u.active} />
                        {u.globalRole === 'admin' && <Badge color="blue">Admin</Badge>}
                        {u.systemAccount && <Badge color="gray">Protegida</Badge>}
                        {u.mustSetPin && <Badge color="orange">Sin PIN</Badge>}
                        {u.pinLocked && <Badge color="red">PIN bloqueado</Badge>}
                        {!u.hasSignature && <Badge color="gray">Sin firma</Badge>}
                      </div>
                    </td>
                    <td className="text-right whitespace-nowrap" data-actions>
                      {u.systemAccount ? (
                        <span className="text-xs text-text-faint" title="Cuenta del sistema: se administra solo desde la configuración del servidor">
                          No editable
                        </span>
                      ) : (
                        <>
                          <Button variant="ghost" size="sm" onClick={() => setResetting(u)} title="Restablecer PIN" aria-label="Restablecer PIN">
                            <KeyRound size={14} />
                          </Button>
                          <Button variant="ghost" size="sm" onClick={() => setEditing(u)} aria-label="Editar">
                            <Pencil size={14} />
                          </Button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Pagination page={page} pageSize={50} total={list.data.total} onPage={setPage} />
          </div>
        )}
      </Card>
      {editing && <UserForm user={editing} onClose={() => setEditing(null)} />}
      {importing && <ImportUsers onClose={() => setImporting(false)} />}
      {resetting && (
        <ResetPin
          user={resetting}
          onClose={() => {
            setResetting(null)
            qc.invalidateQueries({ queryKey: ['admin-users'] })
          }}
        />
      )}
    </>
  )
}
