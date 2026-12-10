// S9 Profile: data, roles held, signature image (draw / photo), PIN change (FR-PROF-01..05, FR-AUTH-06).
import { useRef, useState } from 'react'
import { useSearchParams } from 'react-router'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Camera, KeyRound, PenLine } from 'lucide-react'
import { api, post, put } from '../../lib/api.js'
import { fmtDate, fmtDateTime } from '../../lib/format.js'
import { pinRuleViolation } from '../../lib/pin.js'
import { useAuth } from '../../app/auth.jsx'
import { Alert, Badge, Button, Card, Dl, ErrorBox, Field, Modal, PageHeader, Tabs } from '../../components/ui.jsx'
import { OtpInput, PinInput } from '../../components/CodeInputs.jsx'
import { ResendCode, deliveryText } from '../../components/ResendTimer.jsx'
import SignatureCanvas from '../../components/SignatureCanvas.jsx'

function PhotoUpload({ onSaved }) {
  const inputRef = useRef(null)
  const [preview, setPreview] = useState(null)
  const upload = useMutation({
    mutationFn: (file) => {
      const form = new FormData()
      form.append('file', file)
      return api('/api/me/signature/upload', { method: 'POST', form })
    },
    onSuccess: setPreview,
  })
  const accept = useMutation({
    mutationFn: () => post(`/api/me/signature/upload/${preview.previewId}/accept`, {}),
    onSuccess: () => {
      setPreview(null)
      onSaved()
    },
  })
  return (
    <div className="space-y-3">
      <p className="text-sm text-text-muted">Firma en una hoja blanca con pluma oscura y toma una foto con buena luz. El sistema limpia el fondo; revisa el resultado antes de aceptarlo.</p>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0]
          e.target.value = ''
          if (f) upload.mutate(f)
        }}
      />
      {!preview ? (
        <Button variant="secondary" loading={upload.isPending} onClick={() => inputRef.current?.click()}>
          <Camera size={16} aria-hidden /> Tomar o elegir foto
        </Button>
      ) : (
        <>
          <div className="rounded-xl border border-border bg-white p-4">
            <img src={`data:image/png;base64,${preview.pngBase64}`} alt="Vista previa de la firma limpia" className="mx-auto max-h-40" />
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" onClick={() => (setPreview(null), inputRef.current?.click())}>
              Intentar otra foto
            </Button>
            <Button loading={accept.isPending} onClick={() => accept.mutate()}>
              Usar esta firma
            </Button>
          </div>
        </>
      )}
      <ErrorBox error={upload.error || accept.error} />
    </div>
  )
}

function ChangePin({ user }) {
  const [open, setOpen] = useState(false)
  const [current, setCurrent] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  const reset = () => {
    setCurrent('')
    setPin('')
    setPin2('')
    setCode('')
    setChallenge(null)
    setError(null)
    setDone(false)
  }
  const run = async (fn) => {
    setBusy(true)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(err)
    } finally {
      setBusy(false)
    }
  }
  const problem = pin ? pinRuleViolation(pin, user.z) : null
  const mismatch = pin2 && pin !== pin2 ? 'Los PIN no coinciden.' : null

  return (
    <>
      <Button variant="secondary" onClick={() => (reset(), setOpen(true))}>
        <KeyRound size={16} aria-hidden /> Cambiar PIN
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Cambiar PIN"
        size="sm"
        footer={
          done ? (
            <Button onClick={() => setOpen(false)}>Cerrar</Button>
          ) : !challenge ? (
            <Button loading={busy} disabled={current.length !== 6} onClick={() => run(async () => setChallenge(await post('/api/auth/pin/change/start', { currentPin: current })))}>
              Enviar código a Teams
            </Button>
          ) : (
            <Button
              loading={busy}
              disabled={code.length !== 6 || !pin || problem || pin !== pin2}
              onClick={() =>
                run(async () => {
                  await post('/api/auth/pin/change', { challengeId: challenge.challengeId, code, newPin: pin })
                  setDone(true)
                })
              }
            >
              Guardar nuevo PIN
            </Button>
          )
        }
      >
        <div className="space-y-4">
          {done ? (
            <Alert kind="success">Tu PIN se cambió correctamente.</Alert>
          ) : !challenge ? (
            <Field label="PIN actual">{(id) => <PinInput id={id} value={current} onChange={setCurrent} autoFocus />}</Field>
          ) : (
            <>
              <p className="text-center text-sm text-text-muted">{deliveryText(challenge)}</p>
              <OtpInput value={code} onChange={setCode} autoFocus />
              <ResendCode challenge={challenge} onResent={setChallenge} onError={setError} />
              <Field label="Nuevo PIN" error={problem}>
                {(id) => <PinInput id={id} value={pin} onChange={setPin} autoComplete="new-password" />}
              </Field>
              <Field label="Confirma el nuevo PIN" error={mismatch}>
                {(id) => <PinInput id={id} value={pin2} onChange={setPin2} autoComplete="new-password" />}
              </Field>
            </>
          )}
          <ErrorBox error={error} />
        </div>
      </Modal>
    </>
  )
}

export default function ProfilePage() {
  const { user, refresh } = useAuth()
  const qc = useQueryClient()
  const [params] = useSearchParams()
  const [mode, setMode] = useState(user.hasSignature ? null : 'draw')
  const [imgVersion, setImgVersion] = useState(0)

  const saved = () => {
    refresh()
    qc.invalidateQueries({ queryKey: ['consent'] })
    setImgVersion((v) => v + 1)
    setMode(null)
  }
  const draw = useMutation({ mutationFn: (dataUrl) => put('/api/me/signature', { pngBase64: dataUrl }), onSuccess: saved })

  return (
    <>
      <PageHeader title="Mi perfil y firma" subtitle={`${user.fullName} · ${user.z}`} />
      {params.get('welcome') && !user.hasSignature && (
        <Alert kind="info" title="Último paso: guarda tu firma" className="mb-4">
          Dibuja tu firma o sube una foto. Se usará en todos los documentos que firmes.
        </Alert>
      )}
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="space-y-5">
          <Card data-tour="perfil-datos">
            <p className="section-title mb-3">Mis datos</p>
            <Dl
              items={[
                ['Z', <span key="z" className="mono">{user.z}</span>],
                ['Nombre', user.fullName],
                ['Puesto', user.position?.title],
                ['Área', user.area?.name],
                ['Jefe directo', user.manager ? `${user.manager.fullName} (${user.manager.z})` : '—'],
                ['Correo / Teams', user.teamsUpn],
                ['PIN cambiado', user.pinChangedAt ? fmtDateTime(user.pinChangedAt) : '—'],
              ]}
            />
            <p className="mt-3 text-xs text-text-faint">¿Algún dato es incorrecto? Pide a Smart Factory que lo actualice.</p>
          </Card>
          <Card data-tour="perfil-roles">
            <p className="section-title mb-3">Roles de firma que tengo</p>
            {user.rolesHeld.length ? (
              <ul className="flex flex-wrap gap-2">
                {user.rolesHeld.map((r) => (
                  <li key={r.key}>
                    <Badge color={r.asDelegate ? 'orange' : 'blue'}>
                      {r.label}
                      {r.asDelegate && ` · suplente hasta ${fmtDate(r.delegateUntil)}`}
                    </Badge>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-text-faint">No tienes roles asignados. Aún puedes firmar como solicitante o jefe directo.</p>
            )}
          </Card>
          <Card data-tour="perfil-seguridad">
            <p className="section-title mb-3">Seguridad</p>
            {user.systemAccount ? (
              <p className="text-sm text-text-faint">Cuenta protegida del sistema: el PIN se administra solo desde la configuración del servidor.</p>
            ) : (
              <ChangePin user={user} />
            )}
          </Card>
        </div>

        <Card className="space-y-4" data-tour="perfil-firma">
          <p className="section-title">Mi firma</p>
          {user.hasSignature && (
            <div className="rounded-xl border border-border bg-white p-4">
              <img src={`/api/me/signature?v=${imgVersion}`} alt="Tu firma guardada" className="mx-auto max-h-36" />
              <p className="mt-2 text-center text-xs text-text-faint">Actualizada {fmtDateTime(user.signatureUpdatedAt)}. Los documentos ya firmados no cambian si la reemplazas.</p>
            </div>
          )}
          {!user.hasSignature && <Alert kind="warning">Aún no tienes firma. Es necesaria para firmar documentos.</Alert>}
          <Tabs
            value={mode}
            onChange={setMode}
            tabs={[
              { value: 'draw', label: user.hasSignature ? 'Dibujar nueva' : 'Dibujar' },
              { value: 'photo', label: 'Subir foto' },
            ]}
          />
          {mode === 'draw' && (
            <>
              <p className="flex items-center gap-2 text-sm text-text-muted">
                <PenLine size={16} aria-hidden /> Firma con el dedo, lápiz o mouse.
              </p>
              <SignatureCanvas onSave={(dataUrl) => draw.mutate(dataUrl)} saving={draw.isPending} />
              <ErrorBox error={draw.error} />
            </>
          )}
          {mode === 'photo' && <PhotoUpload onSaved={saved} />}
        </Card>
      </div>
    </>
  )
}
