// Admin catalogs: areas, positions (FR-ADM-02), document types (FR-ADM-04), settings.
import { useEffect, useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { get, put } from '../../lib/api.js'
import { Badge, Button, Card, ErrorBox, Field, PageHeader, Tabs, Alert } from '../../components/ui.jsx'
import { ActiveBadge, CrudTable } from './common.jsx'

function Settings() {
  const q = useQuery({ queryKey: ['admin-settings'], queryFn: () => get('/api/admin/settings') })
  const [f, setF] = useState(null)
  useEffect(() => q.data && setF({ maxUploadMb: q.data.maxUploadMb, twoAdminDeletion: q.data.twoAdminDeletion, softDeleteDays: q.data.softDeleteDays }), [q.data])
  const save = useMutation({ mutationFn: () => put('/api/admin/settings', f), onSuccess: () => q.refetch() })
  if (!f) return null
  return (
    <Card className="max-w-lg space-y-4">
      <Field label="Tamaño máximo de archivo (MB)">
        {(id) => <input id={id} type="number" min={1} max={100} className="input" value={f.maxUploadMb} onChange={(e) => setF({ ...f, maxUploadMb: e.target.valueAsNumber })} />}
      </Field>
      <Field label="Días de gracia antes de borrar archivos" hint="Durante este periodo un administrador puede restaurar el documento.">
        {(id) => <input id={id} type="number" min={1} max={365} className="input" value={f.softDeleteDays} onChange={(e) => setF({ ...f, softDeleteDays: e.target.valueAsNumber })} />}
      </Field>
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" className="checkbox" checked={f.twoAdminDeletion} onChange={(e) => setF({ ...f, twoAdminDeletion: e.target.checked })} />
        Eliminación con aprobación de dos administradores (cuando hay ≥ 2 activos)
      </label>
      <ErrorBox error={save.error} />
      {save.isSuccess && <Alert kind="success">Guardado.</Alert>}
      <Button loading={save.isPending} onClick={() => save.mutate()}>
        Guardar ajustes
      </Button>
    </Card>
  )
}

export default function CatalogsPage() {
  const [tab, setTab] = useState('types')
  const areas = useQuery({ queryKey: ['areas'], queryFn: () => get('/api/admin/areas') })
  const areaOptions = (areas.data || []).map((a) => ({ value: a._id, label: a.name }))
  const num = (v) => (Number.isFinite(v) ? v : undefined)

  return (
    <>
      <PageHeader title="Catálogos" subtitle="Tipos de documento, áreas, puestos y ajustes" />
      <div className="mb-4" data-tour="catalogos-pestanas">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'types', label: 'Tipos de documento' },
            { value: 'areas', label: 'Áreas' },
            { value: 'positions', label: 'Puestos' },
            { value: 'settings', label: 'Ajustes' },
          ]}
        />
      </div>
      {tab === 'types' && (
        <CrudTable
          title="Tipos de documento"
          endpoint="/api/admin/document-types"
          queryKey="admin-types"
          emptyItem={{ code: '', name: '', defaultExpiryDays: 15, reminderEveryHours: 48, maxReminders: 3, active: true }}
          columns={[
            { key: 'code', label: 'Código', render: (t) => <span className="mono">{t.code}</span> },
            { key: 'name', label: 'Nombre' },
            { key: 'defaultExpiryDays', label: 'Vigencia', render: (t) => `${t.defaultExpiryDays} días` },
            { key: 'reminders', label: 'Recordatorios', render: (t) => `cada ${t.reminderEveryHours} h · máx. ${t.maxReminders}` },
            { key: 'active', label: 'Estado', render: (t) => <ActiveBadge active={t.active} /> },
          ]}
          fields={[
            { key: 'code', label: 'Código (MAYÚSCULAS_Y_GUIONES)', createOnly: true, mono: true },
            { key: 'name', label: 'Nombre' },
            { key: 'defaultExpiryDays', label: 'Días de vigencia', type: 'number' },
            { key: 'reminderEveryHours', label: 'Recordatorio cada (horas)', type: 'number' },
            { key: 'maxReminders', label: 'Máximo de recordatorios', type: 'number' },
            { key: 'active', label: 'Activo', type: 'checkbox' },
          ]}
          toPayload={(v, isEdit) => ({
            ...(isEdit ? {} : { code: v.code }),
            name: v.name,
            defaultExpiryDays: num(v.defaultExpiryDays),
            reminderEveryHours: num(v.reminderEveryHours),
            maxReminders: num(v.maxReminders),
            active: Boolean(v.active),
          })}
        />
      )}
      {tab === 'areas' && (
        <CrudTable
          title="Áreas"
          endpoint="/api/admin/areas"
          queryKey="areas"
          emptyItem={{ code: '', name: '', active: true }}
          columns={[
            { key: 'code', label: 'Código', render: (a) => <span className="mono">{a.code}</span> },
            { key: 'name', label: 'Nombre' },
            { key: 'active', label: 'Estado', render: (a) => <ActiveBadge active={a.active} /> },
          ]}
          fields={[
            { key: 'code', label: 'Código', mono: true },
            { key: 'name', label: 'Nombre' },
            { key: 'active', label: 'Activa', type: 'checkbox' },
          ]}
          toPayload={(v) => ({ code: v.code, name: v.name, active: Boolean(v.active) })}
        />
      )}
      {tab === 'positions' && (
        <CrudTable
          title="Puestos"
          endpoint="/api/admin/positions"
          queryKey="positions"
          emptyItem={{ code: '', title: '', areaId: '', active: true }}
          columns={[
            { key: 'code', label: 'Código', render: (p) => <span className="mono">{p.code}</span> },
            { key: 'title', label: 'Puesto' },
            { key: 'area', label: 'Área', render: (p) => p.areaId?.name || <Badge color="gray">Sin área</Badge> },
            { key: 'active', label: 'Estado', render: (p) => <ActiveBadge active={p.active} /> },
          ]}
          fields={[
            { key: 'code', label: 'Código', mono: true },
            { key: 'title', label: 'Título del puesto' },
            { key: 'areaId', label: 'Área', type: 'select', options: areaOptions, fromItem: (p) => p.areaId?._id || '' },
            { key: 'active', label: 'Activo', type: 'checkbox' },
          ]}
          toPayload={(v) => ({ code: v.code, title: v.title, areaId: v.areaId || null, active: Boolean(v.active) })}
        />
      )}
      {tab === 'settings' && <Settings />}
    </>
  )
}
