// Preguntas a OTTO: lo que los usuarios escribieron al robot y no supo responder (registro anónimo, 180 días).
// Sirve para saber qué preguntas frecuentes faltan en src/content/ayuda.js.
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { get, post, qs } from '../../lib/api.js'
import { fmtDateTime } from '../../lib/format.js'
import { Alert, Badge, Button, Card, EmptyState, ErrorBox, PageHeader, Pagination, Spinner, Tabs } from '../../components/ui.jsx'

const RESULTADO = {
  no_match: { label: 'Sin respuesta', color: 'red' },
  none_of_suggestions: { label: 'Ninguna sugerencia sirvió', color: 'orange' },
  wrong_answer: { label: 'Respuesta equivocada', color: 'orange' },
}

// Nombre de la pantalla donde estaba el usuario (OTTO manda la ruta sin ids: /d/123 llega como /d).
const PANTALLA = {
  '/': 'Por firmar',
  '/documents': 'Mis documentos',
  '/upload': 'Subir documento',
  '/profile': 'Mi perfil y firma',
  '/d': 'Documento',
  '/admin': 'Tablero',
  '/admin/documents': 'Todos los documentos',
  '/admin/users': 'Usuarios',
  '/admin/roles': 'Roles de firma',
  '/admin/catalogs': 'Catálogos',
  '/admin/apps': 'Apps e integración',
  '/admin/deletions': 'Eliminaciones',
  '/admin/audit': 'Auditoría',
  '/admin/otto': 'Preguntas a OTTO',
}

const PAGE_SIZE = 25

export default function OttoQuestionsPage() {
  const qc = useQueryClient()
  const [state, setState] = useState('pending')
  const [page, setPage] = useState(1)
  const q = useQuery({
    queryKey: ['otto-questions', state, page],
    queryFn: () => get(`/api/admin/otto-questions${qs({ state, page, pageSize: PAGE_SIZE })}`),
  })
  const review = useMutation({
    mutationFn: ({ id, reviewed }) => post(`/api/admin/otto-questions/${id}/review`, { reviewed }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['otto-questions'] }),
  })
  const cambiar = (v) => (setState(v), setPage(1))

  return (
    <>
      <PageHeader title="Preguntas a OTTO" subtitle="Lo que los usuarios le escribieron al asistente y no supo responder" tour="otto" />
      <Alert kind="info" className="mb-4">
        Cada pregunta es anónima y se borra sola a los 180 días; los números largos y correos se ocultan antes de guardarla. Si una se repite, pide a Smart Factory que la agregue a las
        preguntas frecuentes de OTTO y márcala como revisada.
      </Alert>
      <div className="mb-3" data-tour="otto-filtros">
        <Tabs
          value={state}
          onChange={cambiar}
          tabs={[
            { value: 'pending', label: `Pendientes${q.data ? ` (${q.data.pending})` : ''}` },
            { value: 'reviewed', label: 'Revisadas' },
            { value: 'all', label: 'Todas' },
          ]}
        />
      </div>
      <Card className="!p-0" data-tour="otto-tabla">
        {q.isLoading && <Spinner />}
        <ErrorBox error={q.error || review.error} className="m-4" />
        {q.data && q.data.items.length === 0 && (
          <EmptyState title={state === 'pending' ? 'No hay preguntas pendientes' : 'No hay preguntas'}>OTTO anota aquí lo que no supo responder.</EmptyState>
        )}
        {q.data && q.data.items.length > 0 && (
          <div className="overflow-x-auto">
            <table className="table table-cards">
              <thead>
                <tr>
                  <th>Pregunta</th>
                  <th>Qué pasó</th>
                  <th>Pantalla</th>
                  <th>Fecha</th>
                  <th aria-label="Acciones" />
                </tr>
              </thead>
              <tbody>
                {q.data.items.map((x) => (
                  <tr key={x.id}>
                    <td className="max-w-[340px]">
                      <p className="font-medium break-words">“{x.text}”</p>
                      {x.suggestions.length > 0 && <p className="text-xs text-text-faint">OTTO ofreció: {x.suggestions.join(' · ')}</p>}
                    </td>
                    <td data-label="Qué pasó">
                      <Badge color={RESULTADO[x.result]?.color}>{RESULTADO[x.result]?.label || x.result}</Badge>
                    </td>
                    <td className="text-sm" data-label="Pantalla">
                      {PANTALLA[x.route] || x.route || '—'}
                    </td>
                    <td className="text-sm whitespace-nowrap" data-label="Fecha">
                      {fmtDateTime(x.createdAt)}
                      {x.reviewed && x.reviewedBy && <p className="text-xs text-text-faint">Revisó {x.reviewedBy}</p>}
                    </td>
                    <td className="text-right whitespace-nowrap" data-actions>
                      <Button
                        variant={x.reviewed ? 'ghost' : 'secondary'}
                        size="sm"
                        loading={review.isPending && review.variables?.id === x.id}
                        onClick={() => review.mutate({ id: x.id, reviewed: !x.reviewed })}
                      >
                        {x.reviewed ? 'Reabrir' : 'Marcar revisada'}
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {q.data && <Pagination page={page} pageSize={PAGE_SIZE} total={q.data.total} onPage={setPage} />}
      </Card>
    </>
  )
}
