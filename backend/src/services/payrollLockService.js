/**
 * Payroll Finalization, Lock Management, Verification, Reversal & Audit Service
 *
 * Enforces:
 * - Strict status state machine: DRAFT, PROCESSED, FINALIZED, REVERSED, PAID
 * - Pre-finalization verification of calculations, employee records, duplicates, statutory math & salary values
 * - Immutable statutoryRuleSnapshot preservation across finalization and reversal
 * - Atomic concurrency locking (per-period & per-record async mutex + optimistic lockVersion)
 * - Controlled reversals and corrections requiring authorization and audit reasons
 * - Append-only audit logs (both embedded on MonthlyPayroll and in PayrollAuditLog)
 */

const crypto = require('crypto');
const MonthlyPayroll = require('../models/MonthlyPayroll');
const PayrollAuditLog = require('../models/PayrollAuditLog');
const Employee = require('../models/Employee');
const SalaryStructure = require('../models/SalaryStructure');
const inMemoryStore = require('./inMemoryStore');
const { isDbConnected } = require('../config/database');
const { round2, roundNearest, roundUp, safeSum } = require('../utils/mathUtils');
const { AppError } = require('../middleware/errorHandler');

const LOCKED_STATUSES = new Set(['FINALIZED', 'REVERSED', 'PAID']);

const ALLOWED_NORMAL_TRANSITIONS = Object.freeze({
  DRAFT: new Set(['PROCESSED', 'FINALIZED']),
  PROCESSED: new Set(['DRAFT', 'FINALIZED']),
  FINALIZED: new Set(['PAID']),
  REVERSED: new Set([]),
  PAID: new Set([])
});

// In-process async lock queue to prevent concurrent finalization/transition races
const activeLocks = new Map();

async function withLock(lockKey, task) {
  const prev = activeLocks.get(lockKey) || Promise.resolve();
  let release;
  const current = new Promise((resolve) => {
    release = resolve;
  });
  activeLocks.set(lockKey, current);

  await prev;
  try {
    return await task();
  } finally {
    release();
    if (activeLocks.get(lockKey) === current) {
      activeLocks.delete(lockKey);
    }
  }
}

function buildAuditEntry({
  payrollRecordId = null,
  employeeId,
  month,
  year,
  action,
  fromStatus = null,
  toStatus = null,
  actor = {},
  reason = '',
  lockVersion = 1,
  metadata = {}
}) {
  return {
    eventId: `AUD_${Date.now()}_${crypto.randomBytes(4).toString('hex')}`,
    payrollRecordId: payrollRecordId ? String(payrollRecordId) : null,
    employeeId: String(employeeId || 'BATCH').toUpperCase().trim(),
    month: Number(month),
    year: Number(year),
    action,
    fromStatus,
    toStatus,
    actorId: String(actor.id || actor.name || 'System'),
    actorRole: String(actor.role || 'SYSTEM'),
    reason: String(reason || ''),
    lockVersion,
    metadata,
    timestamp: new Date()
  };
}

async function persistAuditEntry(entry) {
  if (isDbConnected()) {
    await PayrollAuditLog.create(entry);
    return entry;
  }
  return inMemoryStore.appendAuditLog(entry);
}

/**
 * Verifies all employee records, duplicates, salary values, accounting invariants,
 * and statutory calculations prior to finalization.
 */
async function verifyRecordsForFinalization(records, { month, year }) {
  const issues = [];
  const seenEmployeeIds = new Set();

  // Check across all period records for duplicate employeeId entries
  let allPeriodRecords = records;
  if (isDbConnected()) {
    allPeriodRecords = await MonthlyPayroll.find({ month: Number(month), year: Number(year) }).lean();
  } else {
    allPeriodRecords = inMemoryStore.findPayrollRecords({ month: Number(month), year: Number(year) });
  }

  const periodEmployeeCounts = new Map();
  for (const r of allPeriodRecords) {
    const empId = String(r.employeeId || '').toUpperCase().trim();
    periodEmployeeCounts.set(empId, (periodEmployeeCounts.get(empId) || 0) + 1);
  }

  for (const [empId, count] of periodEmployeeCounts.entries()) {
    if (count > 1) {
      issues.push({
        employeeId: empId,
        code: 'DUPLICATE_PAYROLL_RECORD',
        message: `Duplicate payroll records (${count}) found for employee ${empId} in period ${month}/${year}.`
      });
    }
  }

  if (issues.some((i) => i.code === 'DUPLICATE_PAYROLL_RECORD')) {
    return { valid: false, hasDuplicates: true, issues };
  }

  for (const rec of records) {
    const empId = String(rec.employeeId || '').toUpperCase().trim();

    if (seenEmployeeIds.has(empId)) {
      issues.push({
        employeeId: empId,
        code: 'DUPLICATE_PAYROLL_RECORD',
        message: `Duplicate payroll entry in finalization batch for employee ${empId}.`
      });
      continue;
    }
    seenEmployeeIds.add(empId);

    // 1. Employee record & active salary structure check
    let employee = null;
    let salaryStructure = null;
    if (isDbConnected()) {
      employee = await Employee.findOne({ employeeId: empId }).lean();
      salaryStructure = employee
        ? await SalaryStructure.findOne({ employeeId: empId, isActive: true }).lean()
        : null;
    } else {
      employee = inMemoryStore.findEmployee({ employeeId: empId });
      salaryStructure = employee ? inMemoryStore.findSalaryStructure(empId) : null;
    }

    if (!employee) {
      issues.push({
        employeeId: empId,
        code: 'MISSING_EMPLOYEE',
        message: `Employee record ${empId} does not exist.`
      });
      continue;
    }

    if (employee.isActive === false) {
      issues.push({
        employeeId: empId,
        code: 'INACTIVE_EMPLOYEE',
        message: `Employee ${empId} is inactive and cannot be finalized.`
      });
    }

    if (!salaryStructure || typeof salaryStructure.basic !== 'number' || salaryStructure.basic < 0) {
      issues.push({
        employeeId: empId,
        code: 'MISSING_SALARY_STRUCTURE',
        message: `Active salary structure missing or invalid for employee ${empId}.`
      });
    }

    // 2. Period & attendance bounds check
    if (Number(rec.month) !== Number(month) || Number(rec.year) !== Number(year)) {
      issues.push({
        employeeId: empId,
        code: 'PERIOD_MISMATCH',
        message: `Record period ${rec.month}/${rec.year} does not match target ${month}/${year}.`
      });
    }

    const att = rec.attendance || {};
    const workingDays = Number(att.workingDays);
    const paidDays = Number(att.paidDays);
    const ncpDays = Number(att.ncpDays ?? 0);

    if (!Number.isFinite(workingDays) || workingDays <= 0 || workingDays > 31) {
      issues.push({ employeeId: empId, code: 'INVALID_ATTENDANCE', message: `Invalid workingDays (${att.workingDays}) for ${empId}.` });
    }
    if (!Number.isFinite(paidDays) || paidDays < 0 || paidDays > workingDays) {
      issues.push({ employeeId: empId, code: 'INVALID_ATTENDANCE', message: `Invalid paidDays (${att.paidDays}) for ${empId}.` });
    }
    if (!Number.isFinite(ncpDays) || ncpDays < 0 || paidDays + ncpDays > workingDays + 0.001) {
      issues.push({ employeeId: empId, code: 'INVALID_ATTENDANCE', message: `paidDays + ncpDays exceeds workingDays for ${empId}.` });
    }

    // 3. Salary values & accounting integrity check
    const e = rec.earnings || {};
    const d = rec.deductions || {};
    const ec = rec.employerContributions || {};

    const earningParts = [e.basic, e.da, e.hra, e.conveyance, e.specialAllowance, e.otherAllowances, e.overtimeAmount, e.bonus];
    if (earningParts.some((v) => !Number.isFinite(Number(v ?? 0)) || Number(v ?? 0) < 0)) {
      issues.push({ employeeId: empId, code: 'INVALID_EARNINGS', message: `Negative or non-numeric earning value for ${empId}.` });
    }

    const expectedAllowances = safeSum(e.hra || 0, e.conveyance || 0, e.specialAllowance || 0, e.otherAllowances || 0);
    const expectedGross = safeSum(e.basic || 0, e.da || 0, expectedAllowances, e.overtimeAmount || 0, e.bonus || 0);
    const grossEarnings = Number(e.grossEarnings ?? e.grossSalary);

    if (!Number.isFinite(grossEarnings) || grossEarnings < 0 || Math.abs(grossEarnings - expectedGross) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'GROSS_MISMATCH',
        message: `Gross earnings mismatch for ${empId}: stored ${grossEarnings}, expected ${expectedGross}.`
      });
    }

    const dedParts = [d.employeePf, d.employeeEsic, d.professionalTax, d.tds, d.advanceRecovery, d.otherDeductions];
    if (dedParts.some((v) => !Number.isFinite(Number(v ?? 0)) || Number(v ?? 0) < 0)) {
      issues.push({ employeeId: empId, code: 'INVALID_DEDUCTIONS', message: `Negative or non-numeric deduction value for ${empId}.` });
    }

    const expectedDeductions = safeSum(
      d.employeePf || 0,
      d.employeeEsic || 0,
      d.professionalTax || 0,
      d.tds || 0,
      d.advanceRecovery || 0,
      d.otherDeductions || 0
    );
    const totalDeductions = Number(d.totalDeductions);

    if (!Number.isFinite(totalDeductions) || totalDeductions < 0 || Math.abs(totalDeductions - expectedDeductions) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'DEDUCTIONS_MISMATCH',
        message: `Total deductions mismatch for ${empId}: stored ${totalDeductions}, expected ${expectedDeductions}.`
      });
    }

    const netSalary = Number(rec.netSalary);
    if (!Number.isFinite(netSalary) || netSalary < 0) {
      issues.push({ employeeId: empId, code: 'INVALID_NET_SALARY', message: `Invalid netSalary (${rec.netSalary}) for ${empId}.` });
    } else if (totalDeductions > grossEarnings + 0.05) {
      issues.push({
        employeeId: empId,
        code: 'NEGATIVE_NET_SALARY',
        message: `Deductions (${totalDeductions}) exceed gross earnings (${grossEarnings}) for ${empId}.`
      });
    } else if (Math.abs(round2(grossEarnings - totalDeductions) - netSalary) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'NET_SALARY_MISMATCH',
        message: `Net salary integrity failure for ${empId}: ${grossEarnings} - ${totalDeductions} !== ${netSalary}.`
      });
    }

    // 4. Statutory rule snapshot & statutory math verification
    const snap = rec.statutoryRuleSnapshot;
    if (!snap || !snap.ruleCode || !snap.pf || !snap.esic) {
      issues.push({
        employeeId: empId,
        code: 'MISSING_STATUTORY_SNAPSHOT',
        message: `Missing statutoryRuleSnapshot for ${empId}.`
      });
      continue;
    }

    const pfObj = ec.pf || {};
    const expectedEmployerPf = safeSum(pfObj.epf || 0, pfObj.eps || 0, pfObj.edli || 0, pfObj.adminCharges || 0);
    if (Math.abs((pfObj.total || 0) - expectedEmployerPf) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'STATUTORY_PF_MISMATCH',
        message: `Employer PF subtotal mismatch for ${empId}.`
      });
    }

    const esicObj = ec.esic || {};
    const expectedTotalEmployer = safeSum(pfObj.total || 0, esicObj.total || 0);
    const storedTotalEmployer = Number(ec.totalEmployerContributions ?? ec.totalEmployerContribution ?? 0);
    if (Math.abs(storedTotalEmployer - expectedTotalEmployer) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'STATUTORY_EMPLOYER_TOTAL_MISMATCH',
        message: `Employer statutory contribution total mismatch for ${empId}.`
      });
    }

    const expectedCtc = round2(grossEarnings + storedTotalEmployer);
    const storedCtc = Number(rec.costToCompany?.monthlyCtc ?? 0);
    if (Math.abs(storedCtc - expectedCtc) > 0.05) {
      issues.push({
        employeeId: empId,
        code: 'CTC_MISMATCH',
        message: `Monthly CTC mismatch for ${empId}: stored ${storedCtc}, expected ${expectedCtc}.`
      });
    }

    // Verify employee PF eligibility & statutory formula against snapshot
    if (employee.pfEligible === false && ((d.employeePf || 0) > 0 || (pfObj.total || 0) > 0)) {
      issues.push({
        employeeId: empId,
        code: 'STATUTORY_ELIGIBILITY_MISMATCH',
        message: `Employee ${empId} is marked pfEligible=false but has non-zero PF amounts.`
      });
    } else if (employee.pfEligible !== false && rec.statutoryDetails?.pf?.pfWageSubjectToEpf !== undefined) {
      const subjectWage = Number(rec.statutoryDetails.pf.pfWageSubjectToEpf);
      const expectedEmpPf = roundNearest(subjectWage * Number(snap.pf.employeeRate ?? 0.12));
      if (Math.abs((d.employeePf || 0) - expectedEmpPf) > 1) {
        issues.push({
          employeeId: empId,
          code: 'STATUTORY_PF_CALC_MISMATCH',
          message: `Employee PF (${d.employeePf}) disagrees with snapshot rate calculation (${expectedEmpPf}) for ${empId}.`
        });
      }
    }

    if (rec.statutoryDetails?.esic?.isEligible && rec.statutoryDetails?.esic?.esicWages !== undefined) {
      const esicWages = Number(rec.statutoryDetails.esic.esicWages);
      const expectedEmployerEsic = roundUp(esicWages * Number(snap.esic.employerRate ?? 0.0325));
      if (Math.abs((esicObj.employerEsic || 0) - expectedEmployerEsic) > 1) {
        issues.push({
          employeeId: empId,
          code: 'STATUTORY_ESIC_CALC_MISMATCH',
          message: `Employer ESIC (${esicObj.employerEsic}) disagrees with snapshot rate calculation (${expectedEmployerEsic}) for ${empId}.`
        });
      }
    }
  }

  return {
    valid: issues.length === 0,
    hasDuplicates: false,
    issues
  };
}

/**
 * Dry-run verification check for a payroll month/year.
 */
async function verifyMonthlyPayroll({ month, year, employeeIds = null }) {
  const numMonth = Number(month);
  const numYear = Number(year);
  const normalizedIds = Array.isArray(employeeIds) && employeeIds.length > 0
    ? employeeIds.map((id) => String(id).toUpperCase().trim())
    : null;

  let records = [];
  if (isDbConnected()) {
    const filter = { month: numMonth, year: numYear };
    if (normalizedIds) filter.employeeId = { $in: normalizedIds };
    records = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
  } else {
    records = inMemoryStore.findPayrollRecords({ month: numMonth, year: numYear });
    if (normalizedIds) {
      const set = new Set(normalizedIds);
      records = records.filter((r) => set.has(r.employeeId));
    }
  }

  if (records.length === 0) {
    throw new AppError(404, 'NO_PAYROLL_RECORDS', `No payroll records found for period ${numMonth}/${numYear}.`);
  }

  const verification = await verifyRecordsForFinalization(records, { month: numMonth, year: numYear });
  return {
    period: { month: numMonth, year: numYear },
    checkedCount: records.length,
    verified: verification.valid,
    issues: verification.issues
  };
}

/**
 * Finalizes eligible DRAFT/PROCESSED records for a month/year under an atomic period lock.
 */
async function finalizeMonthlyPayrollLocked({
  month,
  year,
  employeeIds = null,
  actor = { id: 'Administrator', role: 'ADMIN' },
  remarks,
  expectedLockVersion
}) {
  const numMonth = Number(month);
  const numYear = Number(year);
  const lockKey = `period_${numYear}_${numMonth}`;

  return withLock(lockKey, async () => {
    const normalizedIds = Array.isArray(employeeIds) && employeeIds.length > 0
      ? employeeIds.map((id) => String(id).toUpperCase().trim())
      : null;

    let records = [];
    if (isDbConnected()) {
      const filter = { month: numMonth, year: numYear };
      if (normalizedIds) filter.employeeId = { $in: normalizedIds };
      records = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
    } else {
      records = inMemoryStore.findPayrollRecords({ month: numMonth, year: numYear });
      if (normalizedIds) {
        const idSet = new Set(normalizedIds);
        records = records.filter((r) => idSet.has(r.employeeId));
      }
      records.sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId)));
    }

    if (records.length === 0) {
      throw new AppError(404, 'NO_PAYROLL_RECORDS', `No payroll records found for period ${numMonth}/${numYear}.`);
    }

    const eligibleRecords = records.filter((r) => r.status === 'DRAFT' || r.status === 'PROCESSED');
    const alreadyLockedCount = records.length - eligibleRecords.length;

    if (eligibleRecords.length === 0) {
      throw new AppError(
        409,
        'ALREADY_FINALIZED',
        `All ${records.length} payroll record(s) for period ${numMonth}/${numYear} are already locked (${records[0].status}).`
      );
    }

    if (expectedLockVersion !== undefined) {
      const mismatch = eligibleRecords.find((r) => (r.lockVersion || 1) !== Number(expectedLockVersion));
      if (mismatch) {
        throw new AppError(
          409,
          'CONCURRENT_MODIFICATION',
          `Concurrent update conflict on ${mismatch.employeeId}: expected lockVersion ${expectedLockVersion}, found ${mismatch.lockVersion || 1}.`
        );
      }
    }

    // Pre-finalization verification
    const verification = await verifyRecordsForFinalization(eligibleRecords, { month: numMonth, year: numYear });
    if (!verification.valid) {
      await persistAuditEntry(
        buildAuditEntry({
          employeeId: 'BATCH',
          month: numMonth,
          year: numYear,
          action: 'FINALIZATION_VERIFICATION_FAILED',
          actor,
          reason: 'Pre-finalization verification checks failed',
          metadata: { issueCount: verification.issues.length, issues: verification.issues }
        })
      );

      if (verification.hasDuplicates) {
        throw new AppError(
          409,
          'DUPLICATE_PAYROLL_RECORD',
          'Finalization blocked: Duplicate payroll records detected for the period.',
          verification.issues
        );
      }

      throw new AppError(
        422,
        'PRE_FINALIZATION_VERIFICATION_FAILED',
        'Pre-finalization verification failed. Resolve all calculation, employee, or statutory issues before finalizing.',
        verification.issues
      );
    }

    const finalizedAt = new Date();
    const finalizedBy = String(actor.id || actor.name || 'Administrator');
    let updatedRecords = [];

    if (isDbConnected()) {
      for (const rec of eligibleRecords) {
        const nextLockVersion = (rec.lockVersion || 1) + 1;
        const auditEntry = buildAuditEntry({
          payrollRecordId: rec._id,
          employeeId: rec.employeeId,
          month: numMonth,
          year: numYear,
          action: 'PAYROLL_FINALIZED',
          fromStatus: rec.status,
          toStatus: 'FINALIZED',
          actor,
          reason: remarks || 'Monthly payroll finalized',
          lockVersion: nextLockVersion,
          metadata: {
            grossEarnings: rec.earnings?.grossEarnings,
            netSalary: rec.netSalary,
            ruleCode: rec.statutoryRuleSnapshot?.ruleCode,
            ruleVersion: rec.statutoryRuleSnapshot?.version
          }
        });

        // Conditional atomic update guarding status and lockVersion
        const updated = await MonthlyPayroll.findOneAndUpdate(
          {
            _id: rec._id,
            status: { $in: ['DRAFT', 'PROCESSED'] },
            lockVersion: rec.lockVersion || 1
          },
          {
            $set: {
              status: 'FINALIZED',
              isLocked: true,
              finalizedAt,
              finalizedBy,
              lockVersion: nextLockVersion,
              ...(remarks !== undefined ? { remarks } : {})
            },
            $push: { auditLogs: auditEntry }
          },
          { new: true }
        );

        if (!updated) {
          throw new AppError(
            409,
            'CONCURRENT_MODIFICATION',
            `Concurrent modification detected while finalizing ${rec.employeeId} (${numMonth}/${numYear}).`
          );
        }

        await persistAuditEntry(auditEntry);
      }

      const filter = { month: numMonth, year: numYear };
      if (normalizedIds) filter.employeeId = { $in: normalizedIds };
      updatedRecords = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
    } else {
      for (const rec of eligibleRecords) {
        const nextLockVersion = (rec.lockVersion || 1) + 1;
        const auditEntry = buildAuditEntry({
          payrollRecordId: rec._id,
          employeeId: rec.employeeId,
          month: numMonth,
          year: numYear,
          action: 'PAYROLL_FINALIZED',
          fromStatus: rec.status,
          toStatus: 'FINALIZED',
          actor,
          reason: remarks || 'Monthly payroll finalized',
          lockVersion: nextLockVersion,
          metadata: {
            grossEarnings: rec.earnings?.grossEarnings,
            netSalary: rec.netSalary,
            ruleCode: rec.statutoryRuleSnapshot?.ruleCode,
            ruleVersion: rec.statutoryRuleSnapshot?.version
          }
        });

        inMemoryStore.updatePayrollStatus(rec._id, 'FINALIZED', {
          expectedLockVersion: rec.lockVersion || 1,
          finalizedAt,
          finalizedBy,
          auditEntry,
          ...(remarks !== undefined ? { remarks } : {})
        });

        await persistAuditEntry(auditEntry);
      }

      updatedRecords = inMemoryStore.findPayrollRecords({ month: numMonth, year: numYear });
      if (normalizedIds) {
        const idSet = new Set(normalizedIds);
        updatedRecords = updatedRecords.filter((r) => idSet.has(r.employeeId));
      }
      updatedRecords.sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId)));
    }

    return {
      period: { month: numMonth, year: numYear },
      finalizedCount: eligibleRecords.length,
      alreadyLockedCount,
      totalRecords: updatedRecords.length,
      finalizedAt: finalizedAt.toISOString(),
      finalizedBy,
      records: updatedRecords
    };
  });
}

/**
 * Transitions a single payroll record's status under strict state machine & lock enforcement.
 */
async function transitionPayrollRecordStatus({
  recordId,
  targetStatus,
  actor = { id: 'Administrator', role: 'ADMIN' },
  reason = '',
  expectedLockVersion
}) {
  const upperTarget = String(targetStatus || '').toUpperCase().trim();
  const validStatuses = ['DRAFT', 'PROCESSED', 'FINALIZED', 'REVERSED', 'PAID'];
  if (!validStatuses.includes(upperTarget)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid status '${targetStatus}'. Allowed statuses: ${validStatuses.join(', ')}.`);
  }

  return withLock(`record_${recordId}`, async () => {
    let existing = null;
    if (isDbConnected()) {
      if (String(recordId).match(/^[0-9a-fA-F]{24}$/)) {
        existing = await MonthlyPayroll.findById(recordId).lean();
      }
    } else {
      existing = inMemoryStore.findPayrollRecordById(recordId);
    }

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Payroll record not found with ID: ${recordId}`);
    }

    const currentStatus = existing.status || 'DRAFT';

    if (expectedLockVersion !== undefined && (existing.lockVersion || 1) !== Number(expectedLockVersion)) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        `Concurrent modification conflict: expected lockVersion ${expectedLockVersion}, found ${existing.lockVersion || 1}.`
      );
    }

    if (currentStatus === 'FINALIZED' && upperTarget === 'FINALIZED') {
      throw new AppError(409, 'ALREADY_FINALIZED', `Payroll record ${recordId} is already FINALIZED.`);
    }

    if (upperTarget === 'REVERSED') {
      throw new AppError(
        409,
        'USE_CONTROLLED_REVERSAL',
        'Reversals must be executed through POST /api/payroll/records/:id/reverse with an authorized reason.'
      );
    }

    const allowed = ALLOWED_NORMAL_TRANSITIONS[currentStatus] || new Set();
    if (!allowed.has(upperTarget)) {
      throw new AppError(
        409,
        LOCKED_STATUSES.has(currentStatus) ? 'PAYROLL_LOCKED' : 'INVALID_STATUS_TRANSITION',
        `Cannot transition payroll record from '${currentStatus}' to '${upperTarget}'.`
      );
    }

    // Run pre-finalization verification if transitioning to FINALIZED
    if (upperTarget === 'FINALIZED') {
      const verification = await verifyRecordsForFinalization([existing], {
        month: existing.month,
        year: existing.year
      });
      if (!verification.valid) {
        throw new AppError(
          verification.hasDuplicates ? 409 : 422,
          verification.hasDuplicates ? 'DUPLICATE_PAYROLL_RECORD' : 'PRE_FINALIZATION_VERIFICATION_FAILED',
          'Pre-finalization verification failed for payroll record.',
          verification.issues
        );
      }
    }

    const nextLockVersion = (existing.lockVersion || 1) + 1;
    const now = new Date();
    const auditEntry = buildAuditEntry({
      payrollRecordId: existing._id,
      employeeId: existing.employeeId,
      month: existing.month,
      year: existing.year,
      action: upperTarget === 'FINALIZED' ? 'PAYROLL_FINALIZED' : `STATUS_CHANGED_TO_${upperTarget}`,
      fromStatus: currentStatus,
      toStatus: upperTarget,
      actor,
      reason: reason || `Status updated to ${upperTarget}`,
      lockVersion: nextLockVersion
    });

    if (isDbConnected()) {
      const setDoc = {
        status: upperTarget,
        isLocked: LOCKED_STATUSES.has(upperTarget),
        lockVersion: nextLockVersion
      };
      if (upperTarget === 'FINALIZED') {
        setDoc.finalizedAt = now;
        setDoc.finalizedBy = String(actor.id || actor.name || 'Administrator');
      }
      if (upperTarget === 'PAID') {
        setDoc.paymentDate = now;
      }

      const updated = await MonthlyPayroll.findOneAndUpdate(
        { _id: existing._id, status: currentStatus, lockVersion: existing.lockVersion || 1 },
        { $set: setDoc, $push: { auditLogs: auditEntry } },
        { new: true }
      );

      if (!updated) {
        throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Concurrent modification detected during status update.');
      }

      await persistAuditEntry(auditEntry);
      return updated;
    }

    const updatedMem = inMemoryStore.updatePayrollStatus(recordId, upperTarget, {
      expectedLockVersion: existing.lockVersion || 1,
      ...(upperTarget === 'FINALIZED' ? { finalizedAt: now, finalizedBy: String(actor.id || actor.name || 'Administrator') } : {}),
      auditEntry
    });
    await persistAuditEntry(auditEntry);
    return updatedMem;
  });
}

/**
 * Reverses a FINALIZED payroll record with mandatory reason and audit logging.
 */
async function reversePayrollRecord({
  recordId,
  actor = { id: 'Administrator', role: 'ADMIN' },
  reason,
  expectedLockVersion
}) {
  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A reversal reason (at least 5 characters) is required.');
  }

  return withLock(`record_${recordId}`, async () => {
    let existing = null;
    if (isDbConnected()) {
      if (String(recordId).match(/^[0-9a-fA-F]{24}$/)) {
        existing = await MonthlyPayroll.findById(recordId).lean();
      }
    } else {
      existing = inMemoryStore.findPayrollRecordById(recordId);
    }

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Payroll record not found with ID: ${recordId}`);
    }

    if (expectedLockVersion !== undefined && (existing.lockVersion || 1) !== Number(expectedLockVersion)) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        `Concurrent modification conflict: expected lockVersion ${expectedLockVersion}, found ${existing.lockVersion || 1}.`
      );
    }

    if (existing.status === 'REVERSED') {
      throw new AppError(409, 'ALREADY_REVERSED', `Payroll record ${recordId} is already REVERSED.`);
    }

    if (existing.status !== 'FINALIZED') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Only FINALIZED payroll records can be reversed. Current status: '${existing.status}'.`
      );
    }

    const reversedAt = new Date();
    const reversedBy = String(actor.id || actor.name || 'Administrator');
    const nextLockVersion = (existing.lockVersion || 1) + 1;

    const auditEntry = buildAuditEntry({
      payrollRecordId: existing._id,
      employeeId: existing.employeeId,
      month: existing.month,
      year: existing.year,
      action: 'PAYROLL_REVERSED',
      fromStatus: 'FINALIZED',
      toStatus: 'REVERSED',
      actor,
      reason: reason.trim(),
      lockVersion: nextLockVersion,
      metadata: {
        preservedFinalizedBy: existing.finalizedBy,
        preservedFinalizedAt: existing.finalizedAt
      }
    });

    if (isDbConnected()) {
      const updated = await MonthlyPayroll.findOneAndUpdate(
        { _id: existing._id, status: 'FINALIZED', lockVersion: existing.lockVersion || 1 },
        {
          $set: {
            status: 'REVERSED',
            isLocked: true,
            reversedAt,
            reversedBy,
            reversalReason: reason.trim(),
            lockVersion: nextLockVersion
          },
          $push: { auditLogs: auditEntry }
        },
        { new: true }
      );

      if (!updated) {
        throw new AppError(409, 'CONCURRENT_MODIFICATION', 'Concurrent modification detected during reversal.');
      }

      await persistAuditEntry(auditEntry);
      return updated;
    }

    const updatedMem = inMemoryStore.updatePayrollStatus(recordId, 'REVERSED', {
      expectedLockVersion: existing.lockVersion || 1,
      reversedAt,
      reversedBy,
      reversalReason: reason.trim(),
      auditEntry
    });
    await persistAuditEntry(auditEntry);
    return updatedMem;
  });
}

/**
 * Reverses all FINALIZED payroll records for a given month and year.
 */
async function reverseMonthlyPayroll({
  month,
  year,
  employeeIds = null,
  actor = { id: 'Administrator', role: 'ADMIN' },
  reason
}) {
  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A reversal reason (at least 5 characters) is required.');
  }

  const numMonth = Number(month);
  const numYear = Number(year);

  return withLock(`period_${numYear}_${numMonth}`, async () => {
    const normalizedIds = Array.isArray(employeeIds) && employeeIds.length > 0
      ? employeeIds.map((id) => String(id).toUpperCase().trim())
      : null;

    let records = [];
    if (isDbConnected()) {
      const filter = { month: numMonth, year: numYear };
      if (normalizedIds) filter.employeeId = { $in: normalizedIds };
      records = await MonthlyPayroll.find(filter).sort({ employeeId: 1 }).lean();
    } else {
      records = inMemoryStore.findPayrollRecords({ month: numMonth, year: numYear });
      if (normalizedIds) {
        const set = new Set(normalizedIds);
        records = records.filter((r) => set.has(r.employeeId));
      }
      records.sort((a, b) => String(a.employeeId).localeCompare(String(b.employeeId)));
    }

    if (records.length === 0) {
      throw new AppError(404, 'NO_PAYROLL_RECORDS', `No payroll records found for period ${numMonth}/${numYear}.`);
    }

    const finalizedRecords = records.filter((r) => r.status === 'FINALIZED');
    if (finalizedRecords.length === 0) {
      throw new AppError(
        409,
        'NO_FINALIZED_RECORDS',
        `No FINALIZED records eligible for reversal in period ${numMonth}/${numYear}.`
      );
    }

    const reversedRecords = [];
    for (const rec of finalizedRecords) {
      const reversed = await reversePayrollRecord({
        recordId: rec._id,
        actor,
        reason,
        expectedLockVersion: rec.lockVersion || 1
      });
      reversedRecords.push(reversed);
    }

    return {
      period: { month: numMonth, year: numYear },
      reversedCount: reversedRecords.length,
      reversedAt: new Date().toISOString(),
      reversedBy: String(actor.id || actor.name || 'Administrator'),
      reason: reason.trim(),
      records: reversedRecords
    };
  });
}

/**
 * Controlled correction of a FINALIZED or REVERSED payroll record.
 * Archives the locked snapshot into revisionHistory, recalculates via provided callback,
 * unlocks to DRAFT/PROCESSED for re-verification & re-finalization, and records full audit trail.
 */
async function correctPayrollRecord({
  recordId,
  updates = {},
  actor = { id: 'Administrator', role: 'ADMIN' },
  reason,
  expectedLockVersion,
  recalculateFn
}) {
  if (!reason || typeof reason !== 'string' || reason.trim().length < 5) {
    throw new AppError(400, 'VALIDATION_ERROR', 'A correction reason (at least 5 characters) is required.');
  }

  return withLock(`record_${recordId}`, async () => {
    let existing = null;
    if (isDbConnected()) {
      if (String(recordId).match(/^[0-9a-fA-F]{24}$/)) {
        existing = await MonthlyPayroll.findById(recordId).lean();
      }
    } else {
      existing = inMemoryStore.findPayrollRecordById(recordId);
    }

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', `Payroll record not found with ID: ${recordId}`);
    }

    if (expectedLockVersion !== undefined && (existing.lockVersion || 1) !== Number(expectedLockVersion)) {
      throw new AppError(
        409,
        'CONCURRENT_MODIFICATION',
        `Concurrent modification conflict: expected lockVersion ${expectedLockVersion}, found ${existing.lockVersion || 1}.`
      );
    }

    if (existing.status !== 'FINALIZED' && existing.status !== 'REVERSED') {
      throw new AppError(
        409,
        'INVALID_STATUS_TRANSITION',
        `Controlled correction applies only to FINALIZED or REVERSED records. Current status: '${existing.status}'.`
      );
    }

    const now = new Date();
    const actorName = String(actor.id || actor.name || 'Administrator');
    const archivedSnapshot = {
      version: existing.version || 1,
      status: existing.status,
      earnings: existing.earnings,
      deductions: existing.deductions,
      netSalary: existing.netSalary,
      employerContributions: existing.employerContributions,
      costToCompany: existing.costToCompany,
      statutoryRuleSnapshot: existing.statutoryRuleSnapshot,
      finalizedBy: existing.finalizedBy,
      finalizedAt: existing.finalizedAt,
      reversedBy: existing.reversedBy,
      reversedAt: existing.reversedAt,
      reversalReason: existing.reversalReason,
      archivedAt: now.toISOString(),
      archivedBy: actorName,
      reason: reason.trim()
    };

    const targetStatus = updates.targetStatus && ['DRAFT', 'PROCESSED'].includes(String(updates.targetStatus).toUpperCase())
      ? String(updates.targetStatus).toUpperCase()
      : 'DRAFT';

    const recalcInput = {
      employeeId: existing.employeeId,
      month: existing.month,
      year: existing.year,
      workingDays: updates.workingDays ?? existing.attendance?.workingDays,
      paidDays: updates.paidDays ?? existing.attendance?.paidDays,
      ncpDays: updates.ncpDays ?? existing.attendance?.ncpDays,
      overtimeHours: updates.overtimeHours ?? existing.attendance?.overtimeHours,
      overtimeHourlyRate: updates.overtimeHourlyRate ?? existing.attendance?.overtimeHourlyRate,
      overtimeAmount: updates.overtimeAmount ?? existing.earnings?.overtimeAmount,
      bonus: updates.bonus ?? existing.earnings?.bonus,
      advanceRecovery: updates.advanceRecovery ?? existing.deductions?.advanceRecovery,
      otherDeductions: updates.otherDeductions ?? existing.deductions?.otherDeductions,
      status: targetStatus,
      remarks: updates.remarks !== undefined ? updates.remarks : `Controlled correction: ${reason.trim()}`
    };

    const nextLockVersion = (existing.lockVersion || 1) + 1;
    const auditEntry = buildAuditEntry({
      payrollRecordId: existing._id,
      employeeId: existing.employeeId,
      month: existing.month,
      year: existing.year,
      action: 'PAYROLL_CONTROLLED_CORRECTION',
      fromStatus: existing.status,
      toStatus: targetStatus,
      actor,
      reason: reason.trim(),
      lockVersion: nextLockVersion,
      metadata: {
        previousNetSalary: existing.netSalary,
        archivedVersion: existing.version || 1
      }
    });

    const outcome = await recalculateFn(recalcInput, {
      allowControlledOverwrite: true,
      forceRecalculate: true,
      extraFields: {
        isLocked: false,
        lockVersion: nextLockVersion,
        finalizedAt: null,
        finalizedBy: null,
        reversedAt: existing.status === 'FINALIZED' ? now : existing.reversedAt,
        reversedBy: existing.status === 'FINALIZED' ? actorName : existing.reversedBy,
        reversalReason: existing.status === 'FINALIZED' ? reason.trim() : existing.reversalReason,
        correctedAt: now,
        correctedBy: actorName,
        correctionReason: reason.trim(),
        revisionHistory: [...(existing.revisionHistory || []), archivedSnapshot],
        auditLogs: [...(existing.auditLogs || []), auditEntry]
      }
    });

    await persistAuditEntry(auditEntry);
    return outcome.record;
  });
}

/**
 * Retrieves payroll audit logs filtered by period, employeeId, action, or recordId.
 */
async function getPayrollAuditLogs({ month, year, employeeId, action, payrollRecordId } = {}) {
  if (isDbConnected()) {
    const filter = {};
    if (month !== undefined) filter.month = Number(month);
    if (year !== undefined) filter.year = Number(year);
    if (employeeId) filter.employeeId = String(employeeId).toUpperCase().trim();
    if (action) filter.action = String(action).toUpperCase().trim();
    if (payrollRecordId) filter.payrollRecordId = String(payrollRecordId);

    return PayrollAuditLog.find(filter).sort({ timestamp: -1 }).lean();
  }

  return inMemoryStore.findAuditLogs({ month, year, employeeId, action, payrollRecordId });
}

module.exports = {
  LOCKED_STATUSES,
  ALLOWED_NORMAL_TRANSITIONS,
  withLock,
  buildAuditEntry,
  persistAuditEntry,
  verifyRecordsForFinalization,
  verifyMonthlyPayroll,
  finalizeMonthlyPayrollLocked,
  transitionPayrollRecordStatus,
  reversePayrollRecord,
  reverseMonthlyPayroll,
  correctPayrollRecord,
  getPayrollAuditLogs
};
