// Teams delivery through Power Automate / Teams Workflows flows (spec §22), with SMTP fallback (§11.4).
import nodemailer from 'nodemailer';
import { config } from '../config/index.js';
import { logger } from '../lib/logger.js';
import { formatDate, formatTime } from '../lib/time.js';

let mailer = null;
function getMailer() {
  if (!config.smtp.url) return null;
  mailer ||= nodemailer.createTransport(config.smtp.url);
  return mailer;
}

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
 * Send an OTP. Tries the Teams flow twice, then e-mail, then (development only) the console.
 * @returns {Promise<{channel: 'teams'|'email'|'console'}>}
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
    for (let i = 0; i < 2; i++) {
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
  const m = getMailer();
  if (m) {
    try {
      await m.sendMail({ from: config.smtp.from, to: user.email, subject: 'Código del Portal de Firmas', text: text.replace(/\*\*/g, '') });
      return { channel: 'email' };
    } catch (err) {
      logger.warn({ err: err.message }, 'OTP e-mail fallback failed');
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

/**
 * Teams notification (fire-and-forget semantics for callers: errors are logged, never thrown).
 * @param {{user: {teamsUpn, z}, kind: keyof texts, params: object, link?: string}} n
 */
export async function notify({ user, kind, params, link }) {
  if (!user?.teamsUpn) return false;
  const text = texts[kind](params);
  if (config.powerAutomate.notifyFlowUrl) {
    try {
      await postFlow(config.powerAutomate.notifyFlowUrl, { upn: user.teamsUpn, kind, text, link: link || null, ...params });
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
