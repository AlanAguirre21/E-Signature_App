// S4 document viewer + S8 review step: signers, versions, history, manual placement, cancel, delete request.
import { useMemo, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, Ban, BoxSelect, Download, ExternalLink, FileDown, PenLine, Send, Trash2, X } from 'lucide-react'
import { del, download, get, post } from '../../lib/api.js'
import { fmtBytes, fmtDate, fmtDateTime, shortHash } from '../../lib/format.js'
import { AUDIT_ACTIONS } from '../../lib/status.js'
import { useAuth } from '../../app/auth.jsx'
import { Alert, Badge, Button, Card, CopyText, DocStatus, Dl, ErrorBox, Field, Modal, SlotStatus, Spinner, Tabs } from '../../components/ui.jsx'
import PdfViewer from '../../components/PdfViewer.jsx'
import ReauthModal from '../../components/ReauthModal.jsx'
import SignModal from '../signing/SignModal.jsx'

const BOX = { w: 180, h: 60 }

function RequestSignatures({ doc, onDone }) {
  const free = doc.anchors.filter((a) => !a.slotId)
  const [picked, setPicked] = useState(() => free.filter((a) => a.resolvesTo).map((a) => a.key))
  const m = useMutation({ mutationFn: () => post(`/api/documents/${doc.id}/slots`, { anchors: picked }), onSuccess: onDone })
  if (!free.length) return null
  return (
    <div className="space-y-3">
      <p className="section-title">{doc.status === 'ready' ? 'Revisar y enviar a firma' : 'Lugares de firma sin solicitar'}</p>
      {doc.status === 'ready' && <p className="text-sm text-text-muted">Revisa el documento y quién firmará en cada lugar. Al enviar, cada firmante recibe un mensaje en Teams.</p>}
      <ul className="space-y-2">
        {free.map((a) => (
          <li key={a.key} className="flex items-start gap-3 rounded-xl border border-border bg-white/50 p-3">
            <input
              type="checkbox"
              className="checkbox mt-1"
              disabled={!a.resolvesTo}
              checked={picked.includes(a.key)}
              onChange={(e) => setPicked((p) => (e.target.checked ? [...p, a.key] : p.filter((k) => k !== a.key)))}
              aria-label={`Solicitar ${a.roleLabel}`}
            />
            <div className="min-w-0 flex-1 text-sm">
              <p className="font-semibold">{a.roleLabel}</p>
              <p className="mono text-[11px] text-text-faint">
                {a.key} · pág. {a.page}
                {a.origin === 'manual' && ' · manual'}
              </p>
              {a.resolvesTo ? (
                <p className="mt-0.5 text-text-muted">
                  → {a.resolvesTo.fullName} <span className="text-text-faint">({a.resolvesTo.z} · {a.resolvesTo.position})</span>
                </p>
              ) : (
                <p className="mt-0.5 text-danger">{a.resolveError?.message}</p>
              )}
            </div>
            {a.origin === 'manual' && <RemoveManualAnchor doc={doc} anchorKey={a.key} onDone={onDone} />}
          </li>
        ))}
      </ul>
      <ErrorBox error={m.error} />
      <Button className="w-full" loading={m.isPending} disabled={!picked.length} onClick={() => m.mutate()}>
        <Send size={16} aria-hidden /> Solicitar {picked.length} firma(s)
      </Button>
    </div>
  )
}

function RemoveManualAnchor({ doc, anchorKey, onDone }) {
  const m = useMutation({ mutationFn: () => del(`/api/documents/${doc.id}/anchors`, { key: anchorKey }), onSuccess: onDone })
  return (
    <button type="button" className="btn btn-ghost btn-sm" onClick={() => m.mutate()} disabled={m.isPending} title="Quitar recuadro" aria-label="Quitar recuadro">
      <X size={14} />
    </button>
  )
}

function ManualPlacement({ doc, drafts, setDrafts, role, setRole, onDone, onExit }) {
  const roles = useQuery({ queryKey: ['catalog-roles'], queryFn: () => get('/api/catalog/roles') })
  const m = useMutation({
    mutationFn: () => post(`/api/documents/${doc.id}/anchors`, { anchors: drafts.map(({ roleKey, page, x, y, w, h }) => ({ roleKey, page, x, y, w, h })) }),
    onSuccess: () => {
      setDrafts([])
      onDone()
      onExit()
    },
  })
  return (
    <div className="space-y-3">
      <p className="section-title">Colocar recuadros de firma</p>
      <Alert kind="info">Elige el rol y haz clic en la página donde va la esquina superior izquierda de la firma. Arrastra un recuadro para moverlo.</Alert>
      <Field label="Rol que firma">
        {(id) => (
          <select id={id} className="select" value={role} onChange={(e) => setRole(e.target.value)}>
            <option value="">Selecciona…</option>
            {(roles.data || []).map((r) => (
              <option key={r.key} value={r.key}>
                {r.label}
              </option>
            ))}
          </select>
        )}
      </Field>
      <p className="text-sm text-text-muted">{drafts.length} recuadro(s) nuevo(s)</p>
      <ErrorBox error={m.error} />
      <div className="flex gap-2">
        <Button variant="secondary" onClick={onExit}>
          Cancelar
        </Button>
        <Button className="flex-1" disabled={!drafts.length} loading={m.isPending} onClick={() => m.mutate()}>
          Guardar recuadros
        </Button>
      </div>
    </div>
  )
}

function SlotsList({ doc, onChanged, onSign }) {
  const cancel = useMutation({ mutationFn: (slotId) => del(`/api/documents/${doc.id}/slots/${slotId}`), onSuccess: onChanged })
  const mine = doc.slots.filter((s) => s.isMine && s.status === 'pending' && !s.inProgress)
  return (
    <div className="space-y-3">
      {mine.length > 0 && doc.status === 'pending' && (
        <Button size="lg" className="w-full" onClick={() => onSign(mine.map((s) => s.id))}>
          <PenLine size={18} aria-hidden /> Firmar{mine.length > 1 ? ` mis ${mine.length} firmas` : ''}
        </Button>
      )}
      <p className="section-title">Firmas</p>
      {!doc.slots.length && <p className="text-sm text-text-faint">Aún no se han solicitado firmas.</p>}
      <ul className="space-y-2">
        {doc.slots.map((s) => (
          <li key={s.id} className={`rounded-xl border p-3 text-sm ${s.isMine && s.status === 'pending' ? 'border-[rgba(180,83,9,.35)] bg-[rgba(245,158,11,.06)]' : 'border-border bg-white/50'}`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold">{s.roleLabel}</p>
              <SlotStatus status={s.status} inProgress={s.inProgress} />
            </div>
            <p className="mt-0.5 text-text-muted">
              {s.signer?.fullName} <span className="text-text-faint">({s.signer?.z})</span>
              {s.isMine && <Badge color="blue">Tú</Badge>}
            </p>
            <p className="mt-0.5 text-xs text-text-faint">
              {s.status === 'signed' ? (
                <>
                  Firmó {fmtDateTime(s.signedAt)} · v{s.versionAfter} ·{' '}
                  <a href={`/v/${s.signatureId}`} target="_blank" rel="noreferrer" className="mono text-accent hover:underline">
                    {s.shortCode}
                  </a>
                </>
              ) : s.closedAt ? (
                `Cerrada ${fmtDateTime(s.closedAt)}`
              ) : (
                `Solicitada ${fmtDateTime(s.requestedAt)}`
              )}
            </p>
            {doc.permissions.manage && s.status === 'pending' && !s.inProgress && (
              <button
                type="button"
                className="btn btn-ghost btn-sm mt-1 !px-0 text-danger"
                disabled={cancel.isPending}
                onClick={() => window.confirm(`¿Cancelar la solicitud de firma a ${s.signer?.fullName}?`) && cancel.mutate(s.id)}
              >
                Cancelar solicitud
              </button>
            )}
          </li>
        ))}
      </ul>
      <ErrorBox error={cancel.error} />
    </div>
  )
}

function Versions({ doc, viewVersion, setViewVersion }) {
  return (
    <ul className="space-y-2">
      {[...doc.versions].reverse().map((v, idx, arr) => {
        const prev = arr[idx + 1]
        const linked = !prev || v.prevSha256 === prev.sha256
        return (
          <li key={v.number} className={`rounded-xl border p-3 text-sm ${viewVersion === v.number ? 'border-accent bg-accent-soft' : 'border-border bg-white/50'}`}>
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">
                Versión {v.number} {v.number === doc.currentVersion && <Badge color="blue">Actual</Badge>}
              </p>
              <div className="flex gap-1">
                <Button variant="ghost" size="sm" onClick={() => setViewVersion(v.number)}>
                  Ver
                </Button>
                <Button variant="ghost" size="sm" onClick={() => download(`/api/documents/${doc.id}/versions/${v.number}/file`)} aria-label={`Descargar versión ${v.number}`}>
                  <Download size={14} />
                </Button>
              </div>
            </div>
            <p className="text-xs text-text-faint">
              {v.cause === 'prepare' ? 'Preparación' : 'Firma'} · {fmtDateTime(v.createdAt)} · {fmtBytes(v.sizeBytes)}
            </p>
            <p className="mono mt-1 flex items-center gap-1 text-[11px] text-text-muted" title={v.sha256}>
              SHA-256 {shortHash(v.sha256)} <CopyText text={v.sha256} />
            </p>
            {!linked && <p className="text-xs text-danger">La cadena de hashes no coincide con la versión anterior.</p>}
          </li>
        )
      })}
    </ul>
  )
}

function History({ doc }) {
  const q = useQuery({ queryKey: ['document-audit', doc.id], queryFn: () => get(`/api/documents/${doc.id}/audit`) })
  if (q.isLoading) return <Spinner />
  return (
    <ol className="relative space-y-3 border-l border-border pl-4">
      <ErrorBox error={q.error} />
      {(q.data || []).map((e) => (
        <li key={e.seq} className="text-sm">
          <span className="absolute -left-[5px] mt-1.5 h-2.5 w-2.5 rounded-full bg-accent" aria-hidden />
          <p className="font-medium">{AUDIT_ACTIONS[e.action] || e.action}</p>
          <p className="text-xs text-text-faint">
            {fmtDateTime(e.ts)} · {e.actor?.type === 'user' ? e.actor.z : e.actor?.type === 'app' ? 'Aplicación' : 'Sistema'}
            {e.details?.versionAfter ? ` · v${e.details.versionAfter}` : ''}
            {e.details?.version ? ` · v${e.details.version}` : ''}
            {e.details?.reason ? ` · ${e.details.reason}` : ''}
          </p>
        </li>
      ))}
    </ol>
  )
}

function CancelDocument({ doc, onDone }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const m = useMutation({ mutationFn: () => post(`/api/documents/${doc.id}/cancel`, { reason }), onSuccess: () => (setOpen(false), onDone()) })
  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        <Ban size={14} aria-hidden /> Cancelar documento
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Cancelar documento"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Volver
            </Button>
            <Button variant="danger" loading={m.isPending} disabled={reason.trim().length < 3} onClick={() => m.mutate()}>
              Cancelar documento
            </Button>
          </>
        }
      >
        <p className="mb-3 text-sm text-text-muted">Las firmas pendientes se cancelan. Las versiones y firmas existentes se conservan.</p>
        <Field label="Motivo">{(id) => <textarea id={id} className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <ErrorBox error={m.error} className="mt-3" />
      </Modal>
    </>
  )
}

function RequestDeletion({ doc, onDone }) {
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [confirmCode, setConfirmCode] = useState('')
  return (
    <>
      <Button variant="danger" size="sm" onClick={() => setOpen(true)}>
        <Trash2 size={14} aria-hidden /> Solicitar eliminación
      </Button>
      <ReauthModal
        open={open}
        onClose={() => setOpen(false)}
        title="Solicitar eliminación"
        action="deletion.request"
        targetId={doc.id}
        danger
        submitLabel="Solicitar eliminación"
        canSubmit={reason.trim().length >= 20 && confirmCode.trim().toUpperCase() === doc.code}
        onSubmit={async (reauth) => {
          await post('/api/admin/deletions', { documentId: doc.id, reason, confirmCode, ...reauth })
          onDone()
        }}
      >
        <Alert kind="warning">
          Requiere la aprobación de otro administrador. Después habrá un periodo de gracia antes de borrar los archivos. El registro de auditoría y los datos de las firmas se conservan.
        </Alert>
        <Field label="Motivo (mínimo 20 caracteres)">{(id) => <textarea id={id} className="textarea" rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
        <Field label={`Escribe el código ${doc.code} para confirmar`}>
          {(id) => <input id={id} className="input mono uppercase" value={confirmCode} onChange={(e) => setConfirmCode(e.target.value)} autoComplete="off" />}
        </Field>
      </ReauthModal>
    </>
  )
}

export default function DocumentPage() {
  const { id } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const { user } = useAuth()
  const qc = useQueryClient()
  const [tab, setTab] = useState('slots')
  const [viewVersion, setViewVersion] = useState(null)
  const [signing, setSigning] = useState(null)
  const [placingMode, setPlacingMode] = useState(false)
  const [drafts, setDrafts] = useState([])
  const [role, setRole] = useState('')
  const roles = useQuery({ queryKey: ['catalog-roles'], queryFn: () => get('/api/catalog/roles'), enabled: placingMode })

  const q = useQuery({
    queryKey: ['document', id],
    queryFn: () => get(`/api/documents/${encodeURIComponent(id)}`),
    refetchInterval: (query) => {
      const d = query.state.data
      return d && (d.status === 'processing' || d.slots.some((s) => s.inProgress)) ? 1500 : false
    },
  })
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['document', id] })
    qc.invalidateQueries({ queryKey: ['document-audit'] })
    qc.invalidateQueries({ queryKey: ['inbox'] })
  }
  const doc = q.data

  const focusSlot = params.get('slot')
  const overlays = useMemo(() => {
    if (!doc) return []
    return doc.anchors
      .filter((a) => a.slotStatus !== 'signed')
      .map((a) => {
        const slot = doc.slots.find((s) => String(s.id) === String(a.slotId))
        const mine = slot?.isMine && slot.status === 'pending'
        return {
          key: a.key,
          page: a.page,
          x: a.x,
          y: a.y,
          w: a.w,
          h: a.h,
          variant: mine ? 'mine' : '',
          label: mine ? `Tu firma · ${a.roleLabel}` : slot ? `${a.roleLabel} · ${slot.signer?.fullName}` : doc.permissions.manage ? `${a.roleLabel} (sin solicitar)` : null,
        }
      })
      .filter((o) => o.label)
  }, [doc])

  if (q.isLoading) return <Spinner />
  if (q.error)
    return (
      <div className="space-y-3">
        <ErrorBox error={q.error} />
        <Link to="/" className="btn btn-secondary">
          Volver
        </Link>
      </div>
    )

  const version = viewVersion || doc.currentVersion
  const focusKey = focusSlot ? doc.slots.find((s) => String(s.id) === focusSlot)?.anchorKey : doc.slots.find((s) => s.isMine && s.status === 'pending')?.anchorKey
  const myPending = doc.slots.filter((s) => s.isMine && s.status === 'pending' && !s.inProgress)
  const canEditAnchors = doc.permissions.manage && ['ready', 'pending', 'completed'].includes(doc.status)
  const roleLabel = (key) => roles.data?.find((r) => r.key === key)?.label || key

  return (
    <>
      <div className="mb-4 flex flex-wrap items-start gap-3" data-tour="documento-encabezado">
        <button type="button" className="btn btn-ghost" onClick={() => navigate(-1)} aria-label="Volver">
          <ArrowLeft size={18} />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="page-title break-words">{doc.title}</h1>
          <p className="page-subtitle mt-0.5 flex flex-wrap items-center gap-2">
            <span className="mono">{doc.code}</span> · {doc.typeName} <DocStatus status={doc.status} />
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {doc.currentVersion > 0 && !['scheduled_purge', 'purged'].includes(doc.status) && (
            <Button variant="secondary" size="sm" onClick={() => download(`/api/documents/${doc.id}/file`)}>
              <FileDown size={14} aria-hidden /> Descargar v{doc.currentVersion}
            </Button>
          )}
          {doc.permissions.manage && !['scheduled_purge', 'purged'].includes(doc.status) && (
            <Button variant="ghost" size="sm" onClick={() => download(`/api/documents/${doc.id}/original`)}>
              Original
            </Button>
          )}
          {doc.permissions.manage && ['ready', 'pending'].includes(doc.status) && <CancelDocument doc={doc} onDone={refresh} />}
          {user.isAdmin && ['ready', 'pending', 'completed', 'cancelled', 'failed'].includes(doc.status) && <RequestDeletion doc={doc} onDone={refresh} />}
        </div>
      </div>

      {doc.status === 'processing' && <Alert kind="info" className="mb-4">Convirtiendo el documento, detectando lugares de firma y sellando la versión 1…</Alert>}
      {doc.status === 'failed' && doc.failure && (
        <Alert kind="error" title="No se pudo procesar el documento" className="mb-4">
          {doc.failure.message} <span className="mono text-xs opacity-70">({doc.failure.code})</span>
        </Alert>
      )}
      {doc.hasPriorDigitalSignatures && doc.permissions.manage && (
        <Alert kind="warning" className="mb-4">
          El PDF original ya tenía firmas digitales; en las versiones del portal esas firmas ya no son válidas. El original se conserva sin cambios.
        </Alert>
      )}
      {doc.status === 'ready' && !doc.anchors.length && doc.permissions.manage && !placingMode && (
        <Alert kind="info" className="mb-4" title="No se encontraron etiquetas de firma">
          Coloca los recuadros de firma manualmente con el botón «Colocar recuadros».
        </Alert>
      )}
      {['deletion_requested', 'scheduled_purge'].includes(doc.status) && <Alert kind="warning" className="mb-4">Este documento tiene una solicitud de eliminación en curso.</Alert>}

      <div className={`grid gap-5 lg:grid-cols-[minmax(0,1fr)_380px] ${myPending.length && doc.status === 'pending' ? 'pb-24 lg:pb-0' : ''}`}>
        <div className="min-w-0" data-tour="documento-visor">
          {doc.currentVersion > 0 && !['scheduled_purge', 'purged'].includes(doc.status) ? (
            <>
              {viewVersion && viewVersion !== doc.currentVersion && (
                <Alert kind="info" className="mb-3">
                  Viendo la versión {viewVersion}.{' '}
                  <button type="button" className="font-semibold underline" onClick={() => setViewVersion(null)}>
                    Ver la actual
                  </button>
                </Alert>
              )}
              <PdfViewer
                url={`/api/documents/${doc.id}/versions/${version}/file?inline=1`}
                overlays={version === doc.currentVersion ? overlays : []}
                focusKey={focusKey}
                drafts={drafts}
                placing={placingMode && role ? BOX : null}
                onPlace={({ page, x, y }) =>
                  setDrafts((d) => [...d, { id: Math.random().toString(36).slice(2), roleKey: role, page, x, y, ...BOX, label: roleLabel(role) }])
                }
                onMoveDraft={(did, x, y) => setDrafts((d) => d.map((b) => (b.id === did ? { ...b, x, y } : b)))}
                onRemoveDraft={(did) => setDrafts((d) => d.filter((b) => b.id !== did))}
              />
            </>
          ) : doc.status === 'processing' ? (
            <Spinner label="Procesando…" />
          ) : null}
        </div>

        <aside className="space-y-4 lg:sticky lg:top-20 lg:max-h-[calc(100vh-6rem)] lg:overflow-y-auto">
          <Card className="space-y-3">
            <Dl
              items={[
                ['Solicitante', doc.owner ? `${doc.owner.fullName} (${doc.owner.z})` : doc.source.kind === 'api' ? 'Aplicación externa' : '—'],
                doc.source.externalRef && ['Ref. externa', <span key="ref" className="mono">{doc.source.externalRef}</span>],
                ['Creado', fmtDateTime(doc.createdAt)],
                doc.status === 'pending' && ['Vence', fmtDate(doc.expiresAt)],
                doc.completedAt && ['Completado', fmtDateTime(doc.completedAt)],
                doc.cancelReason && ['Motivo de cancelación', doc.cancelReason],
                ['Páginas', doc.pageCount],
              ]}
            />
          </Card>

          {placingMode ? (
            <Card>
              <ManualPlacement doc={doc} drafts={drafts} setDrafts={setDrafts} role={role} setRole={setRole} onDone={refresh} onExit={() => (setPlacingMode(false), setDrafts([]))} />
            </Card>
          ) : (
            <Card className="space-y-4" data-tour="documento-panel">
              <Tabs
                value={tab}
                onChange={setTab}
                tabs={[
                  { value: 'slots', label: 'Firmas' },
                  { value: 'versions', label: `Versiones (${doc.versions.length})` },
                  ...(doc.permissions.manage ? [{ value: 'history', label: 'Historial' }] : []),
                ]}
              />
              {tab === 'slots' && (
                <>
                  <SlotsList doc={doc} onChanged={refresh} onSign={setSigning} />
                  {canEditAnchors && <RequestSignatures key={doc.anchors.map((a) => a.key + a.slotId).join()} doc={doc} onDone={refresh} />}
                  {canEditAnchors && (
                    <Button variant="secondary" className="w-full" onClick={() => setPlacingMode(true)}>
                      <BoxSelect size={16} aria-hidden /> Colocar recuadros manualmente
                    </Button>
                  )}
                </>
              )}
              {tab === 'versions' && <Versions doc={doc} viewVersion={version} setViewVersion={(n) => setViewVersion(n === doc.currentVersion ? null : n)} />}
              {tab === 'history' && <History doc={doc} />}
            </Card>
          )}
          {doc.slots.some((s) => s.status === 'signed') && (
            <p className="flex items-center gap-1 px-1 text-xs text-text-faint">
              <ExternalLink size={12} aria-hidden /> Cada código de firma abre su página de verificación.
            </p>
          )}
        </aside>
      </div>

      {/* Phones: keep the sign action reachable without scrolling past the side panel. */}
      {myPending.length > 0 && doc.status === 'pending' && (
        <div
          className="barra-firma fixed inset-x-0 bottom-0 z-20 border-t border-border p-3 lg:hidden"
          style={{ background: 'rgba(255,255,255,0.9)', backdropFilter: 'saturate(180%) blur(28px)', WebkitBackdropFilter: 'saturate(180%) blur(28px)' }}
        >
          <Button size="lg" className="w-full" onClick={() => setSigning(myPending.map((s) => s.id))}>
            <PenLine size={18} aria-hidden /> Firmar{myPending.length > 1 ? ` mis ${myPending.length} firmas` : ''}
          </Button>
        </div>
      )}

      <SignModal open={Boolean(signing)} slotIds={signing || []} onClose={() => setSigning(null)} onDone={refresh} />
    </>
  )
}
