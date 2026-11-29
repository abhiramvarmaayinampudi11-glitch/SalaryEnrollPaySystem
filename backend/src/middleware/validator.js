/**
 * Request Validation Middleware for Payroll, Employee, and Statutory Rules API Endpoints
 * Validates types, required fields, numeric constraints, and business logic invariants.
 */

const { sendErrorResponse } = require('./errorHandler');

const VALID_PAYROLL_STATUSES = ['DRAFT', 'PROCESSED', 'FINALIZED', 'REVERSED', 'PAID'];
const VALID_PRORATION_METHODS = ['CALENDAR_DAYS', 'FIXED_30', 'ACTUAL_WORKING_DAYS'];
const VALID_AI_FOCUS = ['executive', 'compliance', 'anomalies', 'employee'];

/**
 * Sends a standardized 400 Validation Error.
 */
function createValidationError(res, req, details) {
  return sendErrorResponse(res, req, {
    status: 400,
    code: 'VALIDATION_ERROR',
    message: 'Validation failed: Invalid or missing request parameters.',
    details
  });
}

function isNonNegativeNumber(val) {
  return typeof val === 'number' && !isNaN(val) && isFinite(val) && val >= 0;
}

function validatePfEsicSubObjects(errors, pf, esic) {
  if (pf !== undefined) {
    if (typeof pf !== 'object' || pf === null || Array.isArray(pf)) {
      errors.push('pf must be an object if provided.');
    } else {
      const rateFields = ['employeeRate', 'employerTotalRate', 'employerEpfRate', 'employerEpsRate', 'edliRate', 'adminChargesRate'];
      for (const f of rateFields) {
        if (pf[f] !== undefined && (typeof pf[f] !== 'number' || isNaN(pf[f]) || pf[f] < 0 || pf[f] > 1)) {
          errors.push(`pf.${f} must be a number between 0 and 1 (e.g. 0.12).`);
        }
      }
      const amountFields = ['wageCeiling', 'epsMaxCap', 'edliWageCeiling', 'adminChargesMin'];
      for (const f of amountFields) {
        if (pf[f] !== undefined && !isNonNegativeNumber(pf[f])) {
          errors.push(`pf.${f} must be a non-negative number.`);
        }
      }
    }
  }

  if (esic !== undefined) {
    if (typeof esic !== 'object' || esic === null || Array.isArray(esic)) {
      errors.push('esic must be an object if provided.');
    } else {
      const limitFields = ['wageLimit', 'disabilityWageLimit', 'dailyWageExemptionLimit'];
      for (const f of limitFields) {
        if (esic[f] !== undefined && !isNonNegativeNumber(esic[f])) {
          errors.push(`esic.${f} must be a non-negative number.`);
        }
      }
      const rateFields = ['employeeRate', 'employerRate'];
      for (const f of rateFields) {
        if (esic[f] !== undefined && (typeof esic[f] !== 'number' || isNaN(esic[f]) || esic[f] < 0 || esic[f] > 1)) {
          errors.push(`esic.${f} must be a number between 0 and 1 (e.g. 0.0075).`);
        }
      }
    }
  }
}

function validateAttendanceAndAmounts(errors, payload, { requirePeriod = true } = {}) {
  const {
    month,
    year,
    workingDays,
    paidDays,
    ncpDays,
    overtimeHours,
    overtimeHourlyRate,
    overtimeAmount,
    bonus,
    advanceRecovery,
    otherDeductions,
    prorationMethod
  } = payload;

  if (requirePeriod) {
    if (month === undefined || month === null || !Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12) {
      errors.push('month is required and must be an integer between 1 and 12.');
    }
    if (year === undefined || year === null || !Number.isInteger(Number(year)) || Number(year) < 2000) {
      errors.push('year is required and must be an integer (e.g. 2026).');
    }
  } else {
    if (month !== undefined && (!Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12)) {
      errors.push('month must be an integer between 1 and 12 if provided.');
    }
    if (year !== undefined && (!Number.isInteger(Number(year)) || Number(year) < 2000)) {
      errors.push('year must be an integer >= 2000 if provided.');
    }
  }

  const effectiveWorkingDays = workingDays !== undefined ? Number(workingDays) : 30;
  if (workingDays !== undefined && (isNaN(effectiveWorkingDays) || effectiveWorkingDays <= 0 || effectiveWorkingDays > 31)) {
    errors.push('workingDays must be a positive number between 1 and 31.');
  }

  if (paidDays !== undefined) {
    const numPaid = Number(paidDays);
    if (isNaN(numPaid) || numPaid < 0) {
      errors.push('paidDays must be a non-negative number.');
    } else if (!isNaN(effectiveWorkingDays) && numPaid > effectiveWorkingDays) {
      errors.push(`paidDays (${numPaid}) cannot exceed workingDays (${effectiveWorkingDays}).`);
    }
  }

  if (ncpDays !== undefined) {
    const numNcp = Number(ncpDays);
    if (isNaN(numNcp) || numNcp < 0) {
      errors.push('ncpDays must be a non-negative number.');
    } else if (!isNaN(effectiveWorkingDays) && numNcp > effectiveWorkingDays) {
      errors.push(`ncpDays (${numNcp}) cannot exceed workingDays (${effectiveWorkingDays}).`);
    }
  }

  if (paidDays !== undefined && ncpDays !== undefined) {
    const numPaid = Number(paidDays);
    const numNcp = Number(ncpDays);
    if (!isNaN(numPaid) && !isNaN(numNcp) && numPaid + numNcp > effectiveWorkingDays) {
      errors.push(`The sum of paidDays (${numPaid}) and ncpDays (${numNcp}) cannot exceed workingDays (${effectiveWorkingDays}).`);
    }
  }

  const nonNegativeFields = [
    { name: 'overtimeHours', val: overtimeHours },
    { name: 'overtimeHourlyRate', val: overtimeHourlyRate },
    { name: 'overtimeAmount', val: overtimeAmount },
    { name: 'bonus', val: bonus },
    { name: 'advanceRecovery', val: advanceRecovery },
    { name: 'otherDeductions', val: otherDeductions }
  ];

  for (const field of nonNegativeFields) {
    if (field.val !== undefined && field.val !== null && !isNonNegativeNumber(field.val)) {
      errors.push(`${field.name} must be a non-negative number if provided.`);
    }
  }

  if (prorationMethod !== undefined && !VALID_PRORATION_METHODS.includes(prorationMethod)) {
    errors.push(`prorationMethod must be one of: ${VALID_PRORATION_METHODS.join(', ')}.`);
  }
}

function validateSalaryStructureFields(errors, salaryStructure, { requireBasic = true } = {}) {
  if (typeof salaryStructure !== 'object' || salaryStructure === null || Array.isArray(salaryStructure)) {
    errors.push('salaryStructure must be an object.');
    return;
  }

  if (requireBasic && (salaryStructure.basic === undefined || salaryStructure.basic === null)) {
    errors.push('salaryStructure.basic is required.');
  } else if (salaryStructure.basic !== undefined && !isNonNegativeNumber(salaryStructure.basic)) {
    errors.push('salaryStructure.basic must be a non-negative number.');
  }

  const optionalNumericFields = ['da', 'hra', 'conveyance', 'specialAllowance', 'otherAllowances'];
  for (const field of optionalNumericFields) {
    if (salaryStructure[field] !== undefined && !isNonNegativeNumber(salaryStructure[field])) {
      errors.push(`salaryStructure.${field} must be a non-negative number if provided.`);
    }
  }
}

/**
 * Validates GET /api/employees query parameters
 */
function validateListEmployeesQuery(req, res, next) {
  const errors = [];
  const { isActive, page, limit } = req.query;

  if (isActive !== undefined && !['true', 'false'].includes(String(isActive).toLowerCase())) {
    errors.push("isActive query parameter must be 'true' or 'false'.");
  }

  if (page !== undefined) {
    const p = Number(page);
    if (!Number.isInteger(p) || p < 1) {
      errors.push('page must be a positive integer >= 1.');
    }
  }

  if (limit !== undefined) {
    const l = Number(limit);
    if (!Number.isInteger(l) || l < 1 || l > 100) {
      errors.push('limit must be an integer between 1 and 100.');
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }
  next();
}

/**
 * Validates POST /api/employees
 */
function validateCreateEmployee(req, res, next) {
  const errors = [];
  const { employeeId, firstName, lastName, email, salaryStructure } = req.body || {};

  if (!employeeId || typeof employeeId !== 'string' || employeeId.trim().length === 0) {
    errors.push('employeeId is required and must be a non-empty string.');
  }

  if (!firstName || typeof firstName !== 'string' || firstName.trim().length === 0) {
    errors.push('firstName is required and must be a non-empty string.');
  }

  if (!lastName || typeof lastName !== 'string' || lastName.trim().length === 0) {
    errors.push('lastName is required and must be a non-empty string.');
  }

  const emailRegex = /\S+@\S+\.\S+/;
  if (!email || typeof email !== 'string' || !emailRegex.test(email.trim())) {
    errors.push('email is required and must be a valid email address.');
  }

  if (salaryStructure !== undefined) {
    validateSalaryStructureFields(errors, salaryStructure, { requireBasic: true });
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates PUT /api/employees/:id
 */
function validateUpdateEmployee(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
    return createValidationError(res, req, ['Request body must be a non-empty JSON object with fields to update.']);
  }

  const { firstName, lastName, email, pfEligible, capPfAtWageCeiling, hasDisability, isActive, salaryStructure } = body;

  if (firstName !== undefined && (typeof firstName !== 'string' || firstName.trim().length === 0)) {
    errors.push('firstName must be a non-empty string if provided.');
  }
  if (lastName !== undefined && (typeof lastName !== 'string' || lastName.trim().length === 0)) {
    errors.push('lastName must be a non-empty string if provided.');
  }
  if (email !== undefined && (typeof email !== 'string' || !/\S+@\S+\.\S+/.test(email.trim()))) {
    errors.push('email must be a valid email address if provided.');
  }

  for (const [key, val] of Object.entries({ pfEligible, capPfAtWageCeiling, hasDisability, isActive })) {
    if (val !== undefined && typeof val !== 'boolean') {
      errors.push(`${key} must be a boolean if provided.`);
    }
  }

  if (salaryStructure !== undefined) {
    validateSalaryStructureFields(errors, salaryStructure, { requireBasic: true });
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/statutory-rules
 */
function validateCreateStatutoryRule(req, res, next) {
  const errors = [];
  const { ruleCode, effectiveFrom, effectiveTo, pf, esic } = req.body || {};

  if (!ruleCode || typeof ruleCode !== 'string' || ruleCode.trim().length === 0) {
    errors.push('ruleCode is required and must be a non-empty string.');
  }

  if (!effectiveFrom) {
    errors.push('effectiveFrom is required (ISO 8601 Date string, e.g. YYYY-MM-DD).');
  } else if (isNaN(Date.parse(effectiveFrom))) {
    errors.push('effectiveFrom must be a valid date.');
  }

  if (effectiveTo && isNaN(Date.parse(effectiveTo))) {
    errors.push('effectiveTo must be a valid date if provided.');
  }

  if (effectiveFrom && effectiveTo && !isNaN(Date.parse(effectiveFrom)) && !isNaN(Date.parse(effectiveTo))) {
    if (new Date(effectiveTo) < new Date(effectiveFrom)) {
      errors.push('effectiveTo date cannot be earlier than effectiveFrom date.');
    }
  }

  validatePfEsicSubObjects(errors, pf, esic);

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates PUT /api/statutory-rules/:id
 */
function validateUpdateStatutoryRule(req, res, next) {
  const errors = [];
  const body = req.body;

  if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).length === 0) {
    return createValidationError(res, req, ['Request body must be a non-empty JSON object with rule fields to update.']);
  }

  const { effectiveFrom, effectiveTo, isActive, pf, esic } = body;

  if (effectiveFrom !== undefined && isNaN(Date.parse(effectiveFrom))) {
    errors.push('effectiveFrom must be a valid date if provided.');
  }
  if (effectiveTo !== undefined && effectiveTo !== null && isNaN(Date.parse(effectiveTo))) {
    errors.push('effectiveTo must be a valid date or null if provided.');
  }
  if (effectiveFrom && effectiveTo && !isNaN(Date.parse(effectiveFrom)) && !isNaN(Date.parse(effectiveTo))) {
    if (new Date(effectiveTo) < new Date(effectiveFrom)) {
      errors.push('effectiveTo date cannot be earlier than effectiveFrom date.');
    }
  }
  if (isActive !== undefined && typeof isActive !== 'boolean') {
    errors.push('isActive must be a boolean if provided.');
  }

  validatePfEsicSubObjects(errors, pf, esic);

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/statutory/calculate
 */
function validateCalculateStatutoryContributions(req, res, next) {
  const errors = [];
  const {
    workingDays,
    paidDays,
    ncpDays,
    basicSalary,
    da,
    overtimeAmount,
    bonus,
    pfWages,
    esicWages,
    age
  } = req.body || {};

  if (age !== undefined && age !== null && (typeof age !== 'number' || age < 14 || age > 100)) {
    errors.push('age must be a reasonable number between 14 and 100 if provided.');
  }

  const effectiveWorkingDays = workingDays !== undefined ? workingDays : 30;
  if (workingDays !== undefined && (typeof workingDays !== 'number' || isNaN(workingDays) || workingDays <= 0 || workingDays > 31)) {
    errors.push('workingDays must be a positive number between 1 and 31.');
  }

  if (paidDays !== undefined && (typeof paidDays !== 'number' || isNaN(paidDays) || paidDays < 0 || paidDays > effectiveWorkingDays)) {
    errors.push(`paidDays must be between 0 and workingDays (${effectiveWorkingDays}).`);
  }

  if (ncpDays !== undefined && (typeof ncpDays !== 'number' || isNaN(ncpDays) || ncpDays < 0 || ncpDays > effectiveWorkingDays)) {
    errors.push(`ncpDays must be between 0 and workingDays (${effectiveWorkingDays}).`);
  }

  const numericFields = [
    { name: 'basicSalary', val: basicSalary },
    { name: 'da', val: da },
    { name: 'overtimeAmount', val: overtimeAmount },
    { name: 'bonus', val: bonus },
    { name: 'pfWages', val: pfWages },
    { name: 'esicWages', val: esicWages }
  ];

  for (const field of numericFields) {
    if (field.val !== undefined && field.val !== null && !isNonNegativeNumber(field.val)) {
      errors.push(`${field.name} must be a non-negative number if provided.`);
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/monthly-salary/calculate
 */
function validateCalculateMonthlySalary(req, res, next) {
  const errors = [];
  const {
    monthlyBasicSalary,
    workingDays,
    paidDays,
    ncpDays,
    allowances,
    overtimeHours,
    overtimeAmount,
    overtimeHourlyRate,
    bonus,
    advanceRecovery,
    otherDeductions,
    pfWages,
    esicWages,
    prorationMethod
  } = req.body || {};

  if (monthlyBasicSalary !== undefined && !isNonNegativeNumber(monthlyBasicSalary)) {
    errors.push('monthlyBasicSalary must be a non-negative number.');
  }

  validateAttendanceAndAmounts(
    errors,
    { workingDays, paidDays, ncpDays, overtimeHours, overtimeAmount, overtimeHourlyRate, bonus, advanceRecovery, otherDeductions, prorationMethod },
    { requirePeriod: false }
  );

  if (allowances !== undefined && typeof allowances !== 'object' && typeof allowances !== 'number') {
    errors.push('allowances must be an object or a positive number.');
  }

  if (pfWages !== undefined && pfWages !== null && !isNonNegativeNumber(pfWages)) {
    errors.push('pfWages must be a non-negative number.');
  }
  if (esicWages !== undefined && esicWages !== null && !isNonNegativeNumber(esicWages)) {
    errors.push('esicWages must be a non-negative number.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/calculate
 */
function validateCalculatePayroll(req, res, next) {
  const errors = [];
  const { salaryStructure, attendance, variablePay, statutoryOptions } = req.body || {};

  if (!salaryStructure || typeof salaryStructure !== 'object' || Array.isArray(salaryStructure)) {
    errors.push('salaryStructure is required and must be an object.');
  } else {
    validateSalaryStructureFields(errors, salaryStructure, { requireBasic: true });
  }

  if (attendance !== undefined) {
    if (typeof attendance !== 'object' || Array.isArray(attendance)) {
      errors.push('attendance must be an object if provided.');
    } else {
      const totalDays = attendance.totalDays !== undefined ? attendance.totalDays : 30;
      if (typeof totalDays !== 'number' || isNaN(totalDays) || totalDays <= 0 || totalDays > 31) {
        errors.push('attendance.totalDays must be a positive number between 1 and 31.');
      }

      if (attendance.presentDays !== undefined) {
        if (typeof attendance.presentDays !== 'number' || isNaN(attendance.presentDays) || attendance.presentDays < 0) {
          errors.push('attendance.presentDays must be a non-negative number.');
        } else if (typeof totalDays === 'number' && attendance.presentDays > totalDays) {
          errors.push(`attendance.presentDays (${attendance.presentDays}) cannot exceed totalDays (${totalDays}).`);
        }
      }

      const numericAttendanceFields = ['paidLeaveDays', 'unpaidLeaveDays', 'overtimeHours', 'overtimeHourlyRate'];
      for (const field of numericAttendanceFields) {
        if (attendance[field] !== undefined && !isNonNegativeNumber(attendance[field])) {
          errors.push(`attendance.${field} must be a non-negative number if provided.`);
        }
      }
    }
  }

  if (variablePay !== undefined) {
    if (typeof variablePay !== 'object' || Array.isArray(variablePay)) {
      errors.push('variablePay must be an object if provided.');
    } else {
      const numericVariableFields = ['bonus', 'incentives', 'arrears', 'otherEarnings'];
      for (const field of numericVariableFields) {
        if (variablePay[field] !== undefined && !isNonNegativeNumber(variablePay[field])) {
          errors.push(`variablePay.${field} must be a non-negative number if provided.`);
        }
      }
    }
  }

  if (statutoryOptions !== undefined) {
    if (typeof statutoryOptions !== 'object' || Array.isArray(statutoryOptions)) {
      errors.push('statutoryOptions must be an object if provided.');
    } else {
      if (statutoryOptions.customDeductions !== undefined && !isNonNegativeNumber(statutoryOptions.customDeductions)) {
        errors.push('statutoryOptions.customDeductions must be a non-negative number if provided.');
      }
      if (statutoryOptions.customTds !== undefined && !isNonNegativeNumber(statutoryOptions.customTds)) {
        errors.push('statutoryOptions.customTds must be a non-negative number if provided.');
      }
      if (statutoryOptions.ptMonth !== undefined && (!Number.isInteger(statutoryOptions.ptMonth) || statutoryOptions.ptMonth < 1 || statutoryOptions.ptMonth > 12)) {
        errors.push('statutoryOptions.ptMonth must be an integer between 1 and 12.');
      }
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/preview
 */
function validatePayrollPreview(req, res, next) {
  const errors = [];
  const body = req.body || {};

  const hasEmployeeId = typeof body.employeeId === 'string' && body.employeeId.trim().length > 0;
  const hasStructure = body.salaryStructure !== undefined;

  if (!hasEmployeeId && !hasStructure) {
    errors.push('Either employeeId or salaryStructure is required to generate a payroll preview.');
  }

  if (body.employeeId !== undefined && !hasEmployeeId) {
    errors.push('employeeId must be a non-empty string if provided.');
  }

  if (hasStructure) {
    validateSalaryStructureFields(errors, body.salaryStructure, { requireBasic: true });
  }

  if (body.effectiveDate !== undefined && isNaN(Date.parse(body.effectiveDate))) {
    errors.push('effectiveDate must be a valid date if provided.');
  }

  validateAttendanceAndAmounts(errors, body, { requirePeriod: false });

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/process/:employeeId
 */
function validateProcessPayroll(req, res, next) {
  const errors = [];
  const { month, year, attendance } = req.body || {};

  if (!req.params.employeeId || req.params.employeeId.trim().length === 0) {
    errors.push('employeeId URL parameter is required.');
  }

  if (month === undefined || month === null || !Number.isInteger(month) || month < 1 || month > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (year === undefined || year === null || !Number.isInteger(year) || year < 2000) {
    errors.push('year is required and must be an integer (e.g. 2026).');
  }

  if (attendance !== undefined) {
    const totalDays = attendance.totalDays !== undefined ? attendance.totalDays : 30;
    if (attendance.presentDays !== undefined && attendance.presentDays > totalDays) {
      errors.push(`attendance.presentDays (${attendance.presentDays}) cannot exceed totalDays (${totalDays}).`);
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/process (Unified single & batch payroll processing)
 */
function validateProcessPayrollPayload(req, res, next) {
  const errors = [];
  const body = req.body || {};

  if (body.employees !== undefined) {
    if (!Array.isArray(body.employees) || body.employees.length === 0) {
      errors.push('employees must be a non-empty array of employee payroll records.');
    } else {
      const hasDefaultPeriod = body.month !== undefined && body.year !== undefined;
      if (body.month !== undefined && (!Number.isInteger(Number(body.month)) || Number(body.month) < 1 || Number(body.month) > 12)) {
        errors.push('month must be an integer between 1 and 12.');
      }
      if (body.year !== undefined && (!Number.isInteger(Number(body.year)) || Number(body.year) < 2000)) {
        errors.push('year must be an integer (e.g. 2026).');
      }

      body.employees.forEach((emp, index) => {
        if (!emp || typeof emp !== 'object') {
          errors.push(`employees[${index}] must be a valid object.`);
        } else {
          if (!emp.employeeId || typeof emp.employeeId !== 'string' || emp.employeeId.trim().length === 0) {
            errors.push(`employees[${index}].employeeId is required.`);
          }
          const itemErrors = [];
          validateAttendanceAndAmounts(
            itemErrors,
            { workingDays: body.workingDays, ...emp, month: emp.month ?? body.month, year: emp.year ?? body.year },
            { requirePeriod: !hasDefaultPeriod }
          );
          itemErrors.forEach((msg) => errors.push(`employees[${index}]: ${msg}`));
        }
      });
    }

    if (errors.length > 0) {
      return createValidationError(res, req, errors);
    }
    return next();
  }

  const { employeeId, status } = body;
  if (!employeeId || typeof employeeId !== 'string' || employeeId.trim().length === 0) {
    errors.push('employeeId is required and must be a non-empty string.');
  }

  validateAttendanceAndAmounts(errors, body, { requirePeriod: true });

  if (status !== undefined && !VALID_PAYROLL_STATUSES.includes(String(status).toUpperCase())) {
    errors.push(`status must be one of: ${VALID_PAYROLL_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates GET /api/payroll/monthly & GET /api/payroll/monthly/:year/:month
 */
function validateMonthlyPayrollQuery(req, res, next) {
  const errors = [];
  const rawMonth = req.params.month ?? req.query.month;
  const rawYear = req.params.year ?? req.query.year;
  const { status } = req.query;

  const month = Number(rawMonth);
  const year = Number(rawYear);

  if (rawMonth === undefined || rawMonth === '' || !Number.isInteger(month) || month < 1 || month > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (rawYear === undefined || rawYear === '' || !Number.isInteger(year) || year < 2000) {
    errors.push('year is required and must be a valid 4-digit year >= 2000.');
  }

  if (status !== undefined && !VALID_PAYROLL_STATUSES.includes(String(status).toUpperCase().trim())) {
    errors.push(`status must be one of: ${VALID_PAYROLL_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates GET /api/payroll/employee/:employeeId
 */
function validateEmployeePayrollQuery(req, res, next) {
  const errors = [];
  const employeeId = req.params.employeeId || req.params.id;
  const { month, year, status } = req.query;

  if (!employeeId || typeof employeeId !== 'string' || employeeId.trim().length === 0) {
    errors.push('employeeId parameter is required.');
  }

  if (month !== undefined) {
    const m = Number(month);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      errors.push('month query parameter must be an integer between 1 and 12.');
    }
  }

  if (year !== undefined) {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000) {
      errors.push('year query parameter must be an integer >= 2000.');
    }
  }

  if (status !== undefined && !VALID_PAYROLL_STATUSES.includes(String(status).toUpperCase().trim())) {
    errors.push(`status must be one of: ${VALID_PAYROLL_STATUSES.join(', ')}.`);
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/monthly/finalize & POST /api/payroll/monthly/verify
 */
function validateFinalizeMonthlyPayroll(req, res, next) {
  const errors = [];
  const rawMonth = req.params.month ?? req.body?.month ?? req.query?.month;
  const rawYear = req.params.year ?? req.body?.year ?? req.query?.year;
  const { employeeIds, remarks, expectedLockVersion } = req.body || {};

  const month = Number(rawMonth);
  const year = Number(rawYear);

  if (rawMonth === undefined || rawMonth === null || rawMonth === '' || !Number.isInteger(month) || month < 1 || month > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (rawYear === undefined || rawYear === null || rawYear === '' || !Number.isInteger(year) || year < 2000) {
    errors.push('year is required and must be an integer >= 2000.');
  }

  if (employeeIds !== undefined) {
    if (!Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.some((id) => typeof id !== 'string' || id.trim().length === 0)) {
      errors.push('employeeIds must be a non-empty array of employeeId strings if provided.');
    }
  }

  if (remarks !== undefined && typeof remarks !== 'string') {
    errors.push('remarks must be a string if provided.');
  }

  if (expectedLockVersion !== undefined && (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 1)) {
    errors.push('expectedLockVersion must be a positive integer >= 1 if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/records/:id/reverse
 */
function validateReversePayroll(req, res, next) {
  const errors = [];
  const { reason, expectedLockVersion } = req.body || {};

  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    errors.push('reason is required and must be a descriptive string of at least 5 characters.');
  }

  if (expectedLockVersion !== undefined && (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 1)) {
    errors.push('expectedLockVersion must be a positive integer >= 1 if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/monthly/reverse
 */
function validateReverseMonthlyPayroll(req, res, next) {
  const errors = [];
  const { month, year, reason, employeeIds } = req.body || {};

  if (month === undefined || month === null || !Number.isInteger(Number(month)) || Number(month) < 1 || Number(month) > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (year === undefined || year === null || !Number.isInteger(Number(year)) || Number(year) < 2000) {
    errors.push('year is required and must be an integer >= 2000.');
  }

  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    errors.push('reason is required and must be a descriptive string of at least 5 characters.');
  }

  if (employeeIds !== undefined) {
    if (!Array.isArray(employeeIds) || employeeIds.length === 0 || employeeIds.some((id) => typeof id !== 'string' || id.trim().length === 0)) {
      errors.push('employeeIds must be a non-empty array of employeeId strings if provided.');
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/records/:id/correct
 */
function validateCorrectPayrollRecord(req, res, next) {
  const errors = [];
  const body = req.body || {};
  const { reason, expectedLockVersion, targetStatus } = body;

  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    errors.push('reason is required and must be a descriptive string of at least 5 characters.');
  }

  if (expectedLockVersion !== undefined && (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 1)) {
    errors.push('expectedLockVersion must be a positive integer >= 1 if provided.');
  }

  if (targetStatus !== undefined && !['DRAFT', 'PROCESSED'].includes(String(targetStatus).toUpperCase().trim())) {
    errors.push('targetStatus must be DRAFT or PROCESSED if provided.');
  }

  validateAttendanceAndAmounts(errors, body, { requirePeriod: false });

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

function validateAggregatedPeriodBlock(errors, block, prefix) {
  const numericKeys = [
    'employeeCount', 'totalEmployees', 'grossSalary', 'grossEarnings', 'netSalary',
    'totalDeductions', 'employeePf', 'employerPf', 'employerEpf', 'employerPfTotal',
    'employerEps', 'eps', 'employerEdli', 'edli', 'employerAdminCharges', 'adminCharges',
    'employeeEsic', 'employerEsic', 'professionalTax', 'pt', 'tds',
    'overtime', 'overtimeAmount', 'overtimeHours', 'ncp', 'ncpDays', 'ncpAdjustmentAmount',
    'bonus', 'monthlyCtc'
  ];

  for (const key of numericKeys) {
    if (block[key] !== undefined && block[key] !== null && !isNonNegativeNumber(block[key])) {
      errors.push(`${prefix}${key} must be a non-negative number if provided.`);
    }
  }
}

/**
 * Validates POST /api/ai/summary and POST /api/payroll/ai-summary
 */
function validateAiSummaryPayload(req, res, next) {
  const errors = [];
  const body = req.body || {};
  const { month, year, employeeId, focus, currentMonth, previousMonth } = body;

  const numMonth = Number(month);
  const numYear = Number(year);

  if (month === undefined || month === null || !Number.isInteger(numMonth) || numMonth < 1 || numMonth > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (year === undefined || year === null || !Number.isInteger(numYear) || numYear < 2000) {
    errors.push('year is required and must be an integer >= 2000.');
  }

  if (employeeId !== undefined && employeeId !== null && (typeof employeeId !== 'string' || employeeId.trim().length === 0)) {
    errors.push('employeeId must be a non-empty string if provided.');
  }

  if (focus !== undefined && !VALID_AI_FOCUS.includes(String(focus).toLowerCase().trim())) {
    errors.push(`focus must be one of: ${VALID_AI_FOCUS.join(', ')}.`);
  }

  validateAggregatedPeriodBlock(errors, body, '');

  if (currentMonth !== undefined) {
    if (typeof currentMonth !== 'object' || currentMonth === null || Array.isArray(currentMonth)) {
      errors.push('currentMonth must be an object if provided.');
    } else {
      validateAggregatedPeriodBlock(errors, currentMonth, 'currentMonth.');
    }
  }

  if (previousMonth !== undefined && previousMonth !== null) {
    if (typeof previousMonth !== 'object' || Array.isArray(previousMonth)) {
      errors.push('previousMonth must be an object if provided.');
    } else {
      if (previousMonth.month !== undefined && (!Number.isInteger(Number(previousMonth.month)) || Number(previousMonth.month) < 1 || Number(previousMonth.month) > 12)) {
        errors.push('previousMonth.month must be an integer between 1 and 12 if provided.');
      }
      if (previousMonth.year !== undefined && (!Number.isInteger(Number(previousMonth.year)) || Number(previousMonth.year) < 2000)) {
        errors.push('previousMonth.year must be an integer >= 2000 if provided.');
      }
      validateAggregatedPeriodBlock(errors, previousMonth, 'previousMonth.');
    }
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates PATCH /api/payroll/records/:id/status
 */
function validateUpdatePayrollStatus(req, res, next) {
  const errors = [];
  const { status, expectedLockVersion, reason } = req.body || {};

  if (!status || typeof status !== 'string') {
    errors.push('status is required and must be a string.');
  } else if (!VALID_PAYROLL_STATUSES.includes(status.toUpperCase().trim())) {
    errors.push(`status must be one of: ${VALID_PAYROLL_STATUSES.join(', ')}.`);
  }

  if (expectedLockVersion !== undefined && (!Number.isInteger(expectedLockVersion) || expectedLockVersion < 1)) {
    errors.push('expectedLockVersion must be a positive integer >= 1 if provided.');
  }

  if (reason !== undefined && typeof reason !== 'string') {
    errors.push('reason must be a string if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/pf/calculate
 */
function validateCalculatePf(req, res, next) {
  const errors = [];
  const { earnedBasic, earnedDa, options } = req.body || {};

  if (earnedBasic === undefined || earnedBasic === null) {
    errors.push('earnedBasic is required.');
  } else if (!isNonNegativeNumber(earnedBasic)) {
    errors.push('earnedBasic must be a non-negative number.');
  }

  if (earnedDa !== undefined && !isNonNegativeNumber(earnedDa)) {
    errors.push('earnedDa must be a non-negative number if provided.');
  }

  if (options !== undefined && (typeof options !== 'object' || Array.isArray(options))) {
    errors.push('options must be an object if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/esic/calculate
 */
function validateCalculateEsic(req, res, next) {
  const errors = [];
  const { grossWages, workingDays, presentDays, options } = req.body || {};

  if (grossWages === undefined || grossWages === null) {
    errors.push('grossWages is required.');
  } else if (!isNonNegativeNumber(grossWages)) {
    errors.push('grossWages must be a non-negative number.');
  }

  const effectiveWorkingDays = workingDays !== undefined ? workingDays : 30;
  if (workingDays !== undefined && (typeof workingDays !== 'number' || isNaN(workingDays) || workingDays <= 0 || workingDays > 31)) {
    errors.push('workingDays must be a positive number between 1 and 31.');
  }

  if (presentDays !== undefined) {
    if (!isNonNegativeNumber(presentDays)) {
      errors.push('presentDays must be a non-negative number.');
    } else if (typeof effectiveWorkingDays === 'number' && presentDays > effectiveWorkingDays) {
      errors.push(`presentDays (${presentDays}) cannot exceed workingDays (${effectiveWorkingDays}).`);
    }
  }

  if (options !== undefined && (typeof options !== 'object' || Array.isArray(options))) {
    errors.push('options must be an object if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/tax/calculate
 */
function validateCalculateTax(req, res, next) {
  const errors = [];
  const { monthlyGrossSalary, state, month, gender, otherAnnualIncome, customConfig } = req.body || {};

  if (monthlyGrossSalary === undefined || monthlyGrossSalary === null) {
    errors.push('monthlyGrossSalary is required.');
  } else if (!isNonNegativeNumber(monthlyGrossSalary)) {
    errors.push('monthlyGrossSalary must be a non-negative number.');
  }

  if (state !== undefined && (typeof state !== 'string' || state.trim().length === 0)) {
    errors.push('state must be a non-empty string if provided.');
  }

  if (month !== undefined && (!Number.isInteger(month) || month < 1 || month > 12)) {
    errors.push('month must be an integer between 1 and 12 if provided.');
  }

  if (gender !== undefined && typeof gender === 'string') {
    const validGenders = ['MALE', 'FEMALE', 'ALL'];
    if (!validGenders.includes(gender.toUpperCase())) {
      errors.push('gender must be one of: MALE, FEMALE, ALL.');
    }
  }

  if (otherAnnualIncome !== undefined && !isNonNegativeNumber(otherAnnualIncome)) {
    errors.push('otherAnnualIncome must be a non-negative number if provided.');
  }

  if (customConfig !== undefined && (typeof customConfig !== 'object' || Array.isArray(customConfig))) {
    errors.push('customConfig must be an object if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates POST /api/payroll/gratuity/calculate
 */
function validateCalculateGratuity(req, res, next) {
  const errors = [];
  const { lastDrawnBasic, lastDrawnDa, completedYears, options } = req.body || {};

  if (lastDrawnBasic === undefined || lastDrawnBasic === null) {
    errors.push('lastDrawnBasic is required.');
  } else if (!isNonNegativeNumber(lastDrawnBasic)) {
    errors.push('lastDrawnBasic must be a non-negative number.');
  }

  if (lastDrawnDa !== undefined && !isNonNegativeNumber(lastDrawnDa)) {
    errors.push('lastDrawnDa must be a non-negative number if provided.');
  }

  if (completedYears === undefined || completedYears === null) {
    errors.push('completedYears is required.');
  } else if (!isNonNegativeNumber(completedYears)) {
    errors.push('completedYears must be a non-negative number.');
  }

  if (options !== undefined && (typeof options !== 'object' || Array.isArray(options))) {
    errors.push('options must be an object if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates GET/POST /api/exports/pf & /api/exports/esic
 */
function validateExportRequest(req, res, next) {
  const errors = [];
  const rawMonth = req.body?.month ?? req.query.month;
  const rawYear = req.body?.year ?? req.query.year;
  const format = req.query.format;
  const variant = req.body?.variant ?? req.query.variant;
  const employeeId = req.body?.employeeId ?? req.query.employeeId;

  const month = Number(rawMonth);
  const year = Number(rawYear);

  if (rawMonth === undefined || rawMonth === null || rawMonth === '' || !Number.isInteger(month) || month < 1 || month > 12) {
    errors.push('month is required and must be an integer between 1 and 12.');
  }

  if (rawYear === undefined || rawYear === null || rawYear === '' || !Number.isInteger(year) || year < 2000) {
    errors.push('year is required and must be an integer >= 2000.');
  }

  if (format !== undefined && !['csv', 'json'].includes(String(format).toLowerCase())) {
    errors.push("format query parameter must be 'csv' or 'json' if provided.");
  }

  if (variant !== undefined && !['csv', 'ecr_raw'].includes(String(variant).toLowerCase())) {
    errors.push("variant must be 'csv' or 'ecr_raw' if provided.");
  }

  if (employeeId !== undefined && (typeof employeeId !== 'string' || employeeId.trim().length === 0)) {
    errors.push('employeeId must be a non-empty string if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

/**
 * Validates GET /api/exports/batches query parameters
 */
function validateExportBatchQuery(req, res, next) {
  const errors = [];
  const { type, month, year, status } = req.query;

  if (type !== undefined && !['PF', 'ESIC'].includes(String(type).toUpperCase().trim())) {
    errors.push('type must be PF or ESIC if provided.');
  }

  if (month !== undefined) {
    const m = Number(month);
    if (!Number.isInteger(m) || m < 1 || m > 12) {
      errors.push('month must be an integer between 1 and 12 if provided.');
    }
  }

  if (year !== undefined) {
    const y = Number(year);
    if (!Number.isInteger(y) || y < 2000) {
      errors.push('year must be an integer >= 2000 if provided.');
    }
  }

  if (status !== undefined && !['GENERATED', 'FAILED'].includes(String(status).toUpperCase().trim())) {
    errors.push('status must be GENERATED or FAILED if provided.');
  }

  if (errors.length > 0) {
    return createValidationError(res, req, errors);
  }

  next();
}

module.exports = {
  validateListEmployeesQuery,
  validateCreateEmployee,
  validateUpdateEmployee,
  validateCreateStatutoryRule,
  validateUpdateStatutoryRule,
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
  validateExportRequest,
  validateExportBatchQuery,
  validateUpdatePayrollStatus,
  validateCalculatePf,
  validateCalculateEsic,
  validateCalculateTax,
  validateCalculateGratuity
};
