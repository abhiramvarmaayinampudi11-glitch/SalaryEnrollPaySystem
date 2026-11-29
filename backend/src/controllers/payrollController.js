/**
 * Payroll Controller
 * Handles incoming REST requests for payroll calculations, previews, monthly/employee queries,
 * processing, finalization, and AI summaries.
 */

const { calculatePayroll } = require('../services/payrollCalculator');
const { calculateMonthlySalary } = require('../services/monthlySalaryCalculator');
const { calculateStatutoryContributions } = require('../services/statutoryContributionEngine');
const { calculatePf } = require('../services/pfCalculator');
const { calculateEsic } = require('../services/esicCalculator');
const { calculateProfessionalTax, estimateGratuity, estimateTds } = require('../services/ptAndTaxCalculator');
const { resolveApplicableRule } = require('./statutoryRuleController');
const {
  processEmployeePayroll,
  previewPayrollCalculation,
  processPayrollBatch,
  getMonthlyPayrollSummary,
  getEmployeePayrollHistory,
  verifyMonthlyPayroll,
  finalizeMonthlyPayroll,
  updatePayrollStatus,
  reversePayrollRecord,
  reverseMonthlyPayroll,
  correctPayrollRecord,
  getPayrollAuditLogs
} = require('../services/payrollProcessingService');
const { generatePayrollAiSummary } = require('../services/aiSummaryService');
const PayrollRecord = require('../models/PayrollRecord');
const inMemoryStore = require('../services/inMemoryStore');
const { isDbConnected } = require('../config/database');
const { sendErrorResponse } = require('../middleware/errorHandler');
const { ROLES } = require('../middleware/auth');

/**
 * POST /api/payroll/statutory/calculate
 */
async function calculateStatutoryContributionsEndpoint(req, res, next) {
  try {
    const result = await calculateStatutoryContributions(req.body);

    return res.status(200).json({
      success: true,
      message: 'Statutory contributions and compliance breakdown calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/monthly-salary/calculate
 */
async function calculateMonthlySalaryEndpoint(req, res, next) {
  try {
    const result = calculateMonthlySalary(req.body);

    return res.status(200).json({
      success: true,
      message: 'Monthly salary breakdown calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/calculate
 */
async function calculateFullPayroll(req, res, next) {
  try {
    const {
      salaryStructure,
      attendance,
      variablePay,
      statutoryOptions,
      configOverrides,
      effectiveDate,
      month,
      year
    } = req.body;

    let resolvedOverrides = { ...(configOverrides || {}) };

    let targetDate = null;
    if (effectiveDate) targetDate = new Date(effectiveDate);
    else if (month && year) targetDate = new Date(Number(year), Number(month) - 1, 15);

    if (targetDate && !isNaN(targetDate.getTime())) {
      const applicableRule = await resolveApplicableRule(targetDate);
      if (applicableRule) {
        resolvedOverrides = {
          pf: applicableRule.pf,
          esic: applicableRule.esic,
          pt: applicableRule.pt,
          ...resolvedOverrides
        };
      }
    }

    const result = calculatePayroll({
      salaryStructure,
      attendance,
      variablePay,
      statutoryOptions,
      configOverrides: resolvedOverrides
    });

    return res.status(200).json({
      success: true,
      message: 'Monthly payroll calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/preview
 * Non-persisting calculation preview using either an enrolled employeeId or an inline salaryStructure.
 */
async function previewPayrollEndpoint(req, res, next) {
  try {
    const result = await previewPayrollCalculation(req.body);

    return res.status(200).json({
      success: true,
      message: 'Payroll calculation preview generated successfully (not persisted).',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/process
 * Unified monthly payroll processing endpoint (single or batch).
 */
async function processPayrollEndpoint(req, res, next) {
  try {
    const { employees } = req.body || {};

    if (Array.isArray(employees) && employees.length > 0) {
      const batchResult = await processPayrollBatch(req.body, { actor: req.user });
      return res.status(200).json({
        success: true,
        message: `Batch payroll processing completed. Processed ${batchResult.processed} of ${batchResult.total} employees.`,
        data: batchResult
      });
    }

    const outcome = await processEmployeePayroll(req.body, { actor: req.user });
    const statusCode = outcome.isRecalculation ? 200 : 201;
    const message = outcome.isRecalculation
      ? `Payroll for ${outcome.record.employeeId} for period ${outcome.record.month}/${outcome.record.year} recalculated successfully (Version ${outcome.record.version}).`
      : `Payroll for ${outcome.record.employeeId} for period ${outcome.record.month}/${outcome.record.year} processed and saved successfully.`;

    return res.status(statusCode).json({
      success: true,
      message,
      data: outcome.record,
      isRecalculation: outcome.isRecalculation
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/process/:employeeId
 * Processes monthly payroll for an enrolled employee via URL parameter.
 */
async function processAndSavePayroll(req, res, next) {
  try {
    const payload = {
      ...req.body,
      employeeId: req.params.employeeId
    };
    const outcome = await processEmployeePayroll(payload, { actor: req.user });
    const statusCode = outcome.isRecalculation ? 200 : 201;

    return res.status(statusCode).json({
      success: true,
      message: `Payroll for ${outcome.record.employeeId} for period ${outcome.record.month}/${outcome.record.year} processed and saved successfully.`,
      data: outcome.record,
      isRecalculation: outcome.isRecalculation
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/payroll/monthly or GET /api/payroll/monthly/:year/:month
 * Retrieves aggregated monthly payroll summary and records for a period.
 */
async function getMonthlyPayrollEndpoint(req, res, next) {
  try {
    const month = req.params.month ?? req.query.month;
    const year = req.params.year ?? req.query.year;
    const { department, status } = req.query;

    const result = await getMonthlyPayrollSummary({ month, year, department, status });

    return res.status(200).json({
      success: true,
      message: `Monthly payroll summary for ${result.period.month}/${result.period.year} retrieved successfully.`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/payroll/employee/:employeeId
 * Retrieves payroll history and summary for a specific employee.
 */
async function getEmployeePayrollEndpoint(req, res, next) {
  try {
    const { employeeId } = req.params;
    const { month, year, status } = req.query;

    const result = await getEmployeePayrollHistory({ employeeId, month, year, status });

    return res.status(200).json({
      success: true,
      message: `Payroll records for employee ${result.employee.employeeId} retrieved successfully.`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/monthly/verify or GET /api/payroll/monthly/verify
 * Runs pre-finalization verification across all records for a month/year without locking.
 */
async function verifyMonthlyPayrollEndpoint(req, res, next) {
  try {
    const month = req.params.month ?? req.body?.month ?? req.query?.month;
    const year = req.params.year ?? req.body?.year ?? req.query?.year;
    const employeeIds = req.body?.employeeIds;

    const result = await verifyMonthlyPayroll({ month, year, employeeIds });
    return res.status(200).json({
      success: true,
      message: result.verified
        ? `All ${result.checkedCount} payroll record(s) for ${result.period.month}/${result.period.year} passed pre-finalization verification.`
        : `Pre-finalization verification found ${result.issues.length} issue(s) for ${result.period.month}/${result.period.year}.`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/monthly/finalize
 * Verifies and finalizes all DRAFT/PROCESSED payroll records for a given month and year.
 */
async function finalizeMonthlyPayrollEndpoint(req, res, next) {
  try {
    const month = req.params.month ?? req.body.month;
    const year = req.params.year ?? req.body.year;
    const { employeeIds, remarks, expectedLockVersion } = req.body || {};
    const finalizedBy = req.user?.id || req.user?.name || 'Administrator';

    const result = await finalizeMonthlyPayroll({
      month,
      year,
      employeeIds,
      finalizedBy,
      actor: req.user,
      remarks,
      expectedLockVersion
    });

    return res.status(200).json({
      success: true,
      message: `Monthly payroll for ${result.period.month}/${result.period.year} finalized (${result.finalizedCount} record(s) locked).`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/monthly/reverse
 * Controlled reversal of FINALIZED payroll records for a given month and year.
 */
async function reverseMonthlyPayrollEndpoint(req, res, next) {
  try {
    const { month, year, employeeIds, reason } = req.body || {};
    const result = await reverseMonthlyPayroll({
      month,
      year,
      employeeIds,
      actor: req.user,
      reason
    });

    return res.status(200).json({
      success: true,
      message: `Reversed ${result.reversedCount} finalized payroll record(s) for ${result.period.month}/${result.period.year}.`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/records/:id/reverse
 * Controlled reversal of a single FINALIZED payroll record with mandatory reason.
 */
async function reversePayrollRecordEndpoint(req, res, next) {
  try {
    const { id } = req.params;
    const { reason, expectedLockVersion } = req.body || {};
    const reversed = await reversePayrollRecord({
      recordId: id,
      actor: req.user,
      reason,
      expectedLockVersion
    });

    return res.status(200).json({
      success: true,
      message: `Payroll record ${id} reversed and locked with audit trail.`,
      data: reversed
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/records/:id/correct
 * Controlled correction of a FINALIZED or REVERSED payroll record with authorization & reason.
 */
async function correctPayrollRecordEndpoint(req, res, next) {
  try {
    const { id } = req.params;
    const { reason, expectedLockVersion, ...updates } = req.body || {};
    const corrected = await correctPayrollRecord({
      recordId: id,
      updates,
      actor: req.user,
      reason,
      expectedLockVersion
    });

    return res.status(200).json({
      success: true,
      message: `Controlled correction applied to payroll record ${id} (new status: ${corrected.status}, version: ${corrected.version}).`,
      data: corrected
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/payroll/audit-logs & GET /api/payroll/records/:id/audit-logs
 * Retrieves immutable payroll audit log entries.
 */
async function getAuditLogsEndpoint(req, res, next) {
  try {
    const { month, year, employeeId, action } = req.query;
    const payrollRecordId = req.params.id || req.query.payrollRecordId;
    const logs = await getPayrollAuditLogs({ month, year, employeeId, action, payrollRecordId });

    return res.status(200).json({
      success: true,
      count: logs.length,
      data: logs
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/ai-summary
 * Generates AI-assisted executive, compliance, and anomaly summary for a payroll period.
 */
async function generateAiSummaryEndpoint(req, res, next) {
  try {
    const result = await generatePayrollAiSummary(req.body || {});

    return res.status(200).json({
      success: true,
      message: `AI payroll summary generated successfully (${result.mode} mode).`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * PATCH /api/payroll/records/:id/status
 * Updates workflow status of a payroll record.
 */
async function updatePayrollStatusEndpoint(req, res, next) {
  try {
    const { id } = req.params;
    const { status, reason, expectedLockVersion } = req.body;
    const updated = await updatePayrollStatus(id, status, {
      actor: req.user,
      reason,
      expectedLockVersion
    });

    return res.status(200).json({
      success: true,
      message: `Payroll record ${id} status updated to '${updated.status}' successfully.`,
      data: updated
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/payroll/records
 * Query historical payroll records with filters.
 */
async function getPayrollRecords(req, res, next) {
  try {
    let { employeeId, month, year, status } = req.query;

    if (req.user?.role === ROLES.EMPLOYEE) {
      if (employeeId && employeeId.toUpperCase().trim() !== req.user.employeeId) {
        return sendErrorResponse(res, req, {
          status: 403,
          code: 'FORBIDDEN',
          message: 'Forbidden: Employees can only query their own payroll records.'
        });
      }
      employeeId = req.user.employeeId;
    }

    if (isDbConnected()) {
      const filter = {};
      if (employeeId) filter.employeeId = employeeId.toUpperCase().trim();
      if (month) filter.month = Number(month);
      if (year) filter.year = Number(year);
      if (status) filter.status = status.toUpperCase().trim();

      const records = await PayrollRecord.find(filter).sort({ year: -1, month: -1 }).lean();
      return res.status(200).json({
        success: true,
        count: records.length,
        data: records
      });
    }

    const records = inMemoryStore.findPayrollRecords({ employeeId, month, year, status });
    return res.status(200).json({
      success: true,
      count: records.length,
      data: records
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * GET /api/payroll/records/:id
 * Retrieve a specific payroll record / salary slip by ID.
 */
async function getPayrollRecordById(req, res, next) {
  try {
    const { id } = req.params;

    let record = null;
    if (isDbConnected()) {
      if (id.match(/^[0-9a-fA-F]{24}$/)) {
        record = await PayrollRecord.findById(id).lean();
      }
    } else {
      record = inMemoryStore.findPayrollRecordById(id);
    }

    if (!record) {
      return sendErrorResponse(res, req, {
        status: 404,
        code: 'NOT_FOUND',
        message: `Payroll record not found with ID: ${id}`
      });
    }

    if (req.user?.role === ROLES.EMPLOYEE && record.employeeId !== req.user.employeeId) {
      return sendErrorResponse(res, req, {
        status: 403,
        code: 'FORBIDDEN',
        message: 'Forbidden: Employees can only view their own payroll records.'
      });
    }

    return res.status(200).json({
      success: true,
      data: record
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/pf/calculate
 */
async function calculatePfEndpoint(req, res, next) {
  try {
    const { earnedBasic, earnedDa = 0, options = {} } = req.body;
    const result = calculatePf(earnedBasic, earnedDa, options);

    return res.status(200).json({
      success: true,
      message: 'PF contributions and statutory breakdown calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/esic/calculate
 */
async function calculateEsicEndpoint(req, res, next) {
  try {
    const { grossWages, workingDays = 30, presentDays = 30, options = {} } = req.body;
    const result = calculateEsic(grossWages, workingDays, presentDays, options);

    return res.status(200).json({
      success: true,
      message: 'ESIC contributions and eligibility calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/tax/calculate
 */
async function calculateTaxEndpoint(req, res, next) {
  try {
    const {
      monthlyGrossSalary,
      state = 'DEFAULT',
      month,
      gender = 'MALE',
      enableTds = false,
      otherAnnualIncome = 0,
      customConfig = {}
    } = req.body;

    const ptResult = calculateProfessionalTax(monthlyGrossSalary, state, {
      month,
      gender,
      customConfig
    });

    let tdsResult = null;
    if (enableTds) {
      tdsResult = estimateTds(monthlyGrossSalary, otherAnnualIncome, { customConfig });
    }

    return res.status(200).json({
      success: true,
      message: 'Tax calculations and estimates generated successfully.',
      data: {
        professionalTax: ptResult,
        tds: tdsResult
      }
    });
  } catch (error) {
    return next(error);
  }
}

/**
 * POST /api/payroll/gratuity/calculate
 */
async function calculateGratuityEndpoint(req, res, next) {
  try {
    const {
      lastDrawnBasic,
      lastDrawnDa = 0,
      completedYears,
      options = {}
    } = req.body;

    const result = estimateGratuity(lastDrawnBasic, lastDrawnDa, completedYears, options);

    return res.status(200).json({
      success: true,
      message: 'Gratuity estimate calculated successfully.',
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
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
};
