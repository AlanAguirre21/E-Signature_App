// OTTO, el robot asistente (public/vendor/faq-bot.js, cargado en index.html): preguntas frecuentes y recorrido guiado.
// Se monta una sola vez en Layout: cambiar de página no recrea el robot (navigate y la ruta van en refs).
import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import { get, post, qs } from '../lib/api.js'
import { FAQS, RUTA_DOCUMENTO, SINONIMOS, tourPara } from '../content/ayuda.js'

// Clave anterior al nombre OTTO: se conserva para no volver a abrir el globo a quien ya lo vio.
const CLAVE_VISTO = 'asistente:visto'
const RE_DOCUMENTO = /^\/d\/([^/]+)/
const SIN_ARCHIVOS = ['scheduled_purge', 'purged']

export default function Otto({ user }) {
  // Se lee fuera del efecto porque StrictMode ejecuta los efectos dos veces en desarrollo.
  const [primeraVez] = useState(() => localStorage.getItem(CLAVE_VISTO) === null)
  const navigate = useNavigate()
  const { pathname } = useLocation()
  const isAdmin = Boolean(user?.isAdmin)

  // Un documento que el usuario puede abrir, para explicar la pantalla del documento en el recorrido.
  // Sin ninguno, esos pasos no entran: no hay pantalla que mostrar.
  const ejemplo = useQuery({
    queryKey: ['asistente-documento', isAdmin],
    queryFn: () => get(`/api/documents${qs({ scope: isAdmin ? 'all' : 'involved', pageSize: 5 })}`),
    select: (lista) => lista.items?.find((d) => !SIN_ARCHIVOS.includes(d.status))?.id ?? null,
    staleTime: 5 * 60_000,
    refetchOnWindowFocus: false,
  })
  const listo = ejemplo.isSuccess || ejemplo.isError
  const conDocumento = Boolean(ejemplo.data)

  const navRef = useRef(navigate)
  const rutaRef = useRef(pathname)
  const docRef = useRef(null)
  useEffect(() => {
    navRef.current = navigate
    rutaRef.current = pathname
    const enDocumento = pathname.match(RE_DOCUMENTO)
    docRef.current = enDocumento?.[1] || docRef.current || ejemplo.data || null
  }, [navigate, pathname, ejemplo.data])

  useEffect(() => {
    if (!listo) return undefined
    localStorage.setItem(CLAVE_VISTO, 'si')
    const bot = window.FaqBot?.init({
      // Nombre y subtítulo: los estándar de faq-bot.js (OTTO, significado según <html lang="es">).
      greeting: '¡Hola! Soy OTTO. Puedo explicarte esta pantalla o responder tus dudas sobre el Portal de Firmas.',
      intro: 'Elige una opción:',
      faqs: FAQS,
      tour: tourPara({ isAdmin, conDocumento }),
      // Caja "Escribe tu duda…": busca en FAQS y en el recorrido (sin IA). Lo que no supo responder se
      // anota, anónimo, en Preguntas a OTTO (admin). Si el registro falla, el chat sigue igual.
      synonyms: SINONIMOS,
      onUnanswered: (pregunta) => post('/api/otto/questions', pregunta).catch(() => {}),
      // /d/123 se trata como una sola pantalla, "/d", para que tenga su propio recorrido.
      getRoute: () => (RE_DOCUMENTO.test(rutaRef.current) ? RUTA_DOCUMENTO : rutaRef.current),
      navigate: (ruta) => {
        if (ruta !== RUTA_DOCUMENTO) return navRef.current(ruta)
        if (docRef.current) navRef.current(`/d/${docRef.current}`)
      },
      openOnLoad: primeraVez,
      openDelay: 900,
      ui: '#2563eb',
    })
    return () => bot?.destroy()
  }, [listo, primeraVez, isAdmin, conDocumento])

  return null
}
