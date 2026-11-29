/**
 * Integration, Validation, RBAC & AI Summary Test Suite
 * Tests Member 1 & Member 3 REST APIs:
 * - Authentication (Bearer JWT, API key, role headers, 401/403)
 * - Role-based permissions (ADMIN, PAYROLL_ADMIN, HR, AUDITOR, EMPLOYEE self-access)
 * - Employee GET & PUT validation
 * - Statutory rules GET/POST/PUT validation & 404 fix
 * - Calculation preview POST (non-persisting)
 * - Payroll process POST (single & batch)
 * - Monthly payroll GET & Employee payroll GET
 * - Monthly finalize POST & recalculation lock (409)
 * - AI summary POST (deterministic offline fallback & zero secret leakage)
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const env = require('../src/config/env');
const { signJwt } = require('../src/middleware/auth');
const { sanitizeSensitiveText } = require('../src/middleware/errorHandler');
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

describe('Authentication, JWT & Role-Based Access Control (RBAC)', () => {
  test('Unauthenticated requests to protected endpoints return 401 UNAUTHORIZED', async () => {
    const protectedEndpoints = [
      { method: 'GET', path: '/api/employees' },
      { method: 'GET', path: '/api/statutory-rules/active' },
      { method: 'GET', path: '/api/payroll/monthly?month=7&year=2026' },
      { method: 'GET', path: '/api/payroll/employee/EMP001' },
      { method: 'POST', path: '/api/payroll/preview', body: { salaryStructure: { basic: 20000 } } },
      { method: 'POST', path: '/api/payroll/monthly/finalize', body: { month: 7, year: 2026 } },
      { method: 'POST', path: '/api/payroll/ai-summary', body: { month: 7, year: 2026 } }
    ];

    for (const ep of protectedEndpoints) {
      const { status, data } = await request(ep.path, { method: ep.method, body: ep.body });
      assert.equal(status, 401, `Expected 401 for ${ep.method} ${ep.path}`);
      assert.equal(data.success, false);
      assert.equal(data.error.code, 'UNAUTHORIZED');
      assert.ok(data.error.timestamp);
    }
  });

  test('Invalid Bearer JWT returns 401 INVALID_TOKEN', async () => {
    const { status, data } = await request('/api/auth/me', {
      headers: { Authorization: 'Bearer invalid.jwt.token' }
    });
    assert.equal(status, 401);
    assert.equal(data.error.code, 'INVALID_TOKEN');
  });

  test('Signed Bearer JWT works for GET /api/auth/me and API key exchange', async () => {
    const prevAdminKey = env.ADMIN_KEY;
    env.ADMIN_KEY = 'test-ephemeral-admin-key-999';

    try {
      const tokenRes = await request('/api/auth/token', {
        method: 'POST',
        body: {
          apiKey: 'test-ephemeral-admin-key-999',
          role: 'PAYROLL_ADMIN',
          userId: 'payroll-svc-1'
        }
      });

      assert.equal(tokenRes.status, 200);
      assert.equal(tokenRes.data.success, true);
      assert.ok(tokenRes.data.data.token);
      assert.equal(tokenRes.data.data.user.role, 'PAYROLL_ADMIN');
      // Never expose API key or secret in response
      const rawJson = JSON.stringify(tokenRes.data);
      assert.equal(rawJson.includes('test-ephemeral-admin-key-999'), false);

      const meRes = await request('/api/auth/me', {
        headers: { Authorization: `Bearer ${tokenRes.data.data.token}` }
      });
      assert.equal(meRes.status, 200);
      assert.equal(meRes.data.data.role, 'PAYROLL_ADMIN');
      assert.equal(meRes.data.data.authMethod, 'jwt');
    } finally {
      env.ADMIN_KEY = prevAdminKey;
    }
  });

  test('HR role cannot mutate statutory rules or finalize monthly payroll (403)', async () => {
    const hrToken = signJwt({ sub: 'hr-1', role: 'HR' });

    const ruleRes = await request('/api/statutory-rules', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: { ruleCode: 'HR_ATTEMPT', effectiveFrom: '2026-01-01' }
    });
    assert.equal(ruleRes.status, 403);
    assert.equal(ruleRes.data.error.code, 'UNAUTHORIZED_ADMIN');

    const finRes = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: { month: 7, year: 2026 }
    });
    assert.equal(finRes.status, 403);
    assert.equal(finRes.data.error.code, 'FORBIDDEN');
  });

  test('sanitizeSensitiveText redacts Bearer tokens, Groq keys, and MongoDB URIs', () => {
    const sample = 'Error calling gsk_abc123SECRET456 with Bearer my.jwt.token and mongodb+srv://user:pass@cluster.example/db';
    const cleaned = sanitizeSensitiveText(sample);
    assert.equal(cleaned.includes('gsk_abc123SECRET456'), false);
    assert.equal(cleaned.includes('my.jwt.token'), false);
    assert.equal(cleaned.includes('user:pass'), false);
  });
});

describe('Member 1 & Member 3 Full Integration Flow', () => {
  const adminToken = signJwt({ sub: 'admin-1', role: 'ADMIN' });
  const payrollToken = signJwt({ sub: 'payroll-1', role: 'PAYROLL_ADMIN' });
  const auditorToken = signJwt({ sub: 'auditor-1', role: 'AUDITOR' });

  const emp1Id = `EMP_INT_A_${Date.now()}`;
  const emp2Id = `EMP_INT_B_${Date.now()}`;
  const emp1Token = signJwt({ sub: 'u-emp1', role: 'EMPLOYEE', employeeId: emp1Id });
  const targetMonth = 8;
  const targetYear = 2026;

  test('Enrolls employees and validates GET /api/employees filters & query validation', async () => {
    const badQuery = await request('/api/employees?isActive=invalid', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(badQuery.status, 400);
    assert.equal(badQuery.data.error.code, 'VALIDATION_ERROR');

    const e1 = await request('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: emp1Id,
        firstName: 'Rohan',
        lastName: 'Verma',
        email: `rohan_${Date.now()}@example.com`,
        department: 'Platform',
        designation: 'Backend Engineer',
        stateForPt: 'KARNATAKA',
        pfEligible: true,
        salaryStructure: { basic: 30000, hra: 12000, conveyance: 2000, specialAllowance: 6000 }
      }
    });
    assert.equal(e1.status, 201);

    const e2 = await request('/api/employees', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {
        employeeId: emp2Id,
        firstName: 'Meera',
        lastName: 'Iyer',
        email: `meera_${Date.now()}@example.com`,
        department: 'Platform',
        designation: 'QA Engineer',
        stateForPt: 'MAHARASHTRA',
        pfEligible: true,
        salaryStructure: { basic: 14000, hra: 4000, conveyance: 1500 }
      }
    });
    assert.equal(e2.status, 201);

    const listRes = await request(`/api/employees?department=Platform&search=${emp1Id}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(listRes.status, 200);
    assert.equal(listRes.data.count, 1);
    assert.equal(listRes.data.data[0].employeeId, emp1Id);
  });

  test('Statutory rules validation: non-existent ID returns 404 and PUT validates body', async () => {
    const notFoundRule = await request('/api/statutory-rules/NON_EXISTENT_RULE_XYZ', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(notFoundRule.status, 404);
    assert.equal(notFoundRule.data.error.code, 'NOT_FOUND');

    const badApplicable = await request('/api/statutory-rules/applicable?month=5', {
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.equal(badApplicable.status, 400);
    assert.equal(badApplicable.data.error.code, 'VALIDATION_ERROR');

    const emptyPut = await request('/api/statutory-rules/RULE_DEFAULT_V1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: {}
    });
    assert.equal(emptyPut.status, 400);
    assert.equal(emptyPut.data.error.code, 'VALIDATION_ERROR');

    const badPut = await request('/api/statutory-rules/RULE_DEFAULT_V1', {
      method: 'PUT',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { pf: { employeeRate: 1.5 } }
    });
    assert.equal(badPut.status, 400);
    assert.equal(badPut.data.error.code, 'VALIDATION_ERROR');
  });

  test('POST /api/payroll/preview calculates breakdown without persisting', async () => {
    const badPreview = await request('/api/payroll/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { month: targetMonth, year: targetYear }
    });
    assert.equal(badPreview.status, 400);
    assert.equal(badPreview.data.error.code, 'VALIDATION_ERROR');

    const previewRes = await request('/api/payroll/preview', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: {
        employeeId: emp1Id,
        month: targetMonth,
        year: targetYear,
        workingDays: 31,
        paidDays: 29,
        ncpDays: 2,
        bonus: 2000,
        advanceRecovery: 500
      }
    });

    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.data.success, true);
    assert.equal(previewRes.data.data.isPreview, true);
    assert.equal(previewRes.data.data.persisted, false);
    assert.equal(previewRes.data.data.status, 'PREVIEW');
    assert.ok(previewRes.data.data.earnings.grossEarnings > 0);
    assert.ok(previewRes.data.data.netSalary > 0);

    // Ensure preview did NOT persist a record
    const checkRecords = await request(`/api/payroll/records?employeeId=${emp1Id}&month=${targetMonth}&year=${targetYear}`, {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(checkRecords.status, 200);
    assert.equal(checkRecords.data.count, 0);
  });

  test('POST /api/payroll/process (batch) processes employees & GET monthly/employee endpoints return totals', async () => {
    const processRes = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: {
        month: targetMonth,
        year: targetYear,
        workingDays: 31,
        employees: [
          { employeeId: emp1Id, paidDays: 31, bonus: 3000 },
          { employeeId: emp2Id, paidDays: 26, ncpDays: 5 }
        ]
      }
    });

    assert.equal(processRes.status, 200);
    assert.equal(processRes.data.data.processed, 2);
    assert.equal(processRes.data.data.failed.length, 0);

    // Monthly payroll GET (query style)
    const monthlyRes = await request(`/api/payroll/monthly?month=${targetMonth}&year=${targetYear}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(monthlyRes.status, 200);
    assert.equal(monthlyRes.data.data.totalEmployees, 2);
    assert.equal(monthlyRes.data.data.statusCounts.DRAFT, 2);
    assert.equal(monthlyRes.data.data.isPeriodFinalized, false);
    assert.ok(monthlyRes.data.data.totals.grossEarnings > 0);
    assert.ok(monthlyRes.data.data.totals.netSalary > 0);

    // Monthly payroll GET (path style)
    const monthlyPathRes = await request(`/api/payroll/monthly/${targetYear}/${targetMonth}`, {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(monthlyPathRes.status, 200);
    assert.equal(monthlyPathRes.data.data.totalEmployees, 2);

    // Invalid monthly query returns 400
    const badMonthly = await request('/api/payroll/monthly?month=13&year=2026', {
      headers: { Authorization: `Bearer ${auditorToken}` }
    });
    assert.equal(badMonthly.status, 400);
    assert.equal(badMonthly.data.error.code, 'VALIDATION_ERROR');

    // Employee payroll GET (privileged)
    const empPayrollRes = await request(`/api/payroll/employee/${emp1Id}`, {
      headers: { Authorization: `Bearer ${payrollToken}` }
    });
    assert.equal(empPayrollRes.status, 200);
    assert.equal(empPayrollRes.data.data.count, 1);
    assert.equal(empPayrollRes.data.data.employee.employeeId, emp1Id);

    // Employee RBAC: emp1 can read own payroll, forbidden from reading emp2 or all employees
    const ownPayroll = await request(`/api/payroll/employee/${emp1Id}`, {
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(ownPayroll.status, 200);

    const otherPayroll = await request(`/api/payroll/employee/${emp2Id}`, {
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(otherPayroll.status, 403);
    assert.equal(otherPayroll.data.error.code, 'FORBIDDEN');

    const allEmpsAsEmployee = await request('/api/employees', {
      headers: { Authorization: `Bearer ${emp1Token}` }
    });
    assert.equal(allEmpsAsEmployee.status, 403);
  });

  test('POST /api/payroll/ai-summary generates structured summary and detects anomalies', async () => {
    const emptySummary = await request('/api/payroll/ai-summary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auditorToken}` },
      body: { month: 1, year: 2022 }
    });
    assert.equal(emptySummary.status, 404);
    assert.equal(emptySummary.data.error.code, 'NO_PAYROLL_RECORDS');

    const aiRes = await request('/api/payroll/ai-summary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${auditorToken}` },
      body: { month: targetMonth, year: targetYear, focus: 'executive' }
    });

    assert.equal(aiRes.status, 200);
    assert.equal(aiRes.data.success, true);
    assert.equal(aiRes.data.data.metrics.totalEmployees, 2);
    assert.ok(aiRes.data.data.summary.headline);
    assert.ok(aiRes.data.data.summary.executiveOverview);
    assert.ok(aiRes.data.data.summary.statutoryCompliance);
    assert.ok(Array.isArray(aiRes.data.data.summary.highlights));
    assert.ok(Array.isArray(aiRes.data.data.summary.actionItems));
    // emp2 had 5 NCP days -> should trigger aggregate HIGH_NCP_DAYS anomaly without exposing PII
    assert.ok(aiRes.data.data.metrics.anomalies.some((a) => a.type === 'HIGH_NCP_DAYS'));
  });

  test('POST /api/payroll/monthly/finalize locks period and blocks recalculation', async () => {
    const finalizeRes = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { month: targetMonth, year: targetYear, remarks: 'Finalized for August 2026' }
    });

    assert.equal(finalizeRes.status, 200);
    assert.equal(finalizeRes.data.data.finalizedCount, 2);
    assert.equal(finalizeRes.data.data.statusCounts.FINALIZED, 2);

    // Double finalization rejected with 409
    const doubleFin = await request('/api/payroll/monthly/finalize', {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminToken}` },
      body: { month: targetMonth, year: targetYear }
    });
    assert.equal(doubleFin.status, 409);
    assert.equal(doubleFin.data.error.code, 'ALREADY_FINALIZED');

    // Recalculating finalized employee rejected with 409 RECALCULATION_LOCKED
    const recalcLocked = await request('/api/payroll/process', {
      method: 'POST',
      headers: { Authorization: `Bearer ${payrollToken}` },
      body: { employeeId: emp1Id, month: targetMonth, year: targetYear, paidDays: 30 }
    });
    assert.equal(recalcLocked.status, 409);
    assert.equal(recalcLocked.data.error.code, 'RECALCULATION_LOCKED');
  });
});
