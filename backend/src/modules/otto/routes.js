// OTTO question log: questions the help robot could not answer, so admins can add the missing FAQs.
import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { z } from 'zod';
import { OttoQuestion, OTTO_RESULTS } from '../../db/models.js';
import { parse, errors } from '../../lib/errors.js';
import { requireUser, requireCsrf } from '../auth/session.js';

/** Masks e-mails and digit runs of 4+ (a PIN typed by mistake must never be stored). */
export function maskPersonalData(text) {
  return String(text)
    .replace(/[^\s@]+@[^\s@]+/g, '[correo]')
    .replace(/\d[\d\s.-]{2,}\d/g, (m) => (m.replace(/\D/g, '').length >= 4 ? '[número]' : m));
}

const questionBody = z.object({
  text: z.string().trim().min(1).max(200),
  result: z.enum(OTTO_RESULTS),
  route: z.string().max(120).regex(/^\/[\w\-/]*$/, 'Ruta inválida').optional().default(''),
  suggestions: z.array(z.string().trim().min(1).max(200)).max(3).optional().default([]),
  lang: z.enum(['es', 'en']).optional().default('es'),
});

export const ottoRouter = Router();
ottoRouter.use(requireUser, requireCsrf);

// Per session: enough for a curious user, not enough to flood the admin list.
const perSession = rateLimit({
  windowMs: 10 * 60_000,
  limit: 20,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  keyGenerator: (req) => `otto:${req.session?._id || req.user?._id}`,
  handler: () => {
    throw errors.rateLimited();
  },
});

ottoRouter.post('/questions', perSession, async (req, res) => {
  const body = parse(questionBody, req.body);
  await OttoQuestion.create({ ...body, text: maskPersonalData(body.text) });
  res.status(204).end();
});

// ---------------------------------------------------------------- admin (mounted under /api/admin)
const listQuery = z.object({
  state: z.enum(['pending', 'reviewed', 'all']).default('pending'),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export const ottoAdminRouter = Router();

ottoAdminRouter.get('/otto-questions', async (req, res) => {
  const q = parse(listQuery, req.query);
  const f = q.state === 'all' ? {} : { reviewed: q.state === 'reviewed' };
  const [total, pending, items] = await Promise.all([
    OttoQuestion.countDocuments(f),
    OttoQuestion.countDocuments({ reviewed: false }),
    OttoQuestion.find(f).sort({ createdAt: -1 }).skip((q.page - 1) * q.pageSize).limit(q.pageSize).populate('reviewedBy', 'fullName').lean(),
  ]);
  res.json({
    total,
    pending,
    items: items.map((x) => ({
      id: x._id,
      text: x.text,
      result: x.result,
      route: x.route,
      suggestions: x.suggestions,
      lang: x.lang,
      reviewed: x.reviewed,
      reviewedAt: x.reviewedAt,
      reviewedBy: x.reviewedBy?.fullName || null,
      createdAt: x.createdAt,
    })),
  });
});

ottoAdminRouter.post('/otto-questions/:id/review', async (req, res) => {
  const { reviewed } = parse(z.object({ reviewed: z.boolean() }), req.body);
  const x = await OttoQuestion.findById(req.params.id);
  if (!x) throw errors.notFound();
  x.reviewed = reviewed;
  x.reviewedAt = reviewed ? new Date() : null;
  x.reviewedBy = reviewed ? req.user._id : null;
  await x.save();
  res.json({ id: x._id, reviewed: x.reviewed });
});
