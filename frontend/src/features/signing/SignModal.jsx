// S5 signing modal + S6 batch result (spec §12, FR-SIGN-03..06). Cancel at any step records nothing.
import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Loader2, PenLine, XCircle } from 'lucide-react'
import { get, post } from '../../lib/api.js'
import { Alert, Button, ErrorBox, Field, Modal, Spinner } from '../../components/ui.jsx'
import { OtpInput, PinInput } from '../../components/CodeInputs.jsx'
import { ResendCode, deliveryText } from '../../components/ResendTimer.jsx'
import { fmtTime } from '../../lib/format.js'

export default function SignModal({ slotIds, open, onClose, onDone }) {
  const qc = useQueryClient()
  const [step, setStep] = useState('consent') // consent → otp → progress
  const [accepted, setAccepted] = useState(false)
  const [pin, setPin] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [jobId, setJobId] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setStep('consent')
      setAccepted(false)
      setPin('')
      setCode('')
      setChallenge(null)
      setJobId(null)
      setError(null)
    }
  }, [open])

  const consent = useQuery({
    queryKey: ['consent', slotIds],
    queryFn: () => post('/api/sign/consent', { slotIds }),
    enabled: open && slotIds.length > 0,
    retry: false,
    gcTime: 0,
  })

  const job = useQuery({
    queryKey: ['job', jobId],
    queryFn: () => get(`/api/jobs/${jobId}`),
    enabled: Boolean(jobId),
    refetchInterval: (q) => (q.state.data?.done ? false : 800),
  })

  useEffect(() => {
    if (job.data?.done) {
      qc.invalidateQueries({ queryKey: ['inbox'] })
      qc.invalidateQueries({ queryKey: ['document'] })
      qc.invalidateQueries({ queryKey: ['documents'] })
      onDone?.(job.data)
    }
  }, [job.data?.done]) // eslint-disable-line react-hooks/exhaustive-deps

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

  const sendCode = (e) =>
    e.preventDefault() ||
    run(async () => {
      setChallenge(await post('/api/sign/start', { slotIds, pin, consentAccepted: true }))
      setPin('')
      setStep('otp')
    })

  const confirm = (e) =>
    e.preventDefault() ||
    run(async () => {
      const r = await post('/api/sign/confirm', { challengeId: challenge.challengeId, code })
      setJobId(r.jobId)
      setStep('progress')
    })

  const items = consent.data?.items || []
  const docCount = new Set(items.map((i) => i.documentId)).size
  const noImage = consent.error?.code === 'NO_SIGNATURE_IMAGE'
  const done = job.data?.done
  const title = slotIds.length > 1 ? `Firmar ${slotIds.length} firmas (${docCount || '…'} documentos)` : 'Firmar documento'

  let footer
  if (step === 'consent' && !noImage) {
    footer = (
      <>
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" form="sign-pin" loading={busy} disabled={!accepted || pin.length !== 6 || !items.length}>
          Enviar código a Teams
        </Button>
      </>
    )
  } else if (step === 'otp') {
    footer = (
      <>
        <Button variant="secondary" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" form="sign-otp" loading={busy} disabled={code.length !== 6}>
          <PenLine size={16} aria-hidden /> Firmar
        </Button>
      </>
    )
  } else if (step === 'progress') {
    footer = (
      <Button onClick={onClose} disabled={!done}>
        {done ? 'Cerrar' : 'Procesando…'}
      </Button>
    )
  }

  return (
    <Modal open={open} onClose={step === 'progress' && !done ? undefined : onClose} title={title} footer={footer} size="lg" closeOnOverlay={false}>
      {step === 'consent' && (
        <>
          {consent.isLoading && <Spinner label="Preparando…" />}
          {noImage ? (
            <Alert kind="warning" title="Primero guarda tu firma">
              Para firmar necesitas una imagen de tu firma.{' '}
              <Link to="/profile" className="font-semibold underline">
                Ir a mi perfil
              </Link>
            </Alert>
          ) : (
            <ErrorBox error={consent.error} />
          )}
          {items.length > 0 && (
            <form id="sign-pin" onSubmit={sendCode} className="space-y-4">
              {/* Verbatim texts: each signature stores exactly the text shown here (spec §12.4). */}
              <section
                className="max-h-64 space-y-3 overflow-y-auto rounded-xl bg-white/60 p-4 text-sm leading-relaxed text-text"
                aria-label="Texto de consentimiento"
                tabIndex={0}
              >
                {items.map((i) => (
                  <p key={i.slotId} className={items.length > 1 ? 'border-b border-border pb-3 last:border-0 last:pb-0' : ''}>
                    {i.consentText}
                  </p>
                ))}
              </section>
              <label className="flex items-start gap-3 text-sm font-medium">
                <input type="checkbox" className="checkbox mt-0.5" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
                He leído y acepto el texto anterior.
              </label>
              <Field label="Tu PIN">{(id) => <PinInput id={id} value={pin} onChange={setPin} autoFocus />}</Field>
              {error?.code === 'PIN_LOCKED' && error.details?.until ? (
                <Alert kind="error">PIN bloqueado hasta las {fmtTime(error.details.until)}.</Alert>
              ) : (
                <ErrorBox error={error} />
              )}
            </form>
          )}
        </>
      )}

      {step === 'otp' && challenge && (
        <form id="sign-otp" onSubmit={confirm} className="space-y-4">
          <p className="text-center text-sm text-text-muted">{deliveryText(challenge)}</p>
          <OtpInput value={code} onChange={setCode} autoFocus invalid={error?.code === 'INVALID_CODE'} />
          <ResendCode challenge={challenge} onResent={setChallenge} onError={setError} />
          <ErrorBox error={error} />
        </form>
      )}

      {step === 'progress' && (
        <div className="space-y-3">
          {!done && (
            <p className="flex items-center gap-2 text-sm text-text-muted" role="status">
              <Loader2 size={16} className="spin" aria-hidden /> Estampando y sellando… no cierres esta ventana.
            </p>
          )}
          <ul className="divide-y divide-[var(--divider)]">
            {(job.data?.items || []).map((i) => (
              <li key={i.slotId} className="flex items-start gap-3 py-2 text-sm">
                {i.status === 'signed' ? (
                  <CheckCircle2 size={18} className="mt-0.5 text-success" aria-label="Firmado" />
                ) : i.status === 'failed' ? (
                  <XCircle size={18} className="mt-0.5 text-danger" aria-label="Falló" />
                ) : (
                  <Loader2 size={18} className="spin mt-0.5 text-accent" aria-label="En proceso" />
                )}
                <div className="min-w-0 flex-1">
                  <p className="font-medium">
                    <span className="mono text-xs text-text-faint">{i.code}</span> {i.title}
                  </p>
                  <p className="text-xs text-text-faint">
                    {i.status === 'signed' ? `Firmado · nueva versión v${i.version}` : i.status === 'failed' ? i.error?.message : 'En cola'}
                  </p>
                </div>
                {i.status === 'signed' && i.documentId && (
                  <Link to={`/d/${i.documentId}`} className="btn btn-secondary btn-sm" onClick={onClose}>
                    Ver
                  </Link>
                )}
              </li>
            ))}
          </ul>
          {done && job.data.items.some((i) => i.status === 'failed') && (
            <Alert kind="warning">Las firmas que fallaron siguen pendientes; puedes intentar de nuevo.</Alert>
          )}
        </div>
      )}
    </Modal>
  )
}
