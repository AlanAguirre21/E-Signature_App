// S7 My documents (FR-DOC-10); with `admin`, all documents.
import { useState } from 'react'
import { Link, useSearchParams } from 'react-router'
import { useQuery, keepPreviousData } from '@tanstack/react-query'
import { FileText, Search, Upload } from 'lucide-react'
import { get, qs } from '../../lib/api.js'
import { fmtDate } from '../../lib/format.js'
import { DOC_STATUS } from '../../lib/status.js'
import { Card, DocStatus, EmptyState, ErrorBox, PageHeader, Pagination, Spinner } from '../../components/ui.jsx'

export default function DocumentsPage({ admin = false }) {
  const [params, setParams] = useSearchParams()
  const [text, setText] = useState(params.get('q') || '')
  const filters = {
    scope: admin ? 'all' : params.get('scope') || 'involved',
    status: params.get('status') || '',
    type: params.get('type') || '',
    q: params.get('q') || '',
    from: params.get('from') || '',
    to: params.get('to') || '',
    page: Number(params.get('page') || 1),
  }
  const set = (patch) => {
    const next = new URLSearchParams(params)
    for (const [k, v] of Object.entries({ ...patch, page: patch.page || '' })) {
      if (v) next.set(k, v)
      else next.delete(k)
    }
    setParams(next, { replace: true })
  }

  const types = useQuery({ queryKey: ['catalog-types'], queryFn: () => get('/api/catalog/document-types') })
  const list = useQuery({
    queryKey: ['documents', filters],
    queryFn: () => get(`/api/documents${qs({ ...filters, to: filters.to ? `${filters.to}T23:59:59` : '' })}`),
    placeholderData: keepPreviousData,
  })

  return (
    <>
      <PageHeader
        tour="documentos"
        title={admin ? 'Todos los documentos' : 'Mis documentos'}
        subtitle={admin ? 'Vista de administración' : 'Documentos que subiste o en los que firmas'}
        actions={
          <Link to="/upload" className="btn btn-primary">
            <Upload size={16} aria-hidden /> Subir documento
          </Link>
        }
      />
      <Card className="!p-0">
        <form
          data-tour="documentos-filtros"
          className="grid gap-3 border-b border-border p-4 sm:grid-cols-2 lg:grid-cols-6"
          onSubmit={(e) => {
            e.preventDefault()
            set({ q: text.trim() })
          }}
        >
          <div className="relative sm:col-span-2">
            <Search size={16} className="absolute top-1/2 left-3 -translate-y-1/2 text-text-ghost" aria-hidden />
            <input className="input !pl-9" placeholder="Título, código o referencia" value={text} onChange={(e) => setText(e.target.value)} aria-label="Buscar" onBlur={() => set({ q: text.trim() })} />
          </div>
          {!admin && (
            <select className="select" value={filters.scope} onChange={(e) => set({ scope: e.target.value })} aria-label="Alcance">
              <option value="involved">Todos los míos</option>
              <option value="mine">Subidos por mí</option>
              <option value="assigned">Donde firmo</option>
            </select>
          )}
          <select className="select" value={filters.status} onChange={(e) => set({ status: e.target.value })} aria-label="Estado">
            <option value="">Cualquier estado</option>
            {Object.entries(DOC_STATUS)
              .filter(([k]) => admin || !['scheduled_purge', 'purged'].includes(k))
              .map(([k, v]) => (
                <option key={k} value={k}>
                  {v.label}
                </option>
              ))}
          </select>
          <select className="select" value={filters.type} onChange={(e) => set({ type: e.target.value })} aria-label="Tipo">
            <option value="">Cualquier tipo</option>
            {(types.data || []).map((t) => (
              <option key={t.code} value={t.code}>
                {t.name}
              </option>
            ))}
          </select>
          <div className="flex gap-2 sm:col-span-2 lg:col-span-1">
            <input type="date" className="input" value={filters.from} onChange={(e) => set({ from: e.target.value })} aria-label="Desde" />
            <input type="date" className="input" value={filters.to} onChange={(e) => set({ to: e.target.value })} aria-label="Hasta" />
          </div>
        </form>

        {list.isLoading && <Spinner />}
        <ErrorBox error={list.error} className="m-4" />
        {list.data && list.data.items.length === 0 && <EmptyState icon={FileText} title="No hay documentos con estos filtros" />}
        {list.data && list.data.items.length > 0 && (
          <div className="overflow-x-auto" data-tour="documentos-tabla">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Documento</th>
                  <th>Tipo</th>
                  <th>Estado</th>
                  <th>Firmas</th>
                  <th>Creado</th>
                  <th className="hidden md:table-cell">Vence</th>
                </tr>
              </thead>
              <tbody>
                {list.data.items.map((d) => (
                  <tr key={d.id}>
                    <td className="min-w-[220px]">
                      <Link to={`/d/${d.id}`} className="font-semibold text-text hover:text-accent">
                        {d.title}
                      </Link>
                      <p className="mono text-xs text-text-faint">
                        {d.code}
                        {d.isOwner && ' · tuyo'}
                      </p>
                    </td>
                    <td className="text-text-muted" data-label="Tipo">{d.typeName}</td>
                    <td data-label="Estado">
                      <DocStatus status={d.status} />
                    </td>
                    <td className="whitespace-nowrap text-text-muted" data-label="Firmas">
                      {d.signed + d.pending > 0 ? `${d.signed} de ${d.signed + d.pending}` : '—'}
                    </td>
                    <td className="whitespace-nowrap text-text-muted" data-label="Creado">{fmtDate(d.createdAt)}</td>
                    <td className="hidden whitespace-nowrap text-text-muted md:table-cell" data-label="Vence">{d.status === 'pending' ? fmtDate(d.expiresAt) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {list.data && <Pagination page={list.data.page} pageSize={list.data.pageSize} total={list.data.total} onPage={(p) => set({ page: String(p) })} />}
      </Card>
    </>
  )
}
