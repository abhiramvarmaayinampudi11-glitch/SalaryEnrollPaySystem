const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../../.env'), quiet: true });

const connectDB = require('../config/db');
const Employee = require('../models/Employee');
const StatutoryRule = require('../models/StatutoryRule');
const MonthlyPayrollRecord = require('../models/MonthlyPayrollRecord');
const ExportBatch = require('../models/ExportBatch');

const MONTHS = [
    { month: 6, year: 2026, label: 'Jun 2026', status: 'FINALIZED' },
    { month: 7, year: 2026, label: 'Jul 2026', status: 'FINALIZED' },
    { month: 8, year: 2026, label: 'Aug 2026', status: 'FINALIZED' },
    { month: 9, year: 2026, label: 'Sep 2026', status: 'FINALIZED' },
    { month: 10, year: 2026, label: 'Oct 2026', status: 'FINALIZED' },
    { month: 11, year: 2026, label: 'Nov 2026', status: 'DRAFT' }
];

const STATUTORY_RULE_DATA = {
    ruleName: 'Default Indian Statutory Rules',
    effectiveFrom: new Date('2026-04-01T00:00:00.000Z'),
    pfEmployeeRate: 12,
    pfEmployerShareRate: 3.67,
    epsEmployerRate: 8.33,
    edliRate: 0.5,
    pfAdminChargeRate: 0.5,
    pfWageCeiling: 15000,
    esicEmployeeRate: 0.75,
    esicEmployerRate: 3.25,
    esicWageCeiling: 21000,
    isActive: true
};

// 10 employees across Production, Warehouse, Admin, Quality, Dispatch:
// 4 below ₹15,000, 4 between ₹15,500 and ₹21,000, 2 above ₹21,000
const EMPLOYEES_DATA = [
    {
        employeeId: 'EMP001',
        fullName: 'Rajesh Kumar Verma',
        department: 'Production',
        designation: 'Machine Helper',
        uan: '100452819301',
        esicIp: '3108472901',
        ePehchanNumber: 'EPN20260001',
        bankAccount: '309184720011',
        ifscCode: 'SBIN0001425',
        baseMonthlySalary: 11500,
        joiningDate: new Date('2024-02-10T00:00:00.000Z')
    },
    {
        employeeId: 'EMP002',
        fullName: 'Sunita Devi',
        department: 'Warehouse',
        designation: 'Packing Assistant',
        uan: '100452819302',
        esicIp: '3108472902',
        ePehchanNumber: 'EPN20260002',
        bankAccount: '309184720022',
        ifscCode: 'PUNB0142800',
        baseMonthlySalary: 12800,
        joiningDate: new Date('2024-05-15T00:00:00.000Z')
    },
    {
        employeeId: 'EMP003',
        fullName: 'Manoj Kumar Yadav',
        department: 'Dispatch',
        designation: 'Dispatch Loader',
        uan: '100452819303',
        esicIp: '3108472903',
        ePehchanNumber: 'EPN20260003',
        bankAccount: '501003847203',
        ifscCode: 'HDFC0001182',
        baseMonthlySalary: 13500,
        joiningDate: new Date('2023-11-01T00:00:00.000Z')
    },
    {
        employeeId: 'EMP004',
        fullName: 'Kavita Sharma',
        department: 'Quality',
        designation: 'Junior Quality Checker',
        uan: '100452819304',
        esicIp: '3108472904',
        ePehchanNumber: 'EPN20260004',
        bankAccount: '041201508904',
        ifscCode: 'ICIC0000412',
        baseMonthlySalary: 14500,
        joiningDate: new Date('2024-08-20T00:00:00.000Z')
    },
    {
        employeeId: 'EMP005',
        fullName: 'Suresh Babu Nair',
        department: 'Production',
        designation: 'CNC Operator',
        uan: '100452819305',
        esicIp: '3108472905',
        ePehchanNumber: 'EPN20260005',
        bankAccount: '309184720055',
        ifscCode: 'SBIN0004810',
        baseMonthlySalary: 16000,
        joiningDate: new Date('2023-06-12T00:00:00.000Z')
    },
    {
        employeeId: 'EMP006',
        fullName: 'Priya Deshmukh',
        department: 'Warehouse',
        designation: 'Inventory Associate',
        uan: '100452819306',
        esicIp: '3108472906',
        ePehchanNumber: 'EPN20260006',
        bankAccount: '501003847206',
        ifscCode: 'HDFC0002401',
        baseMonthlySalary: 17500,
        joiningDate: new Date('2023-09-04T00:00:00.000Z')
    },
    {
        employeeId: 'EMP007',
        fullName: 'Deepak Chauhan',
        department: 'Quality',
        designation: 'Quality Analyst',
        uan: '100452819307',
        esicIp: '3108472907',
        ePehchanNumber: 'EPN20260007',
        bankAccount: '918010048207',
        ifscCode: 'UTIB0000734',
        baseMonthlySalary: 19000,
        joiningDate: new Date('2022-12-01T00:00:00.000Z')
    },
    {
        employeeId: 'EMP008',
        fullName: 'Ananya Chatterjee',
        department: 'Admin',
        designation: 'Accounts Executive',
        uan: '100452819308',
        esicIp: '3108472908',
        ePehchanNumber: 'EPN20260008',
        bankAccount: '041201508908',
        ifscCode: 'ICIC0001025',
        baseMonthlySalary: 20500,
        joiningDate: new Date('2023-03-18T00:00:00.000Z')
    },
    {
        employeeId: 'EMP009',
        fullName: 'Vikram Singh Rathore',
        department: 'Dispatch',
        designation: 'Dispatch Supervisor',
        uan: '100452819309',
        esicIp: '3108472909',
        ePehchanNumber: 'EPN20260009',
        bankAccount: '309184720099',
        ifscCode: 'SBIN0001425',
        baseMonthlySalary: 25000,
        joiningDate: new Date('2022-04-01T00:00:00.000Z')
    },
    {
        employeeId: 'EMP010',
        fullName: 'Meenakshi Sundaram',
        department: 'Admin',
        designation: 'HR & Payroll Manager',
        uan: '100452819310',
        esicIp: '3108472910',
        ePehchanNumber: 'EPN20260010',
        bankAccount: '501003847210',
        ifscCode: 'HDFC0001182',
        baseMonthlySalary: 32000,
        joiningDate: new Date('2021-07-15T00:00:00.000Z')
    }
];

// Per-employee monthly attendance/OT/advance adjustments indexed by month (6..11)
const MONTHLY_OVERRIDES = {
    EMP001: {
        6: { ncpDays: 1, otHours: 8, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 10, advanceDeduction: 500 },
        8: { ncpDays: 2, otHours: 6, advanceDeduction: 0 },
        9: { ncpDays: 0, otHours: 12, advanceDeduction: 0 },
        10: { ncpDays: 1, otHours: 8, advanceDeduction: 1000 },
        11: { ncpDays: 0, otHours: 6, advanceDeduction: 0 }
    },
    EMP002: {
        6: { ncpDays: 0, otHours: 4, advanceDeduction: 0 },
        7: { ncpDays: 2, otHours: 6, advanceDeduction: 0 },
        8: { ncpDays: 0, otHours: 8, advanceDeduction: 500 },
        9: { ncpDays: 1, otHours: 4, advanceDeduction: 0 },
        10: { ncpDays: 0, otHours: 10, advanceDeduction: 0 },
        11: { ncpDays: 1, otHours: 4, advanceDeduction: 500 }
    },
    EMP003: {
        6: { ncpDays: 3, otHours: 6, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 12, advanceDeduction: 1000 },
        8: { ncpDays: 1, otHours: 8, advanceDeduction: 0 },
        9: { ncpDays: 0, otHours: 10, advanceDeduction: 0 },
        10: { ncpDays: 2, otHours: 6, advanceDeduction: 500 },
        11: { ncpDays: 0, otHours: 8, advanceDeduction: 0 }
    },
    EMP004: {
        6: { ncpDays: 0, otHours: 4, advanceDeduction: 0 },
        7: { ncpDays: 1, otHours: 6, advanceDeduction: 0 },
        8: { ncpDays: 0, otHours: 8, advanceDeduction: 0 },
        9: { ncpDays: 0, otHours: 6, advanceDeduction: 750 },
        10: { ncpDays: 1, otHours: 4, advanceDeduction: 0 },
        11: { ncpDays: 0, otHours: 5, advanceDeduction: 0 }
    },
    EMP005: {
        6: { ncpDays: 0, otHours: 8, advanceDeduction: 0 },
        7: { ncpDays: 2, otHours: 4, advanceDeduction: 1000 }, // NCP drops basic below 15,000
        8: { ncpDays: 0, otHours: 10, advanceDeduction: 0 },
        9: { ncpDays: 1, otHours: 6, advanceDeduction: 0 },
        10: { ncpDays: 0, otHours: 12, advanceDeduction: 1000 },
        11: { ncpDays: 0, otHours: 6, advanceDeduction: 0 }
    },
    EMP006: {
        6: { ncpDays: 1, otHours: 4, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 6, advanceDeduction: 0 },
        8: { ncpDays: 3, otHours: 2, advanceDeduction: 1500 },
        9: { ncpDays: 0, otHours: 8, advanceDeduction: 0 },
        10: { ncpDays: 0, otHours: 6, advanceDeduction: 0 },
        11: { ncpDays: 2, otHours: 4, advanceDeduction: 0 }
    },
    EMP007: {
        6: { ncpDays: 0, otHours: 4, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 6, advanceDeduction: 0 },
        8: { ncpDays: 1, otHours: 4, advanceDeduction: 1000 },
        9: { ncpDays: 0, otHours: 5, advanceDeduction: 0 },
        10: { ncpDays: 2, otHours: 4, advanceDeduction: 0 },
        11: { ncpDays: 0, otHours: 3, advanceDeduction: 0 }
    },
    EMP008: {
        // Keep OT <= 2 hrs so grossWages stays <= ₹21,000 ESIC eligibility ceiling
        6: { ncpDays: 0, otHours: 0, advanceDeduction: 0 },
        7: { ncpDays: 1, otHours: 2, advanceDeduction: 0 },
        8: { ncpDays: 0, otHours: 1, advanceDeduction: 1000 },
        9: { ncpDays: 0, otHours: 2, advanceDeduction: 0 },
        10: { ncpDays: 1, otHours: 2, advanceDeduction: 0 },
        11: { ncpDays: 0, otHours: 0, advanceDeduction: 0 }
    },
    EMP009: {
        6: { ncpDays: 0, otHours: 6, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 8, advanceDeduction: 2000 },
        8: { ncpDays: 1, otHours: 4, advanceDeduction: 0 },
        9: { ncpDays: 0, otHours: 6, advanceDeduction: 0 },
        10: { ncpDays: 0, otHours: 8, advanceDeduction: 0 },
        11: { ncpDays: 1, otHours: 4, advanceDeduction: 0 }
    },
    EMP010: {
        6: { ncpDays: 0, otHours: 0, advanceDeduction: 0 },
        7: { ncpDays: 0, otHours: 0, advanceDeduction: 0 },
        8: { ncpDays: 0, otHours: 0, advanceDeduction: 0 },
        9: { ncpDays: 0, otHours: 0, advanceDeduction: 2500 },
        10: { ncpDays: 0, otHours: 0, advanceDeduction: 0 },
        11: { ncpDays: 0, otHours: 0, advanceDeduction: 0 }
    }
};

/**
 * Computes exact statutory payroll values for a single employee-month.
 * Respects ₹15,000 PF/EPS/EDLI wage ceiling and ₹21,000 ESIC eligibility ceiling.
 */
function buildPayrollRecord(employee, monthInfo, rule) {
    const { month, year, status } = monthInfo;
    const totalDaysInMonth = new Date(year, month, 0).getDate();
    const override = MONTHLY_OVERRIDES[employee.employeeId][month];
    const ncpDays = override.ncpDays;
    const workingDays = totalDaysInMonth - ncpDays;

    const basicWage = Math.round((employee.baseMonthlySalary * workingDays) / totalDaysInMonth);
    const hra = 0;

    // Factories Act overtime rate: 2x hourly wage based on 26 working days * 8 hours
    const otHours = override.otHours;
    const otAmount = otHours > 0
        ? Math.round(otHours * (employee.baseMonthlySalary / (26 * 8)) * 2)
        : 0;

    const grossWages = basicWage + hra + otAmount;

    // PF / EPS / EDLI capped at pfWageCeiling (₹15,000)
    const pfWage = Math.min(basicWage, rule.pfWageCeiling);
    const epsWage = Math.min(basicWage, rule.pfWageCeiling);
    const edliWage = Math.min(basicWage, rule.pfWageCeiling);

    const pfEmployeeShare = Math.round((pfWage * rule.pfEmployeeRate) / 100);
    const epsEmployerShare = Math.round((epsWage * rule.epsEmployerRate) / 100);
    // EPFO ECR rule: Employer EPF share equals total 12% employer contribution minus EPS (8.33%)
    const pfEmployerShare = pfEmployeeShare - epsEmployerShare;
    const edliEmployerShare = Math.round((edliWage * rule.edliRate) / 100);

    // ESIC applies only when salary & gross wages are within esicWageCeiling (₹21,000);
    // statutory ESIC contribution rounds up to the next higher rupee.
    const isEsicEligible =
        employee.baseMonthlySalary <= rule.esicWageCeiling &&
        grossWages <= rule.esicWageCeiling;

    const esicWage = isEsicEligible ? grossWages : 0;
    const esicEmployeeShare = isEsicEligible
        ? Math.ceil((esicWage * rule.esicEmployeeRate) / 100)
        : 0;
    const esicEmployerShare = isEsicEligible
        ? Math.ceil((esicWage * rule.esicEmployerRate) / 100)
        : 0;

    const advanceDeduction = override.advanceDeduction;
    const totalDeductions = pfEmployeeShare + esicEmployeeShare + advanceDeduction;
    const netPay = grossWages - totalDeductions;

    return {
        employeeId: employee.employeeId,
        employeeRef: employee._id,
        month,
        year,
        totalDaysInMonth,
        workingDays,
        ncpDays,
        basicWage,
        hra,
        otHours,
        otAmount,
        grossWages,
        pfWage,
        epsWage,
        edliWage,
        esicWage,
        pfEmployeeShare,
        pfEmployerShare,
        epsEmployerShare,
        edliEmployerShare,
        esicEmployeeShare,
        esicEmployerShare,
        advanceDeduction,
        totalDeductions,
        netPay,
        status
    };
}

function buildExportBatches(payrollRecords) {
    const targetPeriods = [
        { month: 9, year: 2026, padMonth: '09' },
        { month: 10, year: 2026, padMonth: '10' }
    ];

    const batches = [];

    for (const period of targetPeriods) {
        const monthRecords = payrollRecords.filter(
            (r) => r.month === period.month && r.year === period.year
        );

        const pfRecords = monthRecords.filter((r) => r.pfWage > 0);
        const pfTotalContribution = pfRecords.reduce(
            (sum, r) => sum + r.pfEmployeeShare + r.pfEmployerShare + r.epsEmployerShare,
            0
        );

        batches.push({
            exportType: 'PF_ECR',
            month: period.month,
            year: period.year,
            employeeCount: pfRecords.length,
            totalContribution: pfTotalContribution,
            fileName: `PF_ECR_${period.year}_${period.padMonth}.txt`,
            generatedBy: 'Admin'
        });

        const esicRecords = monthRecords.filter((r) => r.esicWage > 0);
        const esicTotalContribution = esicRecords.reduce(
            (sum, r) => sum + r.esicEmployeeShare + r.esicEmployerShare,
            0
        );

        batches.push({
            exportType: 'ESIC_RETURN',
            month: period.month,
            year: period.year,
            employeeCount: esicRecords.length,
            totalContribution: esicTotalContribution,
            fileName: `ESIC_RETURN_${period.year}_${period.padMonth}.csv`,
            generatedBy: 'Admin'
        });
    }

    return batches;
}

function printSummary({ rule, employees, payrollRecords, exportBatches }) {
    console.log('\n==================== SEED SUMMARY ====================');
    console.table([
        { Collection: 'StatutoryRule', Inserted: 1, Details: `${rule.ruleName} (Active)` },
        { Collection: 'Employee', Inserted: employees.length, Details: '4 < ₹15k | 4 ₹15.5k–₹21k | 2 > ₹21k' },
        { Collection: 'MonthlyPayrollRecord', Inserted: payrollRecords.length, Details: 'Jun–Oct 2026 FINALIZED (50) | Nov 2026 DRAFT (10)' },
        { Collection: 'ExportBatch', Inserted: exportBatches.length, Details: 'PF_ECR & ESIC_RETURN for Sep & Oct 2026' }
    ]);

    console.log('--- Employee Salary Tiers & Statutory Eligibility ---');
    console.table(
        employees.map((emp) => ({
            ID: emp.employeeId,
            Name: emp.fullName,
            Dept: emp.department,
            BaseSalary: `₹${emp.baseMonthlySalary.toLocaleString('en-IN')}`,
            PF_Capped: emp.baseMonthlySalary > rule.pfWageCeiling ? 'Yes (₹15,000)' : 'No',
            ESIC_Eligible: emp.baseMonthlySalary <= rule.esicWageCeiling ? 'Yes' : 'No (> ₹21,000)'
        }))
    );

    console.log('--- Monthly Payroll Totals (Jun 2026 – Nov 2026) ---');
    console.table(
        MONTHS.map((m) => {
            const rows = payrollRecords.filter((r) => r.month === m.month && r.year === m.year);
            const sum = (field) => rows.reduce((acc, r) => acc + r[field], 0);
            return {
                Period: m.label,
                Status: m.status,
                Records: rows.length,
                GrossWages: `₹${sum('grossWages').toLocaleString('en-IN')}`,
                PF_EE: `₹${sum('pfEmployeeShare').toLocaleString('en-IN')}`,
                PF_ER: `₹${sum('pfEmployerShare').toLocaleString('en-IN')}`,
                EPS_ER: `₹${sum('epsEmployerShare').toLocaleString('en-IN')}`,
                EDLI: `₹${sum('edliEmployerShare').toLocaleString('en-IN')}`,
                ESIC_EE: `₹${sum('esicEmployeeShare').toLocaleString('en-IN')}`,
                ESIC_ER: `₹${sum('esicEmployerShare').toLocaleString('en-IN')}`,
                NetPay: `₹${sum('netPay').toLocaleString('en-IN')}`
            };
        })
    );

    console.log('--- ExportBatch Logs ---');
    console.table(
        exportBatches.map((b) => ({
            Type: b.exportType,
            Period: `${String(b.month).padStart(2, '0')}/${b.year}`,
            Employees: b.employeeCount,
            TotalContribution: `₹${b.totalContribution.toLocaleString('en-IN')}`,
            FileName: b.fileName
        }))
    );
}

async function seedDatabase() {
    try {
        await connectDB();

        console.log('Clearing existing collections...');
        await Promise.all([
            MonthlyPayrollRecord.deleteMany({}),
            ExportBatch.deleteMany({}),
            Employee.deleteMany({}),
            StatutoryRule.deleteMany({})
        ]);

        const rule = await StatutoryRule.create(STATUTORY_RULE_DATA);
        const employees = await Employee.insertMany(EMPLOYEES_DATA);

        const payrollDocs = [];
        for (const emp of employees) {
            for (const monthInfo of MONTHS) {
                payrollDocs.push(buildPayrollRecord(emp, monthInfo, rule));
            }
        }

        const payrollRecords = await MonthlyPayrollRecord.insertMany(payrollDocs);
        const exportBatches = await ExportBatch.insertMany(buildExportBatches(payrollRecords));

        printSummary({ rule, employees, payrollRecords, exportBatches });
        console.log('Database seeding completed successfully.\n');
    } catch (error) {
        console.error('Error seeding database:', error);
        process.exitCode = 1;
    } finally {
        await mongoose.connection.close();
        console.log('MongoDB connection closed.');
    }
}

if (require.main === module) {
    seedDatabase();
}

module.exports = {
    MONTHS,
    STATUTORY_RULE_DATA,
    EMPLOYEES_DATA,
    buildPayrollRecord,
    buildExportBatches,
    printSummary,
    seedDatabase
};
