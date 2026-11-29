/**
 * Payroll REST API Routes
 * Mounts endpoints for pure calculations, preview, monthly salary engine,
 * statutory contribution engine, payroll processing, monthly/employee queries,
 * finalization, and AI summaries with authentication and role-based permissions.
 */

const express = require('express');
const router = express.Router();

const {
  calculateStatutoryContributionsEndpoint,
  calculateMonthlySalaryEndpoint,
  calculateFullPayroll,
  previewPayrollEndpoint,
  processPayrollEndpoint,
  processAndSavePayroll,
  getMonthlyPayrollEndpoint,
  getEmployeePayrollEndpoint,
  verifyMonthlyPayrollEndpoint,
  finalizeMonthlyPayrollEndpoint,
  reverseMonthlyPayrollEndpoint,
  reversePayrollRecordEndpoint,
  correctPayrollRecordEndpoint,
  getAuditLogsEndpoint,
  generateAiSummaryEndpoint,
  updatePayrollStatusEndpoint,
  getPayrollRecords,
  getPayrollRecordById,
  calculatePfEndpoint,
  calculateEsicEndpoint,
  calculateTaxEndpoint,
  calculateGratuityEndpoint
} = require('../controllers/payrollController');

const {
  ROLES,
  authenticate,
  authorizeRoles,
  authorizeSelfOrRoles
} = require('../middleware/auth');

const {
  validateCalculateStatutoryContributions,
  validateCalculateMonthlySalary,
  validateCalculatePayroll,
  validatePayrollPreview,
  validateProcessPayroll,
  validateProcessPayrollPayload,
  validateMonthlyPayrollQuery,
  validateEmployeePayrollQuery,
  validateFinalizeMonthlyPayroll,
  validateReversePayroll,
  validateReverseMonthlyPayroll,
  validateCorrectPayrollRecord,
  validateAiSummaryPayload,
  validateUpdatePayrollStatus,
  validateCalculatePf,
  validateCalculateEsic,
  validateCalculateTax,
  validateCalculateGratuity
} = require('../middleware/validator');

const PAYROLL_OPERATORS = [ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN];
const PAYROLL_READERS = [ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR];

// --- Pure Calculation & Preview Endpoints ---
router.post('/statutory/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculateStatutoryContributions, calculateStatutoryContributionsEndpoint);
router.post('/monthly-salary/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculateMonthlySalary, calculateMonthlySalaryEndpoint);
router.post('/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculatePayroll, calculateFullPayroll);
router.post('/preview', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validatePayrollPreview, previewPayrollEndpoint);
router.post('/pf/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculatePf, calculatePfEndpoint);
router.post('/esic/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculateEsic, calculateEsicEndpoint);
router.post('/tax/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculateTax, calculateTaxEndpoint);
router.post('/gratuity/calculate', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateCalculateGratuity, calculateGratuityEndpoint);

// --- Payroll Processing, Monthly & Employee Retrieval, Finalization, and AI Summary ---
// POST /api/payroll/process - Unified payroll processing (single or batch)
router.post('/process', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateProcessPayrollPayload, processPayrollEndpoint);

// POST /api/payroll/process/:employeeId - Process and save monthly payroll for an employee
router.post('/process/:employeeId', authenticate, authorizeRoles(...PAYROLL_OPERATORS), validateProcessPayroll, processAndSavePayroll);

// GET /api/payroll/monthly & GET /api/payroll/monthly/:year/:month - Monthly payroll summary & records
router.get('/monthly', authenticate, authorizeRoles(...PAYROLL_READERS), validateMonthlyPayrollQuery, getMonthlyPayrollEndpoint);
router.get('/monthly/verify', authenticate, authorizeRoles(...PAYROLL_READERS), validateFinalizeMonthlyPayroll, verifyMonthlyPayrollEndpoint);
router.post('/monthly/verify', authenticate, authorizeRoles(...PAYROLL_READERS), validateFinalizeMonthlyPayroll, verifyMonthlyPayrollEndpoint);
router.get('/monthly/:year/:month', authenticate, authorizeRoles(...PAYROLL_READERS), validateMonthlyPayrollQuery, getMonthlyPayrollEndpoint);

// POST /api/payroll/monthly/finalize & POST /api/payroll/monthly/:year/:month/finalize - Verify & lock monthly payroll
router.post('/monthly/finalize', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateFinalizeMonthlyPayroll, finalizeMonthlyPayrollEndpoint);
router.post('/monthly/:year/:month/finalize', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateFinalizeMonthlyPayroll, finalizeMonthlyPayrollEndpoint);

// POST /api/payroll/monthly/reverse - Controlled reversal of finalized monthly records
router.post('/monthly/reverse', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateReverseMonthlyPayroll, reverseMonthlyPayrollEndpoint);

// GET /api/payroll/audit-logs - Immutable payroll audit trail
router.get('/audit-logs', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR), getAuditLogsEndpoint);

// GET /api/payroll/employee/:employeeId - Employee payroll history & summary (Privileged or Self)
router.get(
  '/employee/:employeeId',
  authenticate,
  authorizeSelfOrRoles('employeeId', ...PAYROLL_READERS),
  validateEmployeePayrollQuery,
  getEmployeePayrollEndpoint
);

// POST /api/payroll/ai-summary - AI-powered executive & compliance payroll summary
router.post('/ai-summary', authenticate, authorizeRoles(...PAYROLL_READERS), validateAiSummaryPayload, generateAiSummaryEndpoint);

// PATCH /api/payroll/records/:id/status - Update single payroll record status (state machine enforced)
router.patch('/records/:id/status', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateUpdatePayrollStatus, updatePayrollStatusEndpoint);

// POST /api/payroll/records/:id/reverse - Controlled reversal of a finalized payroll record
router.post('/records/:id/reverse', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateReversePayroll, reversePayrollRecordEndpoint);

// POST /api/payroll/records/:id/correct - Controlled correction of a finalized/reversed payroll record
router.post('/records/:id/correct', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN), validateCorrectPayrollRecord, correctPayrollRecordEndpoint);

// GET /api/payroll/records/:id/audit-logs - Audit logs for a specific payroll record
router.get('/records/:id/audit-logs', authenticate, authorizeRoles(ROLES.ADMIN, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR), getAuditLogsEndpoint);

// GET /api/payroll/records - List historical payroll records (EMPLOYEE scoped to own)
router.get('/records', authenticate, authorizeRoles(...PAYROLL_READERS, ROLES.EMPLOYEE), getPayrollRecords);

// GET /api/payroll/records/:id - Get specific payroll record (EMPLOYEE scoped to own)
router.get('/records/:id', authenticate, authorizeRoles(...PAYROLL_READERS, ROLES.EMPLOYEE), getPayrollRecordById);

module.exports = router;
