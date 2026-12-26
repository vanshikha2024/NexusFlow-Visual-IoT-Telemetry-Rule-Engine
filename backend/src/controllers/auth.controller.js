import {
  registerUser,
  loginUser,
  listUsers,
  updateUserStatus,
  verifyToken,
  revokeSession,
} from '../services/auth.service.js';

import { ApiResponse } from '../utils/apiResponse.js';
import { asyncHandler } from '../utils/asyncHandler.js';

const COOKIE_NAME = 'nexusflow_token';

function cookieOptions() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: '/',
  };
}

export const register = asyncHandler(
  async (req, res) => {
    const user = await registerUser(req.body);

    return ApiResponse.created(
      res,
      user,
      'Registration successful. Awaiting administrator approval.'
    );
  }
);

export const login = asyncHandler(
  async (req, res) => {
    const { user, token } = await loginUser(req.body);

    res.cookie(COOKIE_NAME, token, {
      ...cookieOptions(),
      maxAge: 8 * 60 * 60 * 1000,
    });

    return ApiResponse.success(
      res,
      user,
      'Login successful'
    );
  }
);

export const logout = asyncHandler(
  async (req, res) => {
    const token = req.cookies?.[COOKIE_NAME];

    if (token) {
      let decoded = null;

      try {
        decoded = verifyToken(token);
      } catch (error) {
        if (error.statusCode !== 401) {
          throw error;
        }
      }

      if (decoded?.jti) {
        await revokeSession(decoded.jti);
      }
    }

    res.clearCookie(
      COOKIE_NAME,
      cookieOptions()
    );

    return ApiResponse.success(
      res,
      null,
      'Logout successful'
    );
  }
);

export const getProfile = asyncHandler(
  async (req, res) => {
    return ApiResponse.success(
      res,
      req.user,
      'User profile retrieved successfully'
    );
  }
);
export const getUsers = asyncHandler(
  async (req, res) => {
    const users = await listUsers();

    return ApiResponse.success(
      res,
      users,
      'Users retrieved successfully'
    );
  }
);

export const changeUserStatus = asyncHandler(
  async (req, res) => {
    const user = await updateUserStatus(
      req.params.id,
      req.body?.isActive
    );

    return ApiResponse.success(
      res,
      user,
      user.isActive
        ? 'User account activated successfully'
        : 'User account disabled successfully'
    );
  }
);