// App shell: glass sidebar (desktop) / drawer (phone) + topbar (DESIGN_SYSTEM.md §5, §11).
import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation } from 'react-router'
import { useQuery } from '@tanstack/react-query'
import {
  Activity,
  AppWindow,
  BadgeCheck,
  BotMessageSquare,
  FileText,
  FolderCog,
  Inbox,
  LogOut,
  Menu,
  ScrollText,
  ShieldCheck,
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

function NavItem({ to, icon: Icon, children, badge, end }) {
  return (
    <NavLink to={to} end={end} className={({ isActive }) => `sidebar-item ${isActive ? 'active' : ''}`}>
      <Icon size={18} aria-hidden />
      <span className="flex-1">{children}</span>
      {badge > 0 && <span className="badge badge-orange">{badge}</span>}
    </NavLink>
  )
}

function Sidebar({ user, inboxCount }) {
  return (
    <nav className="flex h-full flex-col gap-1 p-3" aria-label="Navegación principal">
      {/* Identidad de la app arriba (ancla de inicio); no es encabezado: el <h1> es el título de cada página. */}
      <NavLink to="/" className="mb-3 flex items-center gap-2.5 rounded-xl px-2 py-2 pr-10 lg:pr-2" aria-label="Portal de Firmas, inicio">
        <img src="/ZF_logo.svg" alt="" className="h-8 w-8 shrink-0" />
        <span className="leading-tight">
          <span className="block text-base font-bold text-heading">Portal de Firmas</span>
          <span className="block text-xs font-medium text-text-faint">ZF El Salto</span>
        </span>
      </NavLink>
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
        <span>Verificar firma</span>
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
      <div className="mt-auto pt-4">
        <div className="mb-3 flex items-center gap-2 px-2 text-xs text-text-faint">
          <ShieldCheck size={14} aria-hidden /> Sesión de {user.fullName.split(' ')[0]} ({user.z})
        </div>
        {/* Marca de la plataforma Smart Factory al pie, como sello "parte de". */}
        <div className="border-t border-border px-2 pt-3 pb-1">
          <img src="/SF_logo.svg" alt="Smart Factory" className="mx-auto h-14 w-auto max-w-full" />
        </div>
      </div>
    </nav>
  )
}

export default function Layout() {
  const { user, logout } = useAuth()
  const [open, setOpen] = useState(false)
  const location = useLocation()
  const inbox = useQuery({ queryKey: ['inbox'], queryFn: () => get('/api/inbox'), refetchInterval: 60_000 })

  useEffect(() => setOpen(false), [location.pathname])

  const sidebarStyle = { background: 'rgba(255,255,255,0.62)', backdropFilter: 'saturate(180%) blur(28px)', WebkitBackdropFilter: 'saturate(180%) blur(28px)' }

  return (
    <div className="flex min-h-screen">
      <aside data-tour="menu" className="sticky top-0 hidden h-screen w-64 shrink-0 overflow-y-auto border-r border-border lg:block" style={sidebarStyle}>
        <Sidebar user={user} inboxCount={inbox.data?.count} />
      </aside>

      {open && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal="true" aria-label="Menú">
          <div className="absolute inset-0 bg-[var(--modal-overlay)]" onClick={() => setOpen(false)} />
          <aside className="slide-in absolute inset-y-0 left-0 w-72 overflow-y-auto border-r border-border" style={{ ...sidebarStyle, background: 'rgba(248,250,255,0.97)' }}>
            <button type="button" className="btn btn-ghost absolute top-3 right-2" onClick={() => setOpen(false)} aria-label="Cerrar menú">
              <X size={18} />
            </button>
            <Sidebar user={user} inboxCount={inbox.data?.count} />
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          data-tour="encabezado"
          className="sticky top-0 z-30 flex items-center gap-2 border-b border-border px-3 py-2 sm:px-5"
          style={{ background: 'rgba(255,255,255,0.78)', backdropFilter: 'saturate(180%) blur(28px)', WebkitBackdropFilter: 'saturate(180%) blur(28px)' }}
        >
          <button type="button" className="btn btn-ghost lg:hidden" onClick={() => setOpen(true)} aria-label="Abrir menú">
            <Menu size={20} />
          </button>
          <img src="/ZF_logo.svg" alt="ZF" className="h-7 w-7 lg:hidden" />
          <div className="flex-1" />
          <div className="hidden text-right text-xs leading-tight sm:block">
            <p className="font-semibold text-text">{user.fullName}</p>
            <p className="text-text-faint">{user.position?.title}</p>
          </div>
          <button type="button" className="btn btn-ghost" onClick={logout} title="Cerrar sesión">
            <LogOut size={18} aria-hidden /> <span className="hidden sm:inline">Salir</span>
          </button>
        </header>
        <main className="mx-auto w-full max-w-7xl flex-1 px-3 py-5 sm:px-6 animate-in">
          <Outlet />
        </main>
      </div>
      <Otto user={user} />
    </div>
  )
}
