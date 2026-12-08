// S1 Login (Z + PIN → Teams code) and S2 first-time setup (Z → code + new PIN twice).
import { useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { MessageSquareText } from 'lucide-react'
import { post } from '../../lib/api.js'
import { pinRuleViolation } from '../../lib/pin.js'
import { useAuth } from '../../app/auth.jsx'
import { Button, ErrorBox, Field, Alert } from '../../components/ui.jsx'
import { OtpInput, PinInput } from '../../components/CodeInputs.jsx'
import { ResendCode, deliveryText } from '../../components/ResendTimer.jsx'
import { fmtTime } from '../../lib/format.js'

function Shell({ title, subtitle, children }) {
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="glass-strong animate-in w-full max-w-sm p-6 sm:p-8">
        <img src="/ZF_logo.svg" alt="ZF" className="mx-auto mb-4 h-14 w-14" />
        <h1 className="text-center text-lg font-bold">{title}</h1>
        <p className="page-subtitle mb-6 text-center">{subtitle}</p>
        {children}
      </div>
    </div>
  )
}

export default function LoginPage({ mode = 'login' }) {
  const { user, refresh } = useAuth()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const next = params.get('next') && params.get('next').startsWith('/') ? params.get('next') : '/'

  const [z, setZ] = useState('')
  const [pin, setPin] = useState('')
  const [pin2, setPin2] = useState('')
  const [code, setCode] = useState('')
  const [shared, setShared] = useState(false)
  const [trust, setTrust] = useState(false)
  const [challenge, setChallenge] = useState(null)
  const [error, setError] = useState(null)
  const [busy, setBusy] = useState(false)

  if (user) return <Navigate to={mode === 'setup' ? '/profile?welcome=1' : next} replace />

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

  const finishSession = async (target) => {
    await refresh()
    navigate(target, { replace: true })
  }

  // ------------------------------------------------------------ login
  const startLogin = (e) =>
    e.preventDefault() ||
    run(async () => {
      const r = await post('/api/auth/login/start', { z: z.trim().toUpperCase(), pin, sharedDevice: shared })
      if (r.session) return finishSession(next)
      setChallenge(r)
      setCode('')
    })

  const verifyLogin = (e) =>
    e.preventDefault() ||
    run(async () => {
      await post('/api/auth/login/verify', { challengeId: challenge.challengeId, code, trustDevice: trust && !shared, sharedDevice: shared })
      await finishSession(next)
    })

  // ------------------------------------------------------------ first-time setup
  const startSetup = (e) =>
    e.preventDefault() ||
    run(async () => {
      setChallenge(await post('/api/auth/pin/setup/start', { z: z.trim().toUpperCase() }))
      setCode('')
    })

  const pinProblem = pin ? pinRuleViolation(pin, z) : null
  const mismatch = pin2 && pin !== pin2 ? 'Los PIN no coinciden.' : null

  const finishSetup = (e) =>
    e.preventDefault() ||
    run(async () => {
      await post('/api/auth/pin/setup/finish', { challengeId: challenge.challengeId, code, newPin: pin, sharedDevice: shared })
      await finishSession('/profile?welcome=1')
    })

  const lockedUntil = error?.code === 'PIN_LOCKED' && error.details?.until

  if (mode === 'setup') {
    return (
      <Shell title="Primer ingreso" subtitle="Crea tu PIN personal de 6 dígitos">
        {!challenge ? (
          <form onSubmit={startSetup} className="space-y-4">
            <Field label="Número Z">
              {(id) => <input id={id} className="input mono uppercase" value={z} onChange={(e) => setZ(e.target.value)} autoComplete="username" autoFocus required placeholder="Z123456" />}
            </Field>
            <ErrorBox error={error} />
            <Button type="submit" className="w-full" size="lg" loading={busy} disabled={!z.trim()}>
              Enviar código a Teams
            </Button>
          </form>
        ) : (
          <form onSubmit={finishSetup} className="space-y-4">
            <Alert kind="info">{deliveryText(challenge)}</Alert>
            <OtpInput value={code} onChange={setCode} autoFocus />
            <ResendCode challenge={challenge} onResent={setChallenge} onError={setError} />
            <Field label="Nuevo PIN" error={pinProblem} hint="6 dígitos; no repetidos, no consecutivos, distintos a tu Z.">
              {(id) => <PinInput id={id} value={pin} onChange={setPin} autoComplete="new-password" invalid={Boolean(pinProblem)} />}
            </Field>
            <Field label="Confirma el PIN" error={mismatch}>
              {(id) => <PinInput id={id} value={pin2} onChange={setPin2} autoComplete="new-password" invalid={Boolean(mismatch)} />}
            </Field>
            <ErrorBox error={error} />
            <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.length !== 6 || !pin || pinProblem || pin !== pin2}>
              Guardar PIN y entrar
            </Button>
          </form>
        )}
        <p className="mt-5 text-center text-sm">
          <Link to="/login" className="text-accent hover:underline">
            Ya tengo PIN
          </Link>
        </p>
      </Shell>
    )
  }

  return (
    <Shell title="Portal de Firmas Electrónicas" subtitle="ZF El Salto">
      {!challenge ? (
        <form onSubmit={startLogin} className="space-y-4">
          <Field label="Número Z">
            {(id) => <input id={id} className="input mono uppercase" value={z} onChange={(e) => setZ(e.target.value)} autoComplete="username" autoFocus required placeholder="Z123456" />}
          </Field>
          <Field label="PIN">{(id) => <PinInput id={id} value={pin} onChange={setPin} />}</Field>
          <label className="flex items-center gap-2 text-sm text-text-muted">
            <input type="checkbox" className="checkbox" checked={shared} onChange={(e) => setShared(e.target.checked)} />
            Equipo compartido (cerrar sesión tras 30 min sin uso)
          </label>
          {lockedUntil ? (
            <Alert kind="error">PIN bloqueado por intentos fallidos. Intenta de nuevo después de las {fmtTime(lockedUntil)}.</Alert>
          ) : (
            <ErrorBox error={error} />
          )}
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={!z.trim() || pin.length !== 6}>
            Continuar
          </Button>
        </form>
      ) : (
        <form onSubmit={verifyLogin} className="space-y-4">
          <div className="flex justify-center text-accent">
            <MessageSquareText size={30} aria-hidden />
          </div>
          <p className="text-center text-sm text-text-muted">{deliveryText(challenge)}</p>
          <OtpInput value={code} onChange={setCode} autoFocus invalid={error?.code === 'INVALID_CODE'} />
          <ResendCode challenge={challenge} onResent={setChallenge} onError={setError} />
          {!shared && (
            <label className="flex items-center gap-2 text-sm text-text-muted">
              <input type="checkbox" className="checkbox" checked={trust} onChange={(e) => setTrust(e.target.checked)} />
              Confiar en este dispositivo 12 h
            </label>
          )}
          <ErrorBox error={error} />
          <Button type="submit" className="w-full" size="lg" loading={busy} disabled={code.length !== 6}>
            Entrar
          </Button>
          <Button variant="ghost" className="w-full" onClick={() => setChallenge(null)}>
            Volver
          </Button>
        </form>
      )}
      <p className="mt-5 text-center text-sm text-text-faint">
        ¿Primera vez o te restablecieron el PIN?{' '}
        <Link to="/setup" className="font-semibold text-accent hover:underline">
          Primer ingreso
        </Link>
      </p>
    </Shell>
  )
}
