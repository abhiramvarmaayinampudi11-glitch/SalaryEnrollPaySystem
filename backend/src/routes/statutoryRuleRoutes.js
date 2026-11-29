/**
 * Statutory Rules REST API Routes
 * Mounts endpoints for managing versioned contribution rules, effective dates,
 * and period-specific rule resolution with authentication and admin authorization.
 */

const express = require('express');
const router = express.Router();

const {
  createRule,
  getAllRules,
  getActiveRule,
  getApplicableRule,
  getRuleVersions,
  getRuleById,
  updateRule,
  deleteRule
} = require('../controllers/statutoryRuleController');

const { authenticate, requireAdminAuth } = require('../middleware/auth');
const {
  validateCreateStatutoryRule,
  validateUpdateStatutoryRule
} = require('../middleware/validator');

// GET /api/statutory-rules/active - Get current active statutory rule (Authenticated)
router.get('/active', authenticate, getActiveRule);

// GET /api/statutory-rules/applicable - Resolve rule for date/period (Authenticated)
router.get('/applicable', authenticate, getApplicableRule);

// GET /api/statutory-rules/versions - View historical versions and audit trail (Authenticated)
router.get('/versions', authenticate, getRuleVersions);

// GET /api/statutory-rules - List all rules (Authenticated)
router.get('/', authenticate, getAllRules);

// GET /api/statutory-rules/:id - Get rule by ID or Code (Authenticated)
router.get('/:id', authenticate, getRuleById);

// POST /api/statutory-rules - Create new rule (Admin authorization enforced)
router.post('/', requireAdminAuth, validateCreateStatutoryRule, createRule);

// PUT /api/statutory-rules/:id - Update rule (Admin authorization enforced)
router.put('/:id', requireAdminAuth, validateUpdateStatutoryRule, updateRule);

// DELETE /api/statutory-rules/:id - Deactivate rule (Admin authorization enforced)
router.delete('/:id', requireAdminAuth, deleteRule);

module.exports = router;
