// Teams delivery through Power Automate / Teams Workflows flows (spec §22). Power Automate is the only channel: no e-mail.
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { formatDate, formatTime } from '../lib/time.js';

const OTP_ATTEMPTS = 3;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function postFlow(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ secret: config.powerAutomate.flowSecret, ...body }),
    signal: AbortSignal.timeout(config.powerAutomate.timeoutMs),
  });
  if (!res.ok) throw new Error(`Flow returned HTTP ${res.status}`);
}

// ---------------------------------------------------------------- message texts (§22.2)
export const texts = {
  otp_login: (p) => `Tu código para entrar al Portal de Firmas es **${p.code}**. Vence a las ${p.time}. Si no fuiste tú, avisa a Smart Factory.`,
  otp_sign: (p) => `Tu código para firmar ${p.n} documento(s) es **${p.code}**. Vence a las ${p.time}. No lo compartas.`,
  otp_other: (p) => `Tu código de verificación del Portal de Firmas es **${p.code}**. Vence a las ${p.time}. No lo compartas.`,
  slot_assigned: (p) => `Tienes un documento por firmar: **${p.code} — ${p.title}** (solicita ${p.owner}). Vence el ${p.date}.`,
  reminder: (p) => `Recordatorio: **${p.code} — ${p.title}** sigue pendiente de tu firma. Vence el ${p.date}.`,
  completed: (p) => `Tu documento **${p.code} — ${p.title}** ya tiene todas las firmas.`,
  expired: (p) => `La firma de ${p.signer} en **${p.code}** venció sin firmarse.`,
  deletion_approval: (p) => `Se solicitó eliminar el documento **${p.code} — ${p.title}**. Se requiere tu aprobación.`,
  admin_alert: (p) => `Alerta del Portal de Firmas: ${p.message}`,
};

/**
 * Send an OTP through the Teams flow (up to 3 attempts, 1 s and 2 s apart), then (development only) the console.
 * @returns {Promise<{channel: 'teams'|'console'}>}
 * @throws Error with code OTP_DELIVERY_FAILED when no channel works.
 */
export async function sendOtp({ user, code, purpose, expiresAt, documentCount = 0 }) {
  const time = formatTime(expiresAt);
  const text =
    purpose === 'login'
      ? texts.otp_login({ code, time })
      : purpose === 'sign'
        ? texts.otp_sign({ code, time, n: documentCount })
        : texts.otp_other({ code, time });

  if (config.powerAutomate.otpFlowUrl) {
    for (let i = 0; i < OTP_ATTEMPTS; i++) {
      if (i > 0) await sleep(i * 1000);
      try {
        await postFlow(config.powerAutomate.otpFlowUrl, {
          upn: user.teamsUpn,
          kind: 'otp',
          code,
          purpose,
          expiresAtLocal: time,
          documentCount,
          text,
        });
        return { channel: 'teams' };
      } catch (err) {
        logger.warn({ err: err.message, attempt: i + 1 }, 'OTP flow delivery failed');
      }
    }
  }
  if (config.otpDevEcho) {
    // Development only (never enabled when NODE_ENV=production).
    console.log(`\n[DEV OTP] ${user.z} (${purpose}): ${code}  — vence ${time}\n`);
    return { channel: 'console' };
  }
  const e = new Error('Code could not be delivered');
  e.code = 'OTP_DELIVERY_FAILED';
  throw e;
}

// ---------------------------------------------------------------- notification cards
const APP_NAME = 'Portal de Firmas Electrónicas';
const ZF_LOGO_URL = 'https://upload.wikimedia.org/wikipedia/commons/thumb/9/94/ZF_logo_STD_Blue_3CC.svg/250px-ZF_logo_STD_Blue_3CC.svg.png';

// level: 1 = informative, 2 = action required, 3 = alert.
const notifyMeta = {
  slot_assigned: { title: 'Documento por firmar', color: 'Accent', level: 2 },
  reminder: { title: 'Recordatorio de firma', color: 'Warning', level: 2 },
  completed: { title: 'Documento completado', color: 'Good', level: 1 },
  expired: { title: 'Firma vencida', color: 'Attention', level: 3 },
  deletion_approval: { title: 'Aprobación de eliminación', color: 'Accent', level: 2 },
  admin_alert: { title: 'Alerta del sistema', color: 'Attention', level: 3 },
};

function buildNotifyCard({ meta, text, link }) {
  const card = {
    type: 'AdaptiveCard',
    $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
    version: '1.4',
    body: [
      { type: 'Image', url: ZF_LOGO_URL, height: '40px', altText: 'ZF Group', horizontalAlignment: 'Left' },
      { type: 'TextBlock', text: `ZF Group · ${APP_NAME}`, size: 'Small', isSubtle: true, wrap: true },
      { type: 'TextBlock', text: meta.title, size: 'Large', weight: 'Bolder', color: meta.color, spacing: 'Small', wrap: true },
      { type: 'TextBlock', text, wrap: true, spacing: 'Medium' },
      { type: 'TextBlock', text: 'Mensaje automático · Por favor, no respondas.', size: 'Small', isSubtle: true, spacing: 'Large' },
    ],
  };
  if (link) card.actions = [{ type: 'Action.OpenUrl', title: 'Abrir en el Portal de Firmas', url: link }];
  return card;
}

/**
 * Teams notification (fire-and-forget semantics for callers: errors are logged, never thrown).
 * @param {{user: {teamsUpn, z, fullName}, kind: keyof texts, params: object, link?: string}} n
 */
export async function notify({ user, kind, params, link }) {
  if (!user?.teamsUpn) return false;
  const text = texts[kind](params);
  if (config.powerAutomate.notifyFlowUrl) {
    const meta = notifyMeta[kind] || { title: 'Aviso del Portal de Firmas', color: 'Accent', level: 1 };
    try {
      await postFlow(config.powerAutomate.notifyFlowUrl, {
        type: kind,
        level: meta.level,
        occurrenceId: null,
        recipient: { email: user.teamsUpn, name: user.fullName || '' },
        postToChat: true,
        postToChannel: false,
        sendEmail: false,
        subject: params?.code ? `${meta.title} · ${params.code}` : meta.title,
        summary: text.replace(/\*\*/g, ''),
        link: link || null,
        card: buildNotifyCard({ meta, text, link }),
        email: null,
        appName: APP_NAME,
      });
      return true;
    } catch (err) {
      logger.warn({ err: err.message, kind }, 'Notify flow delivery failed');
      return false;
    }
  }
  if (config.otpDevEcho) console.log(`[DEV TEAMS → ${user.z}] ${text}${link ? `  ${link}` : ''}`);
  return false;
}

export const fmtDate = formatDate;
