// S14 API apps: register (key shown once), rotate, webhook settings, delivery log with re-send (FR-ADM-05/06).
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query'
import { KeyRound, Pencil, Plus, RefreshCw, Send } from 'lucide-react'
import { get, post, put, qs } from '../../lib/api.js'
import { fmtDate, fmtDateTime } from '../../lib/format.js'
import { Alert, Badge, Button, Card, CopyText, ErrorBox, Field, Modal, PageHeader, Pagination, Spinner } from '../../components/ui.jsx'
import { ActiveBadge } from './common.jsx'

function SecretOnce({ secrets, onClose }) {
  return (
    <Modal open onClose={onClose} title="Guarda estos datos ahora" size="md" footer={<Button onClick={onClose}>Ya los guardé</Button>} closeOnOverlay={false}>
      <div className="space-y-4">
        <Alert kind="warning">Se muestran una sola vez. Entrégalos al responsable de la app por un canal seguro.</Alert>
        {secrets.apiKey && (
          <Field label="API key">
            {() => (
              <div className="flex items-center gap-2">
                <code className="mono flex-1 rounded-lg bg-white/70 p-2 text-xs break-all">{secrets.apiKey}</code>
                <CopyText text={secrets.apiKey} />
              </div>
            )}
          </Field>
        )}
        {secrets.webhookSecret && (
          <Field label="Secreto de webhooks (HMAC)">
            {() => (
              <div className="flex items-center gap-2">
                <code className="mono flex-1 rounded-lg bg-white/70 p-2 text-xs break-all">{secrets.webhookSecret}</code>
                <CopyText text={secrets.webhookSecret} />
              </div>
            )}
          </Field>
        )}
        <p className="text-xs text-text-faint">
          Documentación de la API: <a className="text-accent underline" href="/api/v1/docs" target="_blank" rel="noreferrer">/api/v1/docs</a>
        </p>
      </div>
    </Modal>
  )
}

function AppForm({ app, onClose, onSecrets }) {
  const qc = useQueryClient()
  const types = useQuery({ queryKey: ['admin-types'], queryFn: () => get('/api/admin/document-types') })
  const [f, setF] = useState({
    name: app.name || '',
    allowedDocTypes: app.allowedDocTypes || [],
    webhookUrl: app.webhookUrl || '',
    pushFileInWebhook: app.pushFileInWebhook || false,
    active: app.active ?? true,
  })
  const save = useMutation({
    mutationFn: () => {
      const body = { allowedDocTypes: f.allowedDocTypes, webhookUrl: f.webhookUrl.trim() || null, pushFileInWebhook: f.pushFileInWebhook, active: f.active }
      return app.id ? put(`/api/admin/apps/${app.id}`, body) : post('/api/admin/apps', { ...body, name: f.name })
    },
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['admin-apps'] })
      onClose()
      if (r.apiKey) onSecrets(r)
    },
  })
  return (
    <Modal
      open
      onClose={onClose}
      title={app.id ? `Editar ${app.name}` : 'Registrar app'}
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
      <div className="space-y-3">
        <Field label="Nombre" hint="minúsculas, números y guiones; p. ej. portal-solicitudes-cc">
          {(id) => <input id={id} className="input mono" value={f.name} disabled={Boolean(app.id)} onChange={(e) => setF({ ...f, name: e.target.value.toLowerCase() })} />}
        </Field>
        <fieldset>
          <legend className="form-label">Tipos de documento permitidos</legend>
          <div className="grid gap-1 sm:grid-cols-2">
            {(types.data || []).map((t) => (
              <label key={t.code} className="flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  className="checkbox"
                  checked={f.allowedDocTypes.includes(t.code)}
                  onChange={(e) => setF({ ...f, allowedDocTypes: e.target.checked ? [...f.allowedDocTypes, t.code] : f.allowedDocTypes.filter((c) => c !== t.code) })}
                />
                {t.name} <span className="mono text-xs text-text-faint">{t.code}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <Field label="URL de webhook (HTTPS)">{(id) => <input id={id} className="input" value={f.webhookUrl} onChange={(e) => setF({ ...f, webhookUrl: e.target.value })} placeholder="https://app.zf.local/esign/webhook" />}</Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="checkbox" checked={f.pushFileInWebhook} onChange={(e) => setF({ ...f, pushFileInWebhook: e.target.checked })} />
          Incluir el PDF en el webhook (solo apps que no pueden descargar; ≤ 10 MB)
        </label>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Activa
        </label>
        <ErrorBox error={save.error} />
      </div>
    </Modal>
  )
}

function Deliveries({ apps }) {
  const [appId, setAppId] = useState('')
  const [state, setState] = useState('')
  const [page, setPage] = useState(1)
  const qc = useQueryClient()
  const q = useQuery({
    queryKey: ['deliveries', appId, state, page],
    queryFn: () => get(`/api/admin/webhook-deliveries${qs({ appId, state, page })}`),
    placeholderData: keepPreviousData,
  })
  const resend = useMutation({ mutationFn: (id) => post(`/api/admin/webhook-deliveries/${id}/resend`, {}), onSuccess: () => qc.invalidateQueries({ queryKey: ['deliveries'] }) })
  const color = { delivered: 'green', pending: 'orange', failed: 'red' }
  return (
    <Card className="!p-0" data-tour="apps-entregas">
      <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
        <p className="section-title mr-auto">Entregas de webhooks</p>
        <select className="select !w-auto" value={appId} onChange={(e) => (setAppId(e.target.value), setPage(1))} aria-label="App">
          <option value="">Todas las apps</option>
          {apps.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
        <select className="select !w-auto" value={state} onChange={(e) => (setState(e.target.value), setPage(1))} aria-label="Estado">
          <option value="">Cualquier estado</option>
          <option value="pending">Pendiente</option>
          <option value="delivered">Entregado</option>
          <option value="failed">Fallido</option>
        </select>
      </div>
      <ErrorBox error={q.error || resend.error} className="m-4" />
      {q.data && (
        <div className="overflow-x-auto">
          <table className="table table-cards">
            <thead>
              <tr>
                <th>Evento</th>
                <th>App</th>
                <th>Documento</th>
                <th>Estado</th>
                <th>Intentos</th>
                <th aria-label="Acciones" />
              </tr>
            </thead>
            <tbody>
              {q.data.items.map((d) => (
                <tr key={d.id}>
                  <td>
                    <span className="mono text-xs">{d.event}</span>
                    <p className="text-xs text-text-faint">{fmtDateTime(d.createdAt)}</p>
                  </td>
                  <td data-label="App">{d.app}</td>
                  <td className="mono text-xs" data-label="Documento">{d.documentCode}</td>
                  <td data-label="Estado">
                    <Badge color={color[d.state]}>{d.state}</Badge>
                    {d.lastError && <p className="max-w-[220px] truncate text-xs text-danger" title={d.lastError}>{d.lastError}</p>}
                    {d.state === 'pending' && d.nextRetryAt && <p className="text-xs text-text-faint">Reintento {fmtDateTime(d.nextRetryAt)}</p>}
                  </td>
                  <td data-label="Intentos">{d.attempts}</td>
                  <td className="text-right" data-actions>
                    <Button variant="ghost" size="sm" loading={resend.isPending && resend.variables === d.id} onClick={() => resend.mutate(d.id)} title="Reenviar">
                      <Send size={14} aria-hidden /> Reenviar
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <Pagination page={page} pageSize={50} total={q.data.total} onPage={setPage} />
        </div>
      )}
    </Card>
  )
}

export default function AppsPage() {
  const qc = useQueryClient()
  const q = useQuery({ queryKey: ['admin-apps'], queryFn: () => get('/api/admin/apps') })
  const [editing, setEditing] = useState(null)
  const [secrets, setSecrets] = useState(null)
  const rotate = useMutation({
    mutationFn: ({ id, what }) => post(`/api/admin/apps/${id}/${what}`, {}),
    onSuccess: (r) => {
      qc.invalidateQueries({ queryKey: ['admin-apps'] })
      if (r.apiKey || r.webhookSecret) setSecrets(r)
    },
  })
  return (
    <>
      <PageHeader
        tour="apps"
        title="Apps e integración"
        subtitle="Apps de la planta que crean documentos por API"
        actions={
          <Button onClick={() => setEditing({})}>
            <Plus size={16} aria-hidden /> Registrar app
          </Button>
        }
      />
      <Card className="mb-5 !p-0" data-tour="apps-tabla">
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error || rotate.error} className="m-4" />
        {q.data && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>App</th>
                  <th>Tipos</th>
                  <th>Webhook</th>
                  <th>Estado</th>
                  <th aria-label="Acciones" />
                </tr>
              </thead>
              <tbody>
                {q.data.map((a) => (
                  <tr key={a.id}>
                    <td>
                      <p className="mono font-medium">{a.name}</p>
                      <p className="mono text-xs text-text-faint">{a.keyPrefix}…</p>
                      {a.previousKeyValidUntil && (
                        <p className="text-xs text-warning">
                          Llave anterior válida hasta {fmtDate(a.previousKeyValidUntil)}{' '}
                          <button type="button" className="underline" onClick={() => window.confirm('¿Revocar la llave anterior ahora?') && rotate.mutate({ id: a.id, what: 'revoke-previous-key' })}>
                            revocar
                          </button>
                        </p>
                      )}
                    </td>
                    <td className="text-xs" data-label="Tipos">{a.allowedDocTypes.join(', ') || '—'}</td>
                    <td className="max-w-[240px] truncate text-xs" data-label="Webhook" title={a.webhookUrl}>
                      {a.webhookUrl || '—'}
                      {a.pushFileInWebhook && <Badge color="blue">con PDF</Badge>}
                    </td>
                    <td data-label="Estado">
                      <ActiveBadge active={a.active} />
                    </td>
                    <td className="text-right whitespace-nowrap" data-actions>
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Rotar API key (la anterior sigue válida 7 días)"
                        onClick={() => window.confirm(`¿Emitir una nueva API key para ${a.name}? La actual seguirá válida 7 días.`) && rotate.mutate({ id: a.id, what: 'rotate-key' })}
                      >
                        <KeyRound size={14} aria-hidden /> Rotar key
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        title="Nuevo secreto de webhooks"
                        onClick={() => window.confirm('¿Generar un nuevo secreto de webhooks? El actual deja de funcionar de inmediato.') && rotate.mutate({ id: a.id, what: 'rotate-webhook-secret' })}
                      >
                        <RefreshCw size={14} aria-hidden /> Secreto
                      </Button>
                      <Button variant="ghost" size="sm" onClick={() => setEditing(a)} aria-label="Editar">
                        <Pencil size={14} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
      <Deliveries apps={q.data || []} />
      {editing && <AppForm app={editing} onClose={() => setEditing(null)} onSecrets={setSecrets} />}
      {secrets && <SecretOnce secrets={secrets} onClose={() => setSecrets(null)} />}
    </>
  )
}
