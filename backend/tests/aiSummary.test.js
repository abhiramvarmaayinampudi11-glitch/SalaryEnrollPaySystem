/**
 * Automated Test Suite for Official Groq AI Payroll Summary Endpoint (POST /api/ai/summary)
 * Verifies:
 * - Authentication & RBAC
 * - Validation of month/year and aggregated current/previous month payloads
 * - Deterministic backend totals & percentage difference calculations
 * - Strict PII stripping (no UAN, ESIC IP, PAN, bank details, or personal info sent to Groq)
 * - Governance boundaries (AI never modifies payroll, calculates eligibility, or approves compliance)
 * - Groq timeout handling & API failure fallback without secret leakage
 */

const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { signJwt } = require('../src/middleware/auth');
const {
  GOVERNANCE_POLICY,
  normalizeAggregatedStats,
  computeMonthOverMonthChanges,
  buildGroqSafePayload,
  generatePayrollAiSummary
} = require('../src/services/aiSummaryService');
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

describe('AI Summary Service - Deterministic Math, PII Stripping, Timeout & Fallback', () => {
  test('Calculates deterministic totals (PF, EPS, EDLI, ESIC, CTC) and MoM percentage differences', () => {
    const current = normalizeAggregatedStats({
      month: 8,
      year: 2026,
      employeeCount: 10,
      grossSalary: 550000,
      netSalary: 495000,
      employeePf: 18000,
      employerPf: 5500,
      eps: 12500,
      edli: 750,
      employeeEsic: 1500,
      employerEsic: 6500,
      overtimeAmount: 24000,
      ncpDays: 6
    });

    assert.equal(current.pf.employerEpf, 5500);
    assert.equal(current.pf.employerEps, 12500);
    assert.equal(current.pf.employerEdli, 750);
    assert.equal(current.pf.employerPfTotal, 18750);
    assert.equal(current.totalEmployerContributions, 25250);
    assert.equal(current.monthlyCtc, 575250);

    const previous = normalizeAggregatedStats({
      month: 7,
      year: 2026,
      employeeCount: 10,
      grossSalary: 500000,
      netSalary: 450000,
      employeePf: 18000,
      employerPf: 5500,
      eps: 12500,
      edli: 750,
      employeeEsic: 1500,
      employerEsic: 6500,
      overtimeAmount: 12000,
      ncpDays: 3
    });

    const mom = computeMonthOverMonthChanges(current, previous);
    assert.equal(mom.grossSalary.absoluteDifference, 50000);
    assert.equal(mom.grossSalary.percentageChange, 10);
    assert.equal(mom.netSalary.absoluteDifference, 45000);
    assert.equal(mom.netSalary.percentageChange, 10);
    assert.equal(mom.overtimeAmount.absoluteDifference, 12000);
    assert.equal(mom.overtimeAmount.percentageChange, 100);
    assert.equal(mom.ncpDays.absoluteDifference, 3);
    assert.equal(mom.ncpDays.percentageChange, 100);
  });

  test('buildGroqSafePayload strips all PII (UAN, ESIC IP, PAN, bank details, emails)', () => {
    const currentStats = normalizeAggregatedStats({
      month: 8,
      year: 2026,
      employeeCount: 2,
      grossSalary: 100000,
      netSalary: 90000,
      uan: '100999888777',
      esicIpNumber: '3100112233',
      bankAccount: '123456789012',
      ifsc: 'HDFC0001234',
      pan: 'ABCDE1234F',
      email: 'secret@example.com'
    });

    const safePayload = buildGroqSafePayload({
      period: { month: 8, year: 2026 },
      focus: 'executive',
      currentStats,
      previousStats: null,
      momChanges: null,
      departmentBreakdown: [{ department: 'Engineering', headcount: 2, grossSalary: 100000, netSalary: 90000, monthlyCtc: 104000, uan: 'SHOULD_STRIP' }],
      unusualPatterns: []
    });

    const serialized = JSON.stringify(safePayload);
    for (const forbidden of ['100999888777', '3100112233', '123456789012', 'HDFC0001234', 'ABCDE1234F', 'secret@example.com', 'SHOULD_STRIP', 'uan', 'esicIpNumber', 'bankAccount']) {
      assert.equal(serialized.includes(forbidden), false, `Groq payload must not include ${forbidden}`);
    }
  });

  test('Live Groq integration formats simple-English summary and passes zero PII to SDK', async () => {
    let capturedRequest = null;
    const mockGroqClient = {
      chat: {
        completions: {
          create: async (body) => {
            capturedRequest = body;
            return {
              choices: [
                {
                  message: {
                    content: JSON.stringify({
                      headline: 'August 2026 Payroll Summary: 10 Employees Paid INR 495,000 Net',
                      monthlyPayrollOverview: 'Total gross pay was INR 550,000 with INR 495,000 paid net.',
                      monthToMonthChanges: 'Gross and net pay rose by 10% compared to July 2026.',
                      overtimeAndNcpTrends: 'Overtime doubled (+100%) and NCP days rose from 3 to 6.',
                      pfAndEsicTrends: 'PF and ESIC contributions remained stable month over month.',
                      unusualPatterns: ['Overtime cost increased by 100% compared to previous month.'],
                      managementRecommendations: ['Review overtime approvals for August 2026.']
                    })
                  }
                }
              ]
            };
          }
        }
      }
    };

    const result = await generatePayrollAiSummary(
      {
        month: 8,
        year: 2026,
        employeeCount: 10,
        grossSalary: 550000,
        netSalary: 495000,
        employeePf: 18000,
        employerPf: 5500,
        eps: 12500,
        edli: 750,
        employeeEsic: 1500,
        employerEsic: 6500,
        overtimeAmount: 24000,
        ncpDays: 6,
        uan: '999999999999',
        bankAccount: '998877665544',
        previousMonth: {
          month: 7,
          year: 2026,
          employeeCount: 10,
          grossSalary: 500000,
          netSalary: 450000,
          employeePf: 18000,
          employerPf: 5500,
          eps: 12500,
          edli: 750,
          employeeEsic: 1500,
          employerEsic: 6500,
          overtimeAmount: 12000,
          ncpDays: 3
        }
      },
      { forceGroqEnabled: true, groqClient: mockGroqClient, timeoutMs: 2000 }
    );

    assert.equal(result.mode, 'live');
    assert.ok(capturedRequest);
    const sentPrompt = JSON.stringify(capturedRequest.messages);
    assert.equal(sentPrompt.includes('999999999999'), false);
    assert.equal(sentPrompt.includes('998877665544'), false);
    assert.equal(result.metrics.monthOverMonthChanges.grossSalary.percentageChange, 10);
    assert.equal(result.metrics.monthOverMonthChanges.overtimeAmount.percentageChange, 100);
    assert.deepEqual(result.governance, GOVERNANCE_POLICY);
    assert.equal(result.governance.aiCanModifyPayroll, false);
    assert.equal(result.governance.aiCanCalculateEligibility, false);
    assert.equal(result.governance.aiCanApproveLegalCompliance, false);
  });

  test('Timeout handling: aborts slow Groq request and falls back deterministically', async () => {
    const slowGroqClient = {
      chat: {
        completions: {
          create: (_body, opts) =>
            new Promise((_resolve, reject) => {
              opts?.signal?.addEventListener('abort', () => {
                const abortErr = new Error('The operation was aborted');
                abortErr.name = 'AbortError';
                reject(abortErr);
              });
            })
        }
      }
    };

    const result = await generatePayrollAiSummary(
      {
        month: 9,
        year: 2026,
        employeeCount: 4,
        grossSalary: 200000,
        netSalary: 180000,
        employeePf: 7200,
        employerPf: 2200,
        eps: 5000,
        edli: 300,
        employeeEsic: 600,
        employerEsic: 2600,
        overtimeAmount: 4000,
        ncpDays: 1
      },
      { forceGroqEnabled: true, groqClient: slowGroqClient, timeoutMs: 40 }
    );

    assert.equal(result.mode, 'offline/fallback');
    assert.equal(result.model, 'deterministic-summary-v1');
    assert.ok(result.fallbackReason.includes('timed out'));
    assert.equal(result.metrics.currentMonth.grossSalary, 200000);
    assert.ok(result.summary.monthlyPayrollOverview);
    assert.ok(result.summary.pfAndEsicTrends);
    assert.ok(Array.isArray(result.summary.managementRecommendations));
  });

  test('API failure fallback: catches Groq error, redacts any key, and returns deterministic summary', async () => {
    const failingGroqClient = {
      chat: {
        completions: {
          create: async () => {
            throw new Error('Upstream 401 with key gsk_supersecretkey9999');
          }
        }
      }
    };

    const result = await generatePayrollAiSummary(
      {
        month: 9,
        year: 2026,
        employeeCount: 4,
        grossSalary: 200000,
        netSalary: 180000
      },
      { forceGroqEnabled: true, groqClient: failingGroqClient, timeoutMs: 1000 }
    );

    assert.equal(result.mode, 'offline/fallback');
    assert.equal(result.fallbackReason.includes('gsk_supersecretkey9999'), false);
    assert.ok(result.fallbackReason.includes('[REDACTED_GROQ_KEY]'));
    assert.equal(result.metrics.currentMonth.netSalary, 180000);
  });
});

describe('POST /api/ai/summary REST Endpoint Integration', () => {
  const hrToken = signJwt({ sub: 'hr-ai', role: 'HR' });
  const employeeToken = signJwt({ sub: 'emp-ai', role: 'EMPLOYEE', employeeId: 'EMP001' });

  test('Rejects unauthenticated (401), EMPLOYEE role (403), and invalid inputs (400)', async () => {
    const unauth = await request('/api/ai/summary', {
      method: 'POST',
      body: { month: 8, year: 2026, grossSalary: 100000, netSalary: 90000 }
    });
    assert.equal(unauth.status, 401);

    const empForbidden = await request('/api/ai/summary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${employeeToken}` },
      body: { month: 8, year: 2026, grossSalary: 100000, netSalary: 90000 }
    });
    assert.equal(empForbidden.status, 403);

    const badPayload = await request('/api/ai/summary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: { month: 15, year: 2026, grossSalary: -500, previousMonth: { ncpDays: -2 } }
    });
    assert.equal(badPayload.status, 400);
    assert.equal(badPayload.data.error.code, 'VALIDATION_ERROR');
    assert.ok(badPayload.data.error.details.length >= 3);
  });

  test('Accepts aggregated current and previous month stats and returns deterministic metrics + summary', async () => {
    const res = await request('/api/ai/summary', {
      method: 'POST',
      headers: { Authorization: `Bearer ${hrToken}` },
      body: {
        month: 10,
        year: 2026,
        employeeCount: 5,
        grossSalary: 250000,
        netSalary: 225000,
        employeePf: 9000,
        employerPf: 2750,
        eps: 6250,
        edli: 375,
        employeeEsic: 750,
        employerEsic: 3250,
        overtimeAmount: 45000,
        ncpDays: 16,
        previousMonth: {
          month: 9,
          year: 2026,
          employeeCount: 5,
          grossSalary: 200000,
          netSalary: 180000,
          employeePf: 9000,
          employerPf: 2750,
          eps: 6250,
          edli: 375,
          employeeEsic: 750,
          employerEsic: 3250,
          overtimeAmount: 10000,
          ncpDays: 4
        }
      }
    });

    assert.equal(res.status, 200);
    assert.equal(res.data.success, true);

    const d = res.data.data;
    assert.equal(d.governance.aiCanModifyPayroll, false);
    assert.equal(d.governance.aiCanCalculateEligibility, false);
    assert.equal(d.governance.aiCanApproveLegalCompliance, false);
    assert.equal(d.metrics.currentMonth.pf.employerPfTotal, 9375);
    assert.equal(d.metrics.monthOverMonthChanges.grossSalary.percentageChange, 25);
    assert.equal(d.metrics.monthOverMonthChanges.overtimeAmount.percentageChange, 350);
    assert.equal(d.metrics.monthOverMonthChanges.ncpDays.percentageChange, 300);
    assert.ok(d.summary.monthlyPayrollOverview);
    assert.ok(d.summary.monthToMonthChanges);
    assert.ok(d.summary.overtimeAndNcpTrends);
    assert.ok(d.summary.pfAndEsicTrends);
    assert.ok(Array.isArray(d.summary.unusualPatterns));
    assert.ok(Array.isArray(d.summary.managementRecommendations));
  });
});
