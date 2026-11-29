/**
 * Statutory PF & ESIC Export Service (Member 4 Integration)
 *
 * Responsibilities:
 * - Fetches ONLY FINALIZED payroll records for the selected month/year (rejects DRAFT/unfinalized exports).
 * - Never invents missing statutory identifiers (UAN, ESIC/IP Number) and never modifies finalized records.
 * - Validates required identifiers and contribution values before generating CSV datasets.
 * - Uses configured official export specifications (EPFO ECR & ESIC Monthly Contribution) from statutory rules.
 * - Logs every export attempt (GENERATED or FAILED) in ExportBatch with type, month, year, generatedBy,
 *   generatedAt, recordCount, and status.
 * - Explicitly clarifies that local CSV generation does NOT represent government portal submission.
 */

const crypto = require('crypto');
const MonthlyPayroll = require('../models/MonthlyPayroll');
const Employee = require('../models/Employee');
const ExportBatch = require('../models/ExportBatch');
const inMemoryStore = require('./inMemoryStore');
const { isDbConnected } = require('../config/database');
const { STATUTORY_RULES } = require('../config/statutoryRules');
const { resolveApplicableRule } = require('../controllers/statutoryRuleController');
const { round2, safeSum } = require('../utils/mathUtils');
const { AppError } = require('../middleware/errorHandler');

const SUBMISSION_DISCLAIMER =
  'CSV export prepared locally for verification and manual upload. Generating this file does NOT constitute submission or filing to EPFO or ESIC government portals.';

/**
 * Escapes a single CSV cell value and neutralizes formula-injection characters on text fields.
 */
function formatCsvCell(value, delimiter = ',', isNumeric = false) {
  if (value === null || value === undefined) return '';
  let str = String(value);

  if (!isNumeric && /^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }

  const needsQuotes =
    str.includes(delimiter) ||
    str.includes('"') ||
    str.includes('\n') ||
    str.includes('\r');

  if (needsQuotes) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Builds a CSV (or delimiter-separated ECR) string from a configured column specification.
 */
function buildCsvFromSpec(rows, spec, { includeHeader = true, delimiterOverride = null } = {}) {
  const delimiter = delimiterOverride || spec.delimiter || ',';
  const lines = [];

  if (includeHeader) {
    lines.push(spec.columns.map((c) => formatCsvCell(c.header, delimiter, false)).join(delimiter));
  }

  for (const row of rows) {
    const line = spec.columns
      .map((col) => {
        const val = row[col.key];
        const isNumeric = typeof val === 'number';
        return formatCsvCell(val, delimiter, isNumeric);
      })
      .join(delimiter);
    lines.push(line);
  }

  return `${lines.join('\r\n')}\r\n`;
}

/**
 * Persists an ExportBatch audit record in MongoDB or In-Memory store.
 */
async function logExportBatch(batchData) {
  const doc = {
    batchId: `EXP_${batchData.type}_${batchData.year}_${String(batchData.month).padStart(2, '0')}_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    type: batchData.type,
    month: Number(batchData.month),
    year: Number(batchData.year),
    generatedBy: String(batchData.generatedBy || 'Administrator'),
    generatedByRole: String(batchData.generatedByRole || 'SYSTEM'),
    generatedAt: new Date(),
    recordCount: Number(batchData.recordCount || 0),
    status: batchData.status,
    format: batchData.format || 'CSV',
    fileName: batchData.fileName || null,
    specification: batchData.specification || {},
    totals: batchData.totals || {},
    errorMessage: batchData.errorMessage || null,
    validationErrors: batchData.validationErrors || [],
    submittedToGovernmentPortal: false,
    submissionNotice: SUBMISSION_DISCLAIMER
  };

  if (isDbConnected()) {
    const created = await ExportBatch.create(doc);
    return created.toObject ? created.toObject() : created;
  }

  return inMemoryStore.appendExportBatch(doc);
}

/**
 * Loads period records, rejects draft/unfinalized periods, and returns ONLY FINALIZED records
 * paired with read-only employee records.
 */
async function fetchFinalizedPayrollForPeriod({ type, month, year, actor, employeeId = null }) {
  const numMonth = Number(month);
  const numYear = Number(year);
  const normalizedEmpFilter = employeeId ? String(employeeId).toUpperCase().trim() : null;

  let periodRecords = [];
  if (isDbConnected()) {
    const filter = { month: numMonth, year: numYear };
    if (normalizedEmpFilter) filter.employeeId = normalizedEmpFilter;
    periodRecords = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
  } else {
    periodRecords = inMemoryStore.findPayrollRecords({
      month: numMonth,
      year: numYear,
      ...(normalizedEmpFilter ? { employeeId: normalizedEmpFilter } : {})
    });
    periodRecords.sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId)));
  }

  if (periodRecords.length === 0) {
    const msg = `No payroll records found for period ${numMonth}/${numYear}.`;
    await logExportBatch({
      type,
      month: numMonth,
      year: numYear,
      generatedBy: actor.id,
      generatedByRole: actor.role,
      recordCount: 0,
      status: 'FAILED',
      errorMessage: msg
    });
    throw new AppError(404, 'NO_PAYROLL_RECORDS', msg);
  }

  const finalizedRecords = periodRecords.filter((r) => r.status === 'FINALIZED');
  const draftOrProcessed = periodRecords.filter((r) => r.status === 'DRAFT' || r.status === 'PROCESSED');

  if (finalizedRecords.length === 0) {
    if (draftOrProcessed.length > 0) {
      const msg = `Export rejected: Payroll for ${numMonth}/${numYear} has ${draftOrProcessed.length} unfinalized (${draftOrProcessed.map((r) => r.status).join('/')}) record(s). Only FINALIZED payroll records can be exported.`;
      await logExportBatch({
        type,
        month: numMonth,
        year: numYear,
        generatedBy: actor.id,
        generatedByRole: actor.role,
        recordCount: 0,
        status: 'FAILED',
        errorMessage: msg
      });
      throw new AppError(409, 'DRAFT_PAYROLL_EXPORT_REJECTED', msg);
    }

    const msg = `No FINALIZED payroll records available for export in period ${numMonth}/${numYear}.`;
    await logExportBatch({
      type,
      month: numMonth,
      year: numYear,
      generatedBy: actor.id,
      generatedByRole: actor.role,
      recordCount: 0,
      status: 'FAILED',
      errorMessage: msg
    });
    throw new AppError(409, 'NO_FINALIZED_RECORDS', msg);
  }

  // Load read-only Employee profiles
  const empIds = finalizedRecords.map((r) => r.employeeId);
  const empMap = new Map();

  if (isDbConnected()) {
    const employees = await Employee.find({ employeeId: { $in: empIds } }).lean();
    employees.forEach((e) => empMap.set(e.employeeId, e));
  } else {
    empIds.forEach((id) => {
      const emp = inMemoryStore.findEmployee({ employeeId: id });
      if (emp) empMap.set(emp.employeeId, emp);
    });
  }

  return finalizedRecords.map((rec) => ({
    payroll: rec,
    employee: empMap.get(rec.employeeId) || null
  }));
}

/**
 * Resolves configured official export specification for the payroll period.
 */
async function resolveExportSpec(type, month, year) {
  const periodDate = new Date(Number(year), Number(month) - 1, 15);
  const applicableRule = await resolveApplicableRule(periodDate);
  const baseSpec = STATUTORY_RULES.exportSpecs[type.toLowerCase()];
  const overrideSpec = applicableRule?.exportSpecs?.[type.toLowerCase()] || {};

  return {
    ...baseSpec,
    ...overrideSpec,
    columns: overrideSpec.columns || baseSpec.columns,
    ruleSnapshotRef: applicableRule
      ? { ruleCode: applicableRule.ruleCode, version: applicableRule.version }
      : { ruleCode: 'STATUTORY_IN_STD', version: 1 }
  };
}

/**
 * Builds normalized canonical export row containing all required statutory identifiers & values.
 */
function buildCanonicalRow(payroll, employee) {
  const grossWages = round2(payroll.earnings?.grossEarnings ?? payroll.earnings?.grossSalary ?? 0);
  const wb = payroll.statutoryDetails?.statutoryBreakdown?.wageBreakdown || {};
  const pfSnap = payroll.statutoryRuleSnapshot?.pf || STATUTORY_RULES.pf;

  const pfWages = round2(
    wb.pfWages ??
    payroll.statutoryDetails?.pf?.pfWageSubjectToEpf ??
    safeSum(payroll.earnings?.basic ?? 0, payroll.earnings?.da ?? 0)
  );
  const epfSubjectWages = round2(payroll.statutoryDetails?.pf?.pfWageSubjectToEpf ?? Math.min(pfWages, pfSnap.wageCeiling ?? 15000));
  const epsWages = round2(payroll.statutoryDetails?.pf?.pfWageSubjectToEps ?? Math.min(pfWages, pfSnap.wageCeiling ?? 15000));
  const edliWages = round2(Math.min(pfWages, pfSnap.edliWageCeiling ?? 15000));
  const esicWages = round2(payroll.statutoryDetails?.esic?.esicWages ?? wb.esicWages ?? grossWages);

  const employeePf = round2(payroll.deductions?.employeePf ?? 0);
  const employerEpf = round2(payroll.employerContributions?.pf?.epf ?? 0);
  const employerEps = round2(payroll.employerContributions?.pf?.eps ?? 0);
  const employerEdli = round2(payroll.employerContributions?.pf?.edli ?? 0);
  const employerAdminCharges = round2(payroll.employerContributions?.pf?.adminCharges ?? 0);

  const employeeEsic = round2(payroll.deductions?.employeeEsic ?? 0);
  const employerEsic = round2(payroll.employerContributions?.esic?.employerEsic ?? 0);

  const paidDays = Number(payroll.attendance?.paidDays ?? 0);
  const ncpDays = Number(payroll.attendance?.ncpDays ?? 0);

  return {
    employeeId: payroll.employeeId,
    employeeName:
      payroll.employeeName ||
      (employee ? `${employee.firstName || ''} ${employee.lastName || ''}`.trim() : ''),
    uan: employee?.uan ? String(employee.uan).trim() : '',
    esicIpNumber: employee?.esicIpNumber ? String(employee.esicIpNumber).trim() : '',
    grossWages,
    pfWages: epfSubjectWages > 0 ? epfSubjectWages : pfWages,
    rawPfWages: pfWages,
    epsWages,
    edliWages,
    esicWages,
    paidDays,
    ncpDays,
    employeePf,
    employerEpf,
    eps: employerEps,
    employerEps,
    edli: employerEdli,
    employerEdli,
    employerAdminCharges,
    employeeEsic,
    employerEsic,
    refundOfAdvances: 0,
    reasonCode: paidDays === 0 ? '1' : ''
  };
}

/**
 * Validates PF-specific identifiers and contribution values.
 */
function validatePfRows(items, spec) {
  const errors = [];
  const uanRegex = new RegExp(spec.uanRegex || '^\\d{12}$');

  for (const { payroll, employee, row } of items) {
    if (!employee) {
      errors.push({ employeeId: payroll.employeeId, field: 'employee', message: `Employee master record missing for ${payroll.employeeId}.` });
      continue;
    }
    if (!row.employeeName) {
      errors.push({ employeeId: row.employeeId, field: 'employeeName', message: `Employee name is missing for ${row.employeeId}.` });
    }
    if (!row.uan) {
      errors.push({ employeeId: row.employeeId, field: 'uan', message: `Missing UAN for employee ${row.employeeId}. Statutory identifiers cannot be invented.` });
    } else if (!uanRegex.test(row.uan)) {
      errors.push({ employeeId: row.employeeId, field: 'uan', message: `Invalid UAN format '${row.uan}' for ${row.employeeId}. Expected 12 digits.` });
    }

    const numericChecks = [
      ['grossWages', row.grossWages],
      ['pfWages', row.pfWages],
      ['epsWages', row.epsWages],
      ['edliWages', row.edliWages],
      ['ncpDays', row.ncpDays],
      ['employeePf', row.employeePf],
      ['employerEpf', row.employerEpf],
      ['employerEps', row.employerEps],
      ['employerEdli', row.employerEdli]
    ];

    for (const [field, val] of numericChecks) {
      if (!Number.isFinite(val) || val < 0) {
        errors.push({ employeeId: row.employeeId, field, message: `Invalid ${field} value (${val}) for ${row.employeeId}.` });
      }
    }

    if (row.pfWages > 0 && row.employeePf === 0 && row.employerEpf === 0 && row.employerEps === 0) {
      errors.push({
        employeeId: row.employeeId,
        field: 'contributions',
        message: `PF wages (${row.pfWages}) present for ${row.employeeId} with zero employee/employer PF contributions.`
      });
    }
  }

  return errors;
}

/**
 * Validates ESIC-specific identifiers and contribution values.
 */
function validateEsicRows(items, spec) {
  const errors = [];
  const ipRegex = new RegExp(spec.ipNumberRegex || '^\\d{10}(\\d{7})?$');

  for (const { payroll, employee, row } of items) {
    if (!employee) {
      errors.push({ employeeId: payroll.employeeId, field: 'employee', message: `Employee master record missing for ${payroll.employeeId}.` });
      continue;
    }
    if (!row.employeeName) {
      errors.push({ employeeId: row.employeeId, field: 'employeeName', message: `Employee name is missing for ${row.employeeId}.` });
    }
    if (!row.esicIpNumber) {
      errors.push({ employeeId: row.employeeId, field: 'esicIpNumber', message: `Missing ESIC/IP number for employee ${row.employeeId}. Statutory identifiers cannot be invented.` });
    } else if (!ipRegex.test(row.esicIpNumber)) {
      errors.push({ employeeId: row.employeeId, field: 'esicIpNumber', message: `Invalid ESIC/IP number '${row.esicIpNumber}' for ${row.employeeId}. Expected 10 or 17 digits.` });
    }

    const numericChecks = [
      ['grossWages', row.grossWages],
      ['esicWages', row.esicWages],
      ['paidDays', row.paidDays],
      ['ncpDays', row.ncpDays],
      ['employeeEsic', row.employeeEsic],
      ['employerEsic', row.employerEsic]
    ];

    for (const [field, val] of numericChecks) {
      if (!Number.isFinite(val) || val < 0) {
        errors.push({ employeeId: row.employeeId, field, message: `Invalid ${field} value (${val}) for ${row.employeeId}.` });
      }
    }

    if (row.esicWages > 0 && row.employerEsic === 0) {
      errors.push({
        employeeId: row.employeeId,
        field: 'employerEsic',
        message: `ESIC wages (${row.esicWages}) present for ${row.employeeId} with zero employer ESIC contribution.`
      });
    }
  }

  return errors;
}

/**
 * Generates a download-ready PF or ESIC CSV dataset from FINALIZED payroll records
 * and logs an ExportBatch record.
 */
async function generateStatutoryExport({
  type,
  month,
  year,
  actor = { id: 'Administrator', role: 'ADMIN' },
  employeeId = null,
  variant = 'csv'
}) {
  const upperType = String(type || '').toUpperCase().trim();
  const numMonth = Number(month);
  const numYear = Number(year);

  const spec = await resolveExportSpec(upperType, numMonth, numYear);
  const finalizedItems = await fetchFinalizedPayrollForPeriod({
    type: upperType,
    month: numMonth,
    year: numYear,
    actor,
    employeeId
  });

  // Filter dataset by statutory applicability (PF vs ESIC)
  const scopedItems = finalizedItems
    .filter(({ payroll, employee }) => {
      if (upperType === 'PF') {
        const hasPfValues =
          (payroll.deductions?.employeePf ?? 0) > 0 ||
          (payroll.employerContributions?.pf?.total ?? 0) > 0;
        return employee ? employee.pfEligible !== false && hasPfValues : hasPfValues;
      }

      const isEsicFlag = payroll.statutoryDetails?.esic?.isEligible === true;
      const hasEsicValues =
        (payroll.deductions?.employeeEsic ?? 0) > 0 ||
        (payroll.employerContributions?.esic?.employerEsic ?? 0) > 0;
      return isEsicFlag || hasEsicValues;
    })
    .map(({ payroll, employee }) => ({
      payroll,
      employee,
      row: buildCanonicalRow(payroll, employee)
    }));

  if (scopedItems.length === 0) {
    const msg = `No ${upperType}-eligible finalized payroll records found for period ${numMonth}/${numYear}.`;
    await logExportBatch({
      type: upperType,
      month: numMonth,
      year: numYear,
      generatedBy: actor.id,
      generatedByRole: actor.role,
      recordCount: 0,
      status: 'FAILED',
      specification: {
        code: spec.code,
        name: spec.name,
        version: spec.version,
        delimiter: spec.delimiter
      },
      errorMessage: msg
    });
    throw new AppError(422, 'NO_ELIGIBLE_RECORDS_FOR_EXPORT', msg);
  }

  const validationErrors = upperType === 'PF'
    ? validatePfRows(scopedItems, spec)
    : validateEsicRows(scopedItems, spec);

  if (validationErrors.length > 0) {
    await logExportBatch({
      type: upperType,
      month: numMonth,
      year: numYear,
      generatedBy: actor.id,
      generatedByRole: actor.role,
      recordCount: scopedItems.length,
      status: 'FAILED',
      specification: {
        code: spec.code,
        name: spec.name,
        version: spec.version,
        delimiter: spec.delimiter
      },
      errorMessage: `${upperType} export validation failed for ${validationErrors.length} item(s).`,
      validationErrors
    });

    throw new AppError(
      422,
      'EXPORT_VALIDATION_FAILED',
      `${upperType} export validation failed. Missing or invalid statutory identifiers or contribution values.`,
      validationErrors
    );
  }

  const rows = scopedItems.map((i) => i.row);
  const useEcrRaw = upperType === 'PF' && String(variant).toLowerCase() === 'ecr_raw';
  const delimiter = useEcrRaw ? (spec.ecrSeparator || '#~#') : (spec.delimiter || ',');
  const csvContent = buildCsvFromSpec(rows, spec, {
    includeHeader: !useEcrRaw,
    delimiterOverride: delimiter
  });

  const totals = rows.reduce(
    (acc, r) => ({
      grossWages: safeSum(acc.grossWages, r.grossWages),
      pfWages: safeSum(acc.pfWages, r.pfWages),
      esicWages: safeSum(acc.esicWages, r.esicWages),
      ncpDays: acc.ncpDays + r.ncpDays,
      employeePf: safeSum(acc.employeePf, r.employeePf),
      employerEpf: safeSum(acc.employerEpf, r.employerEpf),
      eps: safeSum(acc.eps, r.eps),
      edli: safeSum(acc.edli, r.edli),
      employeeEsic: safeSum(acc.employeeEsic, r.employeeEsic),
      employerEsic: safeSum(acc.employerEsic, r.employerEsic)
    }),
    {
      grossWages: 0,
      pfWages: 0,
      esicWages: 0,
      ncpDays: 0,
      employeePf: 0,
      employerEpf: 0,
      eps: 0,
      edli: 0,
      employeeEsic: 0,
      employerEsic: 0
    }
  );

  const periodTag = `${numYear}_${String(numMonth).padStart(2, '0')}`;
  const fileExt = useEcrRaw ? 'txt' : 'csv';
  const fileName = `${upperType.toLowerCase()}_export_${periodTag}.${fileExt}`;

  const batch = await logExportBatch({
    type: upperType,
    month: numMonth,
    year: numYear,
    generatedBy: actor.id,
    generatedByRole: actor.role,
    recordCount: rows.length,
    status: 'GENERATED',
    format: useEcrRaw ? 'ECR_TEXT' : 'CSV',
    fileName,
    specification: {
      code: spec.code,
      name: spec.name,
      version: spec.version,
      delimiter
    },
    totals
  });

  return {
    batch,
    fileName,
    mimeType: useEcrRaw ? 'text/plain; charset=utf-8' : 'text/csv; charset=utf-8',
    csvContent,
    totals,
    records: rows,
    submittedToGovernmentPortal: false,
    submissionNotice: SUBMISSION_DISCLAIMER
  };
}

/**
 * Retrieves logged ExportBatch records filtered by type, month, year, or status.
 */
async function listExportBatches({ type, month, year, status } = {}) {
  if (isDbConnected()) {
    const filter = {};
    if (type) filter.type = String(type).toUpperCase().trim();
    if (month !== undefined) filter.month = Number(month);
    if (year !== undefined) filter.year = Number(year);
    if (status) filter.status = String(status).toUpperCase().trim();

    return ExportBatch.find(filter).sort({ generatedAt: -1 }).lean();
  }

  return inMemoryStore.findExportBatches({ type, month, year, status });
}

/**
 * Retrieves a single ExportBatch record by batchId.
 */
async function getExportBatchById(batchId) {
  let batch = null;
  if (isDbConnected()) {
    batch = await ExportBatch.findOne({ batchId }).lean();
    if (!batch && String(batchId).match(/^[0-9a-fA-F]{24}$/)) {
      batch = await ExportBatch.findById(batchId).lean();
    }
  } else {
    batch = inMemoryStore.findExportBatchById(batchId);
  }

  if (!batch) {
    throw new AppError(404, 'NOT_FOUND', `ExportBatch not found with ID: ${batchId}`);
  }
  return batch;
}

module.exports = {
  SUBMISSION_DISCLAIMER,
  formatCsvCell,
  buildCsvFromSpec,
  generateStatutoryExport,
  listExportBatches,
  getExportBatchById
};
