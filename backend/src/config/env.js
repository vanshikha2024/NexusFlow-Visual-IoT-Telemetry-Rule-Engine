import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// Load .env from backend root or workspace root if present
dotenv.config({ path: path.resolve(__dirname, '../../.env') });
dotenv.config(); // fallback to current working directory .env

export const env = Object.freeze({
  PORT: parseInt(process.env.PORT, 10) || 5000,
  NODE_ENV: process.env.NODE_ENV || 'development',
  FRONTEND_URL: process.env.FRONTEND_URL || 'http://localhost:5173',

  // Native WebSocket configuration
  WS_PATH: process.env.WS_PATH || '/ws',
  WS_HEARTBEAT_INTERVAL_MS: Math.max(
    parseInt(process.env.WS_HEARTBEAT_INTERVAL_MS, 10) || 30000,
    5000
  ),
  WS_MAX_PAYLOAD_BYTES: Math.max(
    parseInt(process.env.WS_MAX_PAYLOAD_BYTES, 10) || 1024 * 1024,
    1024
  ),
  MONGODB_URI: process.env.MONGODB_URI || 'mongodb://localhost:27017/nexusflow',

    // Telegram notification configuration
  TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN || '',
  TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID || '',

    // Webhook security and request timeout
  WEBHOOK_ALLOWED_HOSTS: (process.env.WEBHOOK_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean),

  WEBHOOK_TIMEOUT_MS: Math.min(
    Math.max(parseInt(process.env.WEBHOOK_TIMEOUT_MS, 10) || 10000, 1000),
    30000
  ),

  // MongoDB Time-Series Telemetry Schema Contract
  DB_NAME: process.env.DB_NAME || 'nexusflow',
  TELEMETRY_COLLECTION: process.env.TELEMETRY_COLLECTION || 'telemetry',
  TELEMETRY_TIME_FIELD: process.env.TELEMETRY_TIME_FIELD || 'timestamp',
  TELEMETRY_META_FIELD: process.env.TELEMETRY_META_FIELD || 'metadata',
    // Telemetry ingestion limits
  MAX_BATCH_SIZE: parseInt(process.env.MAX_BATCH_SIZE, 10) || 500,
  MAX_REQUEST_SIZE: process.env.MAX_REQUEST_SIZE || '2mb',
  INGESTION_CHUNK_SIZE: parseInt(process.env.INGESTION_CHUNK_SIZE, 10) || 250,

  isProduction: process.env.NODE_ENV === 'production',
  isDevelopment: process.env.NODE_ENV !== 'production',
});

export default env;
