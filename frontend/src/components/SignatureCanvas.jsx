// Drawn signature (spec §13.1): signature_pad, DPR-aware canvas 600×240 CSS px, black pen 1.0–2.5.
import { useEffect, useRef, useState } from 'react'
import SignaturePad from 'signature_pad'
import { RotateCcw, Smartphone } from 'lucide-react'
import { Button } from './ui.jsx'

const MIN_POINTS = 20

export default function SignatureCanvas({ onSave, saving }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const padRef = useRef(null)
  const [points, setPoints] = useState(0)
  const [portraitPhone, setPortraitPhone] = useState(false)

  useEffect(() => {
    const canvas = canvasRef.current
    const pad = new SignaturePad(canvas, { penColor: '#000000', minWidth: 1.0, maxWidth: 2.5, backgroundColor: 'rgba(0,0,0,0)' })
    padRef.current = pad
    const count = () => setPoints(pad.toData().reduce((n, stroke) => n + stroke.points.length, 0))
    pad.addEventListener('endStroke', count)

    const resize = () => {
      const width = Math.min(wrapRef.current.clientWidth, 600)
      const height = Math.round(width * 0.4) // 600 × 240 aspect
      const dpr = Math.max(window.devicePixelRatio || 1, 1)
      const data = pad.toData()
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      canvas.width = width * dpr
      canvas.height = height * dpr
      canvas.getContext('2d').scale(dpr, dpr)
      pad.clear()
      if (data.length) pad.fromData(data)
      setPortraitPhone(window.innerWidth < 640 && window.innerHeight > window.innerWidth)
    }
    resize()
    const ro = new ResizeObserver(resize)
    ro.observe(wrapRef.current)
    return () => {
      ro.disconnect()
      pad.off()
    }
  }, [])

  const clear = () => {
    padRef.current.clear()
    setPoints(0)
  }

  return (
    <div className="space-y-3">
      {portraitPhone && (
        <p className="flex items-center gap-2 rounded-xl bg-accent-soft px-3 py-2 text-xs text-[var(--nav-active-txt)]">
          <Smartphone size={16} className="rotate-90" aria-hidden /> Gira el teléfono a horizontal para tener más espacio.
        </p>
      )}
      <div ref={wrapRef} className="w-full">
        <div className="relative mx-auto w-fit rounded-xl border border-dashed border-[rgba(0,0,0,.18)] bg-white">
          <canvas ref={canvasRef} className="block touch-none rounded-xl" aria-label="Área para dibujar tu firma" />
          <span className="pointer-events-none absolute right-4 bottom-[22%] left-4 border-b border-[rgba(0,0,0,.12)]" aria-hidden />
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" onClick={clear} disabled={!points}>
          <RotateCcw size={14} aria-hidden /> Limpiar
        </Button>
        <Button loading={saving} disabled={points < MIN_POINTS} onClick={() => onSave(padRef.current.toDataURL('image/png'))}>
          Guardar firma
        </Button>
      </div>
      {points > 0 && points < MIN_POINTS && <p className="text-right text-xs text-text-faint">Dibuja tu firma completa para poder guardarla.</p>}
    </div>
  )
}
