import cors from 'cors';

import {
  getAllowedOrigins,
} from '../middleware/origin.middleware.js';

export const corsOptions = {
  origin: (origin, callback) => {
    if (!origin) {
      return callback(null, true);
    }

    return callback(
      null,
      getAllowedOrigins().includes(origin)
    );
  },

  credentials: true,

  methods: [
    'GET',
    'HEAD',
    'POST',
    'PUT',
    'PATCH',
    'DELETE',
    'OPTIONS',
  ],

  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'X-Requested-With',
    'X-Device-Key',
  ],

  exposedHeaders: ['Content-Range', 'X-Content-Range'],

  maxAge: 86400,
};

export const corsMiddleware = cors(corsOptions);