/**
 * Authentication Controller
 * Exchanges configured API keys for short-lived signed JWTs and returns caller identity.
 * Never exposes API keys, secrets, or credentials in responses.
 */

const env = require('../config/env');
const { matchConfiguredApiKey, signJwt, ROLES } = require('../middleware/auth');
const { sendErrorResponse } = require('../middleware/errorHandler');

/**
 * POST /api/auth/token
 * Issues a signed Bearer JWT when presented with a valid configured API key.
 */
function issueToken(req, res) {
  const providedKey = req.body?.apiKey || req.headers['x-api-key'] || req.headers['x-admin-key'];

  if (!providedKey || typeof providedKey !== 'string') {
    return sendErrorResponse(res, req, {
      status: 400,
      code: 'VALIDATION_ERROR',
      message: 'Validation failed: apiKey in request body or x-api-key header is required.'
    });
  }

  const matchedUser = matchConfiguredApiKey(providedKey);
  if (!matchedUser) {
    return sendErrorResponse(res, req, {
      status: 401,
      code: 'INVALID_CREDENTIALS',
      message: 'Invalid API key credentials.'
    });
  }

  // Only an ADMIN API key may mint tokens scoped to another role or employeeId
  let targetRole = matchedUser.role;
  let targetEmployeeId = null;
  let targetSub = matchedUser.id;
  let targetName = matchedUser.name;

  if (matchedUser.role === ROLES.ADMIN && req.body) {
    if (req.body.role) {
      const requestedRole = String(req.body.role).toUpperCase().trim();
      if (!Object.values(ROLES).includes(requestedRole)) {
        return sendErrorResponse(res, req, {
          status: 400,
          code: 'VALIDATION_ERROR',
          message: `Invalid role '${req.body.role}'. Allowed roles: ${Object.values(ROLES).join(', ')}.`
        });
      }
      targetRole = requestedRole;
    }
    if (req.body.employeeId) {
      targetEmployeeId = String(req.body.employeeId).toUpperCase().trim();
    }
    if (targetRole === ROLES.EMPLOYEE && !targetEmployeeId) {
      return sendErrorResponse(res, req, {
        status: 400,
        code: 'VALIDATION_ERROR',
        message: 'employeeId is required when issuing an EMPLOYEE scoped token.'
      });
    }
    if (req.body.userId) {
      targetSub = String(req.body.userId).trim();
    }
    if (req.body.name) {
      targetName = String(req.body.name).trim();
    }
  }

  const token = signJwt({
    sub: targetSub,
    role: targetRole,
    employeeId: targetEmployeeId,
    name: targetName
  });

  return res.status(200).json({
    success: true,
    message: 'Authentication token issued successfully.',
    data: {
      token,
      tokenType: 'Bearer',
      expiresIn: env.JWT_EXPIRES_IN_SECONDS,
      user: {
        id: targetSub,
        role: targetRole,
        employeeId: targetEmployeeId,
        name: targetName
      }
    }
  });
}

/**
 * GET /api/auth/me
 * Returns the authenticated caller's role and identity metadata.
 */
function getCurrentUser(req, res) {
  return res.status(200).json({
    success: true,
    data: req.user
  });
}

module.exports = {
  issueToken,
  getCurrentUser
};
