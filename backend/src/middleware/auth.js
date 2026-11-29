/**
 * Authentication & Role-Based Access Control (RBAC) Middleware
 *
 * Supports:
 * 1. Signed HMAC-SHA256 Bearer JWT (`Authorization: Bearer <jwt>`)
 * 2. Environment-configured API keys (`x-api-key`, `x-admin-key`, or `Authorization: Bearer <key>`)
 * 3. Role-based integration headers (`x-admin-role`, `x-user-role`, `x-employee-id`) when enabled for dev/test
 *
 * Roles:
 * - ADMIN: Full access including statutory rule configuration & payroll finalization
 * - PAYROLL_ADMIN / HR: Employee enrollment, payroll calculations/previews/processing, reporting & AI summaries
 * - EMPLOYEE: Self-service read access to own employee profile & payroll slips and statutory rules
 * - AUDITOR: Read-only access across employees, statutory rules, and payroll reports
 */

const crypto = require('crypto');
const env = require('../config/env');
const { sendErrorResponse } = require('./errorHandler');

const ROLES = Object.freeze({
  ADMIN: 'ADMIN',
  PAYROLL_ADMIN: 'PAYROLL_ADMIN',
  HR: 'HR',
  EMPLOYEE: 'EMPLOYEE',
  AUDITOR: 'AUDITOR'
});

const VALID_ROLES = new Set(Object.values(ROLES));

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(JSON.stringify(input), 'utf8');
  return buf.toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function base64UrlDecode(str) {
  const padded = str.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((str.length + 3) % 4);
  return Buffer.from(padded, 'base64').toString('utf8');
}

function constantTimeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !a || !b) return false;
  const hashA = crypto.createHash('sha256').update(a).digest();
  const hashB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(hashA, hashB);
}

/**
 * Signs a stateless HMAC-SHA256 JWT token for authenticated API integration.
 */
function signJwt(payload, expiresInSeconds = env.JWT_EXPIRES_IN_SECONDS) {
  const now = Math.floor(Date.now() / 1000);
  const header = { alg: 'HS256', typ: 'JWT' };
  const body = {
    ...payload,
    role: String(payload.role || ROLES.EMPLOYEE).toUpperCase().trim(),
    iat: now,
    exp: now + expiresInSeconds
  };

  const encodedHeader = base64UrlEncode(header);
  const encodedBody = base64UrlEncode(body);
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const signature = crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  return `${signingInput}.${signature}`;
}

/**
 * Verifies an HMAC-SHA256 JWT token.
 * Returns decoded payload or throws a descriptive auth error.
 */
function verifyJwt(token) {
  const parts = String(token || '').split('.');
  if (parts.length !== 3) {
    return { valid: false, code: 'INVALID_TOKEN', message: 'Malformed Bearer token.' };
  }

  const [encodedHeader, encodedBody, providedSig] = parts;
  const signingInput = `${encodedHeader}.${encodedBody}`;
  const expectedSig = crypto
    .createHmac('sha256', env.JWT_SECRET)
    .update(signingInput)
    .digest('base64')
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');

  if (!constantTimeEqual(providedSig, expectedSig)) {
    return { valid: false, code: 'INVALID_TOKEN', message: 'Invalid Bearer token signature.' };
  }

  let payload;
  try {
    payload = JSON.parse(base64UrlDecode(encodedBody));
  } catch (_) {
    return { valid: false, code: 'INVALID_TOKEN', message: 'Corrupted Bearer token payload.' };
  }

  const now = Math.floor(Date.now() / 1000);
  if (payload.exp && now >= Number(payload.exp)) {
    return { valid: false, code: 'TOKEN_EXPIRED', message: 'Bearer token has expired.' };
  }

  const role = String(payload.role || '').toUpperCase().trim();
  if (!VALID_ROLES.has(role)) {
    return { valid: false, code: 'INVALID_TOKEN', message: 'Bearer token carries an unrecognized role.' };
  }

  return {
    valid: true,
    user: {
      id: payload.sub || payload.id || 'jwt-user',
      role,
      employeeId: payload.employeeId ? String(payload.employeeId).toUpperCase().trim() : null,
      name: payload.name || role,
      authMethod: 'jwt'
    }
  };
}

/**
 * Matches a candidate API key against configured environment keys.
 */
function matchConfiguredApiKey(candidateKey) {
  if (!candidateKey || typeof candidateKey !== 'string') return null;
  const trimmed = candidateKey.trim();

  if (env.ADMIN_KEY && constantTimeEqual(trimmed, env.ADMIN_KEY)) {
    return { id: 'api-key-admin', role: ROLES.ADMIN, employeeId: null, name: 'Admin API Client', authMethod: 'api-key' };
  }
  if (env.PAYROLL_API_KEY && constantTimeEqual(trimmed, env.PAYROLL_API_KEY)) {
    return { id: 'api-key-payroll', role: ROLES.PAYROLL_ADMIN, employeeId: null, name: 'Payroll API Client', authMethod: 'api-key' };
  }
  if (env.HR_API_KEY && constantTimeEqual(trimmed, env.HR_API_KEY)) {
    return { id: 'api-key-hr', role: ROLES.HR, employeeId: null, name: 'HR API Client', authMethod: 'api-key' };
  }

  return null;
}

/**
 * Resolves authentication context from request headers without failing open.
 * Returns { user } or { error: { status, code, message } } or { unauthenticated: true }.
 */
function resolveAuthContext(req) {
  const authHeader = req.headers['authorization'];
  const apiKeyHeader = req.headers['x-api-key'] || req.headers['x-admin-key'];
  const adminRoleHeader = req.headers['x-admin-role'];
  const userRoleHeader = req.headers['x-user-role'];
  const employeeIdHeader = req.headers['x-employee-id'];
  const userIdHeader = req.headers['x-user-id'];

  // 1. Authorization: Bearer <jwt | apiKey>
  if (authHeader !== undefined) {
    const match = String(authHeader).match(/^Bearer\s+(.+)$/i);
    if (!match) {
      return { error: { status: 401, code: 'INVALID_AUTH_HEADER', message: 'Authorization header must use Bearer scheme.' } };
    }
    const token = match[1].trim();
    if (token.split('.').length === 3) {
      const verified = verifyJwt(token);
      if (!verified.valid) {
        return { error: { status: 401, code: verified.code, message: verified.message } };
      }
      return { user: verified.user };
    }

    const keyUser = matchConfiguredApiKey(token);
    if (keyUser) {
      return { user: keyUser };
    }
    return { error: { status: 401, code: 'INVALID_CREDENTIALS', message: 'Invalid Bearer token or API key.' } };
  }

  // 2. x-api-key / x-admin-key
  if (apiKeyHeader !== undefined) {
    const keyUser = matchConfiguredApiKey(String(apiKeyHeader));
    if (!keyUser) {
      return { error: { status: 401, code: 'INVALID_API_KEY', message: 'Invalid API key provided.' } };
    }
    return { user: keyUser };
  }

  // 3. Role headers for local/integration usage when explicitly enabled (disabled in production by default)
  if (env.ALLOW_ROLE_HEADER_AUTH && (adminRoleHeader !== undefined || userRoleHeader !== undefined)) {
    const rawRole = adminRoleHeader !== undefined ? adminRoleHeader : userRoleHeader;
    const normalizedRole = String(rawRole || '').toUpperCase().trim();

    if (!VALID_ROLES.has(normalizedRole)) {
      return {
        error: {
          status: 403,
          code: 'INVALID_ROLE',
          message: `Unrecognized role '${rawRole}'. Allowed roles: ${Array.from(VALID_ROLES).join(', ')}.`
        }
      };
    }

    const normalizedEmpId = employeeIdHeader ? String(employeeIdHeader).toUpperCase().trim() : null;
    if (normalizedRole === ROLES.EMPLOYEE && !normalizedEmpId) {
      return {
        error: {
          status: 401,
          code: 'MISSING_EMPLOYEE_IDENTITY',
          message: 'x-employee-id header is required when authenticating with EMPLOYEE role.'
        }
      };
    }

    return {
      user: {
        id: userIdHeader ? String(userIdHeader).trim() : `${normalizedRole.toLowerCase()}-header`,
        role: normalizedRole,
        employeeId: normalizedEmpId,
        name: `${normalizedRole} User`,
        authMethod: 'role-header'
      }
    };
  }

  return { unauthenticated: true };
}

/**
 * Middleware: Requires valid authentication credentials on the request.
 */
function authenticate(req, res, next) {
  const resolved = resolveAuthContext(req);

  if (resolved.error) {
    return sendErrorResponse(res, req, resolved.error);
  }

  if (resolved.unauthenticated || !resolved.user) {
    return sendErrorResponse(res, req, {
      status: 401,
      code: 'UNAUTHORIZED',
      message: 'Authentication required. Provide a valid Bearer token or API key.'
    });
  }

  req.user = resolved.user;
  return next();
}

/**
 * Middleware factory: Requires the authenticated user to hold one of `allowedRoles`.
 */
function authorizeRoles(...allowedRoles) {
  const allowed = new Set(allowedRoles.map((r) => String(r).toUpperCase().trim()));

  return (req, res, next) => {
    if (!req.user) {
      return sendErrorResponse(res, req, {
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication required.'
      });
    }

    if (!allowed.has(req.user.role)) {
      return sendErrorResponse(res, req, {
        status: 403,
        code: 'FORBIDDEN',
        message: `Forbidden: Role '${req.user.role}' is not permitted to perform this action.`
      });
    }

    return next();
  };
}

/**
 * Middleware factory: Allows privileged roles OR an EMPLOYEE accessing their own `employeeId`.
 */
function authorizeSelfOrRoles(paramKey = 'employeeId', ...allowedRoles) {
  const allowed = new Set(allowedRoles.map((r) => String(r).toUpperCase().trim()));

  return (req, res, next) => {
    if (!req.user) {
      return sendErrorResponse(res, req, {
        status: 401,
        code: 'UNAUTHORIZED',
        message: 'Authentication required.'
      });
    }

    if (allowed.has(req.user.role)) {
      return next();
    }

    if (req.user.role === ROLES.EMPLOYEE) {
      const targetId = String(req.params[paramKey] || req.query[paramKey] || '').toUpperCase().trim();
      if (req.user.employeeId && targetId && req.user.employeeId === targetId) {
        return next();
      }
      return sendErrorResponse(res, req, {
        status: 403,
        code: 'FORBIDDEN',
        message: 'Forbidden: Employees can only access their own records.'
      });
    }

    return sendErrorResponse(res, req, {
      status: 403,
      code: 'FORBIDDEN',
      message: `Forbidden: Role '${req.user.role}' is not permitted to perform this action.`
    });
  };
}

/**
 * Middleware that verifies administrator privileges for statutory rule mutations.
 * Returns 401 for malformed/invalid tokens, and 403 UNAUTHORIZED_ADMIN when missing admin privilege.
 */
function requireAdminAuth(req, res, next) {
  const resolved = resolveAuthContext(req);

  if (resolved.error) {
    return sendErrorResponse(res, req, resolved.error);
  }

  if (resolved.unauthenticated || !resolved.user || resolved.user.role !== ROLES.ADMIN) {
    return sendErrorResponse(res, req, {
      status: 403,
      code: 'UNAUTHORIZED_ADMIN',
      message: 'Forbidden: Administrator privileges required to configure statutory compliance rules.'
    });
  }

  req.user = resolved.user;
  return next();
}

module.exports = {
  ROLES,
  signJwt,
  verifyJwt,
  matchConfiguredApiKey,
  authenticate,
  authorizeRoles,
  authorizeSelfOrRoles,
  requireAdminAuth
};
