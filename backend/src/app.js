// Express application: portal API, integration API, verification page, static React build.
import express from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { pinoHttp } from 'pino-http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import multer from 'multer';
import mongoose from 'mongoose';
import { config } from './config/index.js';
import { logger } from './lib/logger.js';
import { AppError } from './lib/errors.js';
import { loadSession } from './modules/auth/session.js';
import { authRouter } from './modules/auth/routes.js';
import { meRouter } from './modules/me/routes.js';
import { adminRouter } from './modules/admin/routes.js';
import { documentsRouter } from './modules/documents/routes.js';
import { signingRouter } from './modules/signing/routes.js';
import { verifyRouter } from './modules/verify/routes.js';
import { integrationRouter } from './modules/integration/routes.js';
import { ottoRouter } from './modules/otto/routes.js';

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  if (config.trustProxy) app.set('trust proxy', config.trustProxy);

  app.use(
    pinoHttp({
      logger,
      genReqId: (req, res) => {
        const id = `req_${crypto.randomBytes(9).toString('base64url')}`;
        res.setHeader('X-Request-Id', id);
        return id;
      },
      autoLogging: { ignore: (req) => req.url === '/api/v1/health' },
      serializers: { req: (req) => ({ id: req.id, method: req.method, url: req.url.split('?')[0] }) },
    }),
  );

  app.use((req, res, next) => {
    res.locals.cspNonce = crypto.randomBytes(16).toString('base64');
    next();
  });
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          // 'wasm-unsafe-eval': pdf.js decodes JPEG 2000 / JBIG2 images with WebAssembly (no JS eval).
          scriptSrc: ["'self'", "'wasm-unsafe-eval'", (_req, res) => `'nonce-${res.locals.cspNonce}'`],
          styleSrc: ["'self'", "'unsafe-inline'"],
          imgSrc: ["'self'", 'data:', 'blob:'],
          workerSrc: ["'self'", 'blob:'],
          connectSrc: ["'self'"],
          objectSrc: ["'none'"],
          frameAncestors: ["'none'"],
          upgradeInsecureRequests: config.cookieSecure ? [] : null,
        },
      },
      strictTransportSecurity: config.cookieSecure ? undefined : false,
      crossOriginEmbedderPolicy: false,
    }),
  );

  app.use(cookieParser());

  // Integration API (API key auth, own body parsing).
  app.use('/api/v1', integrationRouter);

  // Portal API (cookie session + CSRF).
  app.use('/api', express.json({ limit: '6mb' }), loadSession);
  app.use('/api/auth', authRouter);
  app.use('/api/me', meRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api/otto', ottoRouter);
  app.use('/api', documentsRouter);
  app.use('/api', signingRouter);
  app.use('/api', (_req, _res, next) => next(new AppError(404, 'NOT_FOUND', 'Ruta no encontrada.')));

  // Public verification page (spec §17).
  app.use('/v', verifyRouter);

  // Static React build with SPA fallback.
  if (fs.existsSync(config.frontendDist)) {
    app.use(express.static(config.frontendDist, { index: false, maxAge: '1h' }));
    app.get(/^(?!\/api\/|\/v\/).*/, (_req, res) => res.sendFile(path.join(config.frontendDist, 'index.html')));
  }

  app.use(errorHandler);
  return app;
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, _next) {
  let e = err;
  if (err instanceof multer.MulterError) {
    e = err.code === 'LIMIT_FILE_SIZE' ? new AppError(413, 'FILE_TOO_LARGE', 'El archivo es demasiado grande.') : new AppError(400, 'VALIDATION_ERROR', err.message);
  } else if (err instanceof mongoose.Error.ValidationError) {
    e = new AppError(400, 'VALIDATION_ERROR', 'Los datos enviados no son válidos.', Object.values(err.errors).map((x) => ({ path: x.path, message: x.message })));
  } else if (err instanceof mongoose.Error.CastError) {
    e = new AppError(404, 'NOT_FOUND', 'No encontrado.');
  } else if (err?.code === 11000) {
    e = new AppError(409, 'DUPLICATE', 'Ya existe un registro con ese valor.', { keys: Object.keys(err.keyValue || {}) });
  } else if (err?.type === 'entity.parse.failed') {
    e = new AppError(400, 'VALIDATION_ERROR', 'JSON inválido.');
  } else if (err?.type === 'entity.too.large') {
    e = new AppError(413, 'FILE_TOO_LARGE', 'La solicitud es demasiado grande.');
  }
  if (!(e instanceof AppError)) {
    req.log?.error({ err }, 'Unhandled error');
    e = new AppError(500, 'INTERNAL', 'Error interno del servidor.');
  }
  if (e.status === 429 && !res.get('Retry-After')) res.set('Retry-After', '60');
  res.status(e.status).json({ error: { code: e.code, message: e.message, details: e.details, requestId: req.id } });
}
