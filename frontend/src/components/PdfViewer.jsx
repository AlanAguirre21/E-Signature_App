// PDF viewer on pdf.js: lazy page rendering, anchor overlays, and manual box placement (spec §14.7, FR-SIGN-02).
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import * as pdfjs from 'pdfjs-dist'
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import { api } from '../lib/api.js'
import { ErrorBox, Spinner } from './ui.jsx'

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl

const LABEL_MARGIN = 4

/**
 * Label above a signature box, kept inside the page: it slides left when the box is near the right edge,
 * shortens with an ellipsis when longer than the page, and moves below the box when there is no room above.
 */
function AnchorLabel({ box, pageWidth, text, children }) {
  const ref = useRef(null)
  // Measured after layout and applied straight to the element: no extra render.
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const overflowRight = box.left + el.offsetWidth - (pageWidth - LABEL_MARGIN)
    el.style.left = `${Math.max(LABEL_MARGIN - box.left, Math.min(0, -overflowRight))}px`
  }, [box.left, pageWidth, text])
  const below = box.top < 22
  return (
    <span
      ref={ref}
      className="anchor-label"
      style={{ maxWidth: pageWidth - 2 * LABEL_MARGIN, ...(below ? { top: 'calc(100% + 2px)' } : null) }}
    >
      {children}
    </span>
  )
}

function usePdf(url) {
  const [state, setState] = useState({ pdf: null, error: null, loading: true })
  useEffect(() => {
    if (!url) return undefined
    let cancelled = false
    let task
    setState({ pdf: null, error: null, loading: true })
    ;(async () => {
      try {
        const res = await api(url, { raw: true })
        const data = new Uint8Array(await res.arrayBuffer())
        task = pdfjs.getDocument({
          data,
          cMapUrl: '/pdfjs/cmaps/',
          cMapPacked: true,
          standardFontDataUrl: '/pdfjs/standard_fonts/',
          wasmUrl: '/pdfjs/wasm/',
          isEvalSupported: false,
        })
        const pdf = await task.promise
        if (!cancelled) setState({ pdf, error: null, loading: false })
      } catch (error) {
        if (!cancelled) setState({ pdf: null, error, loading: false })
      }
    })()
    return () => {
      cancelled = true
      task?.destroy()
    }
  }, [url])
  return state
}

function Page({ pdf, number, width, overlays, drafts, placing, onPlace, onMoveDraft, onRemoveDraft, scrollTo }) {
  const wrapRef = useRef(null)
  const canvasRef = useRef(null)
  const [page, setPage] = useState(null)
  const [visible, setVisible] = useState(false)
  const [drag, setDrag] = useState(null)

  useEffect(() => {
    let alive = true
    pdf.getPage(number).then((p) => alive && setPage(p))
    return () => {
      alive = false
    }
  }, [pdf, number])

  useEffect(() => {
    const el = wrapRef.current
    if (!el) return undefined
    const io = new IntersectionObserver(([e]) => e.isIntersecting && setVisible(true), { rootMargin: '600px 0px' })
    io.observe(el)
    return () => io.disconnect()
  }, [])

  const base = page?.getViewport({ scale: 1 })
  const scale = base ? width / base.width : 1
  const viewport = page?.getViewport({ scale })

  useEffect(() => {
    if (!page || !visible || !viewport || !canvasRef.current) return undefined
    const dpr = Math.min(window.devicePixelRatio || 1, 2)
    const canvas = canvasRef.current
    canvas.width = Math.floor(viewport.width * dpr)
    canvas.height = Math.floor(viewport.height * dpr)
    const task = page.render({ canvas, canvasContext: canvas.getContext('2d'), viewport, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined })
    task.promise.catch(() => {})
    return () => task.cancel()
  }, [page, visible, width]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (scrollTo && wrapRef.current) wrapRef.current.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [scrollTo, page])

  const rect = (a) => {
    // pdf.js 6 has no convertToViewportRectangle: map two opposite corners (handles rotation too).
    const [x1, y1] = viewport.convertToViewportPoint(a.x, a.y)
    const [x2, y2] = viewport.convertToViewportPoint(a.x + a.w, a.y + a.h)
    return { left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1) }
  }

  const view = page?.view || [0, 0, 612, 792]
  const clampToPage = (x, y, w, h) => ({
    x: Math.min(Math.max(x, view[0]), view[2] - w),
    y: Math.min(Math.max(y, view[1]), view[3] - h),
  })

  const onClick = (e) => {
    if (!placing || !viewport || drag) return
    const r = wrapRef.current.getBoundingClientRect()
    const [px, py] = viewport.convertToPdfPoint(e.clientX - r.left, e.clientY - r.top)
    const { x, y } = clampToPage(px, py - placing.h, placing.w, placing.h) // click = top-left corner
    onPlace?.({ page: number, x: Math.round(x), y: Math.round(y) })
  }

  const startDrag = (e, d) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ id: d.id, sx: e.clientX, sy: e.clientY, ox: d.x, oy: d.y })
  }
  const moveDrag = (e, d) => {
    if (!drag || drag.id !== d.id) return
    const dx = (e.clientX - drag.sx) / scale
    const dy = (e.clientY - drag.sy) / scale
    const { x, y } = clampToPage(drag.ox + dx, drag.oy - dy, d.w, d.h)
    onMoveDraft?.(d.id, Math.round(x), Math.round(y))
  }

  const height = viewport ? viewport.height : width * 1.294
  return (
    <div
      ref={wrapRef}
      className="pdf-page"
      style={{ width, height, cursor: placing ? 'crosshair' : 'default' }}
      onClick={onClick}
      aria-label={`Página ${number}`}
    >
      <canvas ref={canvasRef} aria-hidden />
      {viewport &&
        overlays.map((a) => {
          const r = rect(a)
          return (
            <div key={a.key} className={`anchor-box ${a.variant || ''}`} style={r} title={a.label}>
              {a.label && (
                <AnchorLabel box={r} pageWidth={width} text={a.label}>
                  {a.label}
                </AnchorLabel>
              )}
            </div>
          )
        })}
      {viewport &&
        drafts.map((d) => {
          const r = rect(d)
          return (
            <div
              key={d.id}
              className="anchor-box draft"
              style={r}
              onPointerDown={(e) => startDrag(e, d)}
              onPointerMove={(e) => moveDrag(e, d)}
              onPointerUp={() => setTimeout(() => setDrag(null), 0)}
              onClick={(e) => e.stopPropagation()}
            >
              <AnchorLabel box={r} pageWidth={width} text={d.label}>
                {d.label}{' '}
                <button type="button" className="ml-1 font-bold text-danger" onClick={() => onRemoveDraft?.(d.id)} aria-label="Quitar recuadro">
                  ×
                </button>
              </AnchorLabel>
            </div>
          )
        })}
    </div>
  )
}

/**
 * @param {object} p
 * @param {string} p.url                       authenticated PDF url
 * @param {Array}  [p.overlays]                [{key, page, x, y, w, h, variant, label}]
 * @param {string} [p.focusKey]                overlay key to scroll to
 * @param {Array}  [p.drafts]                  manual boxes being placed [{id, page, x, y, w, h, label}]
 * @param {{w:number,h:number}|null} [p.placing] when set, clicks place a box of this size
 */
export default function PdfViewer({ url, overlays = [], focusKey, drafts = [], placing = null, onPlace, onMoveDraft, onRemoveDraft }) {
  const { pdf, error, loading } = usePdf(url)
  const boxRef = useRef(null)
  const [width, setWidth] = useState(0)

  useLayoutEffect(() => {
    const el = boxRef.current
    if (!el) return undefined
    const ro = new ResizeObserver(([e]) => setWidth(Math.floor(Math.min(e.contentRect.width, 900))))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const focusPage = overlays.find((o) => o.key === focusKey)?.page
  return (
    <div ref={boxRef} className="w-full">
      {loading && <Spinner label="Cargando documento…" />}
      <ErrorBox error={error} />
      {pdf && width > 0 && (
        <div className="flex flex-col gap-4">
          {Array.from({ length: pdf.numPages }, (_, i) => i + 1).map((n) => (
            <Page
              key={n}
              pdf={pdf}
              number={n}
              width={width}
              overlays={overlays.filter((o) => o.page === n)}
              drafts={drafts.filter((d) => d.page === n)}
              placing={placing}
              onPlace={onPlace}
              onMoveDraft={onMoveDraft}
              onRemoveDraft={onRemoveDraft}
              scrollTo={focusPage === n}
            />
          ))}
        </div>
      )}
    </div>
  )
}
