// Shared UI primitives wrapping the design-system classes, so a brand update touches one place.
import { useEffect, useId, useRef } from 'react'
import { createPortal } from 'react-dom'
import { AlertTriangle, Ban, Check, CheckCircle2, Clock, Info, Loader2, Send, Trash2, X, XCircle } from 'lucide-react'
import { DOC_STATUS, SLOT_STATUS } from '../lib/status.js'

export function Button({ variant = 'primary', size, loading, children, className = '', ...props }) {
  return (
    <button
      type="button"
      className={`btn btn-${variant} ${size ? `btn-${size}` : ''} ${className}`}
      disabled={loading || props.disabled}
      {...props}
    >
      {loading && <Loader2 size={16} className="spin" aria-hidden />}
      {children}
    </button>
  )
}

export function Card({ children, className = '', ...props }) {
  return (
    <div className={`glass p-5 ${className}`} {...props}>
      {children}
    </div>
  )
}

export function Field({ label, hint, error, children, className = '' }) {
  const id = useId()
  const child = typeof children === 'function' ? children(id) : children
  return (
    <div className={className}>
      {label && (
        <label htmlFor={id} className="form-label">
          {label}
        </label>
      )}
      {child}
      {hint && !error && <p className="mt-1 text-xs text-text-faint">{hint}</p>}
      {error && (
        <p className="mt-1 text-xs text-danger" role="alert">
          {error}
        </p>
      )}
    </div>
  )
}

const ICONS = { loader: Loader2, x: XCircle, send: Send, clock: Clock, check: CheckCircle2, ban: Ban, trash: Trash2 }

export function Badge({ color = 'gray', icon, children }) {
  const Icon = icon ? ICONS[icon] : null
  return (
    <span className={`badge badge-${color}`}>
      {Icon && <Icon size={12} aria-hidden className={icon === 'loader' ? 'spin' : ''} />}
      {children}
    </span>
  )
}

export function DocStatus({ status }) {
  const s = DOC_STATUS[status] || { label: status, color: 'gray' }
  return (
    <Badge color={s.color} icon={s.icon}>
      {s.label}
    </Badge>
  )
}

export function SlotStatus({ status, inProgress }) {
  if (inProgress) return <Badge color="blue" icon="loader">Procesando firma</Badge>
  const s = SLOT_STATUS[status] || { label: status, color: 'gray' }
  return (
    <Badge color={s.color} icon={s.icon}>
      {s.label}
    </Badge>
  )
}

export function Spinner({ label = 'Cargando…' }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-text-faint" role="status">
      <Loader2 size={18} className="spin" aria-hidden /> {label}
    </div>
  )
}

export function Alert({ kind = 'info', title, children, className = '' }) {
  const map = {
    info: { cls: 'badge-blue', Icon: Info },
    error: { cls: 'badge-red', Icon: AlertTriangle },
    warning: { cls: 'badge-orange', Icon: AlertTriangle },
    success: { cls: 'badge-green', Icon: Check },
  }
  const { cls, Icon } = map[kind]
  return (
    <div className={`${cls} flex gap-3 rounded-xl px-4 py-3 text-sm ${className}`} role={kind === 'error' ? 'alert' : 'status'}>
      <Icon size={18} className="mt-0.5 shrink-0" aria-hidden />
      <div className="min-w-0">
        {title && <p className="font-semibold">{title}</p>}
        <div className="font-normal">{children}</div>
      </div>
    </div>
  )
}

/** Shows an ApiError (or any error) with its request id for support. */
export function ErrorBox({ error, className = '' }) {
  if (!error) return null
  const problems = error.details?.problems
  return (
    <Alert kind="error" className={className}>
      {error.message}
      {Array.isArray(problems) && (
        <ul className="mt-1 list-disc pl-4">
          {problems.map((p) => (
            <li key={p.slotId}>{p.message}</li>
          ))}
        </ul>
      )}
      {Array.isArray(error.details) && error.details.length > 0 && error.details[0]?.message && (
        <ul className="mt-1 list-disc pl-4">
          {error.details.map((d, i) => (
            <li key={i}>{d.message}</li>
          ))}
        </ul>
      )}
      {error.requestId && <span className="mono mt-1 block text-[11px] opacity-70">Ref: {error.requestId}</span>}
    </Alert>
  )
}

export function EmptyState({ icon: Icon = Info, title, children }) {
  return (
    <div className="flex flex-col items-center gap-2 px-4 py-12 text-center">
      <Icon size={32} className="text-text-ghost" aria-hidden />
      <p className="font-semibold text-text">{title}</p>
      {children && <div className="max-w-md text-sm text-text-faint">{children}</div>}
    </div>
  )
}

/** `tour`: nombre para el recorrido del asistente (data-tour en el título y `${tour}-acciones` en los botones). */
export function PageHeader({ title, subtitle, actions, tour }) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0" data-tour={tour}>
        <h1 className="page-title">{title}</h1>
        {subtitle && <p className="page-subtitle mt-0.5">{subtitle}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2" data-tour={tour ? `${tour}-acciones` : undefined}>{actions}</div>}
    </div>
  )
}

/** Accessible modal: focus trap-lite, Escape closes, scroll locked. */
export function Modal({ open, onClose, title, children, footer, size = 'md', closeOnOverlay = true }) {
  const ref = useRef(null)
  useEffect(() => {
    if (!open) return undefined
    const prev = document.activeElement
    const onKey = (e) => e.key === 'Escape' && onClose?.()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    const t = setTimeout(() => ref.current?.querySelector('input,button,select,textarea,[tabindex]')?.focus(), 30)
    return () => {
      clearTimeout(t)
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      prev?.focus?.()
    }
  }, [open, onClose])
  if (!open) return null
  const width = { sm: 'max-w-md', md: 'max-w-xl', lg: 'max-w-3xl', xl: 'max-w-5xl' }[size]
  // Portal to <body> so no ancestor (transform, filter, overflow) can clip or re-anchor the overlay.
  return createPortal(
    <div className="modal-overlay" onMouseDown={(e) => closeOnOverlay && e.target === e.currentTarget && onClose?.()}>
      <div ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`glass-strong animate-in flex max-h-[92vh] w-full ${width} flex-col`}>
        <div className="flex items-center justify-between gap-3 border-b border-border px-5 py-4">
          <h2 className="text-base font-bold">{title}</h2>
          {onClose && (
            <button type="button" className="btn btn-ghost" onClick={onClose} aria-label="Cerrar">
              <X size={18} />
            </button>
          )}
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-border px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Pagination({ page, pageSize, total, onPage }) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (pages <= 1) return null
  return (
    <div className="flex items-center justify-between gap-3 px-4 py-3 text-sm text-text-faint">
      <span>
        {total} resultado(s) · página {page} de {pages}
      </span>
      <div className="flex gap-2">
        <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => onPage(page - 1)}>
          Anterior
        </Button>
        <Button variant="secondary" size="sm" disabled={page >= pages} onClick={() => onPage(page + 1)}>
          Siguiente
        </Button>
      </div>
    </div>
  )
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div role="tablist" className="flex flex-wrap gap-1">
      {tabs.map((t) => (
        <button key={t.value} type="button" role="tab" aria-selected={value === t.value} className="tab" onClick={() => onChange(t.value)}>
          {t.label}
        </button>
      ))}
    </div>
  )
}

export function CopyText({ text, className = '' }) {
  return (
    <button
      type="button"
      className={`btn btn-ghost btn-sm ${className}`}
      onClick={() => navigator.clipboard?.writeText(text)}
      title="Copiar"
      aria-label="Copiar"
    >
      Copiar
    </button>
  )
}

export function Dl({ items }) {
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-2 text-sm sm:grid-cols-[minmax(120px,170px)_1fr]">
      {items
        .filter(Boolean)
        .map(([k, v]) => [
          <dt key={`${k}-t`} className="font-semibold text-text-faint">
            {k}
          </dt>,
          <dd key={`${k}-d`} className="min-w-0 break-words">
            {v ?? '—'}
          </dd>,
        ])}
    </dl>
  )
}
