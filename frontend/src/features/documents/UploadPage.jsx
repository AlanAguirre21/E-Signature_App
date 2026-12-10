// S8 Upload (FR-DOC-01/02). After upload the document page shows the review step.
import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { useMutation, useQuery } from '@tanstack/react-query'
import { FileUp, FileText, X } from 'lucide-react'
import { api, get } from '../../lib/api.js'
import { fmtBytes } from '../../lib/format.js'
import { Alert, Button, Card, ErrorBox, Field, PageHeader } from '../../components/ui.jsx'

const ACCEPT = '.pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document'
const MAX_MB = 25

export default function UploadPage() {
  const navigate = useNavigate()
  const inputRef = useRef(null)
  const [file, setFile] = useState(null)
  const [title, setTitle] = useState('')
  const [typeCode, setTypeCode] = useState('')
  const [drag, setDrag] = useState(false)
  const [localError, setLocalError] = useState(null)
  const types = useQuery({ queryKey: ['catalog-types'], queryFn: () => get('/api/catalog/document-types') })

  const pick = (f) => {
    setLocalError(null)
    if (!f) return
    if (!/\.(pdf|docx)$/i.test(f.name)) return setLocalError('Solo se aceptan archivos PDF o DOCX.')
    if (/\.docm$/i.test(f.name)) return setLocalError('Los documentos con macros no se aceptan.')
    if (f.size > MAX_MB * 1024 * 1024) return setLocalError(`El archivo supera ${MAX_MB} MB.`)
    setFile(f)
    if (!title) setTitle(f.name.replace(/\.(pdf|docx)$/i, '').replace(/[_-]+/g, ' ').slice(0, 200))
  }

  const upload = useMutation({
    mutationFn: () => {
      const form = new FormData()
      form.append('file', file)
      form.append('title', title.trim())
      form.append('typeCode', typeCode)
      return api('/api/documents', { method: 'POST', form })
    },
    onSuccess: (r) => navigate(`/d/${r.id}`),
  })

  return (
    <>
      <PageHeader title="Subir documento" subtitle="PDF o DOCX, hasta 25 MB y 100 páginas" />
      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Card>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              upload.mutate()
            }}
          >
            <div
              data-tour="subir-archivo"
              role="button"
              tabIndex={0}
              onClick={() => inputRef.current?.click()}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && inputRef.current?.click()}
              onDragOver={(e) => {
                e.preventDefault()
                setDrag(true)
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault()
                setDrag(false)
                pick(e.dataTransfer.files?.[0])
              }}
              className={`flex cursor-pointer flex-col items-center gap-2 rounded-2xl border-2 border-dashed px-4 py-10 text-center transition ${drag ? 'border-accent bg-accent-soft' : 'border-[rgba(0,0,0,.12)] bg-white/40 hover:bg-white/60'}`}
            >
              <FileUp size={32} className="text-accent" aria-hidden />
              <p className="font-semibold">Arrastra aquí el archivo o haz clic para elegirlo</p>
              <p className="text-xs text-text-faint">PDF o DOCX</p>
              <input ref={inputRef} type="file" accept={ACCEPT} className="hidden" onChange={(e) => pick(e.target.files?.[0])} />
            </div>
            {file && (
              <div className="flex items-center gap-3 rounded-xl border border-border bg-white/60 px-3 py-2 text-sm">
                <FileText size={18} className="text-accent" aria-hidden />
                <span className="min-w-0 flex-1 truncate">{file.name}</span>
                <span className="text-text-faint">{fmtBytes(file.size)}</span>
                <button type="button" className="btn btn-ghost btn-sm" onClick={() => setFile(null)} aria-label="Quitar archivo">
                  <X size={14} />
                </button>
              </div>
            )}
            {localError && <Alert kind="error">{localError}</Alert>}
            <div className="space-y-4" data-tour="subir-datos">
            <Field label="Tipo de documento">
              {(id) => (
                <select id={id} className="select" value={typeCode} onChange={(e) => setTypeCode(e.target.value)} required>
                  <option value="">Selecciona…</option>
                  {(types.data || []).map((t) => (
                    <option key={t.code} value={t.code}>
                      {t.name}
                    </option>
                  ))}
                </select>
              )}
            </Field>
            <Field label="Título" hint="Entre 3 y 200 caracteres.">
              {(id) => <input id={id} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required />}
            </Field>
            </div>
            <ErrorBox error={upload.error} />
            <Button type="submit" size="lg" className="w-full" data-tour="subir-boton" loading={upload.isPending} disabled={!file || !typeCode || title.trim().length < 3}>
              Subir y preparar
            </Button>
          </form>
        </Card>
        <Card className="space-y-3 text-sm text-text-muted" data-tour="subir-ayuda">
          <p className="section-title">¿Dónde va cada firma?</p>
          <p>
            Escribe en el documento una etiqueta donde debe ir cada firma, por ejemplo <code className="mono rounded bg-white/70 px-1">{'{{firma:gerente_calidad}}'}</code>. El portal la detecta, la oculta y coloca ahí la firma con su código QR.
          </p>
          <ul className="list-disc space-y-1 pl-5">
            <li>
              Mismo rol en dos lugares: <code className="mono">{'{{firma:supervisor#2}}'}</code>
            </li>
            <li>
              Tamaño del recuadro: <code className="mono">{'{{firma:supervisor;w=200;h=70}}'}</code>
            </li>
            <li>
              Tu jefe directo: <code className="mono">{'{{firma:@manager}}'}</code>
            </li>
            <li>En Word puedes poner la etiqueta en letra blanca de 6 pt.</li>
          </ul>
          <p>Si el documento no tiene etiquetas, podrás colocar los recuadros manualmente después de subirlo.</p>
        </Card>
      </div>
    </>
  )
}
