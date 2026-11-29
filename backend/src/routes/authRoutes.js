/**
 * Authentication Routes
 * Endpoints for exchanging configured service API keys for signed JWTs and inspecting caller context.
 */

const express = require('express');
const router = express.Router();

const { issueToken, getCurrentUser } = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');

// POST /api/auth/token - Exchange configured API key for short-lived Bearer JWT
router.post('/token', issueToken);

// GET /api/auth/me - Get authenticated caller role & identity
router.get('/me', authenticate, getCurrentUser);

module.exports = router;
