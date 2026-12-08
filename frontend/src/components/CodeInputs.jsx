// PIN and Teams-code inputs (spec §25.4: numeric keypad, one-time-code autocomplete).
import { useRef } from 'react'

/** 6 boxes for the Teams OTP. Paste of a full code fills all boxes. */
export function OtpInput({ value, onChange, disabled, autoFocus, invalid }) {
  const refs = useRef([])
  const digits = value.padEnd(6, ' ').slice(0, 6).split('')

  // Boxes fill left to right: typing into box i replaces digit i (or appends); clearing removes it.
  const setAt = (i, ch) => {
    if (!ch) return onChange(value.slice(0, i) + value.slice(i + 1))
    const arr = value.split('')
    arr[Math.min(i, arr.length)] = ch
    onChange(arr.join('').slice(0, 6))
  }

  return (
    <div className="flex justify-center gap-2" role="group" aria-label="Código de 6 dígitos">
      {digits.map((d, i) => (
        <input
          key={i}
          ref={(el) => (refs.current[i] = el)}
          className="input mono h-12 !w-11 text-center text-xl font-bold sm:h-14 sm:!w-12"
          inputMode="numeric"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          maxLength={6}
          aria-label={`Dígito ${i + 1}`}
          aria-invalid={invalid ? 'true' : undefined}
          value={d.trim()}
          disabled={disabled}
          autoFocus={autoFocus && i === 0}
          // Clicking past the first empty box jumps back to it. (onClick, not onFocus: programmatic
          // focus moves happen before React re-renders, when `value` is still the old one.)
          onClick={() => i > value.length && refs.current[value.length]?.focus()}
          onChange={(e) => {
            let v = e.target.value.replace(/\D/g, '')
            const had = digits[i].trim()
            // Typing over a filled box gives "old+new": keep only the new digit.
            if (had && v.length === 2) v = v.startsWith(had) ? v[1] : v[0]
            if (v.length > 1) {
              onChange(v.slice(0, 6))
              refs.current[Math.min(v.length, 5)]?.focus()
              return
            }
            setAt(i, v)
            if (v && i < 5) refs.current[i + 1]?.focus()
          }}
          onKeyDown={(e) => {
            if (e.key === 'Backspace' && !digits[i].trim() && i > 0) refs.current[i - 1]?.focus()
            if (e.key === 'ArrowLeft' && i > 0) refs.current[i - 1]?.focus()
            if (e.key === 'ArrowRight' && i < 5) refs.current[i + 1]?.focus()
          }}
          onPaste={(e) => {
            const v = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, 6)
            if (v) {
              e.preventDefault()
              onChange(v)
              refs.current[Math.min(v.length, 5)]?.focus()
            }
          }}
        />
      ))}
    </div>
  )
}

/** 6-digit PIN, masked, numeric keypad on phones. */
export function PinInput({ id, value, onChange, autoFocus, invalid, autoComplete = 'current-password', ...rest }) {
  return (
    <input
      id={id}
      className="input mono text-center text-lg tracking-[0.5em]"
      type="password"
      inputMode="numeric"
      pattern="\d{6}"
      maxLength={6}
      autoComplete={autoComplete}
      autoFocus={autoFocus}
      aria-invalid={invalid ? 'true' : undefined}
      value={value}
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      {...rest}
    />
  )
}
