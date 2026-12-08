import { useEffect, useState } from 'react'
import { post } from '../lib/api.js'
import { fmtTime } from '../lib/format.js'

/** "Reenviar código" enabled 60 s after each send (spec §11.2). */
export function ResendCode({ challenge, onResent, onError }) {
  const [left, setLeft] = useState(60)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    setLeft(60)
    const t = setInterval(() => setLeft((s) => Math.max(0, s - 1)), 1000)
    return () => clearInterval(t)
  }, [challenge.expiresAt])

  const resend = async () => {
    setBusy(true)
    try {
      onResent(await post('/api/auth/otp/resend', { challengeId: challenge.challengeId }))
    } catch (err) {
      onError(err)
    } finally {
      setBusy(false)
    }
  }
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-xs text-text-faint">
      <span>Vence a las {fmtTime(challenge.expiresAt)}.</span>
      <button type="button" className="btn btn-ghost btn-sm" disabled={left > 0 || busy} onClick={resend}>
        {left > 0 ? `Reenviar en ${left} s` : 'Reenviar código'}
      </button>
    </div>
  )
}

export function deliveryText(challenge) {
  if (challenge.channel === 'email') return 'Te enviamos el código por correo electrónico (Teams no estuvo disponible).'
  if (challenge.channel === 'console') return 'Modo desarrollo: el código aparece en la consola del servidor.'
  return `Te enviamos un código por Microsoft Teams (${challenge.maskedUpn}).`
}
