// UI formats: DD/MM/YYYY HH:mm in plant time (spec §25.5).
const TZ = 'America/Mexico_City'

function parts(d, withTime) {
  const f = new Intl.DateTimeFormat('es-MX', {
    timeZone: TZ,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : {}),
  })
  return Object.fromEntries(f.formatToParts(new Date(d)).map((p) => [p.type, p.value]))
}

export function fmtDateTime(d) {
  if (!d) return '—'
  const p = parts(d, true)
  return `${p.day}/${p.month}/${p.year} ${p.hour}:${p.minute}`
}

export function fmtDate(d) {
  if (!d) return '—'
  const p = parts(d, false)
  return `${p.day}/${p.month}/${p.year}`
}

export function fmtTime(d) {
  if (!d) return '—'
  const p = parts(d, true)
  return `${p.hour}:${p.minute}`
}

/** "hace 3 h", "en 2 días" */
export function fmtRelative(d) {
  if (!d) return ''
  const diff = new Date(d).getTime() - Date.now()
  const rtf = new Intl.RelativeTimeFormat('es', { numeric: 'auto' })
  const abs = Math.abs(diff)
  if (abs < 3600_000) return rtf.format(Math.round(diff / 60_000), 'minute')
  if (abs < 86400_000) return rtf.format(Math.round(diff / 3600_000), 'hour')
  return rtf.format(Math.round(diff / 86400_000), 'day')
}

export function fmtBytes(n) {
  if (n === null || n === undefined) return '—'
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 ** 3) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 ** 3).toFixed(1)} GB`
}

export const shortHash = (h) => (h ? `${h.slice(0, 10)}…${h.slice(-6)}` : '—')

/** Value for <input type="datetime-local"> in local browser time. */
export function toLocalInput(d) {
  if (!d) return ''
  const x = new Date(d)
  const pad = (n) => String(n).padStart(2, '0')
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`
}
