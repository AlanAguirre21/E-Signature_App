// Portal authentication endpoints (spec §11, §21).
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { User, OtpChallenge } from '../../db/models.js';
import { parse, errors, AppError } from '../../lib/errors.js';
import { audit, actors } from '../../audit/audit.js';
import { verifyPinOrThrow, pinRuleViolation, hashPin } from './pin.js';
import { issueOtp, consumeOtp, resendOtp } from './otp.js';
import { createSession, destroySession, trustDevice, isTrustedDevice, requireUser, requireCsrf } from './session.js';
import { assertNotSystemAccount } from './systemAdmin.js';

export const authRouter = Router();

const limitJson = (max, windowMs, keyGenerator) =>
  rateLimit({
    windowMs,
    limit: max,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    ...(keyGenerator ? { keyGenerator } : {}),
    handler: () => {
      throw errors.rateLimited();
    },
  });

const zField = z.string().trim().toUpperCase().regex(/^Z[0-9A-Z]{3,12}$/, 'Z inválida');
const pinField = z.string().regex(/^\d{6}$/, 'El PIN debe tener 6 dígitos');
const codeField = z.string().regex(/^\d{6}$/, 'El código debe tener 6 dígitos');

// Spec §11.3: 10 login *starts* per IP per minute and 20 per Z per hour. Code verification has its own,
// looser limiter (a shared counter would allow only 5 complete logins per IP per minute); OTP guessing
// is already capped at 5 attempts per challenge.
const startPerIp = limitJson(10, 60_000);
const perZ = limitJson(20, 3600_000, (req) => `z:${String(req.body?.z || '').toUpperCase()}`);
const verifyPerIp = limitJson(30, 60_000);

// ---------------------------------------------------------------- login
authRouter.post('/login/start', startPerIp, perZ, async (req, res) => {
  const body = parse(z.object({ z: zField, pin: pinField }), req.body);
  const user = await User.findOne({ z: body.z });
  await verifyPinOrThrow(user, body.pin, { ip: req.ip });

  if (await isTrustedDevice(req, user)) {
    await createSession(res, req, user, { sharedDevice: Boolean(req.body.sharedDevice) });
    await audit({ actor: actors.user(user), action: 'auth.login', target: { type: 'user', id: user._id }, details: { trustedDevice: true }, ip: req.ip });
    return res.json({ session: true });
  }
  const otp = await issueOtp(user, 'login', { ip: req.ip });
  res.json(otp);
});

authRouter.post('/login/verify', verifyPerIp, async (req, res) => {
  const body = parse(
    z.object({ challengeId: z.string(), code: codeField, trustDevice: z.boolean().optional(), sharedDevice: z.boolean().optional() }),
    req.body,
  );
  const ch = await consumeOtp(body.challengeId, body.code, { purpose: 'login' });
  const user = await User.findById(ch.userId);
  if (!user?.active) throw errors.invalidCredentials();
  await createSession(res, req, user, { sharedDevice: body.sharedDevice });
  if (body.trustDevice && !body.sharedDevice) await trustDevice(res, user);
  await audit({ actor: actors.user(user), action: 'auth.login', target: { type: 'user', id: user._id }, details: { trustDevice: Boolean(body.trustDevice) }, ip: req.ip });
  res.json({ session: true });
});

// ---------------------------------------------------------------- first-time PIN setup (FR-AUTH-02)
authRouter.post('/pin/setup/start', startPerIp, perZ, async (req, res) => {
  const body = parse(z.object({ z: zField }), req.body);
  const user = await User.findOne({ z: body.z, active: true });
  if (!user || !user.mustSetPin || user.pinAdminLocked) {
    throw new AppError(400, 'SETUP_NOT_AVAILABLE', 'No hay configuración de PIN pendiente para esta Z. Si olvidaste tu PIN, pide a un administrador que lo restablezca.');
  }
  res.json(await issueOtp(user, 'pin_setup', { ip: req.ip }));
});

authRouter.post('/pin/setup/finish', verifyPerIp, async (req, res) => {
  const body = parse(z.object({ challengeId: z.string(), code: codeField, newPin: pinField, sharedDevice: z.boolean().optional() }), req.body);
  // Check the PIN rules before consuming the code so a rule error does not burn the OTP.
  const pre = await OtpChallenge.findById(body.challengeId).catch(() => null);
  const preUser = pre ? await User.findById(pre.userId) : null;
  const violation = pinRuleViolation(body.newPin, preUser?.z);
  if (violation) throw errors.validation([{ path: 'newPin', message: violation }], violation);

  const ch = await consumeOtp(body.challengeId, body.code, { purpose: 'pin_setup' });
  const user = await User.findById(ch.userId);
  if (!user?.active || !user.mustSetPin) throw new AppError(400, 'SETUP_NOT_AVAILABLE', 'No hay configuración de PIN pendiente.');
  user.pinHash = await hashPin(body.newPin);
  user.mustSetPin = false;
  user.pinChangedAt = new Date();
  user.pinFailedCount = 0;
  user.pinLockedUntil = null;
  user.pinLockouts = [];
  await user.save();
  await audit({ actor: actors.user(user), action: 'pin.set', target: { type: 'user', id: user._id }, ip: req.ip });
  await createSession(res, req, user, { sharedDevice: body.sharedDevice });
  res.json({ session: true });
});

// ---------------------------------------------------------------- PIN change (FR-AUTH-06)
// The protected system account's PIN is managed only from .env (SYSTEM_ADMIN_PIN).
authRouter.post('/pin/change/start', requireUser, requireCsrf, async (req, res) => {
  assertNotSystemAccount(req.user);
  const body = parse(z.object({ currentPin: pinField }), req.body);
  await verifyPinOrThrow(req.user, body.currentPin, { ip: req.ip });
  res.json(await issueOtp(req.user, 'pin_change', { ip: req.ip }));
});

authRouter.post('/pin/change', requireUser, requireCsrf, async (req, res) => {
  assertNotSystemAccount(req.user);
  const body = parse(z.object({ challengeId: z.string(), code: codeField, newPin: pinField }), req.body);
  const violation = pinRuleViolation(body.newPin, req.user.z);
  if (violation) throw errors.validation([{ path: 'newPin', message: violation }], violation);
  await consumeOtp(body.challengeId, body.code, { purpose: 'pin_change', userId: req.user._id });
  await User.updateOne({ _id: req.user._id }, { $set: { pinHash: await hashPin(body.newPin), pinChangedAt: new Date(), pinFailedCount: 0 } });
  await audit({ actor: actors.user(req.user), action: 'pin.changed', target: { type: 'user', id: req.user._id }, ip: req.ip });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- misc
authRouter.post('/otp/resend', verifyPerIp, async (req, res) => {
  const body = parse(z.object({ challengeId: z.string() }), req.body);
  res.json(await resendOtp(body.challengeId, { ip: req.ip }));
});

authRouter.post('/logout', async (req, res) => {
  if (req.user) await audit({ actor: actors.user(req.user), action: 'auth.logout', target: { type: 'user', id: req.user._id }, ip: req.ip });
  await destroySession(req, res);
  res.json({ ok: true });
});
