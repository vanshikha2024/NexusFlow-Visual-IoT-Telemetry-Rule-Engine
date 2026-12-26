import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { Session } from '../models/session.model.js';
import { User } from '../models/user.model.js';
import { ApiError } from '../utils/apiError.js';

const SALT_ROUNDS = 12;
const TOKEN_EXPIRY = '8h';
const SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

export const authDatabase = {
  isConnected: () => mongoose.connection.readyState === 1,
};

function ensureDatabaseConnection() {
  if (!authDatabase.isConnected()) {
    throw new ApiError(
      503,
      'Authentication database unavailable'
    );
  }
}
function getJwtSecret() {
  const secret = process.env.JWT_SECRET;

  if (!secret || secret.length < 32) {
    throw ApiError.internal('Authentication is not configured');
  }

  return secret;
}

function normalizeEmail(email) {
  return typeof email === 'string'
    ? email.trim().toLowerCase()
    : '';
}

function isValidEmail(email) {
  return (
    email.length <= 254 &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
  );
}

function publicUser(user) {
  return {
    id: user._id.toString(),
    name: user.name,
    email: user.email,
    role: user.role,
    isActive: user.isActive,
    lastLogin: user.lastLogin,
    createdAt: user.createdAt,
  };
}

function generateToken(user, sessionId) {
  return jwt.sign(
    {},
    getJwtSecret(),
    {
      algorithm: 'HS256',
      subject: user._id.toString(),
      jwtid: sessionId,
      issuer: 'nexusflow',
      audience: 'nexusflow-client',
      expiresIn: TOKEN_EXPIRY,
    }
  );
}

export async function registerUser(input = {}) {
  ensureDatabaseConnection();

  const { name, email, password } = input ?? {};

  const cleanName =
    typeof name === 'string' ? name.trim() : '';

  const cleanEmail = normalizeEmail(email);

  if (cleanName.length < 2 || cleanName.length > 100) {
    throw ApiError.badRequest(
      'Name must contain between 2 and 100 characters'
    );
  }

  if (!isValidEmail(cleanEmail)) {
    throw ApiError.badRequest('Invalid email address');
  }

  if (
    typeof password !== 'string' ||
    password.length < 12 ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    throw ApiError.badRequest(
      'Password must contain at least 12 characters and no more than 72 UTF-8 bytes'
    );
  }

  const passwordHash = await bcrypt.hash(
    password,
    SALT_ROUNDS
  );

  try {
    const user = await User.create({
      name: cleanName,
      email: cleanEmail,
      passwordHash,
      role: 'user',
      isActive: false,
    });

    return publicUser(user);
  } catch (error) {
    if (error.code === 11000) {
      throw new ApiError(
        409,
        'Email address is already registered'
      );
    }

    throw error;
  }
}

export async function loginUser(input = {}) {
  ensureDatabaseConnection();

  const { email, password } = input ?? {};
  const cleanEmail = normalizeEmail(email);

  if (
    !isValidEmail(cleanEmail) ||
    typeof password !== 'string' ||
    !password ||
    Buffer.byteLength(password, 'utf8') > 72
  ) {
    throw ApiError.unauthorized(
      'Invalid email or password'
    );
  }

  const user = await User.findOne({
    email: cleanEmail,
  }).select('+passwordHash');

  if (!user) {
    throw ApiError.unauthorized(
      'Invalid email or password'
    );
  }

  const passwordMatches = await bcrypt.compare(
    password,
    user.passwordHash
  );

  if (!passwordMatches) {
    throw ApiError.unauthorized(
      'Invalid email or password'
    );
  }

  if (!user.isActive) {
    throw ApiError.forbidden(
      'Account is inactive or awaiting administrator approval'
    );
  }

  const sessionId = randomUUID();

  const token = generateToken(user, sessionId);

  user.lastLogin = new Date();
  await user.save();

  await Session.create({
    sessionId,
    userId: user._id,
    expiresAt: new Date(
      Date.now() + SESSION_DURATION_MS
    ),
    revokedAt: null,
  });

  // Check that the account was not disabled
  // while the session was being created.
  const activeUser = await User.exists({
  _id: user._id,
  isActive: true,
  });

  if (!activeUser) {
  await revokeSession(sessionId);

  throw ApiError.forbidden(
      'Account is inactive or awaiting administrator approval'
  );
  }

  return {
    user: publicUser(user),
    token,
  };
}
export async function validateSession(
  sessionId,
  userId
) {
  ensureDatabaseConnection();

  if (
    typeof sessionId !== 'string' ||
    !sessionId ||
    !mongoose.isValidObjectId(userId)
  ) {
    throw ApiError.unauthorized('Invalid session');
  }

  const session = await Session.exists({
    sessionId,
    userId,
    revokedAt: null,
    expiresAt: { $gt: new Date() },
  });

  if (!session) {
    throw ApiError.unauthorized(
      'Session expired or revoked. Please sign in again.'
    );
  }
}

export async function revokeSession(sessionId) {
  ensureDatabaseConnection();

  if (
    typeof sessionId !== 'string' ||
    !sessionId
  ) {
    return;
  }

  await Session.updateOne(
    {
      sessionId,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: new Date(),
      },
    }
  );
}

export async function revokeUserSessions(userId) {
  ensureDatabaseConnection();

  await Session.updateMany(
    {
      userId,
      revokedAt: null,
    },
    {
      $set: {
        revokedAt: new Date(),
      },
    }
  );
}

export function verifyToken(token) {
  const secret = getJwtSecret();

  try {
    return jwt.verify(token, secret, {
      algorithms: ['HS256'],
      issuer: 'nexusflow',
      audience: 'nexusflow-client',
    });
  } catch {
    throw ApiError.unauthorized(
      'Invalid or expired session'
    );
  }
}

export async function getAuthenticatedUser(userId) {
  ensureDatabaseConnection();

  if (!mongoose.isValidObjectId(userId)) {
    throw ApiError.unauthorized('Invalid session');
  }

  const user = await User.findById(userId);

  if (!user || !user.isActive) {
    throw ApiError.unauthorized(
      'Account unavailable or inactive'
    );
  }

  return publicUser(user);
}
export async function listUsers() {
  ensureDatabaseConnection();

  const users = await User.find({})
    .select('name email role isActive lastLogin createdAt')
    .sort({ createdAt: -1 });

  return users.map(publicUser);
}

export async function updateUserStatus(userId, isActive) {
  ensureDatabaseConnection();

  if (!mongoose.isValidObjectId(userId)) {
    throw ApiError.badRequest('Invalid user ID');
  }

  if (typeof isActive !== 'boolean') {
    throw ApiError.badRequest(
      'isActive must be a boolean'
    );
  }

  const user = await User.findById(userId);

  if (!user) {
    throw ApiError.notFound('User not found');
  }

  if (user.role === 'admin') {
    throw ApiError.forbidden(
      'Administrator accounts are protected'
    );
  }

  const updatedUser = await User.findOneAndUpdate(
    { _id: userId, role: 'user' },
    { $set: { isActive } },
    { new: true, runValidators: true }
  );

  if (!updatedUser) {
    throw ApiError.forbidden(
      'Unable to update this account'
    );
  }
  await revokeUserSessions(updatedUser._id);

  return publicUser(updatedUser);
}