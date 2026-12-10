import { Router } from 'express';
import { requireAdmin, requireCsrf } from '../auth/session.js';
import { referenceRouter } from './reference.js';
import { operationsRouter } from './operations.js';
import { systemRouter } from './system.js';
import { ottoAdminRouter } from '../otto/routes.js';

export const adminRouter = Router();
adminRouter.use(requireAdmin, requireCsrf);
adminRouter.use(referenceRouter);
adminRouter.use(operationsRouter);
adminRouter.use(systemRouter);
adminRouter.use(ottoAdminRouter);
