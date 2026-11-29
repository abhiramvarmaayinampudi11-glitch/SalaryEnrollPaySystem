/**
 * Employee REST API Routes
 * Mounts endpoints for employee enrollment, retrieval, updates, and employee-scoped payroll lookup
 * with authentication and role-based access control.
 */

const express = require('express');
const router = express.Router();

const {
  createEmployee,
  getAllEmployees,
  getEmployeeById,
  updateEmployee,
  deleteEmployee
} = require('../controllers/employeeController');
const { getEmployeePayrollEndpoint } = require('../controllers/payrollController');
const {
  ROLES,
  authenticate,
  authorizeRoles,
  authorizeSelfOrRoles
} = require('../middleware/auth');
const {
  validateListEmployeesQuery,
  validateCreateEmployee,
  validateUpdateEmployee,
  validateEmployeePayrollQuery
} = require('../middleware/validator');

// POST /api/employees - Enroll new employee (ADMIN, HR, PAYROLL_ADMIN)
router.post(
  '/',
  authenticate,
  authorizeRoles(ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN),
  validateCreateEmployee,
  createEmployee
);

// GET /api/employees - List all employees (ADMIN, HR, PAYROLL_ADMIN, AUDITOR)
router.get(
  '/',
  authenticate,
  authorizeRoles(ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR),
  validateListEmployeesQuery,
  getAllEmployees
);

// GET /api/employees/:id/payroll - Retrieve payroll history for an employee (Privileged or Self)
router.get(
  '/:id/payroll',
  authenticate,
  authorizeSelfOrRoles('id', ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR),
  (req, res, next) => {
    req.params.employeeId = req.params.id;
    next();
  },
  validateEmployeePayrollQuery,
  getEmployeePayrollEndpoint
);

// GET /api/employees/:id - Retrieve employee by ID (Privileged or Self)
router.get(
  '/:id',
  authenticate,
  authorizeSelfOrRoles('id', ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN, ROLES.AUDITOR),
  getEmployeeById
);

// PUT /api/employees/:id - Update employee (ADMIN, HR, PAYROLL_ADMIN)
router.put(
  '/:id',
  authenticate,
  authorizeRoles(ROLES.ADMIN, ROLES.HR, ROLES.PAYROLL_ADMIN),
  validateUpdateEmployee,
  updateEmployee
);

// DELETE /api/employees/:id - Remove employee (ADMIN only)
router.delete(
  '/:id',
  authenticate,
  authorizeRoles(ROLES.ADMIN),
  deleteEmployee
);

module.exports = router;
