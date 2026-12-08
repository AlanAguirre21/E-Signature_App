// Application errors map to the error format of spec §19.2.
export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  validation: (details, message = 'Los datos enviados no son válidos.') => new AppError(400, 'VALIDATION_ERROR', message, details),
  unauthorized: (message = 'No autorizado.') => new AppError(401, 'UNAUTHORIZED', message),
  invalidCredentials: () => new AppError(401, 'INVALID_CREDENTIALS', 'Z o PIN incorrectos.'),
  forbidden: (message = 'No tienes permiso para esta acción.') => new AppError(403, 'FORBIDDEN', message),
  notFound: (message = 'No encontrado.') => new AppError(404, 'NOT_FOUND', message),
  invalidState: (message, details) => new AppError(409, 'INVALID_STATE', message, details),
  conflict: (code, message, details) => new AppError(409, code, message, details),
  tooLarge: (message = 'El archivo es demasiado grande.') => new AppError(413, 'FILE_TOO_LARGE', message),
  unsupported: (message, details) => new AppError(415, 'UNSUPPORTED_FILE', message, details),
  semantic: (code, message, details) => new AppError(422, code, message, details),
  rateLimited: (message = 'Demasiadas solicitudes. Intenta más tarde.') => new AppError(429, 'RATE_LIMITED', message),
};

/** Express 5 forwards rejected promises to the error handler; this keeps zod parsing terse. */
export function parse(schema, data) {
  const r = schema.safeParse(data);
  if (!r.success) {
    throw errors.validation(r.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  }
  return r.data;
}
