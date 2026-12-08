// Status labels and badge colours (DESIGN_SYSTEM.md §10 assignment rule). Always text + icon, never colour alone.
export const DOC_STATUS = {
  processing: { label: 'Procesando', color: 'blue', icon: 'loader' },
  failed: { label: 'Falló', color: 'red', icon: 'x' },
  ready: { label: 'Listo para enviar', color: 'blue', icon: 'send' },
  pending: { label: 'Pendiente de firmas', color: 'orange', icon: 'clock' },
  completed: { label: 'Completado', color: 'green', icon: 'check' },
  cancelled: { label: 'Cancelado', color: 'gray', icon: 'ban' },
  deletion_requested: { label: 'Eliminación solicitada', color: 'red', icon: 'trash' },
  scheduled_purge: { label: 'Eliminación programada', color: 'red', icon: 'trash' },
  purged: { label: 'Eliminado', color: 'gray', icon: 'trash' },
}

export const SLOT_STATUS = {
  pending: { label: 'Pendiente', color: 'orange', icon: 'clock' },
  signed: { label: 'Firmado', color: 'green', icon: 'check' },
  cancelled: { label: 'Cancelado', color: 'gray', icon: 'ban' },
  expired: { label: 'Vencido', color: 'red', icon: 'x' },
}

export const AUDIT_ACTIONS = {
  'document.created': 'Documento creado',
  'document.prepared': 'Documento preparado (v1 sellada)',
  'document.failed': 'Procesamiento falló',
  'document.completed': 'Documento completado',
  'document.cancelled': 'Documento cancelado',
  'document.downloaded': 'Descarga',
  'document.original_downloaded': 'Descarga del original',
  'document.deletion_requested': 'Eliminación solicitada',
  'document.deletion_approved': 'Eliminación aprobada',
  'document.deletion_rejected': 'Eliminación rechazada',
  'document.deletion_restored': 'Eliminación revertida',
  'document.purged': 'Archivos eliminados',
  'slot.created': 'Firma solicitada',
  'slot.cancelled': 'Solicitud de firma cancelada',
  'slot.expired': 'Solicitud de firma vencida',
  'slot.reassigned': 'Firma reasignada',
  'signature.completed': 'Firma realizada',
  'anchors.added': 'Recuadros de firma agregados',
  'anchors.removed': 'Recuadro de firma eliminado',
  'integrity.alert': 'Alerta de integridad',
}
