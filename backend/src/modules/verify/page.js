// Server-rendered verification page (spec §17.3), styled with the ZF design system (DESIGN_SYSTEM.md).
const esc = (v) =>
  String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

const BADGES = {
  valid: { cls: 'green', icon: '✔', text: 'Firma válida' },
  valid_newer: { cls: 'green', icon: '✔', text: 'Firma válida · hay versiones posteriores' },
  cancelled: { cls: 'orange', icon: '⚠', text: 'Documento cancelado' },
  scheduled_deletion: { cls: 'gray', icon: '⚠', text: 'Documento programado para eliminación' },
  deleted: { cls: 'gray', icon: '⚠', text: 'Documento eliminado' },
  integrity_alert: { cls: 'red', icon: '✘', text: 'Alerta de integridad' },
  not_found: { cls: 'red', icon: '✘', text: 'No encontrada' },
};

const STYLES = `
:root{--txt1:rgba(15,23,42,.92);--txt2:rgba(51,65,85,.75);--txt3:rgba(100,116,139,.68);--accent:#2563eb;--accent-hover:#1d4ed8;--divider:rgba(0,0,0,.07)}
*{box-sizing:border-box}
body{margin:0;font-family:Inter,-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:var(--txt1);-webkit-font-smoothing:antialiased;
background:radial-gradient(ellipse at 20% 8%,rgba(147,197,253,.40) 0%,transparent 52%),radial-gradient(ellipse at 85% 90%,rgba(196,181,253,.25) 0%,transparent 50%),linear-gradient(168deg,#eef5ff 0%,#e8f1fe 35%,#eef2ff 65%,#f3f0ff 100%);background-attachment:fixed;min-height:100vh}
header{display:flex;align-items:center;gap:12px;padding:14px 20px;background:rgba(255,255,255,.78);backdrop-filter:saturate(180%) blur(28px);border-bottom:1px solid var(--divider)}
header img{width:34px;height:34px}header .t{font-weight:700;font-size:1rem}header .s{font-size:.78rem;color:var(--txt3)}
main{max-width:860px;margin:0 auto;padding:20px 16px 48px}
.glass{background:rgba(255,255,255,.68);backdrop-filter:blur(24px) saturate(180%);border:1px solid rgba(255,255,255,.88);box-shadow:0 8px 32px rgba(80,110,180,.10),inset 0 1px 0 rgba(255,255,255,.55);border-radius:16px;padding:20px;margin-bottom:16px}
.badge{display:inline-flex;align-items:center;gap:8px;padding:8px 16px;border-radius:999px;font-size:.95rem;font-weight:700}
.green{background:rgba(21,128,61,.10);color:#166534}.orange{background:rgba(180,83,9,.10);color:#b45309}.red{background:rgba(220,38,38,.10);color:#b91c1c}.gray{background:rgba(100,116,139,.12);color:rgba(71,85,105,.95)}.blue{background:rgba(37,99,235,.10);color:#1d4ed8}
.section-title{font-size:.72rem;font-weight:700;color:var(--txt3);text-transform:uppercase;letter-spacing:.08em;margin:0 0 12px}
dl{display:grid;grid-template-columns:minmax(120px,180px) 1fr;gap:8px 16px;margin:0}dt{color:var(--txt3);font-size:.8rem;font-weight:600}dd{margin:0;font-size:.9rem;word-break:break-word}
.hash{font-family:ui-monospace,Consolas,monospace;font-size:.78rem;word-break:break-all}
table{width:100%;border-collapse:collapse}th{text-align:left;color:var(--txt3);font-size:.69rem;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:8px 10px;border-bottom:1px solid var(--divider);background:rgba(0,0,0,.025)}
td{padding:10px;font-size:.85rem;border-bottom:1px solid var(--divider)}tr.me td{background:rgba(59,130,246,.06);font-weight:600}
.btn{background:var(--accent);color:#fff;border:none;border-radius:10px;padding:9px 18px;font-size:.875rem;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center;gap:6px;min-height:44px}
.btn:hover{background:var(--accent-hover)}.btn-sec{background:rgba(255,255,255,.68);color:var(--txt2);border:1px solid rgba(0,0,0,.1)}
.btn-sm{padding:4px 10px;min-height:32px;font-size:.75rem}
input[type=text]{background:rgba(0,0,0,.04);border:1px solid rgba(0,0,0,.12);border-radius:10px;padding:9px 12px;font-size:.95rem;min-height:44px}
.muted{color:var(--txt3);font-size:.82rem}.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
#fileResult{margin-top:12px}
@media (max-width:560px){dl{grid-template-columns:1fr}dt{margin-top:6px}.hide-sm{display:none}}
`;

function lookupForm(value = '') {
  return `<section class="glass"><h2 class="section-title">Buscar por código</h2>
  <form method="get" action="/v/lookup" class="row">
    <label for="c" class="muted">Código de 8 caracteres impreso bajo el QR</label>
    <input type="text" id="c" name="c" maxlength="8" value="${esc(value)}" autocomplete="off" required pattern="[0-9A-Za-z]{8}">
    <button class="btn" type="submit">Buscar</button>
  </form></section>`;
}

export function renderVerifyPage({ data, nonce, logo, lookup }) {
  const head = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><link rel="icon" type="image/svg+xml" href="${logo}"><title>Verificación de firma · ZF El Salto</title><style>${STYLES}</style></head><body>
<header><img src="${logo}" alt="ZF"><div><div class="t">Portal de Firmas Electrónicas</div><div class="s">ZF El Salto · Verificación de firma</div></div></header><main>`;
  const foot = '</main></body></html>';

  if (!data) {
    const b = BADGES.not_found;
    const body =
      lookup === ''
        ? lookupForm('')
        : `<section class="glass"><span class="badge ${b.cls}">${b.icon} ${b.text}</span>
      <p class="muted" style="margin-top:12px">No existe una firma registrada con este identificador. Revisa que el QR o el código sean correctos.</p></section>${lookupForm(lookup || '')}`;
    return head + body + foot;
  }

  const b = BADGES[data.state];
  const s = data.signature;
  const d = data.document;
  const extra =
    data.state === 'deleted' && d.deletedAtLocal
      ? ` el ${esc(d.deletedAtLocal)}`
      : data.state === 'valid_newer'
        ? ''
        : '';
  const stateNote = {
    valid: 'La firma existe y la versión del documento que generó está registrada sin alteraciones.',
    valid_newer: `La firma es válida. El documento tiene versiones posteriores (versión actual: ${d.currentVersion}) por firmas agregadas después.`,
    cancelled: 'La firma fue válida, pero el documento se canceló después y ya no acepta firmas.',
    scheduled_deletion: 'La firma fue válida. El documento está programado para eliminarse.',
    deleted: 'Los archivos del documento se eliminaron. Los datos de las firmas se conservan como registro.',
    integrity_alert: 'Se detectó una diferencia entre los archivos registrados y los almacenados. Consulta a Smart Factory antes de usar este documento.',
  }[data.state];

  const rows = data.signatures
    .map(
      (x) =>
        `<tr class="${x.isThis ? 'me' : ''}"><td>${esc(x.fullName)}</td><td>${esc(x.position)}</td><td>${esc(x.signedAtLocal)}</td><td class="hide-sm">v${esc(x.version)}</td></tr>`,
    )
    .join('');

  const body = `
<section class="glass">
  <span class="badge ${b.cls}" role="status">${b.icon} ${b.text}${extra}</span>
  <p class="muted" style="margin:12px 0 0">${esc(stateNote)}</p>
</section>
<section class="glass"><h2 class="section-title">Firma</h2><dl>
  <dt>Firmante</dt><dd><strong>${esc(s.signer.fullName)}</strong> (${esc(s.signer.z)})</dd>
  <dt>Puesto</dt><dd>${esc(s.signer.position)}</dd>
  <dt>Área</dt><dd>${esc(s.signer.area)}</dd>
  <dt>Firma como</dt><dd>${esc(s.signer.roleLabel)}</dd>
  <dt>Fecha y hora</dt><dd>${esc(s.signedAtLocal)} (hora del centro de México)</dd>
  <dt>Código</dt><dd class="hash">${esc(s.shortCode)}</dd>
</dl></section>
<section class="glass"><h2 class="section-title">Documento</h2><dl>
  <dt>Código</dt><dd>${esc(d.code)}</dd>
  <dt>Título</dt><dd>${esc(d.title)}</dd>
  <dt>Tipo</dt><dd>${esc(d.type)}</dd>
  <dt>Versión generada</dt><dd>v${esc(d.version)}</dd>
  <dt>SHA-256 de la versión</dt><dd><span class="hash" id="hash">${esc(d.versionSha256)}</span>
    <button class="btn btn-sec btn-sm" type="button" id="copy">Copiar</button></dd>
</dl></section>
<section class="glass"><h2 class="section-title">Todas las firmas del documento</h2>
  <table><thead><tr><th>Nombre</th><th>Puesto</th><th>Fecha</th><th class="hide-sm">Versión</th></tr></thead><tbody>${rows}</tbody></table>
</section>
<section class="glass"><h2 class="section-title">Verificar un archivo</h2>
  <p class="muted" style="margin-top:0">Selecciona un PDF. Su huella SHA-256 se calcula en tu navegador; el archivo <strong>no se sube</strong> al servidor.</p>
  <div class="row"><input type="file" id="file" accept="application/pdf,.pdf"></div>
  <div id="fileResult" aria-live="polite"></div>
</section>
<p class="row"><a class="btn btn-sec" href="${esc(data.portalUrl)}">Abrir en el portal</a><span class="muted">Requiere iniciar sesión y permiso sobre el documento.</span></p>
<script nonce="${esc(nonce)}">
(function(){
  var versions = ${JSON.stringify(data.versionHashes).replace(/</g, '\\u003c')};
  var copy = document.getElementById('copy');
  copy.addEventListener('click', function(){
    navigator.clipboard && navigator.clipboard.writeText(document.getElementById('hash').textContent).then(function(){ copy.textContent='Copiado'; setTimeout(function(){copy.textContent='Copiar';},1500); });
  });
  var out = document.getElementById('fileResult');
  document.getElementById('file').addEventListener('change', function(e){
    var f = e.target.files[0]; if(!f) return;
    if(!(window.crypto && crypto.subtle)){ out.innerHTML='<span class="badge gray">⚠ Tu navegador no permite calcular la huella en esta conexión (se requiere HTTPS).</span>'; return; }
    out.innerHTML='<span class="muted">Calculando…</span>';
    f.arrayBuffer().then(function(buf){ return crypto.subtle.digest('SHA-256', buf); }).then(function(h){
      var hex = Array.prototype.map.call(new Uint8Array(h), function(b){ return b.toString(16).padStart(2,'0'); }).join('');
      var m = versions.filter(function(v){ return v.sha256 === hex; })[0];
      out.innerHTML = m
        ? '<span class="badge green">✔ Este archivo es la versión '+m.number+'</span>'
        : '<span class="badge red">✘ Este archivo no coincide con ninguna versión registrada</span>';
      var p=document.createElement('p'); p.className='hash muted'; p.textContent='SHA-256: '+hex; out.appendChild(p);
    });
  });
})();
</script>`;
  return head + body + foot;
}
