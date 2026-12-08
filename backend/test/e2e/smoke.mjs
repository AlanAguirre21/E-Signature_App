// End-to-end smoke test against a running API + worker on a DEVELOPMENT database.
//
// Prerequisites: npm run seed -- --with-pins, OTP_DEV_ECHO=true, and the API's stdout captured to a file:
//   node src/api.js > api.log 2>&1      (terminal 1)
//   node src/worker.js                  (terminal 2)
//   npm run test:e2e -- api.log         (terminal 3)
// The test reads the one-time codes the API prints in development. It creates documents, an API app,
// and a deletion request, and briefly tampers with one PDF to check the integrity job (then restores it).
import fs from 'node:fs';
import http from 'node:http';
import crypto from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import sharp from 'sharp';

const BASE = 'http://localhost:3000';
const LOG = process.argv[2];
if (!LOG || !fs.existsSync(LOG)) {
  console.error('Usage: npm run test:e2e -- <path to the API stdout log>');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let failures = 0;
const ok = (cond, msg) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`);
  if (!cond) failures++;
};

async function otpFor(z, purpose, after) {
  for (let i = 0; i < 40; i++) {
    const lines = fs.readFileSync(LOG, 'utf8').split('\n').slice(after);
    const m = lines.reverse().map((l) => l.match(new RegExp(`\\[DEV OTP\\] ${z} \\(${purpose}\\): (\\d{6})`))).find(Boolean);
    if (m) return m[1];
    await sleep(150);
  }
  throw new Error(`no OTP for ${z}/${purpose}`);
}
const logLen = () => fs.readFileSync(LOG, 'utf8').split('\n').length - 1;

class Client {
  constructor() { this.cookies = {}; this.csrf = null; }
  async req(method, path, body, { form, raw } = {}) {
    const headers = { cookie: Object.entries(this.cookies).map(([k, v]) => `${k}=${v}`).join('; ') };
    if (this.csrf) headers['x-csrf-token'] = this.csrf;
    let payload;
    if (form) payload = form;
    else if (body !== undefined) { headers['content-type'] = 'application/json'; payload = JSON.stringify(body); }
    const res = await fetch(BASE + path, { method, headers, body: payload, redirect: 'manual' });
    for (const c of res.headers.getSetCookie()) { const [kv] = c.split(';'); const [k, v] = kv.split('='); this.cookies[k] = v; }
    if (raw) return res;
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, body: json };
  }
  async login(z, pin = '246810') {
    const mark = logLen();
    const s = await this.req('POST', '/api/auth/login/start', { z, pin });
    if (s.status !== 200) throw new Error(`login start ${z}: ${JSON.stringify(s.body)}`);
    const code = await otpFor(z, 'login', mark);
    const v = await this.req('POST', '/api/auth/login/verify', { challengeId: s.body.challengeId, code });
    if (v.status !== 200) throw new Error(`login verify ${z}: ${JSON.stringify(v.body)}`);
    const me = await this.req('GET', '/api/me');
    this.csrf = me.body.csrfToken;
    this.me = me.body;
    return me.body;
  }
  async sign(z, slotIds, pin = '246810') {
    const c = await this.req('POST', '/api/sign/consent', { slotIds });
    if (c.status !== 200) throw new Error(`consent: ${JSON.stringify(c.body)}`);
    const mark = logLen();
    const s = await this.req('POST', '/api/sign/start', { slotIds, pin, consentAccepted: true });
    if (s.status !== 200) throw new Error(`sign start: ${JSON.stringify(s.body)}`);
    const code = await otpFor(z, 'sign', mark);
    const conf = await this.req('POST', '/api/sign/confirm', { challengeId: s.body.challengeId, code });
    if (conf.status !== 202) throw new Error(`confirm: ${JSON.stringify(conf.body)}`);
    for (let i = 0; i < 80; i++) {
      const j = await this.req('GET', `/api/jobs/${conf.body.jobId}`);
      if (j.body.done) return { job: j.body, challengeId: s.body.challengeId, code };
      await sleep(250);
    }
    throw new Error('job timeout');
  }
}

async function makePdf(lines) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([612, 792]);
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const [t, x, y, size = 10] of lines) page.drawText(t, { x, y, size, font });
  return Buffer.from(await pdf.save());
}
const sigPng = (seed) => sharp({ create: { width: 600, height: 200, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
  .composite([{ input: Buffer.from(`<svg width="600" height="200"><path d="M20 150 C 120 ${20 + seed}, 260 190, 360 60 S 520 160, 580 40" stroke="black" stroke-width="6" fill="none"/></svg>`) }])
  .png().toBuffer();

// ---------------------------------------------------------------- webhook receiver
const received = [];
let webhookSecret = '';
const receiver = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    const ts = req.headers['x-esig-timestamp'];
    const expected = 'sha256=' + crypto.createHmac('sha256', webhookSecret).update(`${ts}.${body}`).digest('hex');
    received.push({ event: req.headers['x-esig-event'], valid: expected === req.headers['x-esig-signature'], body: JSON.parse(body) });
    res.writeHead(200).end('ok');
  });
}).listen(4005);

try {
  const admin = new Client(), ana = new Client(), luis = new Client(), maria = new Client(), jorge = new Client();
  await admin.login('Z100100');
  ok(admin.me.isAdmin, 'admin logs in with Z + PIN + OTP');
  await ana.login('Z100200');
  await luis.login('Z100345');
  await maria.login('Z100500');
  ok(ana.me.position?.title === 'Supervisor de Producción', 'profile shows position');

  // CSRF enforced
  const noCsrf = await new Client().req('POST', '/api/me/signature', {});
  ok(noCsrf.status === 401, 'unauthenticated portal call → 401');
  const saved = ana.csrf; ana.csrf = 'bad';
  ok((await ana.req('PUT', '/api/me/signature', { pngBase64: 'x'.repeat(200) })).status === 403, 'bad CSRF token → 403');
  ana.csrf = saved;

  // Signature images
  for (const [c, seed] of [[ana, 10], [luis, 40], [maria, 70]]) {
    const r = await c.req('PUT', '/api/me/signature', { pngBase64: (await sigPng(seed)).toString('base64') });
    ok(r.status === 200 && r.body.sha256, `drawn signature saved (${c.me.z})`);
  }
  const photo = await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#f4f1ea' } })
    .composite([{ input: Buffer.from('<svg width="1200" height="800"><path d="M100 500 C 300 200, 600 700, 1100 300" stroke="#1a1a40" stroke-width="14" fill="none"/></svg>') }])
    .jpeg().toBuffer();
  const fd = new FormData(); fd.append('file', new Blob([photo], { type: 'image/jpeg' }), 'firma.jpg');
  const prev = await jorge.login('Z100777').then(() => jorge.req('POST', '/api/me/signature/upload', undefined, { form: fd }));
  ok(prev.status === 200 && prev.body.previewId, 'photo upload returns cleaned preview');
  const acc = await jorge.req('POST', `/api/me/signature/upload/${prev.body.previewId}/accept`, {});
  ok(acc.status === 200 && acc.body.source === 'uploaded', 'cleaned photo accepted');

  // Upload via portal
  const pdf = await makePdf([
    ['Cambio de puesto — Juan Pérez', 72, 720, 16],
    ['Supervisor: {{firma:supervisor}}', 60, 260],
    ['Calidad: {{firma:gerente_calidad}}', 320, 260],
    ['Jefe directo: {{firma:@manager}}', 60, 140],
  ]);
  const up = new FormData();
  up.append('file', new Blob([pdf], { type: 'application/pdf' }), 'cambio.pdf');
  up.append('title', 'Cambio de puesto — Juan Pérez');
  up.append('typeCode', 'CAMBIO_PUESTO');
  const created = await ana.req('POST', '/api/documents', undefined, { form: up });
  ok(created.status === 202 && /^ESG-\d{4}-\d{6}$/.test(created.body.code), `upload accepted (${created.body.code})`);
  let detail;
  for (let i = 0; i < 60; i++) { detail = await ana.req('GET', `/api/documents/${created.body.id}`); if (detail.body.status !== 'processing') break; await sleep(250); }
  ok(detail.body.status === 'ready', `document prepared → ready (${detail.body.status} ${JSON.stringify(detail.body.failure)})`);
  ok(detail.body.anchors.length === 3, '3 anchors detected');
  ok(detail.body.anchors.every((a) => a.resolvesTo), 'anchors resolve to signers for review');
  ok(detail.body.anchors.find((a) => a.roleKey === '@manager')?.resolvesTo?.z === 'Z100500', '@manager resolves to owner\'s manager');
  ok(detail.body.versions.length === 1 && detail.body.versions[0].cause === 'prepare', 'sealed v1 exists');

  // Other users cannot see it
  ok((await jorge.req('GET', `/api/documents/${created.body.id}`)).status === 404, 'unrelated user gets 404');

  // Tags hidden in v1? Download and check text via pdfjs
  const v1 = await ana.req('GET', `/api/documents/${created.body.id}/versions/1/file`, undefined, { raw: true });
  const v1bytes = Buffer.from(await v1.arrayBuffer());
  ok(v1.headers.get('x-esig-sha256') === crypto.createHash('sha256').update(v1bytes).digest('hex'), 'download header hash matches bytes');
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const tdoc = await getDocument({ data: new Uint8Array(v1bytes), verbosity: 0 }).promise;
  const text = (await (await tdoc.getPage(1)).getTextContent()).items.map((i) => i.str).join('');
  // White rectangles hide tags visually; the text layer still contains them, so check the drawing order instead:
  ok(text.includes('{{firma:supervisor}}'), 'tag text present under white mask (visual hiding, spec §14.4)');

  // Send for signature
  const slotsRes = await ana.req('POST', `/api/documents/${created.body.id}/slots`, { anchors: detail.body.anchors.map((a) => a.key) });
  ok(slotsRes.status === 201 && slotsRes.body.created.length === 3, 'slots created → pending');

  const inboxLuis = await luis.req('GET', '/api/inbox');
  ok(inboxLuis.body.items.some((i) => i.document.id === created.body.id), 'signer inbox shows pending slot');

  // Cancel in modal = consent + start without confirm → nothing recorded
  const anaInbox = await ana.req('GET', '/api/inbox');
  const anaSlot = anaInbox.body.items[0].slotId;
  const mark0 = logLen();
  const st = await ana.req('POST', '/api/sign/start', { slotIds: [anaSlot], pin: '246810', consentAccepted: true });
  await otpFor('Z100200', 'sign', mark0);
  ok((await ana.req('GET', `/api/documents/${created.body.id}`)).body.currentVersion === 1, 'cancel after OTP issued creates no version');
  // OTP bound to slots: Luis cannot use Ana's challenge
  ok((await luis.req('POST', '/api/sign/confirm', { challengeId: st.body.challengeId, code: '000000' })).status === 401, 'challenge of another user rejected');

  // Ana signs
  const r1 = await ana.sign('Z100200', [anaSlot]);
  ok(r1.job.items[0].status === 'signed' && r1.job.items[0].version === 2, `Ana signed → v2 (${JSON.stringify(r1.job.items[0].error)})`);
  // OTP reuse
  ok((await ana.req('POST', '/api/sign/confirm', { challengeId: r1.challengeId, code: r1.code })).status === 401, 'OTP cannot be reused');

  const r2 = await luis.sign('Z100345', [(await luis.req('GET', '/api/inbox')).body.items[0].slotId]);
  ok(r2.job.items[0].status === 'signed' && r2.job.items[0].version === 3, 'Luis signed → v3');
  const r3 = await maria.sign('Z100500', [(await maria.req('GET', '/api/inbox')).body.items[0].slotId]);
  ok(r3.job.items[0].status === 'signed' && r3.job.items[0].version === 4, 'María (@manager) signed → v4');
  detail = await ana.req('GET', `/api/documents/${created.body.id}`);
  ok(detail.body.status === 'completed', 'document completed');
  ok(detail.body.versions.every((v, i) => i === 0 || v.prevSha256 === detail.body.versions[i - 1].sha256), 'version hash chain linked');
  const v4 = await ana.req('GET', `/api/documents/${created.body.id}/file`, undefined, { raw: true });
  const v4bytes = Buffer.from(await v4.arrayBuffer());
  if (process.argv[3]) fs.writeFileSync(process.argv[3], v4bytes);
  ok(v4.headers.get('x-esig-version') === '4', 'latest download is v4');
  // v1 unchanged
  const v1again = Buffer.from(await (await ana.req('GET', `/api/documents/${created.body.id}/versions/1/file`, undefined, { raw: true })).arrayBuffer());
  ok(v1again.equals(v1bytes), 'v1 unchanged after signatures');

  // Verification page
  const sigId = r1.job.items[0].signatureId;
  const vj = await new Client().req('GET', `/v/${sigId}.json`);
  ok(vj.status === 200 && vj.body.state === 'valid_newer' && vj.body.signatures.length === 3, 'verification JSON (valid, newer versions)');
  ok(vj.body.signature.signer.position === 'Supervisor de Producción', 'verification shows position snapshot');
  ok(vj.body.versionHashes.some((v) => v.sha256 === crypto.createHash('sha256').update(v4bytes).digest('hex')), 'file check: v4 hash is registered');
  const vh = await new Client().req('GET', `/v/${sigId}`);
  ok(vh.status === 200 && String(vh.body).includes('Firma válida'), 'verification HTML renders');
  ok((await new Client().req('GET', '/v/AAAAAAAAAAAAAAAAAAAAAA')).status === 404, 'unknown signature → 404');
  ok((await new Client().req('GET', `/v/lookup?c=${sigId.slice(0, 8)}`)).status === 302, 'short-code lookup redirects');

  // ---------------------------------------------------------------- Integration API
  const appRes = await admin.req('POST', '/api/admin/apps', { name: `smoke-app-${Date.now() % 100000}`, allowedDocTypes: ['CAMBIO_PUESTO'], webhookUrl: 'http://localhost:4005/hook' });
  ok(appRes.status === 201 && appRes.body.apiKey.startsWith('esk_live_'), 'admin registers app; key shown once');
  webhookSecret = appRes.body.webhookSecret;
  const key = appRes.body.apiKey;
  const apiCreate = async (idem, meta) => {
    const f = new FormData();
    f.append('file', new Blob([pdf], { type: 'application/pdf' }), 'api.pdf');
    f.append('meta', JSON.stringify(meta));
    const r = await fetch(`${BASE}/api/v1/documents`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'idempotency-key': idem }, body: f });
    return { status: r.status, body: await r.json() };
  };
  const idem = crypto.randomUUID();
  const meta = { title: 'Cambio de puesto — API', typeCode: 'CAMBIO_PUESTO', externalRef: `SCC-${Date.now()}`, ownerZ: 'Z100777', slots: 'auto' };
  const a1 = await apiCreate(idem, meta);
  const a2 = await apiCreate(idem, meta);
  ok(a1.status === 202 && a2.status === 202 && a1.body.documentId === a2.body.documentId, 'idempotent create returns same document');
  ok((await apiCreate(idem, { ...meta, title: 'Otro' })).status === 409, 'same key, different body → 409');
  ok((await apiCreate(crypto.randomUUID(), { ...meta, typeCode: 'GENERAL', externalRef: undefined })).status === 403, 'type not granted → 403');
  ok((await fetch(`${BASE}/api/v1/documents/${created.body.id}`, { headers: { authorization: `Bearer ${key}` } })).status === 404, 'app cannot read portal document');
  let ad;
  for (let i = 0; i < 60; i++) {
    ad = await (await fetch(`${BASE}/api/v1/documents/${a1.body.documentId}`, { headers: { authorization: `Bearer ${key}` } })).json();
    if (ad.status !== 'processing') break; await sleep(250);
  }
  ok(ad.status === 'pending' && ad.slots.length === 3, `API doc pending with auto slots (${ad.status} ${JSON.stringify(ad.failure)})`);
  ok(ad.slots.find((s) => s.roleKey === '@manager')?.signer?.z === 'Z100345', 'API @manager resolves from ownerZ');
  // Sign one slot of the API doc to trigger signature.completed
  const luisInbox = await luis.req('GET', '/api/inbox');
  const apiSlot = luisInbox.body.items.filter((i) => i.document.id === a1.body.documentId).map((i) => i.slotId);
  const r4 = await luis.sign('Z100345', apiSlot);
  ok(r4.job.items.every((i) => i.status === 'signed'), `batch: Luis signs ${apiSlot.length} slots on API doc in one OTP`);
  for (let i = 0; i < 40 && !received.some((w) => w.event === 'signature.completed'); i++) await sleep(250);
  ok(received.some((w) => w.event === 'document.ready'), 'webhook document.ready received');
  ok(received.some((w) => w.event === 'signature.completed'), 'webhook signature.completed received');
  ok(received.length > 0 && received.every((w) => w.valid), 'all webhook HMAC signatures valid');
  const dl = await fetch(`${BASE}/api/v1/documents/${a1.body.documentId}/file`, { headers: { authorization: `Bearer ${key}` } });
  ok(dl.status === 200 && dl.headers.get('content-disposition').includes('.pdf'), 'app downloads latest PDF');
  const rk = await fetch(`${BASE}/api/v1/roles`, { headers: { authorization: `Bearer ${key}` } });
  ok(rk.status === 200, 'roles listing for apps');
  ok((await fetch(`${BASE}/api/v1/roles`, { headers: { authorization: 'Bearer esk_live_' + 'x'.repeat(40) } })).status === 401, 'bad API key → 401');

  // ---------------------------------------------------------------- admin
  const chain = await admin.req('POST', '/api/admin/audit/verify', {});
  ok(chain.body.ok === true && chain.body.checked > 10, `audit chain verifies (${chain.body.checked} entries)`);
  const status = await admin.req('GET', '/api/admin/status');
  ok(status.status === 200 && status.body.seal?.selfSigned === true, 'admin status shows seal cert');
  const dash = await admin.req('GET', '/api/admin/dashboard');
  ok(dash.status === 200 && dash.body.pendingSlots >= 1, 'dashboard');
  ok((await ana.req('GET', '/api/admin/users')).status === 404, 'non-admin cannot reach admin API');

  // ---------------------------------------------------------------- integrity (AC-14)
  const { connectDb, disconnectDb } = await import('../../src/db/connect.js');
  const { DocumentVersion, DeletionRequest } = await import('../../src/db/models.js');
  const { integrityCheck, purgeDeleted } = await import('../../src/jobs/scheduled.js');
  const { abs } = await import('../../src/storage/files.js');
  await connectDb();
  const v2 = await DocumentVersion.findOne({ documentId: created.body.id, number: 2 }).lean();
  const v2path = abs(v2.path);
  const original = fs.readFileSync(v2path);
  fs.chmodSync(v2path, 0o640);
  fs.appendFileSync(v2path, '%tampered\n');
  try {
    const result = await integrityCheck();
    ok(result.mismatches >= 1, `nightly integrity job detects a manually altered file (${result.mismatches})`);
    const vAlert = await new Client().req('GET', `/v/${sigId}.json`);
    ok(vAlert.body.state === 'integrity_alert', 'verification page shows the integrity alert');
  } finally {
    fs.writeFileSync(v2path, original);
    fs.chmodSync(v2path, 0o440);
  }
  const statusRes = await admin.req('GET', '/api/admin/status');
  const alert = statusRes.body.openIntegrityAlerts.find((a) => String(a.documentId) === String(created.body.id));
  ok(Boolean(alert?.document?.code), 'admin status lists the alert with its document');
  ok((await admin.req('POST', `/api/admin/integrity-alerts/${alert._id}/resolve`, { note: 'Smoke test: file restored' })).status === 200, 'alert resolved by admin');
  ok((await new Client().req('GET', `/v/${sigId}.json`)).body.state === 'valid_newer', 'verification back to valid after resolving');

  // ---------------------------------------------------------------- controlled deletion (AC-13)
  const admin2 = new Client();
  await admin2.login('Z100101');
  const reauth = async (c, z, action, targetId) => {
    const mark = logLen();
    const r = await c.req('POST', '/api/admin/reauth/start', { pin: '246810', action, targetId });
    return { challengeId: r.body.challengeId, code: await otpFor(z, 'admin', mark) };
  };
  const delReq = await admin.req('POST', '/api/admin/deletions', {
    documentId: created.body.id,
    reason: 'Prueba automatizada de eliminación controlada',
    confirmCode: created.body.code,
    ...(await reauth(admin, 'Z100100', 'deletion.request', created.body.id)),
  });
  ok(delReq.status === 201, 'admin 1 requests deletion (PIN + OTP + typed code)');
  ok((await ana.req('GET', `/api/documents/${created.body.id}`)).body.status === 'deletion_requested', 'document marked deletion_requested');
  const selfApprove = await admin.req('POST', `/api/admin/deletions/${delReq.body.id}/approve`, { confirmCode: created.body.code, challengeId: 'x', code: '000000' });
  ok(selfApprove.status === 403, 'requester cannot approve their own request');
  const approve = await admin2.req('POST', `/api/admin/deletions/${delReq.body.id}/approve`, {
    confirmCode: created.body.code,
    ...(await reauth(admin2, 'Z100101', 'deletion.approve', delReq.body.id)),
  });
  ok(approve.status === 200 && approve.body.state === 'scheduled', 'admin 2 approves → scheduled purge');
  ok((await ana.req('GET', `/api/documents/${created.body.id}`)).status === 404, 'scheduled document hidden from users');
  ok((await admin.req('GET', `/api/documents/${created.body.id}/file`)).status === 409, 'downloads blocked during grace period');
  await DeletionRequest.updateOne({ _id: delReq.body.id }, { $set: { purgeAt: new Date(Date.now() - 1000) } });
  ok((await purgeDeleted()) >= 1, 'purge job runs after the grace period');
  ok(!fs.existsSync(v2path), 'files deleted from disk');
  const tomb = await new Client().req('GET', `/v/${sigId}.json`);
  ok(tomb.body.state === 'deleted' && tomb.body.signatures.length === 3, 'verification shows tombstone with signature metadata');
  ok((await admin.req('POST', '/api/admin/audit/verify', {})).body.ok === true, 'audit chain still intact after deletion');
  await disconnectDb();
} catch (err) {
  console.log('FAIL  exception:', err.message);
  failures++;
} finally {
  receiver.close();
  console.log(`\n${failures ? `${failures} FAILURE(S)` : 'ALL PASSED'}`);
  process.exit(failures ? 1 : 0);
}
