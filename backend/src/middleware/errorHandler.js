/**
 * Centralized Error Handling Middleware
 * Provides consistent, sanitized error payloads across all backend APIs.
 */

const env = require('../config/env');

/**
 * Operational application error with HTTP status, machine code, and optional details.
 */
class AppError extends Error {
  constructor(status, code, message, details = null) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.isOperational = true;
  }
}

/**
 * Factory helper for AppError.
 */
function createAppError(status, code, message, details = null) {
  return new AppError(status, code, message, details);
}

/**
 * Redacts credentials, API keys, and connection strings from text before returning or logging.
 */
function sanitizeSensitiveText(text) {
  if (!text || typeof text !== 'string') return text;

  let sanitized = text
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, 'Bearer [REDACTED]')
    .replace(/gsk_[A-Za-z0-9_-]+/g, '[REDACTED_GROQ_KEY]')
    .replace(/mongodb(\+srv)?:\/\/[^\s'"]+/gi, 'mongodb$1://[REDACTED]');

  const secrets = [
    env.GROQ_API_KEY,
    env.MONGODB_URI,
    env.JWT_SECRET,
    env.ADMIN_KEY,
    env.HR_API_KEY,
    env.PAYROLL_API_KEY
  ];

  for (const secret of secrets) {
    if (secret && secret.length >= 4) {
      sanitized = sanitized.split(secret).join('[REDACTED]');
    }
  }

  return sanitized;
}

/**
 * Builds and sends a standardized JSON error payload.
 */
function sendErrorResponse(res, req, { status = 500, code = 'INTERNAL_SERVER_ERROR', message = 'An unexpected error occurred.', details = null }) {
  return res.status(status).json({
    success: false,
    error: {
      message: sanitizeSensitiveText(String(message)),
      status,
      code,
      details,
      timestamp: new Date().toISOString(),
      path: req.originalUrl
    }
  });
}

/**
 * 404 Not Found Middleware
 */
function notFoundHandler(req, res, next) {
  next(new AppError(404, 'NOT_FOUND', `Resource not found: ${req.method} ${req.originalUrl}`));
}

/**
 * Global Error Handler Middleware
 */
function globalErrorHandler(err, req, res, next) { // eslint-disable-line no-unused-vars
  let status = err.status || 500;
  let code = err.code || (status === 500 ? 'INTERNAL_SERVER_ERROR' : 'BAD_REQUEST');
  let message = err.message || 'An unexpected internal server error occurred.';
  let details = err.details || null;

  // Malformed JSON payload from express.json()
  if (err instanceof SyntaxError && err.status === 400 && 'body' in err) {
    status = 400;
    code = 'INVALID_JSON';
    message = 'Malformed JSON request body.';
  } else if (err.name === 'ValidationError' && err.errors) {
    // Mongoose schema validation error
    status = 400;
    code = 'VALIDATION_ERROR';
    message = 'Validation failed: Invalid or missing request parameters.';
    details = Object.values(err.errors).map((e) => e.message);
  } else if (err.name === 'CastError') {
    // Mongoose invalid ObjectId / type cast error
    status = 400;
    code = 'INVALID_ID';
    message = `Invalid identifier format for field '${err.path}'.`;
  } else if (err.code === 11000) {
    // MongoDB duplicate unique key error
    status = 409;
    code = 'DUPLICATE_ENTITY';
    message = 'A record with the same unique identifier already exists.';
  }

  const safeMessage = status === 500 && env.NODE_ENV === 'production'
    ? 'An unexpected internal server error occurred.'
    : sanitizeSensitiveText(String(message));

  const response = {
    success: false,
    error: {
      message: safeMessage,
      status,
      code,
      details,
      timestamp: new Date().toISOString(),
      path: req.originalUrl
    }
  };

  if (env.NODE_ENV === 'development' && status === 500 && err.stack) {
    response.error.stack = sanitizeSensitiveText(err.stack);
  }

  res.status(status).json(response);
}

module.exports = {
  AppError,
  createAppError,
  sanitizeSensitiveText,
  sendErrorResponse,
  notFoundHandler,
  globalErrorHandler
};
