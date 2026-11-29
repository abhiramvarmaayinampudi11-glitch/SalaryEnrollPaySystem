/**
 * AI Analytics & Summary REST API Routes
 * Mounts POST /api/ai/summary backed by official Groq SDK with deterministic calculations,
 * strict PII stripping, timeout enforcement, and offline/failure fallback.
 */

const express = require('express');
const router = express.Router();

const { generateAiSummaryEndpoint } = require('../controllers/payrollController');
const { ROLES, authenticate, authorizeRoles } = require('../middleware/auth');
const { validateAiSummaryPayload } = require('../middleware/validator');

// POST /api/ai/summary - Generate AI payroll summary from aggregated metrics or stored period payroll
router.post(
  '/summary',
  authenticate,
  authorizeRoles(ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR),
  validateAiSummaryPayload,
  generateAiSummaryEndpoint
);

module.exports = router;
