/**
 * Statutory Exports REST API Routes (Member 4 Integration)
 * Mounts PF and ESIC download-ready CSV export endpoints and ExportBatch audit history.
 */

const express = require('express');
const router = express.Router();

const {
  exportPfEndpoint,
  exportEsicEndpoint,
  getExportBatchesEndpoint,
  getExportBatchByIdEndpoint
} = require('../controllers/exportController');
const { ROLES, authenticate, authorizeRoles } = require('../middleware/auth');
const {
  validateExportRequest,
  validateExportBatchQuery
} = require('../middleware/validator');

const EXPORT_OPERATORS = [ROLES.ADMIN, ROLES.PAYROLL_ADMIN];
const EXPORT_AUDITORS = [ROLES.ADMIN, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR];

// PF Statutory Export (CSV download or JSON envelope)
router.get('/pf', authenticate, authorizeRoles(...EXPORT_OPERATORS), validateExportRequest, exportPfEndpoint);
router.post('/pf', authenticate, authorizeRoles(...EXPORT_OPERATORS), validateExportRequest, exportPfEndpoint);

// ESIC Statutory Export (CSV download or JSON envelope)
router.get('/esic', authenticate, authorizeRoles(...EXPORT_OPERATORS), validateExportRequest, exportEsicEndpoint);
router.post('/esic', authenticate, authorizeRoles(...EXPORT_OPERATORS), validateExportRequest, exportEsicEndpoint);

// ExportBatch Audit History
router.get('/batches', authenticate, authorizeRoles(...EXPORT_AUDITORS), validateExportBatchQuery, getExportBatchesEndpoint);
router.get('/batches/:batchId', authenticate, authorizeRoles(...EXPORT_AUDITORS), getExportBatchByIdEndpoint);

module.exports = router;
