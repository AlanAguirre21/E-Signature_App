// Contenido de OTTO, el robot asistente (public/vendor/faq-bot.js): preguntas frecuentes y recorrido guiado.
// Los nombres de botones y pantallas van tal como se ven en la app; si cambias uno allá, cámbialo aquí.
// Cada parte que se explica está marcada en la pantalla con data-tour="…" (o la prop `tour` de PageHeader).

const t = (nombre) => `[data-tour="${nombre}"]`

// Ruta "canónica" de la pantalla de un documento: /d/123 → /d (ver Otto.jsx).
export const RUTA_DOCUMENTO = '/d'

// Sinónimos propios del portal para la búsqueda por texto de OTTO (el primero de cada grupo es el que cuenta).
// Los generales (firma/sign, código/code, vencer/caducar…) ya vienen en faq-bot.js.
export const SINONIMOS = [
  ['pin', 'nip', 'contrasena', 'clave', 'password', 'pass'],
  ['teams', 'chat', 'mensaje'],
  ['estado', 'status', 'avance', 'progreso'],
]

// keywords (en FAQS y en pasos del recorrido): otras palabras con que la gente pregunta lo mismo.
// Solo sirven para la búsqueda por texto; no se muestran.
export const FAQS = [
  {
    q: '¿Cómo firmo un documento?',
    keywords: 'pendiente pendientes firmar aceptar pdf',
    a: 'En «Por firmar» toca Firmar junto al documento (o ábrelo y usa Firmar).\n• Lee y acepta el texto.\n• Escribe tu PIN y toca Enviar código a Teams.\n• Escribe el código de 6 dígitos que te llega por Teams y toca Firmar.',
  },
  {
    q: '¿Puedo firmar varios documentos a la vez?',
    keywords: 'varios lote todos juntos mismo tiempo seleccionados casillas',
    a: 'Sí. En «Por firmar» marca las casillas (hasta 20) y toca Firmar seleccionados. Usas un solo PIN y un solo código de Teams para todos.',
  },
  {
    q: '¿Cómo guardo mi firma?',
    keywords: 'guardar registrar dibujar foto imagen cambiar',
    a: 'Ve a «Mi perfil y firma», sección Mi firma:\n• Dibujar: con el dedo, lápiz o mouse.\n• Subir foto: firma en hoja blanca con pluma oscura; el sistema limpia el fondo.\nSin firma guardada no puedes firmar.',
  },
  {
    q: '¿Cómo pido firmas en un documento?',
    keywords: 'solicitar mandar enviar circular firmantes jefe preparar',
    a: 'En «Subir documento» elige el PDF o DOCX, el tipo y el título, y toca Subir y preparar. Después revisa quién firma en cada lugar y toca «Solicitar … firma(s)». Cada firmante recibe un mensaje en Teams.',
  },
  {
    q: '¿Cómo marco dónde va cada firma?',
    keywords: 'etiqueta lugar marcar word docx plantilla recuadros',
    a: 'Escribe en el documento una etiqueta como {{firma:gerente_calidad}} donde va la firma.\n• Mismo rol dos veces: {{firma:supervisor#2}}\n• Tu jefe directo: {{firma:@manager}}\nSi no pusiste etiquetas, usa Colocar recuadros manualmente en la pantalla del documento.',
  },
  {
    q: '¿Cómo sé quién ya firmó?',
    keywords: 'quien estado faltan cuantas lleva van firmantes seguimiento',
    a: 'En «Mis documentos» la columna Firmas dice cuántas van (p. ej. 2 de 3). Abre el documento y mira la pestaña Firmas: ahí aparece cada firmante con su estado.',
  },
  {
    q: 'No me llegó el código de Teams',
    keywords: 'codigo llegar reenviar teams correo',
    a: 'Espera un minuto y toca Reenviar código (se activa 60 s después de cada envío). Si Teams no está disponible, el código llega a tu correo; la ventana te dice por dónde se envió.',
  },
  {
    q: 'Olvidé mi PIN o está bloqueado',
    keywords: 'pin olvide bloqueado intentos funciona incorrecto mal restablecer',
    a: 'Con 5 intentos fallidos el PIN se bloquea 15 minutos. Si se bloquea 3 veces en 24 horas, queda bloqueado hasta que un administrador lo restablezca.\nSi lo olvidaste, pide a Smart Factory que lo restablezca y entra con «Primer ingreso» para crear uno nuevo.',
  },
  {
    q: '¿Qué pasa si una firma vence?',
    keywords: 'vencer tiempo limite fecha recordatorio',
    a: 'Mientras está pendiente, el portal manda recordatorios por Teams. Si llega la fecha de vencimiento sin firmar, esa firma queda como «Vencido» y quien solicitó el documento recibe un aviso en Teams.',
  },
  {
    q: '¿Cómo verifico que una firma es auténtica?',
    keywords: 'verificar qr escanear',
    a: 'Usa «Verificar firma» en el menú o escanea el código QR que acompaña a cada firma en el PDF. En la pantalla del documento, cada código de firma abre su página de verificación.',
  },
]

// Partes comunes (sin route): solo en el recorrido completo, al inicio.
const COMUNES = [
  { target: t('menu'), title: 'Menú', text: 'Desde aquí cambias de pantalla. El número junto a «Por firmar» indica cuántas firmas tienes pendientes.' },
  { target: t('encabezado'), title: 'Tu cuenta', keywords: 'salir cerrar sesion cuenta perfil usuario', text: 'Aquí ves tu nombre y puesto. Ábrelo para ir a tu perfil o cerrar sesión.' },
]

const USUARIO = [
  // Por firmar
  { route: '/', target: t('porfirmar'), title: 'Por firmar', text: 'Los documentos que esperan tu firma. También te llega un mensaje en Teams por cada solicitud.' },
  { route: '/', target: t('porfirmar-buscar'), title: 'Seleccionar y buscar', text: 'Marca «Seleccionar todos» o busca por código, título o solicitante.' },
  {
    route: '/',
    target: t('porfirmar-lista'),
    title: 'Lista de pendientes',
    text: 'Cada fila dice quién lo solicita, con qué rol firmas y cuándo vence.\n• Toca el título para abrir y revisar el documento.\n• Firmar firma solo ese.',
  },
  { route: '/', target: t('porfirmar-acciones'), title: 'Firmar seleccionados', text: 'Firma hasta 20 documentos de una vez, con un solo PIN y un solo código de Teams.' },

  // Mis documentos
  { route: '/documents', target: t('documentos'), title: 'Mis documentos', text: 'Los documentos que subiste y aquellos en los que firmas.' },
  {
    route: '/documents',
    target: t('documentos-filtros'),
    title: 'Filtros',
    text: 'Busca por título, código o referencia y filtra por alcance (subidos por mí, donde firmo), estado, tipo y fechas.',
  },
  { route: '/documents', target: t('documentos-tabla'), title: 'Tabla de documentos', text: 'La columna Firmas dice cuántas van (p. ej. 2 de 3). Toca el título para abrir el documento.' },

  // Pantalla de un documento (/d/:id). Sin documento a la mano, los pasos se explican sin resaltar.
  { route: RUTA_DOCUMENTO, title: 'Pantalla del documento', text: 'Se abre al tocar un documento en «Por firmar» o «Mis documentos».' },
  {
    route: RUTA_DOCUMENTO,
    target: t('documento-encabezado'),
    title: 'Título, estado y descargas',
    text: 'El código, el tipo y el estado del documento. Descargar baja la versión actual en PDF.',
  },
  {
    route: RUTA_DOCUMENTO,
    target: t('documento-visor'),
    title: 'Vista del PDF',
    text: 'Los recuadros marcan dónde va cada firma pendiente. El que dice «Tu firma» es el tuyo.',
  },
  {
    route: RUTA_DOCUMENTO,
    target: t('documento-panel'),
    title: 'Firmas y versiones',
    text: 'Firmas: quién firma y en qué estado va; si te toca, aquí aparece el botón Firmar.\n• Versiones: cada firma crea una versión nueva sellada que puedes ver o descargar.',
  },

  // Subir documento
  { route: '/upload', target: t('subir-archivo'), title: 'Archivo', text: 'Arrastra aquí el PDF o DOCX (hasta 25 MB y 100 páginas) o haz clic para elegirlo.' },
  { route: '/upload', target: t('subir-datos'), title: 'Tipo y título', text: 'Elige el tipo de documento y revisa el título (entre 3 y 200 caracteres).' },
  {
    route: '/upload',
    target: t('subir-boton'),
    title: 'Subir y preparar',
    text: 'El portal convierte el archivo, busca las etiquetas de firma y te lleva a revisar quién firma antes de enviar.',
  },
  { route: '/upload', target: t('subir-ayuda'), title: '¿Dónde va cada firma?', text: 'Cómo marcar en el documento el lugar de cada firma con etiquetas {{firma:rol}}.' },

  // Mi perfil y firma
  { route: '/profile', target: t('perfil-datos'), title: 'Mis datos', text: 'Tus datos en el portal. Si alguno está mal, pide a Smart Factory que lo actualice.' },
  { route: '/profile', target: t('perfil-roles'), title: 'Roles de firma', text: 'Los roles con los que te pueden pedir firmas. Si eres suplente, dice hasta cuándo.' },
  { route: '/profile', target: t('perfil-seguridad'), title: 'Seguridad', text: 'Tu PIN de 6 dígitos se pide en cada firma. Para cambiarlo te enviamos un código por Teams.' },
  {
    route: '/profile',
    target: t('perfil-firma'),
    title: 'Mi firma',
    text: 'Dibuja tu firma o sube una foto. Se usa en cada documento que firmes; reemplazarla no cambia los ya firmados.',
  },
]

const ADMIN = [
  // Tablero
  { route: '/admin', target: t('tablero-indicadores'), title: 'Indicadores', text: 'Firmas pendientes, las que vencen pronto, tiempos de firma, códigos fallidos y alertas de integridad.' },
  {
    route: '/admin',
    target: t('tablero-detalle'),
    title: 'Detalle y sistema',
    text: 'Pendientes por área, documentos por estado (toca un número para verlos) y el estado de la cola, el disco, los respaldos y el sello.',
  },

  // Todos los documentos (misma pantalla que Mis documentos)
  { route: '/admin/documents', target: t('documentos'), title: 'Todos los documentos', text: 'Todos los documentos del portal, de cualquier usuario o app.' },
  { route: '/admin/documents', target: t('documentos-filtros'), title: 'Filtros', text: 'Busca por título, código o referencia y filtra por estado, tipo y fechas.' },

  // Usuarios
  { route: '/admin/users', target: t('usuarios-acciones'), title: 'Importar y Nuevo usuario', text: 'Da de alta a una persona o importa muchas desde CSV o XLSX (primero Revisar, luego Importar).' },
  {
    route: '/admin/users',
    target: t('usuarios-tabla'),
    title: 'Lista de usuarios',
    keywords: 'usuarios empleados buscar',
    text: 'Las etiquetas muestran si alguien no tiene PIN, lo tiene bloqueado o no tiene firma.\n• La llave restablece el PIN.\n• El lápiz edita sus datos.',
  },

  // Roles de firma
  {
    route: '/admin/roles',
    target: t('roles-tabla'),
    title: 'Roles de firma',
    text: 'Cada rol tiene un titular y, si hace falta, un suplente con fechas. Las etiquetas {{firma:clave}} nombran el rol; el portal decide quién firma.',
  },
  {
    route: '/admin/roles',
    target: t('roles-reasignar'),
    title: 'Firmas por reasignar',
    text: 'Firmas pendientes cuyo firmante ya no es el titular del rol o está inactivo. Reasígnalas una por una o todas al titular actual.',
  },

  // Catálogos
  { route: '/admin/catalogs', target: t('catalogos-pestanas'), title: 'Catálogos', text: 'Tipos de documento (vigencia y recordatorios), áreas, puestos y los ajustes generales del portal.' },

  // Apps e integración
  { route: '/admin/apps', target: t('apps-acciones'), title: 'Registrar app', text: 'Da de alta una app de la planta que crea documentos por API. La API key se muestra una sola vez.' },
  { route: '/admin/apps', target: t('apps-tabla'), title: 'Apps registradas', text: 'Tipos permitidos, webhook y estado de cada app. Desde aquí rotas su API key o el secreto de webhooks.' },
  { route: '/admin/apps', target: t('apps-entregas'), title: 'Entregas de webhooks', text: 'Avisos enviados a cada app, con su estado e intentos. Reenviar vuelve a mandar uno.' },

  // Eliminaciones
  {
    route: '/admin/deletions',
    target: t('eliminaciones-tabla'),
    title: 'Solicitudes de eliminación',
    text: 'Aprueba, rechaza o restaura. Las solicitudes nacen en la pantalla del documento, con «Solicitar eliminación».',
  },

  // Auditoría
  { route: '/admin/audit', target: t('auditoria-acciones'), title: 'Verificar y exportar', keywords: 'auditoria exportar csv', text: 'Verificar cadena comprueba que nadie alteró el registro. Exportar CSV baja lo filtrado.' },
  { route: '/admin/audit', target: t('auditoria-filtros'), title: 'Filtros', text: 'Filtra por acción, Z del actor, ID del objeto y fechas, y toca Filtrar.' },
  {
    route: '/admin/otto',
    target: t('otto-filtros'),
    title: 'Preguntas a OTTO',
    keywords: 'preguntas otto registro sin respuesta',
    text: 'Lo que los usuarios le escribieron a OTTO y no supo responder. Pendientes muestra las que nadie ha revisado.',
  },
  {
    route: '/admin/otto',
    target: t('otto-tabla'),
    title: 'Lista de preguntas',
    text: 'Cada fila dice qué escribió el usuario, en qué pantalla estaba y qué pasó:\n• Sin respuesta: OTTO no encontró nada.\n• Ninguna sugerencia sirvió o Respuesta equivocada: el usuario lo indicó.\nSi una se repite, pide que la agreguen a las preguntas frecuentes y toca Marcar revisada.',
  },
]

/**
 * Pasos del recorrido. Los de administración, solo para administradores; los de la pantalla del
 * documento, solo si el usuario tiene algún documento que abrir.
 */
export function tourPara({ isAdmin, conDocumento }) {
  const usuario = conDocumento ? USUARIO : USUARIO.filter((s) => s.route !== RUTA_DOCUMENTO)
  return [...COMUNES, ...usuario, ...(isAdmin ? ADMIN : [])]
}
