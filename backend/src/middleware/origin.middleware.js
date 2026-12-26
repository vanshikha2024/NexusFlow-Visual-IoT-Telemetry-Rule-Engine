import { ApiError } from '../utils/apiError.js';

export function getAllowedOrigins() {
  const origins = [
    process.env.FRONTEND_URL,
  ].filter(Boolean);

  if (process.env.NODE_ENV !== 'production') {
    origins.push(
      'http://localhost:5173',
      'http://127.0.0.1:5173'
    );
  }

  return [...new Set(origins)];
}

export function requireTrustedOrigin(req, res, next) {
  const origin = req.get('Origin');

  if (!origin || !getAllowedOrigins().includes(origin)) {
    return next(
      ApiError.forbidden('Untrusted request origin')
    );
  }

  next();
}

export function protectMutationOrigin(req, res, next) {
  const safeMethods = ['GET', 'HEAD', 'OPTIONS'];

  if (safeMethods.includes(req.method)) {
    return next();
  }

  return requireTrustedOrigin(req, res, next);
}