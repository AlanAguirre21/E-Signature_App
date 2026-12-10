// Shared admin helpers.
import { useEffect, useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Pencil, Plus } from 'lucide-react'
import { get, post, put, qs } from '../../lib/api.js'
import { Badge, Button, Card, ErrorBox, Field, Modal, Spinner } from '../../components/ui.jsx'

/** Pick a user by typing a Z or a name; resolves through /api/admin/users. */
export function UserPicker({ label = 'Usuario', value, onChange, hint }) {
  const [text, setText] = useState(value ? `${value.z} · ${value.fullName}` : '')
  const [q, setQ] = useState('')
  useEffect(() => setText(value ? `${value.z} · ${value.fullName}` : ''), [value])
  const search = useQuery({
    queryKey: ['user-search', q],
    queryFn: () => get(`/api/admin/users${qs({ q, active: 'true', pageSize: 8 })}`),
    enabled: q.length >= 2,
  })
  return (
    <Field label={label} hint={hint}>
      {(id) => (
        <div className="relative">
          <input
            id={id}
            className="input"
            value={text}
            placeholder="Escribe Z o nombre"
            autoComplete="off"
            onChange={(e) => {
              setText(e.target.value)
              setQ(e.target.value.trim())
              if (value) onChange(null)
            }}
          />
          {q.length >= 2 && !value && search.data?.items?.length > 0 && (
            <ul className="glass-strong absolute z-10 mt-1 max-h-60 w-full overflow-y-auto !rounded-xl p-1" role="listbox">
              {search.data.items.map((u) => (
                <li key={u.id}>
                  <button
                    type="button"
                    className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-accent-soft"
                    onClick={() => {
                      onChange({ id: u.id, z: u.z, fullName: u.fullName })
                      setQ('')
                    }}
                  >
                    <span className="mono text-xs text-text-faint">{u.z}</span> {u.fullName}
                    <span className="block text-xs text-text-faint">{u.position?.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Field>
  )
}

export const ActiveBadge = ({ active }) => (active ? <Badge color="blue">Activo</Badge> : <Badge color="gray">Inactivo</Badge>)

/**
 * Generic list + create/edit modal for small catalogs.
 * columns: [{ key, label, render? }]; fields: [{ key, label, type: 'text'|'number'|'checkbox'|'select', options?, createOnly?, hint? }]
 */
export function CrudTable({ title, endpoint, queryKey, columns, fields, toPayload = (v) => v, emptyItem }) {
  const qc = useQueryClient()
  const list = useQuery({ queryKey: [queryKey], queryFn: () => get(endpoint) })
  const [editing, setEditing] = useState(null)
  const [form, setForm] = useState({})
  const save = useMutation({
    mutationFn: () => {
      const payload = toPayload(form, Boolean(editing._id))
      return editing._id ? put(`${endpoint}/${editing._id}`, payload) : post(endpoint, payload)
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: [queryKey] })
      setEditing(null)
    },
  })
  const open = (item) => {
    save.reset()
    setEditing(item)
    setForm(item._id ? Object.fromEntries(fields.map((f) => [f.key, f.fromItem ? f.fromItem(item) : (item[f.key] ?? '')])) : { ...emptyItem })
  }
  return (
    <Card className="!p-0">
      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <p className="section-title">{title}</p>
        <Button size="sm" onClick={() => open({})}>
          <Plus size={14} aria-hidden /> Agregar
        </Button>
      </div>
      {list.isLoading && <Spinner />}
      <ErrorBox error={list.error} className="m-4" />
      {list.data && (
        <div className="overflow-x-auto">
          <table className="table table-cards">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c.key}>{c.label}</th>
                ))}
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {list.data.map((item) => (
                <tr key={item._id}>
                  {columns.map((c, i) => (
                    <td key={c.key} data-label={i === 0 ? undefined : c.label}>
                      {c.render ? c.render(item) : item[c.key]}
                    </td>
                  ))}
                  <td className="text-right" data-actions>
                    <Button variant="ghost" size="sm" onClick={() => open(item)} aria-label="Editar">
                      <Pencil size={14} />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title={editing?._id ? `Editar · ${title}` : `Agregar · ${title}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            <Button loading={save.isPending} onClick={() => save.mutate()}>
              Guardar
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {fields
            .filter((f) => !(f.createOnly && editing?._id))
            .map((f) =>
              f.type === 'checkbox' ? (
                <label key={f.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" className="checkbox" checked={Boolean(form[f.key])} onChange={(e) => setForm({ ...form, [f.key]: e.target.checked })} />
                  {f.label}
                </label>
              ) : (
                <Field key={f.key} label={f.label} hint={f.hint}>
                  {(id) =>
                    f.type === 'select' ? (
                      <select id={id} className="select" value={form[f.key] ?? ''} onChange={(e) => setForm({ ...form, [f.key]: e.target.value })}>
                        <option value="">—</option>
                        {(f.options || []).map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input
                        id={id}
                        className={`input ${f.mono ? 'mono' : ''}`}
                        type={f.type === 'number' ? 'number' : 'text'}
                        value={form[f.key] ?? ''}
                        onChange={(e) => setForm({ ...form, [f.key]: f.type === 'number' ? e.target.valueAsNumber : e.target.value })}
                      />
                    )
                  }
                </Field>
              ),
            )}
          <ErrorBox error={save.error} />
        </div>
      </Modal>
    </Card>
  )
}
