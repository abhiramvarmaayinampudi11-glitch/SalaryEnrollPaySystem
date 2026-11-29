/**
 * AI Payroll Summary Service (Groq Integration)
 *
 * Responsibilities:
 * - Aggregates and normalizes current-month and previous-month payroll statistics deterministically.
 * - Computes all totals, statutory subtotals (EPF, EPS, EDLI, ESIC), and month-over-month percentage
 *   differences in backend code (never delegated to the LLM).
 * - Strictly strips all PII (UAN, ESIC/IP numbers, PAN, bank details, emails, phone numbers, names)
 *   before constructing the Groq prompt.
 * - Enforces request timeout and graceful deterministic fallback on Groq outage, timeout, or missing key.
 * - Never modifies payroll records, never calculates statutory eligibility, and never approves legal compliance.
 */

const Groq = require('groq-sdk');
const env = require('../config/env');
const { round2, safeSum } = require('../utils/mathUtils');
const { getMonthlyPayrollSummary } = require('./payrollProcessingService');
const { AppError, sanitizeSensitiveText } = require('../middleware/errorHandler');

const GOVERNANCE_POLICY = Object.freeze({
  aiCanModifyPayroll: false,
  aiCanCalculateEligibility: false,
  aiCanApproveLegalCompliance: false,
  disclaimer:
    'Informational summary only. All totals and percentage differences are computed deterministically by the backend. ' +
    'AI does not modify payroll, determine statutory eligibility, or grant legal compliance approval.'
});

function nonNegNum(val, fallback = 0) {
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? round2(n) : fallback;
}

/**
 * Normalizes aggregated payroll statistics for a single period from either
 * request-supplied aggregates or stored MonthlyPayroll records.
 */
function normalizeAggregatedStats(source = {}) {
  const employeeCount = Math.max(0, Math.trunc(Number(source.employeeCount ?? source.totalEmployees ?? 0) || 0));
  const grossSalary = nonNegNum(source.grossSalary ?? source.grossEarnings);
  const netSalary = nonNegNum(source.netSalary);

  const employeePf = nonNegNum(source.employeePf);
  const employerEps = nonNegNum(source.employerEps ?? source.eps);
  const employerEdli = nonNegNum(source.employerEdli ?? source.edli);
  const employerAdminCharges = nonNegNum(source.employerAdminCharges ?? source.adminCharges);

  let employerEpf = 0;
  let employerPfTotal = 0;

  if (source.employerEpf !== undefined || source.employerPfEpf !== undefined) {
    employerEpf = nonNegNum(source.employerEpf ?? source.employerPfEpf);
    employerPfTotal = source.employerPfTotal !== undefined
      ? nonNegNum(source.employerPfTotal)
      : safeSum(employerEpf, employerEps, employerEdli, employerAdminCharges);
  } else if (source.employerPf !== undefined) {
    const rawEmployerPf = nonNegNum(source.employerPf);
    if (employerEps > 0 || employerEdli > 0 || employerAdminCharges > 0) {
      employerEpf = rawEmployerPf;
      employerPfTotal = source.employerPfTotal !== undefined
        ? nonNegNum(source.employerPfTotal)
        : safeSum(employerEpf, employerEps, employerEdli, employerAdminCharges);
    } else {
      employerEpf = rawEmployerPf;
      employerPfTotal = source.employerPfTotal !== undefined
        ? nonNegNum(source.employerPfTotal)
        : rawEmployerPf;
    }
  } else {
    employerPfTotal = source.employerPfTotal !== undefined
      ? nonNegNum(source.employerPfTotal)
      : safeSum(employerEps, employerEdli, employerAdminCharges);
  }

  const employeeEsic = nonNegNum(source.employeeEsic);
  const employerEsic = nonNegNum(source.employerEsic);
  const professionalTax = nonNegNum(source.professionalTax ?? source.pt);
  const tds = nonNegNum(source.tds);

  const overtimeAmount = nonNegNum(source.overtimeAmount ?? source.overtime ?? source.overtimePay);
  const overtimeHours = nonNegNum(source.overtimeHours);
  const ncpDays = nonNegNum(source.ncpDays ?? source.ncp ?? source.lopDays);
  const ncpAdjustmentAmount = nonNegNum(source.ncpAdjustmentAmount);
  const bonus = nonNegNum(source.bonus);

  const totalDeductions = source.totalDeductions !== undefined
    ? nonNegNum(source.totalDeductions)
    : safeSum(employeePf, employeeEsic, professionalTax, tds);

  const totalEmployerContributions = safeSum(employerPfTotal, employerEsic);
  const monthlyCtc = source.monthlyCtc !== undefined
    ? nonNegNum(source.monthlyCtc)
    : safeSum(grossSalary, totalEmployerContributions);

  return {
    ...(source.month !== undefined ? { month: Number(source.month) } : {}),
    ...(source.year !== undefined ? { year: Number(source.year) } : {}),
    employeeCount,
    grossSalary,
    netSalary,
    totalDeductions,
    pf: {
      employeePf,
      employerEpf,
      employerEps: employerEps,
      employerEdli: employerEdli,
      employerAdminCharges,
      employerPfTotal,
      combinedPf: safeSum(employeePf, employerPfTotal)
    },
    esic: {
      employeeEsic,
      employerEsic,
      combinedEsic: safeSum(employeeEsic, employerEsic)
    },
    otherTaxes: {
      professionalTax,
      tds
    },
    attendanceAndVariable: {
      overtimeAmount,
      overtimeHours,
      ncpDays,
      ncpAdjustmentAmount,
      bonus
    },
    totalEmployerContributions,
    monthlyCtc,
    averageGrossSalary: employeeCount > 0 ? round2(grossSalary / employeeCount) : 0,
    averageNetSalary: employeeCount > 0 ? round2(netSalary / employeeCount) : 0
  };
}

/**
 * Aggregates stored MonthlyPayroll records into the normalized statistics structure
 * without copying any PII fields (no PAN, UAN, ESIC IP, bank details, email, or names).
 */
function aggregateFromStoredRecords(monthlyData) {
  const { period, totalEmployees, statusCounts, totals, records } = monthlyData;
  let employerEpf = 0;
  let employerEps = 0;
  let employerEdli = 0;
  let employerAdminCharges = 0;
  let overtimeAmount = 0;
  let overtimeHours = 0;
  let ncpDays = 0;
  let ncpAdjustmentAmount = 0;
  let bonus = 0;
  let pfCoveredCount = 0;
  let esicCoveredCount = 0;
  let highNcpEmployeeCount = 0;
  const deptMap = new Map();

  for (const rec of records) {
    employerEpf = safeSum(employerEpf, rec.employerContributions?.pf?.epf ?? 0);
    employerEps = safeSum(employerEps, rec.employerContributions?.pf?.eps ?? 0);
    employerEdli = safeSum(employerEdli, rec.employerContributions?.pf?.edli ?? 0);
    employerAdminCharges = safeSum(employerAdminCharges, rec.employerContributions?.pf?.adminCharges ?? 0);

    overtimeAmount = safeSum(overtimeAmount, rec.earnings?.overtimeAmount ?? 0);
    overtimeHours = safeSum(overtimeHours, rec.attendance?.overtimeHours ?? 0);
    const recNcp = rec.attendance?.ncpDays ?? 0;
    if (recNcp >= 5) highNcpEmployeeCount += 1;
    ncpDays = safeSum(ncpDays, recNcp);
    ncpAdjustmentAmount = safeSum(ncpAdjustmentAmount, rec.salaryComparison?.ncpAdjustmentAmount ?? 0);
    bonus = safeSum(bonus, rec.earnings?.bonus ?? 0);

    if ((rec.deductions?.employeePf ?? 0) > 0) pfCoveredCount += 1;
    if ((rec.deductions?.employeeEsic ?? 0) > 0 || (rec.employerContributions?.esic?.total ?? 0) > 0) esicCoveredCount += 1;

    const dept = rec.department || 'General';
    const d = deptMap.get(dept) || { department: dept, headcount: 0, grossSalary: 0, netSalary: 0, monthlyCtc: 0 };
    d.headcount += 1;
    d.grossSalary = safeSum(d.grossSalary, rec.earnings?.grossEarnings ?? rec.earnings?.grossSalary ?? 0);
    d.netSalary = safeSum(d.netSalary, rec.netSalary ?? 0);
    d.monthlyCtc = safeSum(d.monthlyCtc, rec.costToCompany?.monthlyCtc ?? 0);
    deptMap.set(dept, d);
  }

  const normalized = normalizeAggregatedStats({
    month: period.month,
    year: period.year,
    employeeCount: totalEmployees,
    grossSalary: totals.grossEarnings,
    netSalary: totals.netSalary,
    totalDeductions: totals.totalDeductions,
    employeePf: totals.employeePf,
    employerEpf,
    employerEps,
    employerEdli,
    employerAdminCharges,
    employerPfTotal: totals.employerPf,
    employeeEsic: totals.employeeEsic,
    employerEsic: totals.employerEsic,
    professionalTax: totals.professionalTax,
    tds: totals.tds,
    overtimeAmount,
    overtimeHours,
    ncpDays,
    ncpAdjustmentAmount,
    bonus,
    monthlyCtc: totals.monthlyCtc
  });

  return {
    stats: normalized,
    statusCounts,
    complianceCounts: {
      pfCoveredCount,
      esicCoveredCount,
      highNcpEmployeeCount
    },
    departmentBreakdown: Array.from(deptMap.values())
  };
}

/**
 * Computes deterministic absolute and percentage delta between two values.
 */
function computeDelta(currentVal, previousVal) {
  const curr = round2(Number(currentVal) || 0);
  const prev = round2(Number(previousVal) || 0);
  const absoluteDifference = round2(curr - prev);
  let percentageChange = null;
  if (prev > 0) {
    percentageChange = round2(((curr - prev) / prev) * 100);
  } else if (curr === 0 && prev === 0) {
    percentageChange = 0;
  }
  return {
    previous: prev,
    current: curr,
    absoluteDifference,
    percentageChange
  };
}

/**
 * Computes deterministic month-over-month comparisons across all core payroll metrics.
 */
function computeMonthOverMonthChanges(currentStats, previousStats) {
  if (!previousStats) return null;

  return {
    previousPeriod: previousStats.month && previousStats.year
      ? { month: previousStats.month, year: previousStats.year }
      : null,
    employeeCount: computeDelta(currentStats.employeeCount, previousStats.employeeCount),
    grossSalary: computeDelta(currentStats.grossSalary, previousStats.grossSalary),
    netSalary: computeDelta(currentStats.netSalary, previousStats.netSalary),
    totalDeductions: computeDelta(currentStats.totalDeductions, previousStats.totalDeductions),
    employeePf: computeDelta(currentStats.pf.employeePf, previousStats.pf.employeePf),
    employerPfTotal: computeDelta(currentStats.pf.employerPfTotal, previousStats.pf.employerPfTotal),
    employerEps: computeDelta(currentStats.pf.employerEps, previousStats.pf.employerEps),
    employerEdli: computeDelta(currentStats.pf.employerEdli, previousStats.pf.employerEdli),
    employeeEsic: computeDelta(currentStats.esic.employeeEsic, previousStats.esic.employeeEsic),
    employerEsic: computeDelta(currentStats.esic.employerEsic, previousStats.esic.employerEsic),
    overtimeAmount: computeDelta(currentStats.attendanceAndVariable.overtimeAmount, previousStats.attendanceAndVariable.overtimeAmount),
    ncpDays: computeDelta(currentStats.attendanceAndVariable.ncpDays, previousStats.attendanceAndVariable.ncpDays),
    monthlyCtc: computeDelta(currentStats.monthlyCtc, previousStats.monthlyCtc)
  };
}

/**
 * Deterministically detects unusual payroll patterns from aggregated metrics and MoM deltas.
 */
function detectUnusualPatterns(currentStats, momChanges, statusCounts = null, complianceCounts = null) {
  const patterns = [];

  if (complianceCounts && complianceCounts.highNcpEmployeeCount > 0) {
    patterns.push({
      type: 'HIGH_NCP_DAYS',
      severity: 'MEDIUM',
      detail: `${complianceCounts.highNcpEmployeeCount} employee(s) recorded 5 or more NCP/unpaid leave days in this period.`
    });
  }

  if (currentStats.grossSalary > 0 && currentStats.attendanceAndVariable.overtimeAmount > currentStats.grossSalary * 0.15) {
    const otPct = round2((currentStats.attendanceAndVariable.overtimeAmount / currentStats.grossSalary) * 100);
    patterns.push({
      type: 'HIGH_OVERTIME_SHARE',
      severity: 'MEDIUM',
      detail: `Overtime pay (INR ${currentStats.attendanceAndVariable.overtimeAmount}) accounts for ${otPct}% of gross salary.`
    });
  }

  if (currentStats.employeeCount > 0 && currentStats.attendanceAndVariable.ncpDays / currentStats.employeeCount >= 3) {
    const avgNcp = round2(currentStats.attendanceAndVariable.ncpDays / currentStats.employeeCount);
    patterns.push({
      type: 'ELEVATED_NCP_DAYS',
      severity: 'MEDIUM',
      detail: `Average NCP/unpaid leave is ${avgNcp} days per employee (${currentStats.attendanceAndVariable.ncpDays} total NCP days).`
    });
  } else if (currentStats.employeeCount === 0 && currentStats.attendanceAndVariable.ncpDays >= 5) {
    patterns.push({
      type: 'ELEVATED_NCP_DAYS',
      severity: 'MEDIUM',
      detail: `Total NCP/unpaid leave days is ${currentStats.attendanceAndVariable.ncpDays}.`
    });
  }

  if (currentStats.grossSalary > 0 && currentStats.totalDeductions > currentStats.grossSalary * 0.4) {
    const dedPct = round2((currentStats.totalDeductions / currentStats.grossSalary) * 100);
    patterns.push({
      type: 'HIGH_DEDUCTION_RATIO',
      severity: 'HIGH',
      detail: `Total employee deductions represent ${dedPct}% of gross salary.`
    });
  }

  if (momChanges) {
    const checks = [
      { key: 'grossSalary', label: 'Gross salary', threshold: 15 },
      { key: 'netSalary', label: 'Net salary', threshold: 15 },
      { key: 'overtimeAmount', label: 'Overtime cost', threshold: 25 },
      { key: 'ncpDays', label: 'NCP days', threshold: 30 },
      { key: 'employeePf', label: 'Employee PF', threshold: 15 },
      { key: 'employeeEsic', label: 'Employee ESIC', threshold: 20 }
    ];

    for (const chk of checks) {
      const delta = momChanges[chk.key];
      if (delta && delta.percentageChange !== null && Math.abs(delta.percentageChange) >= chk.threshold) {
        const direction = delta.percentageChange > 0 ? 'increased' : 'decreased';
        patterns.push({
          type: `MOM_VARIANCE_${chk.key.toUpperCase()}`,
          severity: Math.abs(delta.percentageChange) >= 30 ? 'HIGH' : 'INFO',
          detail: `${chk.label} ${direction} by ${Math.abs(delta.percentageChange)}% compared to the previous month.`
        });
      }
    }
  }

  if (statusCounts && ((statusCounts.DRAFT || 0) + (statusCounts.PROCESSED || 0)) > 0) {
    const pending = (statusCounts.DRAFT || 0) + (statusCounts.PROCESSED || 0);
    patterns.push({
      type: 'UNFINALIZED_RECORDS',
      severity: 'INFO',
      detail: `${pending} payroll record(s) remain in DRAFT or PROCESSED status and are not yet finalized.`
    });
  }

  return patterns;
}

/**
 * Strips any potential PII keys and builds the exact minimal aggregated payload sent to Groq.
 */
function buildGroqSafePayload({ period, focus, currentStats, previousStats, momChanges, departmentBreakdown, unusualPatterns }) {
  return {
    period,
    focus,
    currentMonth: {
      employeeCount: currentStats.employeeCount,
      grossSalary: currentStats.grossSalary,
      netSalary: currentStats.netSalary,
      totalDeductions: currentStats.totalDeductions,
      employeePf: currentStats.pf.employeePf,
      employerEpf: currentStats.pf.employerEpf,
      employerEps: currentStats.pf.employerEps,
      employerEdli: currentStats.pf.employerEdli,
      employerAdminCharges: currentStats.pf.employerAdminCharges,
      employerPfTotal: currentStats.pf.employerPfTotal,
      employeeEsic: currentStats.esic.employeeEsic,
      employerEsic: currentStats.esic.employerEsic,
      overtimeAmount: currentStats.attendanceAndVariable.overtimeAmount,
      overtimeHours: currentStats.attendanceAndVariable.overtimeHours,
      ncpDays: currentStats.attendanceAndVariable.ncpDays,
      monthlyCtc: currentStats.monthlyCtc,
      averageGrossSalary: currentStats.averageGrossSalary,
      averageNetSalary: currentStats.averageNetSalary
    },
    previousMonth: previousStats
      ? {
          employeeCount: previousStats.employeeCount,
          grossSalary: previousStats.grossSalary,
          netSalary: previousStats.netSalary,
          employeePf: previousStats.pf.employeePf,
          employerEpf: previousStats.pf.employerEpf,
          employerEps: previousStats.pf.employerEps,
          employerEdli: previousStats.pf.employerEdli,
          employerPfTotal: previousStats.pf.employerPfTotal,
          employeeEsic: previousStats.esic.employeeEsic,
          employerEsic: previousStats.esic.employerEsic,
          overtimeAmount: previousStats.attendanceAndVariable.overtimeAmount,
          ncpDays: previousStats.attendanceAndVariable.ncpDays,
          monthlyCtc: previousStats.monthlyCtc
        }
      : null,
    monthOverMonthChanges: momChanges,
    departmentBreakdown: (departmentBreakdown || []).map((d) => ({
      department: d.department,
      headcount: d.headcount,
      grossSalary: d.grossSalary,
      netSalary: d.netSalary,
      monthlyCtc: d.monthlyCtc
    })),
    detectedPatterns: unusualPatterns
  };
}

/**
 * Generates deterministic plain-English explanations when Groq is disabled, times out, or fails.
 */
function buildDeterministicSummary({ period, currentStats, momChanges, unusualPatterns }) {
  const periodLabel = `${String(period.month).padStart(2, '0')}/${period.year}`;
  const headcountText = currentStats.employeeCount > 0 ? `${currentStats.employeeCount} employee(s)` : 'the payroll batch';

  const monthlyPayrollOverview =
    `For ${periodLabel}, ${headcountText} recorded INR ${currentStats.grossSalary.toFixed(2)} in total gross salary, ` +
    `INR ${currentStats.totalDeductions.toFixed(2)} in deductions, and INR ${currentStats.netSalary.toFixed(2)} in net pay. ` +
    `Total employer statutory contributions were INR ${currentStats.totalEmployerContributions.toFixed(2)}, resulting in a monthly CTC of INR ${currentStats.monthlyCtc.toFixed(2)}.`;

  let monthToMonthChanges = 'Previous-month comparison statistics were not provided, so month-to-month percentage trends are not available.';
  if (momChanges) {
    const fmt = (label, d) => {
      const pct = d.percentageChange !== null ? `${d.percentageChange >= 0 ? '+' : ''}${d.percentageChange}%` : 'N/A';
      return `${label}: ${d.previous.toFixed(2)} -> ${d.current.toFixed(2)} (${pct})`;
    };
    monthToMonthChanges =
      `Compared with the previous month: ${fmt('Gross Salary', momChanges.grossSalary)}; ` +
      `${fmt('Net Salary', momChanges.netSalary)}; ` +
      `${fmt('Overtime', momChanges.overtimeAmount)}; ` +
      `${fmt('NCP Days', momChanges.ncpDays)}.`;
  }

  const overtimeAndNcpTrends =
    `Overtime pay totaled INR ${currentStats.attendanceAndVariable.overtimeAmount.toFixed(2)} ` +
    `(${currentStats.attendanceAndVariable.overtimeHours} hours), while non-contributing/unpaid leave totaled ` +
    `${currentStats.attendanceAndVariable.ncpDays} day(s).`;

  const pfAndEsicTrends =
    `Employee PF deduction was INR ${currentStats.pf.employeePf.toFixed(2)} and employer PF totaled INR ${currentStats.pf.employerPfTotal.toFixed(2)} ` +
    `(EPF: INR ${currentStats.pf.employerEpf.toFixed(2)}, EPS: INR ${currentStats.pf.employerEps.toFixed(2)}, EDLI: INR ${currentStats.pf.employerEdli.toFixed(2)}). ` +
    `Employee ESIC was INR ${currentStats.esic.employeeEsic.toFixed(2)} and employer ESIC was INR ${currentStats.esic.employerEsic.toFixed(2)}.`;

  const unusualPatternStrings = unusualPatterns.length > 0
    ? unusualPatterns.map((p) => p.detail)
    : ['No significant month-over-month spikes or unusual statutory variances detected.'];

  const managementRecommendations = [];
  if (unusualPatterns.some((p) => p.type === 'HIGH_OVERTIME_SHARE' || p.type === 'MOM_VARIANCE_OVERTIMEAMOUNT')) {
    managementRecommendations.push('Review departmental shift planning and overtime approvals to control variable labor costs.');
  }
  if (unusualPatterns.some((p) => p.type === 'ELEVATED_NCP_DAYS' || p.type === 'MOM_VARIANCE_NCPDAYS')) {
    managementRecommendations.push('Audit attendance and unpaid leave (NCP) logs before finalizing monthly disbursement.');
  }
  if (unusualPatterns.some((p) => p.type === 'UNFINALIZED_RECORDS')) {
    managementRecommendations.push('Review pending DRAFT/PROCESSED payroll records and run monthly finalization once verified.');
  }
  if (managementRecommendations.length === 0) {
    managementRecommendations.push('Maintain current payroll controls and verify statutory remittance schedules before month-end close.');
  }

  return {
    headline: `Payroll Summary (${periodLabel}): Gross INR ${currentStats.grossSalary.toFixed(2)} | Net INR ${currentStats.netSalary.toFixed(2)}`,
    monthlyPayrollOverview,
    monthToMonthChanges,
    overtimeAndNcpTrends,
    pfAndEsicTrends,
    unusualPatterns: unusualPatternStrings,
    managementRecommendations,
    // Backward-compatible summary aliases
    executiveOverview: `${monthlyPayrollOverview} ${monthToMonthChanges}`,
    statutoryCompliance: pfAndEsicTrends,
    highlights: [
      `Gross Salary: INR ${currentStats.grossSalary.toFixed(2)} | Net Salary: INR ${currentStats.netSalary.toFixed(2)}`,
      pfAndEsicTrends,
      overtimeAndNcpTrends
    ],
    actionItems: managementRecommendations
  };
}

/**
 * Calls Groq Chat Completions API with strict timeout enforcement and AbortController.
 */
async function callGroqWithTimeout(safePromptPayload, { groqClient = null, timeoutMs = env.GROQ_TIMEOUT_MS } = {}) {
  const client = groqClient || new Groq({ apiKey: env.GROQ_API_KEY });
  const controller = new AbortController();
  let timer = null;

  const systemPrompt =
    'You are an assistant explaining Indian monthly payroll analytics to HR and finance managers in clear, simple English. ' +
    'Use ONLY the deterministic numbers and percentages provided in the JSON input—do not invent figures. ' +
    'Do NOT modify payroll, calculate statutory eligibility, or approve legal compliance. ' +
    'Respond with a JSON object containing exact keys: ' +
    '"headline" (string), ' +
    '"monthlyPayrollOverview" (string), ' +
    '"monthToMonthChanges" (string), ' +
    '"overtimeAndNcpTrends" (string), ' +
    '"pfAndEsicTrends" (string), ' +
    '"unusualPatterns" (array of concise strings), ' +
    '"managementRecommendations" (array of concise strings).';

  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      controller.abort();
      const timeoutErr = new Error(`Groq API request timed out after ${timeoutMs}ms.`);
      timeoutErr.code = 'GROQ_TIMEOUT';
      reject(timeoutErr);
    }, timeoutMs);
  });

  const requestPromise = client.chat.completions.create(
    {
      model: env.GROQ_MODEL,
      temperature: 0.2,
      max_tokens: 900,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify(safePromptPayload) }
      ]
    },
    { signal: controller.signal, timeout: timeoutMs }
  );

  try {
    const completion = await Promise.race([requestPromise, timeoutPromise]);
    const rawText = completion?.choices?.[0]?.message?.content || '';
    const parsed = JSON.parse(rawText);
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Groq returned an invalid JSON summary payload.');
    }
    return parsed;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Main service entry point for POST /api/ai/summary and POST /api/payroll/ai-summary.
 */
async function generatePayrollAiSummary(input = {}, options = {}) {
  const numMonth = Number(input.month);
  const numYear = Number(input.year);
  const normalizedEmpId = input.employeeId ? String(input.employeeId).toUpperCase().trim() : null;
  const focus = input.focus ? String(input.focus).toLowerCase().trim() : (normalizedEmpId ? 'employee' : 'executive');

  const hasExplicitAggregates =
    input.currentMonth !== undefined ||
    input.grossSalary !== undefined ||
    input.grossEarnings !== undefined ||
    input.netSalary !== undefined;

  let currentStats;
  let statusCounts = null;
  let complianceCounts = null;
  let departmentBreakdown = [];

  if (hasExplicitAggregates) {
    const rawCurrent = input.currentMonth && typeof input.currentMonth === 'object'
      ? { month: numMonth, year: numYear, ...input.currentMonth }
      : input;
    currentStats = normalizeAggregatedStats(rawCurrent);
    if (Array.isArray(input.departmentBreakdown)) {
      departmentBreakdown = input.departmentBreakdown.map((d) => ({
        department: String(d.department || 'General'),
        headcount: Math.max(0, Math.trunc(Number(d.headcount) || 0)),
        grossSalary: nonNegNum(d.grossSalary ?? d.grossEarnings),
        netSalary: nonNegNum(d.netSalary),
        monthlyCtc: nonNegNum(d.monthlyCtc)
      }));
    }
  } else {
    const monthlyData = await getMonthlyPayrollSummary({ month: numMonth, year: numYear });
    const scopedRecords = normalizedEmpId
      ? monthlyData.records.filter((r) => r.employeeId === normalizedEmpId)
      : monthlyData.records;

    if (scopedRecords.length === 0) {
      const scopeMsg = normalizedEmpId
        ? `employee ${normalizedEmpId} in period ${numMonth}/${numYear}`
        : `period ${numMonth}/${numYear}`;
      throw new AppError(404, 'NO_PAYROLL_RECORDS', `No payroll records found for ${scopeMsg}. Process payroll or provide aggregated statistics.`);
    }

    let scopedData = monthlyData;
    if (normalizedEmpId) {
      const { aggregatePayrollTotals } = require('./payrollProcessingService');
      const agg = aggregatePayrollTotals(scopedRecords);
      scopedData = {
        period: { month: numMonth, year: numYear },
        totalEmployees: scopedRecords.length,
        statusCounts: agg.statusCounts,
        totals: agg.totals,
        records: scopedRecords
      };
    }

    const aggregated = aggregateFromStoredRecords(scopedData);
    currentStats = aggregated.stats;
    statusCounts = aggregated.statusCounts;
    complianceCounts = aggregated.complianceCounts;
    departmentBreakdown = aggregated.departmentBreakdown;
  }

  // Resolve previous month statistics (explicit payload OR auto-lookup from stored payroll records)
  let previousStats = null;
  if (input.previousMonth && typeof input.previousMonth === 'object') {
    const prevMonthDefault = numMonth === 1 ? 12 : numMonth - 1;
    const prevYearDefault = numMonth === 1 ? numYear - 1 : numYear;
    previousStats = normalizeAggregatedStats({
      month: prevMonthDefault,
      year: prevYearDefault,
      ...input.previousMonth
    });
  } else if (!hasExplicitAggregates) {
    const prevMonth = numMonth === 1 ? 12 : numMonth - 1;
    const prevYear = numMonth === 1 ? numYear - 1 : numYear;
    const prevData = await getMonthlyPayrollSummary({ month: prevMonth, year: prevYear });
    const prevRecords = normalizedEmpId
      ? prevData.records.filter((r) => r.employeeId === normalizedEmpId)
      : prevData.records;

    if (prevRecords.length > 0) {
      let scopedPrev = prevData;
      if (normalizedEmpId) {
        const { aggregatePayrollTotals } = require('./payrollProcessingService');
        const agg = aggregatePayrollTotals(prevRecords);
        scopedPrev = {
          period: { month: prevMonth, year: prevYear },
          totalEmployees: prevRecords.length,
          statusCounts: agg.statusCounts,
          totals: agg.totals,
          records: prevRecords
        };
      }
      previousStats = aggregateFromStoredRecords(scopedPrev).stats;
    }
  }

  const momChanges = computeMonthOverMonthChanges(currentStats, previousStats);
  const unusualPatterns = detectUnusualPatterns(currentStats, momChanges, statusCounts, complianceCounts);

  const period = { month: numMonth, year: numYear };
  const safePromptPayload = buildGroqSafePayload({
    period,
    focus,
    currentStats,
    previousStats,
    momChanges,
    departmentBreakdown,
    unusualPatterns
  });

  const deterministic = buildDeterministicSummary({
    period,
    currentStats,
    momChanges,
    unusualPatterns
  });

  const metricsResponse = {
    totalEmployees: currentStats.employeeCount,
    ...(statusCounts ? { statusCounts } : {}),
    ...(complianceCounts ? { complianceCounts } : {}),
    currentMonth: currentStats,
    previousMonth: previousStats,
    monthOverMonthChanges: momChanges,
    departmentBreakdown,
    anomalies: unusualPatterns,
    // Backward-compatible totals alias
    totals: {
      grossEarnings: currentStats.grossSalary,
      totalDeductions: currentStats.totalDeductions,
      netSalary: currentStats.netSalary,
      employeePf: currentStats.pf.employeePf,
      employerPf: currentStats.pf.employerPfTotal,
      employerEpf: currentStats.pf.employerEpf,
      employerEps: currentStats.pf.employerEps,
      employerEdli: currentStats.pf.employerEdli,
      employeeEsic: currentStats.esic.employeeEsic,
      employerEsic: currentStats.esic.employerEsic,
      professionalTax: currentStats.otherTaxes.professionalTax,
      tds: currentStats.otherTaxes.tds,
      totalEmployerContributions: currentStats.totalEmployerContributions,
      monthlyCtc: currentStats.monthlyCtc
    }
  };

  const groqConfigured = options.forceGroqEnabled !== undefined ? options.forceGroqEnabled : env.isGroqConfigured();

  if (!groqConfigured) {
    return {
      period,
      scope: normalizedEmpId ? 'EMPLOYEE' : 'ORGANIZATION',
      employeeId: normalizedEmpId,
      focus,
      mode: 'offline/mock',
      model: 'deterministic-summary-v1',
      generatedAt: new Date().toISOString(),
      governance: GOVERNANCE_POLICY,
      metrics: metricsResponse,
      summary: deterministic
    };
  }

  try {
    const parsed = await callGroqWithTimeout(safePromptPayload, {
      groqClient: options.groqClient,
      timeoutMs: options.timeoutMs ?? env.GROQ_TIMEOUT_MS
    });

    const unusualList = Array.isArray(parsed.unusualPatterns) && parsed.unusualPatterns.length > 0
      ? parsed.unusualPatterns
      : deterministic.unusualPatterns;
    const recList = Array.isArray(parsed.managementRecommendations) && parsed.managementRecommendations.length > 0
      ? parsed.managementRecommendations
      : deterministic.managementRecommendations;

    return {
      period,
      scope: normalizedEmpId ? 'EMPLOYEE' : 'ORGANIZATION',
      employeeId: normalizedEmpId,
      focus,
      mode: 'live',
      model: env.GROQ_MODEL,
      generatedAt: new Date().toISOString(),
      governance: GOVERNANCE_POLICY,
      metrics: metricsResponse,
      summary: {
        headline: parsed.headline || deterministic.headline,
        monthlyPayrollOverview: parsed.monthlyPayrollOverview || deterministic.monthlyPayrollOverview,
        monthToMonthChanges: parsed.monthToMonthChanges || deterministic.monthToMonthChanges,
        overtimeAndNcpTrends: parsed.overtimeAndNcpTrends || deterministic.overtimeAndNcpTrends,
        pfAndEsicTrends: parsed.pfAndEsicTrends || deterministic.pfAndEsicTrends,
        unusualPatterns: unusualList,
        managementRecommendations: recList,
        // Backward-compatible summary fields
        executiveOverview: parsed.monthlyPayrollOverview || deterministic.executiveOverview,
        statutoryCompliance: parsed.pfAndEsicTrends || deterministic.statutoryCompliance,
        highlights: [
          parsed.monthlyPayrollOverview || deterministic.monthlyPayrollOverview,
          parsed.pfAndEsicTrends || deterministic.pfAndEsicTrends,
          parsed.overtimeAndNcpTrends || deterministic.overtimeAndNcpTrends
        ],
        actionItems: recList
      }
    };
  } catch (err) {
    const isTimeout = err?.code === 'GROQ_TIMEOUT' || err?.name === 'AbortError';
    return {
      period,
      scope: normalizedEmpId ? 'EMPLOYEE' : 'ORGANIZATION',
      employeeId: normalizedEmpId,
      focus,
      mode: 'offline/fallback',
      model: 'deterministic-summary-v1',
      fallbackReason: isTimeout
        ? `Groq API request timed out after ${options.timeoutMs ?? env.GROQ_TIMEOUT_MS}ms`
        : sanitizeSensitiveText(err?.message || 'Groq API request failed'),
      generatedAt: new Date().toISOString(),
      governance: GOVERNANCE_POLICY,
      metrics: metricsResponse,
      summary: deterministic
    };
  }
}

module.exports = {
  GOVERNANCE_POLICY,
  normalizeAggregatedStats,
  computeMonthOverMonthChanges,
  detectUnusualPatterns,
  buildGroqSafePayload,
  generatePayrollAiSummary
};
