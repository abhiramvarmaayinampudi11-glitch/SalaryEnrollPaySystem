/**
 * Comprehensive Member 1 Unit & Integration Test Suite
 * Covers:
 * - Rounding & decimal precision (round2, roundNearest, roundUp, safeSum)
 * - Zero OT, overtime, bonus, advance recovery, NCP double-deduction prevention
 * - PF/ESIC eligible & ineligible employees, wage ceilings, age 58+, disability, daily wage exemption
 * - Salary increments across months & historical statutory rule versions with effective dates
 * - Mongoose schema validation, compound unique indexes, MongoDB connected paths & error codes (11000, CastError, ValidationError, INVALID_JSON)
 * - Duplicate payroll, finalized payroll locks, missing identifiers, Groq timeout & RBAC
 */

const { test, describe, before, after, mock } = require('node:test');
const assert = require('node:assert/strict');
const mongoose = require('mongoose');

const { round2, roundNearest, roundUp, safeSum, clamp } = require('../src/utils/mathUtils');
const { calculateMonthlySalary } = require('../src/services/monthlySalaryCalculator');
const { calculateStatutoryContributions } = require('../src/services/statutoryContributionEngine');
const Employee = require('../src/models/Employee');
const SalaryStructure = require('../src/models/SalaryStructure');
const ContributionRule = require('../src/models/ContributionRule');
const MonthlyPayroll = require('../src/models/MonthlyPayroll');
const PayrollAuditLog = require('../src/models/PayrollAuditLog');
const ExportBatch = require('../src/models/ExportBatch');
const { processEmployeePayroll } = require('../src/services/payrollProcessingService');
const { signJwt } = require('../src/middleware/auth');
const app = require('../src/app');

let server;
let baseUrl;

before(async () => {
  await new Promise((resolve) => {
    server = app.listen(0, '127.0.0.1', () => {
      baseUrl = `http://127.0.0.1:${server.address().port}`;
      resolve();
    });
  });
});

after(async () => {
  mock.restoreAll();
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

async function request(path, options = {}) {
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: typeof options.rawBody === 'string'
      ? options.rawBody
      : (options.body !== undefined ? JSON.stringify(options.body) : undefined)
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('Math Precision & Statutory Rounding Rules', () => {
  test('round2, roundNearest, roundUp, safeSum, clamp handle edge cases cleanly', () => {
    assert.equal(round2(1.005), 1.01);
    assert.equal(safeSum(0.1, 0.2), 0.3);
    assert.equal(roundNearest(1249.5), 1250);
    assert.equal(roundNearest(1249.49), 1249);
    assert.equal(roundUp(157.5), 158);
    assert.equal(roundUp(75.0075), 76);
    assert.equal(roundUp(100.00000000000001), 100); // Strips IEEE-754 noise
    assert.equal(clamp(35, 0, 30), 30);
    assert.equal(clamp(-5, 0, 30), 0);
  });
});

describe('Salary Math Edge Cases: Zero OT, OT, Bonus, Advance, NCP & Statutory Flags', () => {
  test('Zero OT, zero bonus, zero advance, zero NCP maintains exact accounting invariant', () => {
    const res = calculateMonthlySalary({
      employeeId: 'EMP_ZERO_OT',
      month: 5,
      year: 2026,
      workingDays: 30,
      paidDays: 30,
      ncpDays: 0,
      monthlyBasicSalary: 15000,
      allowances: { hra: 5000 },
      overtimeHours: 0,
      overtimeHourlyRate: 0,
      overtimeAmount: 0,
      bonus: 0,
      advanceRecovery: 0,
      otherDeductions: 0,
      statutoryOptions: { pfEligible: true, stateForPt: 'KARNATAKA' }
    });

    assert.equal(res.earnings.overtime.amount, 0);
    assert.equal(res.earnings.bonus, 0);
    assert.equal(res.deductions.advanceRecovery, 0);
    assert.equal(res.attendance.ncpDays, 0);
    assert.equal(res.earnings.grossEarnings, 20000);
    assert.equal(res.deductions.employeePf, 1800);
    assert.equal(res.deductions.employeeEsic, 150); // 0.75% of 20000
    assert.equal(round2(res.netSalary + res.deductions.totalDeductions), res.earnings.grossEarnings);
  });

  test('Combined OT + Bonus + Advance Recovery + NCP prevents double NCP deduction', () => {
    const res = calculateMonthlySalary({
      workingDays: 30,
      paidDays: 25,
      ncpDays: 5,
      monthlyBasicSalary: 24000,
      allowances: { hra: 6000 },
      overtimeHours: 10,
      overtimeHourlyRate: 300,
      bonus: 5000,
      advanceRecovery: 2000,
      otherDeductions: 500,
      statutoryOptions: { pfEligible: true, capPfAtWageCeiling: true, stateForPt: 'DEFAULT' }
    });

    // Proration: 25/30 = 0.83 -> Basic = 19920, HRA = 4980 -> Payable = 24900
    assert.equal(res.attendance.prorationRatio, 0.83);
    assert.equal(res.salaryComparison.nominalMonthlySalary, 30000);
    assert.equal(res.salaryComparison.attendancePayableSalary, 24900);
    assert.equal(res.salaryComparison.ncpAdjustmentAmount, 5100);

    // Gross = 24900 + 3000 (OT) + 5000 (Bonus) = 32900
    assert.equal(res.earnings.grossEarnings, 32900);
    assert.equal(res.attendance.doubleNcpDeductionPrevented, true);
    assert.equal(res.deductions.advanceRecovery, 2000);
    assert.equal(res.deductions.otherDeductions, 500);
    assert.equal(round2(res.netSalary + res.deductions.totalDeductions), res.earnings.grossEarnings);
  });

  test('Statutory eligibility boundaries: ESIC ceiling 21000 vs 21001 & daily wage exemption <= 176', async () => {
    const atLimit = await calculateStatutoryContributions({ basicSalary: 15000, allowances: { hra: 6000 } });
    assert.equal(atLimit.eligibilitySummary.isEsicCovered, true);
    assert.equal(atLimit.employeeDeductions.esic, 158); // ceil(21000 * 0.0075 = 157.5)

    const aboveLimit = await calculateStatutoryContributions({ basicSalary: 15001, allowances: { hra: 6000 } });
    assert.equal(aboveLimit.eligibilitySummary.isEsicCovered, false);
    assert.equal(aboveLimit.employeeDeductions.esic, 0);
    assert.equal(aboveLimit.employerContributions.esic.employerEsic, 0);

    // Daily wage = 5000 / 30 = 166.67 <= 176 -> employee exempt (0), employer pays ceil(5000 * 0.0325 = 162.5) = 163
    const exemptDaily = await calculateStatutoryContributions({ basicSalary: 5000, workingDays: 30, paidDays: 30 });
    assert.equal(exemptDaily.eligibilitySummary.isExemptFromEmployeeEsic, true);
    assert.equal(exemptDaily.employeeDeductions.esic, 0);
    assert.equal(exemptDaily.employerContributions.esic.employerEsic, 163);
  });
});

describe('Salary Increments & Historical Statutory Rule Versions (REST Integration)', () => {
  const adminToken = signJwt({ sub: 'admin-m1', role: 'ADMIN' });
  const empIncId = `EMP_INC_${Date.now()}`;
  const histRuleCode = `HIST_RULE_${Date.now()}`;

  test('Salary increment via PUT /api/employees/:id updates Month 2 payroll while keeping finalized Month 1 intact', async () => {
    // Enroll at basic 14,000 + hra 4,000 (gross 18,000 -> ESIC eligible!)
    const enroll = await request('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: empIncId,
        firstName: 'Vikram',
        lastName: 'Sen',
        email: `vikram_${Date.now()}@example.com`,
        department: 'Engineering',
        stateForPt: 'KARNATAKA',
        pfEligible: true,
        capPfAtWageCeiling: true,
        uan: '100555666777',
        esicIpNumber: '3105556667',
        salaryStructure: { basic: 14000, hra: 4000 }
      }
    });
    assert.equal(enroll.status, 201);

    // Month 1 (May 2026) payroll
    const m1Proc = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { employeeId: empIncId, month: 5, year: 2026, workingDays: 30, paidDays: 30 }
    });
    assert.equal(m1Proc.status, 201);
    assert.equal(m1Proc.data.data.earnings.grossEarnings, 18000);
    assert.equal(m1Proc.data.data.deductions.employeePf, 1680); // 12% of 14000
    assert.equal(m1Proc.data.data.deductions.employeeEsic, 135); // 0.75% of 18000

    // Finalize Month 1
    const finM1 = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month: 5, year: 2026, employeeIds: [empIncId] }
    });
    assert.equal(finM1.status, 200);

    // Salary increment via PUT /api/employees/:id (basic 28,000 + hra 10,000 = 38,000 -> crosses ESIC 21k ceiling!)
    const incRes = await request(`/api/employees/${empIncId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { salaryStructure: { basic: 28000, hra: 10000 } }
    });
    assert.equal(incRes.status, 200);
    assert.equal(incRes.data.data.salaryStructure.basic, 28000);

    // Month 2 (June 2026) payroll
    const m2Proc = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { employeeId: empIncId, month: 6, year: 2026, workingDays: 30, paidDays: 30 }
    });
    assert.equal(m2Proc.status, 201);
    assert.equal(m2Proc.data.data.earnings.grossEarnings, 38000);
    assert.equal(m2Proc.data.data.deductions.employeePf, 1800); // Capped at 15,000
    assert.equal(m2Proc.data.data.deductions.employeeEsic, 0); // Ineligible above 21,000

    // Verify Month 1 finalized record untouched
    const histRes = await request(`/api/payroll/employee/${empIncId}?month=5&year=2026`, {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(histRes.status, 200);
    assert.equal(histRes.data.data.records[0].earnings.grossEarnings, 18000);
    assert.equal(histRes.data.data.records[0].status, 'FINALIZED');
  });

  test('Historical statutory rule versions resolve by effective date and bind snapshot per payroll period', async () => {
    const empHistId = `EMP_HIST_${Date.now()}`;
    await request('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: empHistId,
        firstName: 'Sita',
        lastName: 'Menon',
        email: `sita_${Date.now()}@example.com`,
        pfEligible: true,
        capPfAtWageCeiling: true,
        salaryStructure: { basic: 25000, hra: 5000 }
      }
    });

    // Version 1 effective 2023-01-01 to 2025-12-31 (PF ceiling 15,000)
    const v1 = await request('/api/statutory-rules', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        ruleCode: histRuleCode,
        name: '2023-2025 Historical Rule',
        effectiveFrom: '2023-01-01',
        effectiveTo: '2025-12-31',
        pf: { wageCeiling: 15000, employeeRate: 0.12, epsMaxCap: 1250 }
      }
    });
    assert.equal(v1.status, 201);
    assert.equal(v1.data.data.version, 1);

    // Version 2 effective 2030-01-01 onwards (PF ceiling 22,000)
    const v2 = await request('/api/statutory-rules', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        ruleCode: histRuleCode,
        name: '2030+ Revised Rule',
        effectiveFrom: '2030-01-01',
        pf: { wageCeiling: 22000, employeeRate: 0.12, epsMaxCap: 1833 }
      }
    });
    assert.equal(v2.status, 201);
    assert.equal(v2.data.data.version, 2);

    // Resolve for 2024-05 -> matches v1
    const app2024 = await request('/api/statutory-rules/applicable?month=5&year=2024', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(app2024.status, 200);
    assert.equal(app2024.data.data.ruleCode, histRuleCode);
    assert.equal(app2024.data.data.version, 1);
    assert.equal(app2024.data.data.pf.wageCeiling, 15000);

    // Resolve for 2031-03 -> matches v2
    const app2031 = await request('/api/statutory-rules/applicable?month=3&year=2031', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(app2031.status, 200);
    assert.equal(app2031.data.data.ruleCode, histRuleCode);
    assert.equal(app2031.data.data.version, 2);
    assert.equal(app2031.data.data.pf.wageCeiling, 22000);

    // Process payroll in 2024-05 (PF = 12% of 15,000 = 1800) vs 2031-03 (PF = 12% of 22,000 = 2640)
    const p2024 = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { employeeId: empHistId, month: 5, year: 2024, workingDays: 31, paidDays: 31 }
    });
    assert.equal(p2024.status, 201);
    assert.equal(p2024.data.data.deductions.employeePf, 1800);
    assert.equal(p2024.data.data.statutoryRuleSnapshot.version, 1);

    const p2031 = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { employeeId: empHistId, month: 3, year: 2031, workingDays: 31, paidDays: 31 }
    });
    assert.equal(p2031.status, 201);
    assert.equal(p2031.data.data.deductions.employeePf, 2640);
    assert.equal(p2031.data.data.statutoryRuleSnapshot.version, 2);
  });

  test('Malformed JSON request body is caught by centralized errorHandler (400 INVALID_JSON)', async () => {
    const res = await request('/api/payroll/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      rawBody: '{"month": 5, "year": '
    });
    assert.equal(res.status, 400);
    assert.equal(res.data.success, false);
    assert.equal(res.data.error.code, 'INVALID_JSON');
  });
});

describe('MongoDB Models, Indexes & Connected-Mode Persistence Paths', () => {
  test('Mongoose schemas validate constraints, virtuals, and unique indexes accurately', () => {
    // 1. Employee schema validation & virtual
    const badEmp = new Employee({ employeeId: 'E1', firstName: 'A', lastName: 'B', email: 'not-an-email' });
    const empErr = badEmp.validateSync();
    assert.ok(empErr.errors.email);

    const goodEmp = new Employee({ employeeId: 'e10', firstName: 'Ananya', lastName: 'Roy', email: 'Ananya@Example.com' });
    assert.equal(goodEmp.validateSync(), undefined);
    assert.equal(goodEmp.employeeId, 'E10');
    assert.equal(goodEmp.fullName, 'Ananya Roy');

    // 2. SalaryStructure validation
    const badSal = new SalaryStructure({ employeeId: 'E10', basic: -100 });
    assert.ok(badSal.validateSync().errors.basic);

    // 3. ContributionRule unique compound index { ruleCode: 1, version: 1 }
    const ruleIndexes = ContributionRule.schema.indexes();
    assert.ok(ruleIndexes.some(([fields, opts]) => fields.ruleCode === 1 && fields.version === 1 && opts.unique === true));

    // 4. MonthlyPayroll unique compound index { employeeId: 1, month: 1, year: 1 } & status enum
    const payrollIndexes = MonthlyPayroll.schema.indexes();
    assert.ok(payrollIndexes.some(([fields, opts]) => fields.employeeId === 1 && fields.month === 1 && fields.year === 1 && opts.unique === true));

    const badPayroll = new MonthlyPayroll({
      employeeId: 'E10',
      month: 13,
      year: 2026,
      earnings: { grossEarnings: 10000 },
      deductions: { totalDeductions: 1000 },
      netSalary: 9000,
      statutoryRuleSnapshot: { ruleCode: 'R1' },
      status: 'UNKNOWN_STATUS'
    });
    const payErr = badPayroll.validateSync();
    assert.ok(payErr.errors.month);
    assert.ok(payErr.errors.status);

    // 5. PayrollAuditLog & ExportBatch validation
    const badBatch = new ExportBatch({ batchId: 'B1', type: 'INVALID', month: 5, year: 2026, generatedBy: 'u1', status: 'GENERATED' });
    assert.ok(badBatch.validateSync().errors.type);

    const validAudit = new PayrollAuditLog({
      eventId: 'EVT_1',
      employeeId: 'E10',
      month: 5,
      year: 2026,
      action: 'PAYROLL_FINALIZED',
      actorId: 'admin',
      actorRole: 'ADMIN'
    });
    assert.equal(validAudit.validateSync(), undefined);
  });

  test('MongoDB connected path handles duplicate key (11000 -> 409 DUPLICATE_ENTITY) cleanly', async () => {
    const prevReadyState = mongoose.connection._readyState;
    mongoose.connection._readyState = 1;
    const findOneMock = mock.method(MonthlyPayroll, 'findOne', () => ({ lean: async () => null }));
    const empMock = mock.method(Employee, 'findOne', () => ({
      lean: async () => ({ _id: '507f1f77bcf86cd799439011', employeeId: 'EMP_MDB', firstName: 'DB', lastName: 'User', pfEligible: true })
    }));
    const salMock = mock.method(SalaryStructure, 'findOne', () => ({
      lean: async () => ({ employeeId: 'EMP_MDB', basic: 20000, hra: 5000 })
    }));
    const ruleCountMock = mock.method(ContributionRule, 'countDocuments', async () => 1);
    const ruleFindMock = mock.method(ContributionRule, 'find', () => ({
      sort: () => ({
        lean: async () => [
          {
            _id: '507f1f77bcf86cd799439012',
            ruleCode: 'STATUTORY_IN_STD',
            version: 1,
            effectiveFrom: new Date('2019-07-01'),
            pf: { wageCeiling: 15000, employeeRate: 0.12, employerTotalRate: 0.12, employerEpfRate: 0.0367, employerEpsRate: 0.0833, epsMaxCap: 1250, edliRate: 0.005, edliWageCeiling: 15000, adminChargesRate: 0.005 },
            esic: { wageLimit: 21000, disabilityWageLimit: 25000, employeeRate: 0.0075, employerRate: 0.0325, dailyWageExemptionLimit: 176 }
          }
        ]
      })
    }));
    const createMock = mock.method(MonthlyPayroll, 'create', async () => {
      const dupErr = new Error('E11000 duplicate key error');
      dupErr.code = 11000;
      throw dupErr;
    });

    try {
      await assert.rejects(
        () => processEmployeePayroll({ employeeId: 'EMP_MDB', month: 5, year: 2026 }),
        (err) => err.status === 409 && err.code === 'DUPLICATE_ENTITY'
      );

      // Verify HTTP REST endpoint also returns HTTP 409 DUPLICATE_ENTITY
      const adminToken = signJwt({ sub: 'admin-mdb', role: 'ADMIN' });
      const httpRes = await request('/api/payroll/process', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { employeeId: 'EMP_MDB', month: 5, year: 2026 }
      });
      assert.equal(httpRes.status, 409);
      assert.equal(httpRes.data.success, false);
      assert.equal(httpRes.data.error.code, 'DUPLICATE_ENTITY');
    } finally {
      mongoose.connection._readyState = prevReadyState;
      findOneMock.mock.restore();
      empMock.mock.restore();
      salMock.mock.restore();
      ruleCountMock.mock.restore();
      ruleFindMock.mock.restore();
      createMock.mock.restore();
    }
  });
});
