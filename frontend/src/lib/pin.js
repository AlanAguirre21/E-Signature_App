// Mirror of the server PIN rules (FR-AUTH-03) for instant feedback; the server re-checks.
export function pinRuleViolation(pin, z) {
  if (!/^\d{6}$/.test(pin)) return 'El PIN debe tener exactamente 6 dígitos.'
  if (/^(\d)\1{5}$/.test(pin)) return 'El PIN no puede ser el mismo dígito repetido.'
  const d = [...pin].map(Number)
  if (d.every((v, i) => i === 0 || v === d[i - 1] + 1) || d.every((v, i) => i === 0 || v === d[i - 1] - 1)) {
    return 'El PIN no puede ser una secuencia ascendente o descendente.'
  }
  const zDigits = String(z || '').replace(/\D/g, '')
  if (zDigits && (pin === zDigits || (zDigits.length >= 6 && zDigits.includes(pin)))) return 'El PIN no puede ser igual a los dígitos de tu Z.'
  return null
}
