/**
 * Automated Test Suite for Payroll Finalization, Lock Management, Pre-Finalization Verification,
 * Concurrency Control, Reversals, Controlled Corrections, Audit Logs & All Status Transitions.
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

async function request(path, options = {}) {
  const url = `${baseUrl}${path}`;
  const res = await fetch(url, {
    method: options.method || 'GET',
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    },
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined
  });
  const data = await res.json();
  return { status: res.status, data };
}

describe('Payroll Finalization, Lock Management & All Status Transitions', () => {
  const adminToken = signJwt({ sub: 'admin-lock-1', role: 'ADMIN', name: 'Lead Admin' });
  const payrollToken = signJwt({ sub: 'payroll-lock-1', role: 'PAYROLL_ADMIN', name: 'Payroll Lead' });
  const hrToken = signJwt({ sub: 'hr-lock-1', role: 'HR', name: 'HR Specialist' });
  const auditorToken = signJwt({ sub: 'auditor-lock-1', role: 'AUDITOR', name: 'Compliance Auditor' });
  const empToken = signJwt({ sub: 'emp-lock-1', role: 'EMPLOYEE', employeeId: 'EMP_LOCK_ANY' });

  const empA = `EMP_LOCK_A_${Date.now()}`;
  const empB = `EMP_LOCK_B_${Date.now()}`;
  const empC = `EMP_LOCK_C_${Date.now()}`;

  let recAId;
  let recBId;
  let recCId;
  let originalSnapshotA;

  before(async () => {
    const enroll = async (employeeId, basic) => {
      const res = await request('/api/employees', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: {
          employeeId,
          firstName: 'Lock',
          lastName: employeeId.slice(-4),
          email: `${employeeId.toLowerCase()}@example.com`,
          department: 'Finance',
          stateForPt: 'KARNATAKA',
          pfEligible: true,
          salaryStructure: { basic, hra: 10000, conveyance: 2000 }
        }
      });
      assert.equal(res.status, 201);
    };

    await enroll(empA, 30000);
    await enroll(empB, 25000);
    await enroll(empC, 28000);
  });

  test('DRAFT -> PROCESSED -> DRAFT transitions work before finalization and preserve recalculation', async () => {
    const month = 11;
    const year = 2026;

    const proc = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empA, month, year, workingDays: 30, paidDays: 28, ncpDays: 2 }
    });
    assert.equal(proc.status, 201);
    assert.equal(proc.data.data.status, 'DRAFT');
    assert.equal(proc.data.data.isLocked, false);
    recAId = proc.data.data._id;
    originalSnapshotA = structuredClone(proc.data.data.statutoryRuleSnapshot);

    // Transition DRAFT -> PROCESSED
    const toProcessed = await request(`/api/payroll/records/${recAId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { status: 'PROCESSED', reason: 'Verified calculations' }
    });
    assert.equal(toProcessed.status, 200);
    assert.equal(toProcessed.data.data.status, 'PROCESSED');
    assert.equal(toProcessed.data.data.isLocked, false);

    // Cannot recalculate directly while PROCESSED
    const blockedRecalc = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empA, month, year, workingDays: 30, paidDays: 30 }
    });
    assert.equal(blockedRecalc.status, 409);
    assert.equal(blockedRecalc.data.error.code, 'RECALCULATION_LOCKED');

    // Transition PROCESSED -> DRAFT (allowed prior to finalization)
    const backToDraft = await request(`/api/payroll/records/${recAId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { status: 'DRAFT', reason: 'Reopen for attendance update' }
    });
    assert.equal(backToDraft.status, 200);
    assert.equal(backToDraft.data.data.status, 'DRAFT');

    // Now recalculation succeeds in DRAFT
    const recalcDraft = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empA, month, year, workingDays: 30, paidDays: 30 }
    });
    assert.equal(recalcDraft.status, 200);
    assert.equal(recalcDraft.data.isRecalculation, true);
    originalSnapshotA = structuredClone(recalcDraft.data.data.statutoryRuleSnapshot);
  });

  test('Unauthorized roles cannot finalize, reverse, correct, or mutate status (401/403)', async () => {
    const month = 11;
    const year = 2026;

    const unauthFin = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      body: { month, year }
    });
    assert.equal(unauthFin.status, 401);

    for (const token of [hrToken, auditorToken, empToken]) {
      const fin = await request('/api/payroll/monthly/finalize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: { month, year }
      });
      assert.equal(fin.status, 403);

      const rev = await request(`/api/payroll/records/${recAId}/reverse`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: { reason: 'Unauthorized reversal attempt' }
      });
      assert.equal(rev.status, 403);

      const corr = await request(`/api/payroll/records/${recAId}/correct`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: { reason: 'Unauthorized correction attempt' }
      });
      assert.equal(corr.status, 403);

      const patchStatus = await request(`/api/payroll/records/${recAId}/status`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${token}` },
        body: { status: 'FINALIZED' }
      });
      assert.equal(patchStatus.status, 403);
    }
  });

  test('Pre-finalization verification detects tampered salary/statutory values, inactive employee, and duplicates', async () => {
    const month = 12;
    const year = 2026;

    const procB = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empB, month, year, workingDays: 31, paidDays: 31 }
    });
    assert.equal(procB.status, 201);
    recBId = procB.data.data._id;

    // Tamper netSalary in store to simulate corrupted calculation
    const storedB = inMemoryStore.findPayrollRecordById(recBId);
    const realNet = storedB.netSalary;
    storedB.netSalary = realNet + 5000;

    const verifyFail = await request(`/api/payroll/monthly/verify?month=${month}&year=${year}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(verifyFail.status, 200);
    assert.equal(verifyFail.data.data.verified, false);
    assert.ok(verifyFail.data.data.issues.some((i) => i.code === 'NET_SALARY_MISMATCH'));

    const finBlocked = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year }
    });
    assert.equal(finBlocked.status, 422);
    assert.equal(finBlocked.data.error.code, 'PRE_FINALIZATION_VERIFICATION_FAILED');
    assert.equal(storedB.status, 'DRAFT'); // Must remain unlocked

    // Restore netSalary, tamper statutory PF against snapshot
    storedB.netSalary = realNet;
    const realPf = storedB.deductions.employeePf;
    storedB.deductions.employeePf = realPf + 999;
    storedB.deductions.totalDeductions += 999;
    storedB.netSalary -= 999;

    const finStatFail = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year }
    });
    assert.equal(finStatFail.status, 422);
    assert.ok(finStatFail.data.error.details.some((i) => i.code === 'STATUTORY_PF_CALC_MISMATCH'));

    // Restore valid statutory math
    storedB.deductions.employeePf = realPf;
    storedB.deductions.totalDeductions -= 999;
    storedB.netSalary = realNet;

    // Duplicate record detection in same period
    const dupKey = `DUP_${empB}_${year}_${month}`;
    inMemoryStore.payrollRecords.set(dupKey, { ...storedB, _id: 'DUP_REC_1' });
    const finDupFail = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year }
    });
    assert.equal(finDupFail.status, 409);
    assert.equal(finDupFail.data.error.code, 'DUPLICATE_PAYROLL_RECORD');
    inMemoryStore.payrollRecords.delete(dupKey);

    // Inactive employee check
    const empObj = inMemoryStore.findEmployee({ employeeId: empB });
    empObj.isActive = false;
    const finInactive = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year }
    });
    assert.equal(finInactive.status, 422);
    assert.ok(finInactive.data.error.details.some((i) => i.code === 'INACTIVE_EMPLOYEE'));
    empObj.isActive = true;

    // Verification now passes cleanly
    const verifyOk = await request('/api/payroll/monthly/verify', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auditorToken}` },
      body: { month, year }
    });
    assert.equal(verifyOk.status, 200);
    assert.equal(verifyOk.data.data.verified, true);
  });

  test('Concurrent finalization race is serialized: one succeeds (200) and duplicate fails (409)', async () => {
    const month = 11;
    const year = 2026;

    const [r1, r2] = await Promise.all([
      request('/api/payroll/monthly/finalize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { month, year, remarks: 'Concurrent finalize 1' }
      }),
      request('/api/payroll/monthly/finalize', {
        method: 'POST',
        headers: { Authorization: `Bearer ${payrollToken}` },
        body: { month, year, remarks: 'Concurrent finalize 2' }
      })
    ]);

    const statuses = [r1.status, r2.status].sort((a, b) => a - b);
    assert.deepEqual(statuses, [200, 409]);

    const winner = r1.status === 200 ? r1.data.data : r2.data.data;
    const loser = r1.status === 409 ? r1.data : r2.data;

    assert.equal(winner.finalizedCount, 1);
    assert.ok(winner.finalizedBy);
    assert.ok(winner.finalizedAt);
    assert.equal(winner.records[0].status, 'FINALIZED');
    assert.equal(winner.records[0].isLocked, true);
    assert.deepEqual(winner.records[0].statutoryRuleSnapshot, originalSnapshotA);
    assert.equal(loser.error.code, 'ALREADY_FINALIZED');
  });

  test('Once FINALIZED, normal edits/recalculation/invalid transitions are blocked and optimistic lockVersion is enforced', async () => {
    // Normal PATCH to DRAFT/PROCESSED/FINALIZED/REVERSED must fail
    for (const badStatus of ['DRAFT', 'PROCESSED', 'FINALIZED', 'REVERSED']) {
      const res = await request(`/api/payroll/records/${recAId}/status`, {
        method: 'PATCH',
        headers: { Authorization: `Bearer ${adminToken}` },
        body: { status: badStatus }
      });
      assert.equal(res.status, 409, `Expected 409 when transitioning FINALIZED -> ${badStatus}`);
    }

    // Normal recalculation must fail
    const recalc = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { employeeId: empA, month: 11, year: 2026, paidDays: 25 }
    });
    assert.equal(recalc.status, 409);
    assert.equal(recalc.data.error.code, 'RECALCULATION_LOCKED');

    // Stale expectedLockVersion must fail with 409 CONCURRENT_MODIFICATION
    const staleLock = await request(`/api/payroll/records/${recAId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'Testing stale lock version', expectedLockVersion: 1 }
    });
    assert.equal(staleLock.status, 409);
    assert.equal(staleLock.data.error.code, 'CONCURRENT_MODIFICATION');
  });

  test('Controlled Reversal (FINALIZED -> REVERSED) and Controlled Correction (REVERSED -> DRAFT -> FINALIZED -> PAID)', async () => {
    // Reversal without valid reason fails with 400
    const noReasonRev = await request(`/api/payroll/records/${recAId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'no' }
    });
    assert.equal(noReasonRev.status, 400);

    // Reverse FINALIZED record with authorized role & reason
    const revRes = await request(`/api/payroll/records/${recAId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'Incorrect LOP days reported by branch manager' }
    });
    assert.equal(revRes.status, 200);
    assert.equal(revRes.data.data.status, 'REVERSED');
    assert.equal(revRes.data.data.isLocked, true);
    assert.ok(revRes.data.data.reversedAt);
    assert.ok(revRes.data.data.reversedBy);
    assert.equal(revRes.data.data.reversalReason, 'Incorrect LOP days reported by branch manager');
    assert.deepEqual(revRes.data.data.statutoryRuleSnapshot, originalSnapshotA);

    // Double reversal rejected with 409 ALREADY_REVERSED
    const dupRev = await request(`/api/payroll/records/${recAId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'Attempting second reversal' }
    });
    assert.equal(dupRev.status, 409);
    assert.equal(dupRev.data.error.code, 'ALREADY_REVERSED');

    // Normal status change on REVERSED is locked
    const patchReversed = await request(`/api/payroll/records/${recAId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { status: 'DRAFT' }
    });
    assert.equal(patchReversed.status, 409);
    assert.equal(patchReversed.data.error.code, 'PAYROLL_LOCKED');

    // Controlled correction unlocks REVERSED -> PROCESSED, archives snapshot, and recalculates
    const corrRes = await request(`/api/payroll/records/${recAId}/correct`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: {
        reason: 'Adjusted paidDays from 30 to 27 after approved LOP correction',
        workingDays: 30,
        paidDays: 27,
        ncpDays: 3,
        targetStatus: 'PROCESSED'
      }
    });
    assert.equal(corrRes.status, 200);
    assert.equal(corrRes.data.data.status, 'PROCESSED');
    assert.equal(corrRes.data.data.isLocked, false);
    assert.equal(corrRes.data.data.attendance.paidDays, 27);
    assert.ok(corrRes.data.data.correctedBy);
    assert.ok(corrRes.data.data.correctedAt);
    assert.equal(corrRes.data.data.revisionHistory.length, 1);
    assert.equal(corrRes.data.data.revisionHistory[0].status, 'REVERSED');
    assert.deepEqual(corrRes.data.data.revisionHistory[0].statutoryRuleSnapshot, originalSnapshotA);

    // Re-finalize corrected record -> FINALIZED -> PAID
    const refinalize = await request(`/api/payroll/records/${recAId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { status: 'FINALIZED', reason: 'Re-finalized after controlled correction' }
    });
    assert.equal(refinalize.status, 200);
    assert.equal(refinalize.data.data.status, 'FINALIZED');
    assert.equal(refinalize.data.data.isLocked, true);

    const toPaid = await request(`/api/payroll/records/${recAId}/status`, {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { status: 'PAID', reason: 'Bank disbursement completed' }
    });
    assert.equal(toPaid.status, 200);
    assert.equal(toPaid.data.data.status, 'PAID');
    assert.equal(toPaid.data.data.isLocked, true);

    // PAID cannot be reversed or modified
    const reversePaid = await request(`/api/payroll/records/${recAId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'Cannot reverse paid payroll' }
    });
    assert.equal(reversePaid.status, 409);

    // Audit logs endpoint captures full lifecycle
    const logsRes = await request(`/api/payroll/records/${recAId}/audit-logs`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(logsRes.status, 200);
    const actions = logsRes.data.data.map((l) => l.action);
    assert.ok(actions.includes('PAYROLL_PROCESSED'));
    assert.ok(actions.includes('PAYROLL_FINALIZED'));
    assert.ok(actions.includes('PAYROLL_REVERSED'));
    assert.ok(actions.includes('PAYROLL_CONTROLLED_CORRECTION'));
    assert.ok(actions.includes('STATUS_CHANGED_TO_PAID'));
  });

  test('Monthly reversal (POST /api/payroll/monthly/reverse) and controlled correction directly from FINALIZED', async () => {
    const month = 1;
    const year = 2027;

    const procC = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: empC, month, year, workingDays: 31, paidDays: 31 }
    });
    assert.equal(procC.status, 201);
    recCId = procC.data.data._id;

    // Cannot reverse DRAFT
    const revDraft = await request(`/api/payroll/records/${recCId}/reverse`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { reason: 'Should fail on draft' }
    });
    assert.equal(revDraft.status, 409);

    // Finalize monthly
    const fin = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year }
    });
    assert.equal(fin.status, 200);

    // Monthly reverse
    const mRev = await request('/api/payroll/monthly/reverse', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month, year, reason: 'Reversing January 2027 batch for bonus update' }
    });
    assert.equal(mRev.status, 200);
    assert.equal(mRev.data.data.reversedCount, 1);
    assert.equal(mRev.data.data.records[0].status, 'REVERSED');

    // Audit logs queryable by month/year
    const periodLogs = await request(`/api/payroll/audit-logs?month=${month}&year=${year}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(periodLogs.status, 200);
    assert.ok(periodLogs.data.count >= 3);
  });
});
