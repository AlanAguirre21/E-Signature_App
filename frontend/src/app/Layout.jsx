// App shell (DESIGN_SYSTEM.md §5, §11), patrón "UI shell" estándar:
//   - Encabezado a todo lo ancho: [menú móvil] ZF | Portal de Firmas ............ [menú de usuario]
//   - Debajo: navegación lateral (Smart Factory arriba) + contenido.
import { useEffect, useRef, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  AppWindow,
  BadgeCheck,
  BotMessageSquare,
  ChevronDown,
  ExternalLink,
  FileText,
  FolderCog,
  Inbox,
  LogOut,
  Menu,
  ScrollText,
  Trash2,
  Upload,
  UserCircle,
  Users,
  X,
  KeyRound,
} from 'lucide-react'
import { useAuth } from './auth.jsx'
import { get } from '../lib/api.js'
import Otto from '../components/Otto.jsx'

const glassBar = { background: 'rgba(255,255,255,0.78)', backdropFilter: 'saturate(180%) blur(28px)', WebkitBackdropFilter: 'saturate(180%) blur(28px)' }
const sidebarStyle = { background: 'rgba(255,255,255,0.62)', backdropFilter: 'saturate(180%) blur(28px)', WebkitBackdropFilter: 'saturate(180%) blur(28px)' }

function initials(name = '') {
  const parts = name.trim().split(/\s+/)
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase()
}

function NavItem({ to, icon: Icon, children, badge, end }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `sidebar-item ${isActive ? 'active' : ''}`}>
      <Icon size={18} aria-hidden />
      <span className="flex-1">{children}</span>
      {badge > 0 && <span className="badge badge-orange">{badge}</span>}
    </NavLink>
  )
}

function Sidebar({ user, inboxCount, onClose }) {
  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Navegación principal">
      {/* Marca de la plataforma Smart Factory arriba del menú, como sello "parte de". En móvil comparte fila con Cerrar. */}
      <div className="mb-2 flex items-center gap-2 border-b border-border px-2 pt-1 pb-3">
        <img src="/SF_logo.svg" alt="Smart Factory" className="mx-auto h-20 w-auto max-w-full" />
        {onClose && (
          <button type="button" className="btn btn-ghost shrink-0" onClick={onClose} aria-label="Cerrar menú">
            <X size={18} />
          </button>
        )}
      </div>

      <p className="section-title mt-2 mb-1 px-2">Firmas</p>
      <NavItem to="/" icon={Inbox} badge={inboxCount} end>
        Por firmar
      </NavItem>
      <NavItem to="/documents" icon={FileText}>
        Mis documentos
      </NavItem>
      <NavItem to="/upload" icon={Upload}>
        Subir documento
      </NavItem>
      <NavItem to="/profile" icon={UserCircle}>
        Mi perfil y firma
      </NavItem>
      <a className="sidebar-item" href="/v/" target="_blank" rel="noreferrer">
        <BadgeCheck size={18} aria-hidden />
        <span className="flex-1">Verificar firma</span>
        <ExternalLink size={14} aria-hidden />
        <span className="sr-only">(abre en otra pestaña)</span>
      </a>

      {user.isAdmin && (
        <>
          <p className="section-title mt-5 mb-1 px-2">Administración</p>
          <NavItem to="/admin" icon={Activity} end>
            Tablero
          </NavItem>
          <NavItem to="/admin/documents" icon={FileText}>
            Todos los documentos
          </NavItem>
          <NavItem to="/admin/users" icon={Users}>
            Usuarios
          </NavItem>
          <NavItem to="/admin/roles" icon={KeyRound}>
            Roles de firma
          </NavItem>
          <NavItem to="/admin/catalogs" icon={FolderCog}>
            Catálogos
          </NavItem>
          <NavItem to="/admin/apps" icon={AppWindow}>
            Apps e integración
          </NavItem>
          <NavItem to="/admin/deletions" icon={Trash2}>
            Eliminaciones
          </NavItem>
          <NavItem to="/admin/audit" icon={ScrollText}>
            Auditoría
          </NavItem>
          <NavItem to="/admin/otto" icon={BotMessageSquare}>
            Preguntas a OTTO
          </NavItem>
        </>
      )}
    </nav>
  )
}

// Menú de usuario (avatar con iniciales → identidad, perfil, cerrar sesión), como en M365 / Carbon / Atlassian.
function UserMenu({ user, logout }) {
  const [open, setOpen] = useState(false)
  const ref = useRef(null)
  const location = useLocation()

  useEffect(() => setOpen(false), [location.pathname])
  useEffect(() => {
    if (!open) return
    const onDown = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false)
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  return (
    <div ref={ref} className="relative" data-tour="encabezado">
      <button
        type="button"
        className="btn btn-ghost gap-2.5 px-2"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls="menu-usuario"
        aria-label={`Cuenta de ${user.fullName}`}
      >
        <span className="hidden text-right text-xs leading-tight sm:block">
          <span className="block font-semibold text-text">{user.fullName}</span>
          <span className="block font-normal text-text-faint">{user.position?.title}</span>
        </span>
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-bold text-white" aria-hidden>
          {initials(user.fullName)}
        </span>
        <ChevronDown size={16} aria-hidden className={`transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>

      {open && (
        <div id="menu-usuario" className="glass-strong animate-in absolute right-0 mt-2 w-64 p-2" style={{ borderRadius: 14 }}>
          <div className="border-b border-border px-3 pt-2 pb-3">
            <p className="text-sm font-semibold text-text">{user.fullName}</p>
            {user.position?.title && <p className="text-xs text-text-faint">{user.position.title}</p>}
            <p className="mono mt-1 text-xs text-text-faint">{user.z}</p>
          </div>
          <div className="pt-1">
            <NavLink to="/profile" className="sidebar-item">
              <UserCircle size={18} aria-hidden /> Mi perfil y firma
            </NavLink>
            <button type="button" className="sidebar-item w-full cursor-pointer border-0 bg-transparent text-left" onClick={logout}>
              <LogOut size={18} aria-hidden /> Cerrar sesión
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

export default function Layout() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => get('/api/inbox'), refetchInterval: 60_000 })

  useEffect(() => setOpen(false), [location.pathname])
  useEffect(() => {
    if (!open) return
    const onKey = (e) => e.key === 'Escape' && setOpen(false)
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open])

  return (
    <div className="flex min-h-screen flex-col">
      <a href="#contenido" className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 btn btn-primary">
        Saltar al contenido
      </a>

      {/* Encabezado: identidad de la app a la izquierda (ancla de inicio), cuenta a la derecha.
          No es <h1>: el <h1> es el título de cada página. */}
      <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-border px-3 sm:px-4" style={glassBar}>
        <button type="button" className="btn btn-ghost lg:hidden" onClick={() => setOpen(true)} aria-label="Abrir menú" aria-expanded={open}>
          <Menu size={20} />
        </button>
        <NavLink to="/" className="flex min-w-0 items-center gap-3 rounded-lg px-1 py-1" aria-label="Portal de Firmas, inicio">
          <img src="/ZF_logo.svg" alt="" className="h-8 w-8 shrink-0" />
          <span className="h-7 w-px shrink-0 bg-border" aria-hidden />
          <span className="min-w-0 leading-tight">
            <span className="block truncate text-base font-bold text-heading">Portal de Firmas</span>
            <span className="block truncate text-xs font-medium text-text-faint">ZF El Salto</span>
          </span>
        </NavLink>
        <div className="flex-1" />
        <UserMenu user={user} logout={logout} />
      </header>

      <div className="flex min-w-0 flex-1">
        <aside data-tour="menu" className="sticky top-14 hidden h-[calc(100vh-3.5rem)] w-64 shrink-0 overflow-y-auto border-r border-border lg:block" style={sidebarStyle}>
          <Sidebar user={user} inboxCount={inbox.data?.count} />
        </aside>

        {open && (
          <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
            <div className="absolute inset-0 bg-[var(--modal-overlay)]" onClick={() => setOpen(false)} />
            <aside className="slide-in absolute inset-y-0 left-0 w-72 overflow-y-auto border-r border-border" style={{ ...sidebarStyle, background: 'rgba(248,250,255,0.97)' }}>
              <Sidebar user={user} inboxCount={inbox.data?.count} onClose={() => setOpen(false)} />
            </aside>
          </div>
        )}

        <main id="contenido" tabIndex={-1} className="mx-auto w-full min-w-0 max-w-7xl flex-1 px-3 py-5 outline-none sm:px-6 animate-in">
          <Outlet />
        </main>
      </div>
      <Otto user={user} />
    </div>
  )
}
