const crypto = require('crypto');
const path = require('path');
const dotenv = require('dotenv');

// Attempt to load .env from backend folder first, then parent project root
const backendEnvPath = path.resolve(__dirname, '../../.env');
const rootEnvPath = path.resolve(__dirname, '../../../.env');

dotenv.config({ path: backendEnvPath });
dotenv.config({ path: rootEnvPath });

// Generate an ephemeral per-process secret if JWT_SECRET is not provided via environment
const EPHEMERAL_JWT_SECRET = crypto.randomBytes(32).toString('hex');

const nodeEnv = process.env.NODE_ENV || 'development';

const env = {
  PORT: parseInt(process.env.PORT, 10) || 5000,
  NODE_ENV: nodeEnv,
  MONGODB_URI: process.env.MONGODB_URI ? process.env.MONGODB_URI.trim() : '',
  GROQ_API_KEY: process.env.GROQ_API_KEY ? process.env.GROQ_API_KEY.trim() : '',
  GROQ_MODEL: process.env.GROQ_MODEL ? process.env.GROQ_MODEL.trim() : 'llama-3.3-70b-versatile',
  GROQ_TIMEOUT_MS: parseInt(process.env.GROQ_TIMEOUT_MS, 10) || 10000,
  JWT_SECRET: process.env.JWT_SECRET ? process.env.JWT_SECRET.trim() : EPHEMERAL_JWT_SECRET,
  JWT_EXPIRES_IN_SECONDS: parseInt(process.env.JWT_EXPIRES_IN_SECONDS, 10) || 3600,
  ADMIN_KEY: process.env.ADMIN_KEY ? process.env.ADMIN_KEY.trim() : '',
  HR_API_KEY: process.env.HR_API_KEY ? process.env.HR_API_KEY.trim() : '',
  PAYROLL_API_KEY: process.env.PAYROLL_API_KEY ? process.env.PAYROLL_API_KEY.trim() : '',
  ALLOW_ROLE_HEADER_AUTH:
    process.env.ALLOW_ROLE_HEADER_AUTH !== undefined
      ? process.env.ALLOW_ROLE_HEADER_AUTH.trim().toLowerCase() === 'true'
      : nodeEnv !== 'production',

  // Status flags for graceful offline fallback
  isDbConfigured() {
    return Boolean(this.MONGODB_URI && this.MONGODB_URI.length > 0);
  },

  isGroqConfigured() {
    return Boolean(this.GROQ_API_KEY && this.GROQ_API_KEY.length > 0);
  }
};

module.exports = env;
