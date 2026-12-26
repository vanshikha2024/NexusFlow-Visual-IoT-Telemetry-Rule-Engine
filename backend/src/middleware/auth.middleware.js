import {
  verifyToken,
  getAuthenticatedUser,
  validateSession,
} from '../services/auth.service.js';

import { ApiError } from '../utils/apiError.js';
import { asyncHandler } from '../utils/asyncHandler.js';

export const requireAuth = asyncHandler(
  async (req, res, next) => {
    const token = req.cookies?.nexusflow_token;

    if (!token) {
      throw ApiError.unauthorized(
        'Authentication required'
      );
    }

    const decoded = verifyToken(token);

    if (!decoded.jti) {
      throw ApiError.unauthorized(
        'Invalid session. Please sign in again.'
      );
    }

    await validateSession(
      decoded.jti,
      decoded.sub
    );

    req.user = await getAuthenticatedUser(
      decoded.sub
    );

    req.sessionId = decoded.jti;

    next();
  }
);

export function requireAdmin(req, res, next) {
  if (!req.user) {
    return next(
      ApiError.unauthorized(
        'Authentication required'
      )
    );
  }

  if (req.user.role !== 'admin') {
    return next(
      ApiError.forbidden(
        'Administrator access required'
      )
    );
  }

  next();
}