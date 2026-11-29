/**
 * Automated Test Suite for Member 4 Statutory PF & ESIC Export Support
 * Verifies:
 * - Only FINALIZED payroll records are exported; DRAFT/unfinalized payroll exports are rejected
 * - Missing UAN / ESIC IP numbers and invalid contributions are rejected (never invented)
 * - Finalized payroll records are never modified during export
 * - Separate CSV datasets generated using configured official specifications (EPFO_ECR_V2 & ESIC_MC_V1)
 * - Every export attempt (GENERATED & FAILED) is logged in ExportBatch
 * - Download-ready CSV responses & headers + non-submission disclaimer
 * - RBAC & input validation
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { signJwt } = require('../src/middleware/auth');
const inMemoryStore = require('../src/services/inMemoryStore');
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
  await new Promise((resolve) => {
    server.close(resolve);
  });
});

async function requestRaw(path, options = {}) {
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch (_) {}
  return { status: res.status, headers: res.headers, text, json };
}

describe('Member 4 PF & ESIC Statutory Export APIs', () => {
  const adminToken = signJwt({ sub: 'admin-exp-1', role: 'ADMIN', name: 'Export Admin' });
  const payrollToken = signJwt({ sub: 'payroll-exp-1', role: 'PAYROLL_ADMIN', name: 'Payroll Ops' });
  const hrToken = signJwt({ sub: 'hr-exp-1', role: 'HR' });
  const auditorToken = signJwt({ sub: 'auditor-exp-1', role: 'AUDITOR' });
  const empToken = signJwt({ sub: 'emp-exp-1', role: 'EMPLOYEE', employeeId: 'EMP_EXP_1' });

  const ts = Date.now();
  const empFull = `EMP_EXP_FULL_${ts}`; // Eligible for both PF and ESIC (basic 14000, gross 18000)
  const empMissingIds = `EMP_EXP_NOID_${ts}`; // Missing UAN & ESIC IP
  const empDraftOnly = `EMP_EXP_DRAFT_${ts}`; // Left in DRAFT status

  const expMonth = 4;
  const expYear = 2026;
  const draftMonth = 3;
  const draftYear = 2026;

  before(async () => {
    // 1. Enroll employee with valid 12-digit UAN and 10-digit ESIC IP number
    const r1 = await requestRaw('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: empFull,
        firstName: 'Kavya',
        lastName: 'Rao',
        email: `kavya_${ts}@example.com`,
        department: 'Manufacturing',
        stateForPt: 'KARNATAKA',
        pfEligible: true,
        capPfAtWageCeiling: true,
        hasDisability: false,
        uan: '100123456789',
        esicIpNumber: '3109876543',
        salaryStructure: {
          basic: 14000,
          hra: 3000,
          conveyance: 1000
        }
      }
    });
    assert.equal(r1.status, 201);

    // 2. Enroll employee WITHOUT UAN or ESIC IP number
    const r2 = await requestRaw('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: empMissingIds,
        firstName: 'Arjun',
        lastName: 'Das',
        email: `arjun_${ts}@example.com`,
        department: 'Manufacturing',
        stateForPt: 'KARNATAKA',
        pfEligible: true,
        salaryStructure: {
          basic: 12000,
          hra: 3000
        }
      }
    });
    assert.equal(r2.status, 201);

    // 3. Enroll employee for draft-rejection period
    const r3 = await requestRaw('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: empDraftOnly,
        firstName: 'Neha',
        lastName: 'Kapoor',
        email: `neha_${ts}@example.com`,
        department: 'Support',
        pfEligible: true,
        uan: '100987654321',
        esicIpNumber: '3101112223',
        salaryStructure: {
          basic: 13000,
          hra: 4000
        }
      }
    });
    assert.equal(r3.status, 201);

    // Process DRAFT payroll for draftMonth (3/2026) and do NOT finalize
    const draftProc = await requestRaw('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empDraftOnly, month: draftMonth, year: draftYear, workingDays: 31, paidDays: 31 }
    });
    assert.equal(draftProc.status, 201);

    // Process & finalize empFull for expMonth (4/2026)
    const procFull = await requestRaw('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empFull, month: expMonth, year: expYear, workingDays: 30, paidDays: 28, ncpDays: 2 }
    });
    assert.equal(procFull.status, 201);

    const finFull = await requestRaw('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month: expMonth, year: expYear, employeeIds: [empFull] }
    });
    assert.equal(finFull.status, 200);

    // Also create a DRAFT record in the same month (4/2026) for empDraftOnly to verify ONLY finalized records are fetched
    const mixedDraft = await requestRaw('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empDraftOnly, month: expMonth, year: expYear, workingDays: 30, paidDays: 30 }
    });
    assert.equal(mixedDraft.status, 201);
  });

  test('Enforces authentication (401), RBAC (403), and parameter validation (400)', async () => {
    const unauth = await requestRaw(`/api/exports/pf?month=${expMonth}&year=${expYear}`);
    assert.equal(unauth.status, 401);

    for (const token of [hrToken, empToken]) {
      const pfDeny = await requestRaw(`/api/exports/pf?month=${expMonth}&year=${expYear}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(pfDeny.status, 403);

      const esicDeny = await requestRaw(`/api/exports/esic?month=${expMonth}&year=${expYear}`, {
        headers: { Authorization: `Bearer ${token}` }
      });
      assert.equal(esicDeny.status, 403);
    }

    const badQuery = await requestRaw('/api/exports/pf?month=14&year=2026&format=xml', {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(badQuery.status, 400);
    assert.equal(badQuery.json.error.code, 'VALIDATION_ERROR');
  });

  test('Rejects draft payroll exports (409) and logs FAILED ExportBatch', async () => {
    const res = await requestRaw(`/api/exports/pf?month=${draftMonth}&year=${draftYear}`, {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(res.status, 409);
    assert.equal(res.json.error.code, 'DRAFT_PAYROLL_EXPORT_REJECTED');

    const batches = await requestRaw(`/api/exports/batches?type=PF&month=${draftMonth}&year=${draftYear}&status=FAILED`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(batches.status, 200);
    assert.ok(batches.json.count >= 1);
    assert.equal(batches.json.data[0].status, 'FAILED');
    assert.equal(batches.json.data[0].recordCount, 0);
  });

  test('Rejects missing UAN / ESIC IP without inventing identifiers and logs FAILED batch', async () => {
    const missingMonth = 2;
    const missingYear = 2026;

    const procNoId = await requestRaw('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empMissingIds, month: missingMonth, year: missingYear, workingDays: 28, paidDays: 28 }
    });
    assert.equal(procNoId.status, 201);

    const finNoId = await requestRaw('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month: missingMonth, year: missingYear }
    });
    assert.equal(finNoId.status, 200);

    // PF export fails because UAN is missing
    const pfFail = await requestRaw('/api/exports/pf', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { month: missingMonth, year: missingYear }
    });
    assert.equal(pfFail.status, 422);
    assert.equal(pfFail.json.error.code, 'EXPORT_VALIDATION_FAILED');
    assert.ok(pfFail.json.error.details.some((d) => d.employeeId === empMissingIds && d.field === 'uan'));

    // ESIC export fails because esicIpNumber is missing
    const esicFail = await requestRaw('/api/exports/esic', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { month: missingMonth, year: missingYear }
    });
    assert.equal(esicFail.status, 422);
    assert.equal(esicFail.json.error.code, 'EXPORT_VALIDATION_FAILED');
    assert.ok(esicFail.json.error.details.some((d) => d.employeeId === empMissingIds && d.field === 'esicIpNumber'));

    // Verify identifiers were never invented in the store
    const empRecord = inMemoryStore.findEmployee({ employeeId: empMissingIds });
    assert.equal(empRecord.uan, '');
    assert.equal(empRecord.esicIpNumber, '');
  });

  test('Generates separate download-ready PF & ESIC CSV datasets for finalized records only, logs ExportBatch, and never modifies finalized payroll', async () => {
    const beforeSnapshot = structuredClone(
      inMemoryStore.findPayrollRecords({ employeeId: empFull, month: expMonth, year: expYear })[0]
    );

    // 1. Download-ready PF CSV via GET
    const pfCsvRes = await requestRaw(`/api/exports/pf?month=${expMonth}&year=${expYear}`, {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(pfCsvRes.status, 200);
    assert.ok(pfCsvRes.headers.get('content-type').includes('text/csv'));
    assert.ok(pfCsvRes.headers.get('content-disposition').includes(`pf_export_${expYear}_0${expMonth}.csv`));
    assert.ok(pfCsvRes.headers.get('x-export-batch-id'));
    assert.equal(pfCsvRes.headers.get('x-export-status'), 'GENERATED');
    assert.equal(pfCsvRes.headers.get('x-export-record-count'), '1'); // Only empFull (FINALIZED), NOT empDraftOnly!
    assert.ok(pfCsvRes.headers.get('x-export-notice').includes('not constitute submission') || pfCsvRes.headers.get('x-export-notice').includes('NOT constitute submission'));

    assert.ok(pfCsvRes.text.includes('Employee ID,Member Name,UAN,Gross Wages,EPF Wages,EPS Wages,EDLI Wages'));
    assert.ok(pfCsvRes.text.includes(empFull));
    assert.ok(pfCsvRes.text.includes('100123456789'));
    assert.equal(pfCsvRes.text.includes(empDraftOnly), false);

    // 2. EPFO raw #~# ECR variant via POST
    const pfEcrRes = await requestRaw('/api/exports/pf', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month: expMonth, year: expYear, variant: 'ecr_raw' }
    });
    assert.equal(pfEcrRes.status, 200);
    assert.ok(pfEcrRes.json.data.csvContent.includes('#~#'));
    assert.equal(pfEcrRes.json.data.submittedToGovernmentPortal, false);
    assert.ok(pfEcrRes.json.data.submissionNotice.includes('does NOT constitute submission'));
    assert.equal(pfEcrRes.json.data.records.length, 1);

    const row = pfEcrRes.json.data.records[0];
    assert.equal(row.employeeId, empFull);
    assert.equal(row.uan, '100123456789');
    assert.equal(row.esicIpNumber, '3109876543');
    assert.equal(row.ncpDays, 2);
    assert.ok(row.grossWages > 0);
    assert.ok(row.pfWages > 0);
    assert.ok(row.esicWages > 0);
    assert.ok(row.employeePf > 0);
    assert.ok(row.employerEpf > 0);
    assert.ok(row.eps > 0);
    assert.ok(row.edli > 0);
    assert.ok(row.employeeEsic > 0);
    assert.ok(row.employerEsic > 0);

    // 3. Download-ready ESIC CSV via GET
    const esicCsvRes = await requestRaw(`/api/exports/esic?month=${expMonth}&year=${expYear}`, {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(esicCsvRes.status, 200);
    assert.ok(esicCsvRes.headers.get('content-type').includes('text/csv'));
    assert.ok(esicCsvRes.headers.get('content-disposition').includes(`esic_export_${expYear}_0${expMonth}.csv`));
    assert.equal(esicCsvRes.headers.get('x-export-record-count'), '1');
    assert.ok(esicCsvRes.text.includes('Employee ID,IP Name,IP Number,No of Days for which wages paid,NCP Days,Gross Wages,Total Monthly Wages,Employee ESIC Contribution,Employer ESIC Contribution'));
    assert.ok(esicCsvRes.text.includes('3109876543'));
    assert.equal(esicCsvRes.text.includes(empDraftOnly), false);

    // 4. Verify ExportBatch lookup by batchId
    const batchId = esicCsvRes.headers.get('x-export-batch-id');
    const batchRes = await requestRaw(`/api/exports/batches/${batchId}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(batchRes.status, 200);
    assert.equal(batchRes.json.data.type, 'ESIC');
    assert.equal(batchRes.json.data.month, expMonth);
    assert.equal(batchRes.json.data.year, expYear);
    assert.equal(batchRes.json.data.recordCount, 1);
    assert.equal(batchRes.json.data.status, 'GENERATED');
    assert.equal(batchRes.json.data.submittedToGovernmentPortal, false);
    assert.ok(batchRes.json.data.generatedBy);
    assert.ok(batchRes.json.data.generatedAt);

    // 5. Verify finalized payroll record was NEVER modified
    const afterSnapshot = inMemoryStore.findPayrollRecords({ employeeId: empFull, month: expMonth, year: expYear })[0];
    assert.deepEqual(afterSnapshot, beforeSnapshot);
  });
});
