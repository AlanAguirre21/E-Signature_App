// Admin re-authentication (PIN + Teams code) for sensitive actions (spec §23.5).
import { useEffect, useState } from 'react'
import { post } from '../lib/api.js'
import { Button, ErrorBox, Field, Modal } from './ui.jsx'
import { OtpInput, PinInput } from './CodeInputs.jsx'
import { ResendCode, deliveryText } from './ResendTimer.jsx'

/**
 * @param {object} p
 * @param {'deletion.request'|'deletion.approve'|'deletion.restore'} p.action
 * @param {string} p.targetId
 * @param {(reauth: {challengeId, code}) => Promise<void>} p.onSubmit  performs the action
 * @param {boolean} [p.canSubmit=true]  extra form validity (children fields)
 */
export default function ReauthModal({ open, onClose, title, action, targetId, onSubmit, canSubmit = true, submitLabel = 'Confirmar', danger, children }) {
  const [pin, setPin] = useState('')
  const [code, setCode] = useState('')
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (open) {
      setPin('')
      setCode('')
      setChallenge(null)
      setError(null)
    }
  }, [open])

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

  const sendCode = () => run(async () => setChallenge(await post('/api/admin/reauth/start', { pin, action, targetId })))
  const submit = () =>
    run(async () => {
      await onSubmit({ challengeId: challenge.challengeId, code })
      onClose()
    })

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          {!challenge ? (
            <Button onClick={sendCode} loading={busy} disabled={pin.length !== 6 || !canSubmit}>
              Enviar código a Teams
            </Button>
          ) : (
            <Button variant={danger ? 'danger' : 'primary'} onClick={submit} loading={busy} disabled={code.length !== 6 || !canSubmit}>
              {submitLabel}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        {children}
        {!challenge ? (
          <Field label="Tu PIN" hint="Esta acción requiere confirmar tu identidad con PIN y código de Teams.">
            {(id) => <PinInput id={id} value={pin} onChange={setPin} />}
          </Field>
        ) : (
          <>
            <p className="text-center text-sm text-text-muted">{deliveryText(challenge)}</p>
            <OtpInput value={code} onChange={setCode} autoFocus />
            <ResendCode challenge={challenge} onResent={setChallenge} onError={setError} />
          </>
        )}
        <ErrorBox error={error} />
      </div>
    </Modal>
  )
}
