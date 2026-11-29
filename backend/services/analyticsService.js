const MonthlyPayrollRecord = require('../models/MonthlyPayrollRecord');
const Employee = require('../models/Employee');
const ExportBatch = require('../models/ExportBatch');
const StatutoryRule = require('../models/StatutoryRule');

const MONTH_NAMES = [
    'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
    'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'
];

function formatMonthLabel(month, year) {
    const name = MONTH_NAMES[month - 1] || `M${month}`;
    return `${name} ${year}`;
}

function getPreviousPeriod(month, year) {
    if (month === 1) {
        return { month: 12, year: year - 1 };
    }
    return { month: month - 1, year };
}

/**
 * Aggregates monthly payroll records for a given year, sorted from month 1 to 12.
 * @param {number} year
 * @returns {Promise<Array<Object>>}
 */
async function getMonthlyTrends(year) {
    const targetYear = Number(year);

    const trends = await MonthlyPayrollRecord.aggregate([
        { $match: { year: targetYear } },
        {
            $group: {
                _id: { month: '$month', year: '$year' },
                headcount: { $sum: 1 },
                totalGrossWages: { $sum: '$grossWages' },
                totalNetPay: { $sum: '$netPay' },
                totalPfEmployee: { $sum: '$pfEmployeeShare' },
                totalPfEmployer: { $sum: '$pfEmployerShare' },
                totalEpsEmployer: { $sum: '$epsEmployerShare' },
                totalEdliEmployer: { $sum: '$edliEmployerShare' },
                totalEsicEmployee: { $sum: '$esicEmployeeShare' },
                totalEsicEmployer: { $sum: '$esicEmployerShare' },
                totalNcpDays: { $sum: '$ncpDays' },
                totalOtAmount: { $sum: '$otAmount' }
            }
        },
        {
            $project: {
                _id: 0,
                month: '$_id.month',
                year: '$_id.year',
                headcount: 1,
                totalGrossWages: 1,
                totalNetPay: 1,
                totalPfEmployee: 1,
                totalPfEmployer: 1,
                totalEpsEmployer: 1,
                totalEdliEmployer: 1,
                totalEsicEmployee: 1,
                totalEsicEmployer: 1,
                totalNcpDays: 1,
                totalOtAmount: 1
            }
        },
        { $sort: { month: 1 } }
    ]);

    return trends;
}

/**
 * Fetches an employee profile, chronological payroll history, and lifetime totals.
 * Returns null if the employee does not exist.
 * @param {string} employeeId
 * @returns {Promise<Object|null>}
 */
async function getEmployeeHistory(employeeId) {
    const employee = await Employee.findOne({ employeeId }).lean();
    if (!employee) {
        return null;
    }

    const [aggregated] = await MonthlyPayrollRecord.aggregate([
        { $match: { employeeId } },
        { $sort: { year: 1, month: 1 } },
        {
            $facet: {
                records: [
                    {
                        $project: {
                            __v: 0
                        }
                    }
                ],
                totals: [
                    {
                        $group: {
                            _id: null,
                            monthsRecorded: { $sum: 1 },
                            totalGrossPay: { $sum: '$grossWages' },
                            totalNetPay: { $sum: '$netPay' },
                            totalPfEmployee: { $sum: '$pfEmployeeShare' },
                            totalPfEmployer: { $sum: '$pfEmployerShare' },
                            totalEpsEmployer: { $sum: '$epsEmployerShare' },
                            totalEdliEmployer: { $sum: '$edliEmployerShare' },
                            totalEsicEmployee: { $sum: '$esicEmployeeShare' },
                            totalEsicEmployer: { $sum: '$esicEmployerShare' },
                            totalNcpDays: { $sum: '$ncpDays' },
                            totalOtAmount: { $sum: '$otAmount' },
                            totalAdvanceDeduction: { $sum: '$advanceDeduction' }
                        }
                    }
                ]
            }
        }
    ]);

    const rawTotals = (aggregated && aggregated.totals && aggregated.totals[0]) || {};
    const totalPfEmployee = rawTotals.totalPfEmployee || 0;
    const totalPfEmployer = rawTotals.totalPfEmployer || 0;
    const totalEpsEmployer = rawTotals.totalEpsEmployer || 0;
    const totalEdliEmployer = rawTotals.totalEdliEmployer || 0;
    const totalEsicEmployee = rawTotals.totalEsicEmployee || 0;
    const totalEsicEmployer = rawTotals.totalEsicEmployer || 0;

    return {
        employee,
        records: (aggregated && aggregated.records) || [],
        lifetimeTotals: {
            monthsRecorded: rawTotals.monthsRecorded || 0,
            totalGrossPay: rawTotals.totalGrossPay || 0,
            totalNetPay: rawTotals.totalNetPay || 0,
            totalPfContribution: totalPfEmployee + totalPfEmployer + totalEpsEmployer,
            totalPfEmployee,
            totalPfEmployer,
            totalEpsEmployer,
            totalEdliEmployer,
            totalEsicContribution: totalEsicEmployee + totalEsicEmployer,
            totalEsicEmployee,
            totalEsicEmployer,
            totalNcpDays: rawTotals.totalNcpDays || 0,
            totalOtAmount: rawTotals.totalOtAmount || 0,
            totalAdvanceDeduction: rawTotals.totalAdvanceDeduction || 0
        }
    };
}

/**
 * Generates a structured statutory compliance & payroll summary for a given month/year.
 * Formatted cleanly for direct consumption by API clients or Groq LLM executive summary prompts.
 * @param {number} month
 * @param {number} year
 * @returns {Promise<Object>}
 */
async function getComplianceSummary(month, year) {
    const targetMonth = Number(month);
    const targetYear = Number(year);
    const prev = getPreviousPeriod(targetMonth, targetYear);

    const activeRule = await StatutoryRule.findOne({ isActive: true }).sort({ effectiveFrom: -1 }).lean();
    const pfWageCeiling = (activeRule && activeRule.pfWageCeiling) || 15000;
    const esicWageCeiling = (activeRule && activeRule.esicWageCeiling) || 21000;

    const [
        activeHeadcountAgg,
        payrollAgg,
        prevMonthAgg,
        exportBatches
    ] = await Promise.all([
        Employee.aggregate([
            { $match: { isActive: true } },
            { $count: 'count' }
        ]),
        MonthlyPayrollRecord.aggregate([
            { $match: { month: targetMonth, year: targetYear } },
            {
                $facet: {
                    metrics: [
                        {
                            $group: {
                                _id: null,
                                payrollRecordsCount: { $sum: 1 },
                                draftCount: {
                                    $sum: { $cond: [{ $eq: ['$status', 'DRAFT'] }, 1, 0] }
                                },
                                finalizedCount: {
                                    $sum: { $cond: [{ $eq: ['$status', 'FINALIZED'] }, 1, 0] }
                                },
                                totalGrossWages: { $sum: '$grossWages' },
                                totalNetPay: { $sum: '$netPay' },
                                totalOtAmount: { $sum: '$otAmount' },
                                totalAdvanceDeduction: { $sum: '$advanceDeduction' },
                                totalNcpDays: { $sum: '$ncpDays' },
                                pfEmployeeShare: { $sum: '$pfEmployeeShare' },
                                pfEmployerShare: { $sum: '$pfEmployerShare' },
                                epsEmployerShare: { $sum: '$epsEmployerShare' },
                                edliEmployerShare: { $sum: '$edliEmployerShare' },
                                esicEmployeeShare: { $sum: '$esicEmployeeShare' },
                                esicEmployerShare: { $sum: '$esicEmployerShare' },
                                pfCappedCount: {
                                    $sum: { $cond: [{ $gte: ['$pfWage', pfWageCeiling] }, 1, 0] }
                                },
                                esicEligibleCount: {
                                    $sum: { $cond: [{ $lte: ['$grossWages', esicWageCeiling] }, 1, 0] }
                                }
                            }
                        }
                    ],
                    ncpEmployees: [
                        { $match: { ncpDays: { $gt: 0 } } },
                        {
                            $lookup: {
                                from: Employee.collection.name,
                                localField: 'employeeRef',
                                foreignField: '_id',
                                as: 'employeeDoc'
                            }
                        },
                        {
                            $unwind: {
                                path: '$employeeDoc',
                                preserveNullAndEmptyArrays: true
                            }
                        },
                        {
                            $project: {
                                _id: 0,
                                employeeId: 1,
                                fullName: { $ifNull: ['$employeeDoc.fullName', '$employeeId'] },
                                department: { $ifNull: ['$employeeDoc.department', 'Unknown'] },
                                ncpDays: 1,
                                workingDays: 1
                            }
                        },
                        { $sort: { ncpDays: -1, employeeId: 1 } }
                    ]
                }
            }
        ]),
        MonthlyPayrollRecord.aggregate([
            { $match: { month: prev.month, year: prev.year } },
            {
                $group: {
                    _id: null,
                    totalGrossWages: { $sum: '$grossWages' }
                }
            }
        ]),
        ExportBatch.aggregate([
            { $match: { month: targetMonth, year: targetYear } },
            {
                $project: {
                    _id: 0,
                    exportType: 1,
                    month: 1,
                    year: 1,
                    employeeCount: 1,
                    totalContribution: 1,
                    fileName: 1,
                    generatedBy: 1,
                    createdAt: 1
                }
            },
            { $sort: { createdAt: -1 } }
        ])
    ]);

    const activeHeadcount = (activeHeadcountAgg[0] && activeHeadcountAgg[0].count) || 0;
    const facetResult = payrollAgg[0] || {};
    const m = (facetResult.metrics && facetResult.metrics[0]) || {};
    const ncpEmployees = facetResult.ncpEmployees || [];

    const totalGrossWages = m.totalGrossWages || 0;
    const previousMonthGrossWages = (prevMonthAgg[0] && prevMonthAgg[0].totalGrossWages) || 0;
    const monthOverMonthGrossChangePct = previousMonthGrossWages > 0
        ? Number((((totalGrossWages - previousMonthGrossWages) / previousMonthGrossWages) * 100).toFixed(2))
        : null;

    const pfEmployeeShare = m.pfEmployeeShare || 0;
    const pfEmployerShare = m.pfEmployerShare || 0;
    const epsEmployerShare = m.epsEmployerShare || 0;
    const edliEmployerShare = m.edliEmployerShare || 0;
    const totalPfLiability = pfEmployeeShare + pfEmployerShare + epsEmployerShare + edliEmployerShare;

    const esicEmployeeShare = m.esicEmployeeShare || 0;
    const esicEmployerShare = m.esicEmployerShare || 0;
    const totalEsicLiability = esicEmployeeShare + esicEmployerShare;

    return {
        period: {
            month: targetMonth,
            year: targetYear,
            label: formatMonthLabel(targetMonth, targetYear),
            previousPeriod: {
                month: prev.month,
                year: prev.year,
                label: formatMonthLabel(prev.month, prev.year)
            }
        },
        headcount: {
            activeEmployees: activeHeadcount,
            payrollRecords: m.payrollRecordsCount || 0,
            draftCount: m.draftCount || 0,
            finalizedCount: m.finalizedCount || 0
        },
        payrollOverview: {
            totalGrossWages,
            previousMonthGrossWages,
            monthOverMonthGrossChangePct,
            totalNetPay: m.totalNetPay || 0,
            totalOtAmount: m.totalOtAmount || 0,
            totalAdvanceDeduction: m.totalAdvanceDeduction || 0,
            totalNcpDays: m.totalNcpDays || 0
        },
        statutoryLiabilities: {
            pf: {
                employeeShare: pfEmployeeShare,
                employerEpfShare: pfEmployerShare,
                employerEpsShare: epsEmployerShare,
                employerEdliShare: edliEmployerShare,
                totalPfLiability
            },
            esic: {
                employeeShare: esicEmployeeShare,
                employerShare: esicEmployerShare,
                totalEsicLiability
            },
            combinedStatutoryLiability: totalPfLiability + totalEsicLiability
        },
        complianceMetrics: {
            pfWageCeiling,
            esicWageCeiling,
            pfCappedEmployeesCount: m.pfCappedCount || 0,
            esicEligibleEmployeesCount: m.esicEligibleCount || 0,
            ncpEmployeesCount: ncpEmployees.length,
            ncpEmployees
        },
        exportFilings: {
            batchesCount: exportBatches.length,
            pfEcrFiled: exportBatches.some((b) => b.exportType === 'PF_ECR'),
            esicReturnFiled: exportBatches.some((b) => b.exportType === 'ESIC_RETURN'),
            batches: exportBatches
        }
    };
}

module.exports = {
    getMonthlyTrends,
    getEmployeeHistory,
    getComplianceSummary
};
