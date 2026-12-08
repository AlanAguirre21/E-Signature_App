import pino from 'pino';
import { config } from '../config/index.js';

// Never log PINs, OTPs, API keys, webhook secrets, session ids or file contents (spec §24.5).
export const logger = pino({
  level: config.logLevel,
  redact: {
    paths: [
      'req.headers.authorization',
      'req.headers.cookie',
      'req.headers["x-csrf-token"]',
      'res.headers["set-cookie"]',
      '*.pin',
      '*.newPin',
      '*.currentPin',
      '*.code',
      '*.apiKey',
      '*.secret',
    ],
    censor: '[redacted]',
  },
});
