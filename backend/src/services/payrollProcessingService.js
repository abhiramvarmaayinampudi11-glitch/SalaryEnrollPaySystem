/**
 * Unified Payroll Processing Service
 *
 * Orchestrates and integrates:
 * 1. Employee profile retrieval & eligibility validation
 * 2. Active salary revision / structure lookup
 * 3. Dynamic statutory rule resolution for the period
 * 4. Attendance proration & monthly payable salary calculation (Monthly Salary Engine)
 * 5. Independent statutory contributions (EPF, EPS, EDLI, ESIC, PT, TDS)
 * 6. Non-statutory deductions (Advance recovery, other deductions)
 * 7. Take-home net salary & isolated employer CTC calculation
 * 8. Period uniqueness and concurrency protection (Compound unique index)
 * 9. Status locking guard: Recalculation allowed ONLY in 'DRAFT' status; rejects 'FINALIZED'/'PAID' with 409 Conflict
 * 10. Non-persisting preview calculation, monthly payroll aggregation, employee payroll history, and monthly finalization
 */

const mongoose = require('mongoose');
const MonthlyPayroll = require('../models/MonthlyPayroll');
const Employee = require('../models/Employee');
const SalaryStructure = require('../models/SalaryStructure');
const { resolveApplicableRule } = require('../controllers/statutoryRuleController');
const { calculateStatutoryContributions } = require('./statutoryContributionEngine');
const { calculateProfessionalTax, estimateTds } = require('./ptAndTaxCalculator');
const { round2, safeSum } = require('../utils/mathUtils');
const inMemoryStore = require('./inMemoryStore');
const { isDbConnected } = require('../config/database');
const { AppError } = require('../middleware/errorHandler');
const {
  verifyMonthlyPayroll,
  finalizeMonthlyPayrollLocked,
  transitionPayrollRecordStatus,
  reversePayrollRecord,
  reverseMonthlyPayroll,
  correctPayrollRecord,
  getPayrollAuditLogs,
  buildAuditEntry,
  persistAuditEntry
} = require('./payrollLockService');

/**
 * Shared helper: Computes a complete MonthlyPayroll payload from employee, salary structure,
 * statutory rule, and attendance/variable inputs without performing any persistence.
 */
async function computePayrollRecordPayload(input, { employee, salaryStructure, applicableRule, existing = null }) {
  const month = Number(input.month);
  const year = Number(input.year);
  const periodDate = new Date(year, month - 1, 15);
  const normalizedEmpId = String(employee.employeeId || input.employeeId || 'PREVIEW').toUpperCase().trim();

  // Extract Attendance & Normalize NCP Days
  const workingDays = input.workingDays ?? input.attendance?.workingDays ?? input.attendance?.totalDays ?? 30;
  const paidDays = input.paidDays ?? input.attendance?.paidDays ?? input.attendance?.presentDays;
  const ncpDays = input.ncpDays ?? input.attendance?.ncpDays ?? input.attendance?.unpaidLeaveDays ?? 0;
  const overtimeHours = input.overtimeHours ?? input.attendance?.overtimeHours ?? 0;
  const overtimeHourlyRate = input.overtimeHourlyRate ?? input.attendance?.overtimeHourlyRate ?? 0;
  const overtimeAmount = input.overtimeAmount ?? input.attendance?.overtimeAmount ?? input.variablePay?.overtimeAmount ?? 0;
  const bonus = input.bonus ?? input.variablePay?.bonus ?? 0;
  const advanceRecovery = input.advanceRecovery ?? input.deductions?.advanceRecovery ?? 0;
  const otherDeductions = input.otherDeductions ?? input.deductions?.otherDeductions ?? 0;
  const prorationMethod = input.prorationMethod || 'CALENDAR_DAYS';
  const targetStatus = input.status || (existing ? existing.status : 'DRAFT');

  const totalDays = Math.max(1, Number(workingDays) || 30);
  let effectivePaidDays;
  let effectiveNcpDays;

  if (paidDays !== undefined && paidDays !== null) {
    effectivePaidDays = Math.max(0, Math.min(totalDays, Number(paidDays)));
    effectiveNcpDays = Math.max(0, totalDays - effectivePaidDays);
  } else {
    effectiveNcpDays = Math.max(0, Math.min(totalDays, Number(ncpDays) || 0));
    effectivePaidDays = Math.max(0, totalDays - effectiveNcpDays);
  }

  const prorationDivisor = prorationMethod === 'FIXED_30' ? 30 : totalDays;
  const prorationRatio = Math.min(1, Math.max(0, round2(effectivePaidDays / prorationDivisor)));

  // Base Earnings from Salary Structure (Nominal vs Attendance Payable)
  const nomBasic = Math.max(0, Number(salaryStructure.basic) || 0);
  const nomDa = Math.max(0, Number(salaryStructure.da) || 0);
  const nomHra = Math.max(0, Number(salaryStructure.hra) || 0);
  const nomConveyance = Math.max(0, Number(salaryStructure.conveyance) || 0);
  const nomSpecial = Math.max(0, Number(salaryStructure.specialAllowance) || 0);
  const nomOther = Math.max(0, Number(salaryStructure.otherAllowances) || 0);

  const totalNominalAllowances = safeSum(nomHra, nomConveyance, nomSpecial, nomOther);
  const nominalMonthlySalary = safeSum(nomBasic, nomDa, totalNominalAllowances);

  const earnedBasic = round2(nomBasic * prorationRatio);
  const earnedDa = round2(nomDa * prorationRatio);
  const earnedHra = round2(nomHra * prorationRatio);
  const earnedConveyance = round2(nomConveyance * prorationRatio);
  const earnedSpecial = round2(nomSpecial * prorationRatio);
  const earnedOther = round2(nomOther * prorationRatio);
  const totalEarnedAllowances = safeSum(earnedHra, earnedConveyance, earnedSpecial, earnedOther);

  const attendancePayableSalary = safeSum(earnedBasic, earnedDa, totalEarnedAllowances);
  // NCP Adjustment Amount is reported for audit transparency, NEVER double-deducted
  const ncpAdjustmentAmount = round2(Math.max(0, nominalMonthlySalary - attendancePayableSalary));

  // Overtime and Bonus calculation
  const resolvedOt = Number(overtimeAmount) > 0
    ? round2(Number(overtimeAmount))
    : round2((Number(overtimeHours) || 0) * (Number(overtimeHourlyRate) || 0));
  const earnedBonus = Math.max(0, Number(bonus) || 0);

  // Gross Earnings = Basic + DA + Allowances + OT + Bonus
  const grossEarnings = safeSum(attendancePayableSalary, resolvedOt, earnedBonus);

  // Individual Statutory Eligibility Evaluation
  let age = input.age ?? employee.age ?? null;
  if (!age && employee.dateOfBirth) {
    const dob = new Date(employee.dateOfBirth);
    if (!isNaN(dob.getTime())) {
      age = Math.floor((periodDate - dob) / (365.25 * 24 * 60 * 60 * 1000));
    }
  }

  let isEpsEligible = true;
  if (age !== null && age !== undefined && Number(age) >= 58) {
    isEpsEligible = false;
  } else if (input.statutoryOptions?.isEpsEligible !== undefined) {
    isEpsEligible = input.statutoryOptions.isEpsEligible;
  } else if (employee.isEpsEligible !== undefined) {
    isEpsEligible = employee.isEpsEligible;
  }

  const isPfEligible = input.statutoryOptions?.pfEligible ?? input.statutoryOptions?.isPfEligible ?? employee.pfEligible ?? true;
  const capPfAtWageCeiling = input.statutoryOptions?.capPfAtWageCeiling ?? employee.capPfAtWageCeiling ?? true;
  const isEsicEligible = input.statutoryOptions?.esicEligible ?? input.statutoryOptions?.isEsicEligible ?? employee.esicEligible ?? null;
  const hasDisability = Boolean(input.statutoryOptions?.hasDisability ?? employee.hasDisability);
  const stateForPt = input.statutoryOptions?.stateForPt ?? employee.stateForPt ?? 'DEFAULT';

  // Statutory Calculations via Dedicated Engine
  const statutoryBreakdown = await calculateStatutoryContributions({
    employeeId: normalizedEmpId,
    age,
    isPfEligible,
    isEpsEligible,
    isEdliEligible: employee.isEdliEligible !== undefined ? employee.isEdliEligible : true,
    capPfAtWageCeiling,
    voluntaryPfRate: employee.voluntaryPfRate || null,
    isEsicEligible,
    hasDisability,
    workingDays: totalDays,
    paidDays: effectivePaidDays,
    ncpDays: effectiveNcpDays,
    basicSalary: nomBasic,
    da: nomDa,
    allowances: {
      hra: nomHra,
      conveyance: nomConveyance,
      specialAllowance: nomSpecial,
      otherAllowances: nomOther
    },
    overtimeAmount: resolvedOt,
    bonus: earnedBonus,
    payrollDate: periodDate,
    customRule: applicableRule
  });

  const employeePf = statutoryBreakdown.employeeDeductions?.epf || 0;
  const employerEpf = statutoryBreakdown.employerContributions?.pf?.epf || 0;
  const employerEps = statutoryBreakdown.employerContributions?.pf?.eps || 0;
  const employerEdli = statutoryBreakdown.employerContributions?.pf?.edli || 0;
  const employerAdminCharges = statutoryBreakdown.employerContributions?.pf?.adminCharges || 0;
  const totalEmployerPf = statutoryBreakdown.employerContributions?.pf?.total || round2(employerEpf + employerEps + employerEdli + employerAdminCharges);

  const employeeEsic = statutoryBreakdown.employeeDeductions?.esic || 0;
  const employerEsic = statutoryBreakdown.employerContributions?.esic?.employerEsic || 0;
  const totalEmployerContributions = statutoryBreakdown.employerContributions?.totalEmployerContributions || safeSum(totalEmployerPf, employerEsic);

  // Professional Tax & TDS Calculation
  const ptResult = calculateProfessionalTax(grossEarnings, stateForPt, {
    month,
    gender: employee.gender || input.statutoryOptions?.ptGender || 'MALE',
    customConfig: applicableRule
  });
  const professionalTax = ptResult.professionalTax ?? ptResult.taxAmount ?? 0;

  const enableTds = Boolean(employee.enableTds || input.enableTds || input.statutoryOptions?.enableTds);
  const customTds = input.statutoryOptions?.customTds;
  let tds = 0;
  let tdsDetails = null;
  if (customTds !== undefined && customTds !== null) {
    tds = Math.max(0, Number(customTds) || 0);
    tdsDetails = { mode: 'CUSTOM_OVERRIDE', monthlyTdsEstimate: tds };
  } else if (enableTds) {
    tdsDetails = estimateTds(grossEarnings, 0, { customConfig: applicableRule });
    tds = tdsDetails.monthlyTdsEstimate ?? tdsDetails.monthlyTds ?? 0;
  }

  // Deductions Breakdown & Net Take-Home Salary
  const numAdvance = Math.max(0, Number(advanceRecovery) || 0);
  const numOtherDeductions = Math.max(0, Number(otherDeductions) || 0);

  const totalDeductions = safeSum(
    employeePf,
    employeeEsic,
    professionalTax,
    tds,
    numAdvance,
    numOtherDeductions
  );

  const netSalary = round2(Math.max(0, grossEarnings - totalDeductions));

  // Employer CTC (Cost to Company) Isolation
  const monthlyCtc = round2(grossEarnings + totalEmployerContributions);
  const annualizedCtc = round2(monthlyCtc * 12);

  const employeeName = `${employee.firstName || ''} ${employee.lastName || ''}`.trim() || employee.name || normalizedEmpId;
  const version = existing ? (existing.version || 1) + 1 : 1;
  const recalculatedAt = existing ? new Date() : null;

  return {
    employee: employee._id || null,
    employeeId: normalizedEmpId,
    employeeName,
    department: employee.department || '',
    designation: employee.designation || '',
    month,
    year,

    attendance: {
      workingDays: totalDays,
      paidDays: effectivePaidDays,
      ncpDays: effectiveNcpDays,
      prorationRatio,
      overtimeHours: Number(overtimeHours) || 0,
      overtimeHourlyRate: Number(overtimeHourlyRate) || 0,
      overtimeAmount: resolvedOt,
      doubleNcpDeductionPrevented: true,
      totalDays,
      presentDays: effectivePaidDays,
      unpaidLeaveDays: effectiveNcpDays
    },

    salaryComparison: {
      nominalMonthlySalary,
      attendancePayableSalary,
      ncpAdjustmentAmount
    },

    earnings: {
      basic: earnedBasic,
      da: earnedDa,
      hra: earnedHra,
      conveyance: earnedConveyance,
      specialAllowance: earnedSpecial,
      otherAllowances: earnedOther,
      totalAllowances: totalEarnedAllowances,
      overtimeAmount: resolvedOt,
      bonus: earnedBonus,
      grossEarnings,
      grossSalary: grossEarnings
    },

    deductions: {
      employeePf,
      employeeEsic,
      professionalTax,
      tds,
      advanceRecovery: numAdvance,
      otherDeductions: numOtherDeductions,
      totalDeductions
    },

    netSalary,

    employerContributions: {
      pf: {
        epf: employerEpf,
        eps: employerEps,
        edli: employerEdli,
        adminCharges: employerAdminCharges,
        total: totalEmployerPf
      },
      esic: {
        employerEsic,
        total: employerEsic
      },
      totalEmployerContributions,
      totalEmployerContribution: totalEmployerContributions
    },

    costToCompany: {
      monthlyCtc,
      annualizedCtc
    },

    statutoryDetails: {
      pf: {
        pfWageSubjectToEpf: statutoryBreakdown.wageBreakdown?.pfWageSubjectToEpf ?? 0,
        pfWageSubjectToEps: statutoryBreakdown.wageBreakdown?.epsWages ?? 0,
        employeeContribution: employeePf,
        employerContribution: {
          epf: employerEpf,
          eps: employerEps,
          edli: employerEdli,
          adminCharges: employerAdminCharges,
          total: totalEmployerPf
        },
        ...statutoryBreakdown.eligibilitySummary
      },
      esic: {
        grossWages: grossEarnings,
        esicWages: statutoryBreakdown.wageBreakdown?.esicWages ?? grossEarnings,
        employeeContribution: employeeEsic,
        employerContribution: employerEsic,
        isEligible: statutoryBreakdown.eligibilitySummary?.isEsicCovered ?? false
      },
      pt: ptResult,
      tds: tdsDetails,
      statutoryBreakdown
    },

    statutoryRuleSnapshot: {
      ...statutoryBreakdown.ruleSnapshot,
      appliedAt: statutoryBreakdown.ruleSnapshot?.appliedAt || new Date().toISOString()
    },
    status: targetStatus,
    version,
    recalculatedAt,
    remarks: input.remarks || ''
  };
}

/**
 * Resolves employee and active salary structure by employeeId.
 */
async function loadEmployeeAndStructure(normalizedEmpId) {
  let employee = null;
  let salaryStructure = null;

  if (isDbConnected()) {
    employee = await Employee.findOne({ employeeId: normalizedEmpId }).lean();
    if (employee) {
      salaryStructure = await SalaryStructure.findOne({ employeeId: normalizedEmpId, isActive: true }).lean();
    }
  } else {
    employee = inMemoryStore.findEmployee({ employeeId: normalizedEmpId });
    if (employee) {
      salaryStructure = inMemoryStore.findSalaryStructure(normalizedEmpId);
    }
  }

  return { employee, salaryStructure };
}

/**
 * Aggregates totals across an array of MonthlyPayroll records.
 */
function aggregatePayrollTotals(records) {
  const statusCounts = { DRAFT: 0, PROCESSED: 0, FINALIZED: 0, PAID: 0 };
  let grossEarnings = 0;
  let totalDeductions = 0;
  let netSalary = 0;
  let employeePf = 0;
  let employeeEsic = 0;
  let professionalTax = 0;
  let tds = 0;
  let employerPf = 0;
  let employerEsic = 0;
  let totalEmployerContributions = 0;
  let monthlyCtc = 0;

  for (const rec of records) {
    const st = rec.status || 'DRAFT';
    if (statusCounts[st] !== undefined) statusCounts[st] += 1;

    grossEarnings = safeSum(grossEarnings, rec.earnings?.grossEarnings ?? rec.earnings?.grossSalary ?? 0);
    totalDeductions = safeSum(totalDeductions, rec.deductions?.totalDeductions ?? 0);
    netSalary = safeSum(netSalary, rec.netSalary ?? 0);
    employeePf = safeSum(employeePf, rec.deductions?.employeePf ?? 0);
    employeeEsic = safeSum(employeeEsic, rec.deductions?.employeeEsic ?? 0);
    professionalTax = safeSum(professionalTax, rec.deductions?.professionalTax ?? 0);
    tds = safeSum(tds, rec.deductions?.tds ?? 0);
    employerPf = safeSum(employerPf, rec.employerContributions?.pf?.total ?? 0);
    employerEsic = safeSum(employerEsic, rec.employerContributions?.esic?.total ?? 0);
    totalEmployerContributions = safeSum(
      totalEmployerContributions,
      rec.employerContributions?.totalEmployerContributions ?? rec.employerContributions?.totalEmployerContribution ?? 0
    );
    monthlyCtc = safeSum(monthlyCtc, rec.costToCompany?.monthlyCtc ?? 0);
  }

  return {
    statusCounts,
    totals: {
      grossEarnings,
      totalDeductions,
      netSalary,
      employeePf,
      employeeEsic,
      professionalTax,
      tds,
      employerPf,
      employerEsic,
      totalEmployerContributions,
      monthlyCtc
    }
  };
}

/**
 * Processes and persists monthly payroll for a single employee.
 */
async function processEmployeePayroll(input, options = {}) {
  const normalizedEmpId = String(input.employeeId || '').toUpperCase().trim();
  if (!normalizedEmpId) {
    throw new AppError(400, 'VALIDATION_ERROR', 'employeeId is required.');
  }

  const month = Number(input.month);
  const year = Number(input.year);

  if (!Number.isInteger(month) || month < 1 || month > 12) {
    throw new AppError(400, 'VALIDATION_ERROR', 'month is required and must be an integer between 1 and 12.');
  }

  if (!Number.isInteger(year) || year < 2000) {
    throw new AppError(400, 'VALIDATION_ERROR', 'year is required and must be a valid 4-digit year >= 2000.');
  }

  // Recalculation Guard: Verify existing record status
  let existing = null;
  if (isDbConnected()) {
    existing = await MonthlyPayroll.findOne({ employeeId: normalizedEmpId, month, year }).lean();
  } else {
    existing = inMemoryStore.payrollRecords.get(`${normalizedEmpId}_${year}_${month}`) || null;
  }

  if (existing) {
    const currentStatus = existing.status || 'DRAFT';
    if (currentStatus !== 'DRAFT' && !options.allowControlledOverwrite && !options.forceRecalculate) {
      throw new AppError(
        409,
        'RECALCULATION_LOCKED',
        `Recalculation rejected: Payroll record for employee ${normalizedEmpId} for period ${month}/${year} is locked in '${currentStatus}' status. Only records in 'DRAFT' status can be recalculated.`
      );
    }
  }

  const { employee, salaryStructure } = await loadEmployeeAndStructure(normalizedEmpId);

  if (!employee) {
    throw new AppError(404, 'NOT_FOUND', `Employee with ID ${normalizedEmpId} not found. Please enroll employee first.`);
  }

  if (!salaryStructure) {
    throw new AppError(400, 'MISSING_SALARY_STRUCTURE', `Active salary structure not defined for employee ${normalizedEmpId}.`);
  }

  const periodDate = new Date(year, month - 1, 15);
  const applicableRule = await resolveApplicableRule(periodDate);

  if (!applicableRule) {
    throw new AppError(
      422,
      'NO_APPLICABLE_STATUTORY_RULE',
      `No applicable statutory rule found for payroll period ${month}/${year}. Please configure an effective statutory rule before running payroll.`
    );
  }

  const basePayload = await computePayrollRecordPayload(input, {
    employee,
    salaryStructure,
    applicableRule,
    existing
  });

  const actor = options.actor || { id: 'System', role: 'SYSTEM' };
  const auditEntry = !options.allowControlledOverwrite
    ? buildAuditEntry({
        payrollRecordId: existing?._id || null,
        employeeId: normalizedEmpId,
        month,
        year,
        action: existing ? 'PAYROLL_RECALCULATED' : 'PAYROLL_PROCESSED',
        fromStatus: existing ? existing.status : null,
        toStatus: basePayload.status,
        actor,
        reason: input.remarks || (existing ? 'Draft recalculation' : 'Initial payroll processing'),
        lockVersion: existing ? (existing.lockVersion || 1) + 1 : 1
      })
    : null;

  const recordPayload = {
    ...basePayload,
    ...(options.extraFields || {}),
    ...(auditEntry
      ? { auditLogs: [...(existing?.auditLogs || []), auditEntry] }
      : {})
  };

  // Persistence with Concurrency Protection & Transactions
  if (isDbConnected()) {
    let savedRecord;
    let session = null;

    try {
      session = await mongoose.startSession();
      session.startTransaction();
    } catch (_) {
      session = null;
    }

    try {
      if (existing) {
        const matchCondition = options.allowControlledOverwrite
          ? { _id: existing._id, lockVersion: existing.lockVersion || 1 }
          : { _id: existing._id, status: 'DRAFT' };

        savedRecord = await MonthlyPayroll.findOneAndUpdate(
          matchCondition,
          {
            ...recordPayload,
            ...(options.extraFields ? {} : { lockVersion: (existing.lockVersion || 1) + 1 })
          },
          { new: true, session: session || undefined }
        );

        if (!savedRecord) {
          throw new AppError(
            409,
            'RECALCULATION_LOCKED',
            `Recalculation conflict: Payroll record for employee ${normalizedEmpId} for period ${month}/${year} is locked or modified concurrently.`
          );
        }
      } else if (session) {
        const created = await MonthlyPayroll.create([recordPayload], { session });
        savedRecord = created[0];
      } else {
        savedRecord = await MonthlyPayroll.create(recordPayload);
      }

      if (session) await session.commitTransaction();
    } catch (dbErr) {
      if (session) {
        try { await session.abortTransaction(); } catch (_) {}
      }

      if (dbErr.code === 11000) {
        throw new AppError(
          409,
          'DUPLICATE_ENTITY',
          `Duplicate payroll record: A record already exists for employee ${normalizedEmpId} for period ${month}/${year}.`
        );
      }
      throw dbErr;
    } finally {
      if (session) {
        try { await session.endSession(); } catch (_) {}
      }
    }

    if (auditEntry) {
      auditEntry.payrollRecordId = String(savedRecord._id);
      await persistAuditEntry(auditEntry);
    }

    return {
      record: savedRecord,
      isRecalculation: Boolean(existing)
    };
  }

  const savedMemRecord = inMemoryStore.savePayrollRecord(recordPayload, options);
  if (auditEntry) {
    auditEntry.payrollRecordId = String(savedMemRecord._id);
    await persistAuditEntry(auditEntry);
  }
  return {
    record: savedMemRecord,
    isRecalculation: Boolean(existing)
  };
}

/**
 * Non-persisting calculation preview for an enrolled employee or an inline salary structure.
 */
async function previewPayrollCalculation(input) {
  const now = new Date();
  const month = input.month !== undefined ? Number(input.month) : (now.getMonth() + 1);
  const year = input.year !== undefined ? Number(input.year) : now.getFullYear();

  let employee = null;
  let salaryStructure = input.salaryStructure || null;

  if (input.employeeId) {
    const normalizedEmpId = String(input.employeeId).toUpperCase().trim();
    const loaded = await loadEmployeeAndStructure(normalizedEmpId);
    if (!loaded.employee) {
      throw new AppError(404, 'NOT_FOUND', `Employee with ID ${normalizedEmpId} not found.`);
    }
    employee = loaded.employee;
    salaryStructure = salaryStructure || loaded.salaryStructure;
    if (!salaryStructure) {
      throw new AppError(400, 'MISSING_SALARY_STRUCTURE', `Active salary structure not defined for employee ${normalizedEmpId}.`);
    }
  } else {
    employee = {
      employeeId: 'PREVIEW_EMP',
      firstName: 'Preview',
      lastName: 'Employee',
      department: input.department || 'Preview',
      designation: input.designation || 'Staff',
      pfEligible: input.statutoryOptions?.pfEligible ?? true,
      capPfAtWageCeiling: input.statutoryOptions?.capPfAtWageCeiling ?? true,
      esicEligible: input.statutoryOptions?.esicEligible ?? null,
      hasDisability: Boolean(input.statutoryOptions?.hasDisability),
      stateForPt: input.statutoryOptions?.stateForPt || 'DEFAULT'
    };
  }

  const periodDate = input.effectiveDate ? new Date(input.effectiveDate) : new Date(year, month - 1, 15);
  const applicableRule = await resolveApplicableRule(periodDate);

  if (!applicableRule) {
    throw new AppError(
      422,
      'NO_APPLICABLE_STATUTORY_RULE',
      `No applicable statutory rule found for payroll period ${month}/${year}.`
    );
  }

  const computed = await computePayrollRecordPayload(
    { ...input, month, year, status: 'PREVIEW' },
    { employee, salaryStructure, applicableRule, existing: null }
  );

  return {
    isPreview: true,
    persisted: false,
    ...computed
  };
}

/**
 * Batch processes monthly payroll for multiple employees.
 */
async function processPayrollBatch(batchInput, options = {}) {
  const { employees = [], month, year, workingDays = 30 } = batchInput;

  if (!Array.isArray(employees) || employees.length === 0) {
    throw new AppError(400, 'VALIDATION_ERROR', 'employees must be a non-empty array of employee payroll records.');
  }

  const results = {
    total: employees.length,
    processed: 0,
    successful: [],
    failed: []
  };

  for (const empItem of employees) {
    const mergedInput = {
      month,
      year,
      workingDays,
      ...empItem
    };

    try {
      const outcome = await processEmployeePayroll(mergedInput, options);
      results.successful.push({
        employeeId: outcome.record.employeeId,
        recordId: outcome.record._id,
        grossEarnings: outcome.record.earnings.grossEarnings,
        netSalary: outcome.record.netSalary,
        status: outcome.record.status,
        version: outcome.record.version,
        isRecalculation: outcome.isRecalculation
      });
      results.processed += 1;
    } catch (err) {
      results.failed.push({
        employeeId: empItem.employeeId || 'UNKNOWN',
        error: err.message,
        code: err.code || 'PROCESSING_ERROR',
        status: err.status || 500
      });
    }
  }

  return results;
}

/**
 * Retrieves monthly payroll summary and records for a given month and year.
 */
async function getMonthlyPayrollSummary({ month, year, department, status }) {
  const numMonth = Number(month);
  const numYear = Number(year);

  let records = [];
  if (isDbConnected()) {
    const filter = { month: numMonth, year: numYear };
    if (department) filter.department = new RegExp(`^${department.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`, 'i');
    if (status) filter.status = status.toUpperCase().trim();
    records = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
  } else {
    records = inMemoryStore.findPayrollRecords({ month: numMonth, year: numYear, status });
    if (department) {
      const deptLower = department.trim().toLowerCase();
      records = records.filter((r) => (r.department || '').toLowerCase() === deptLower);
    }
    records.sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId)));
  }

  const { statusCounts, totals } = aggregatePayrollTotals(records);
  const isPeriodFinalized =
    records.length > 0 &&
    records.every((r) => r.status === 'FINALIZED' || r.status === 'PAID');

  return {
    period: { month: numMonth, year: numYear },
    totalEmployees: records.length,
    statusCounts,
    isPeriodFinalized,
    totals,
    records
  };
}

/**
 * Retrieves payroll history and summary for a specific employee.
 */
async function getEmployeePayrollHistory({ employeeId, month, year, status }) {
  const normalizedEmpId = String(employeeId || '').toUpperCase().trim();
  const { employee } = await loadEmployeeAndStructure(normalizedEmpId);

  let records = [];
  if (isDbConnected()) {
    const filter = { employeeId: normalizedEmpId };
    if (month !== undefined) filter.month = Number(month);
    if (year !== undefined) filter.year = Number(year);
    if (status) filter.status = status.toUpperCase().trim();
    records = await MonthlyPayroll.find(filter).sort({ year: -1, month: -1 }).lean();
  } else {
    records = inMemoryStore.findPayrollRecords({
      employeeId: normalizedEmpId,
      month,
      year,
      status
    }).sort((a, b) => (b.year - a.year) || (b.month - a.month));
  }

  if (!employee && records.length === 0) {
    throw new AppError(404, 'NOT_FOUND', `Employee not found with ID: ${employeeId}`);
  }

  const { statusCounts, totals } = aggregatePayrollTotals(records);

  return {
    employee: employee
      ? {
          employeeId: employee.employeeId,
          firstName: employee.firstName,
          lastName: employee.lastName,
          fullName: `${employee.firstName || ''} ${employee.lastName || ''}`.trim(),
          department: employee.department,
          designation: employee.designation
        }
      : {
          employeeId: normalizedEmpId,
          fullName: records[0]?.employeeName || normalizedEmpId,
          department: records[0]?.department || '',
          designation: records[0]?.designation || ''
        },
    count: records.length,
    statusCounts,
    summary: totals,
    records
  };
}

/**
 * Finalizes all DRAFT / PROCESSED payroll records for a given month and year.
 */
async function finalizeMonthlyPayroll({ month, year, employeeIds, finalizedBy = 'Administrator', actor = null, remarks, expectedLockVersion }) {
  const effectiveActor = actor || { id: finalizedBy, role: 'ADMIN' };
  const result = await finalizeMonthlyPayrollLocked({
    month,
    year,
    employeeIds,
    actor: effectiveActor,
    remarks,
    expectedLockVersion
  });

  const { statusCounts, totals } = aggregatePayrollTotals(result.records);

  return {
    ...result,
    statusCounts,
    totals
  };
}

/**
 * Updates the workflow status of a payroll record under strict lock & state machine rules.
 */
async function updatePayrollStatus(recordId, newStatus, { actor, reason, expectedLockVersion } = {}) {
  return transitionPayrollRecordStatus({
    recordId,
    targetStatus: newStatus,
    actor,
    reason,
    expectedLockVersion
  });
}

module.exports = {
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
  correctPayrollRecord: (args) => correctPayrollRecord({ ...args, recalculateFn: processEmployeePayroll }),
  getPayrollAuditLogs,
  aggregatePayrollTotals
};
