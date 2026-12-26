import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';

import {
  register,
  login,
  logout,
  getProfile,
  getUsers,
  changeUserStatus,
} from '../controllers/auth.controller.js';

import {
  requireAuth,
  requireAdmin,
} from '../middleware/auth.middleware.js';

import {
  requireTrustedOrigin,
} from '../middleware/origin.middleware.js';

import { ApiError } from '../utils/apiError.js';

const router = Router();

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: process.env.NODE_ENV === 'development' ? 100 : 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  handler: (req, res, next) => {
    next(
      new ApiError(
        429,
        'Too many authentication attempts. Try again later.'
      )
    );
  },
});

router.post(
  '/register',
  requireTrustedOrigin,
  authLimiter,
  register
);

router.post(
  '/login',
  requireTrustedOrigin,
  authLimiter,
  login
);

router.post(
  '/logout',
  requireTrustedOrigin,
  logout
);

router.get('/me', requireAuth, getProfile);

router.get(
  '/users',
  requireAuth,
  requireAdmin,
  getUsers
);

router.patch(
  '/users/:id/status',
  requireTrustedOrigin,
  requireAuth,
  requireAdmin,
  changeUserStatus
);

export default router;