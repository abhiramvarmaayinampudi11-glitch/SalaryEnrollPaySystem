const mongoose = require('mongoose');

const monthlyPayrollSchema = new mongoose.Schema({
    employeeId: { type: String, required: true },
    employeeRef: { type: mongoose.Schema.Types.ObjectId, ref: 'Employee', required: true },
    month: { type: Number, required: true, min: 1, max: 12 }, // 1-12
    year: { type: Number, required: true },                   // e.g., 2026
    totalDaysInMonth: { type: Number, default: 30 },
    workingDays: { type: Number, required: true, min: 0, max: 31 },
    ncpDays: { type: Number, default: 0, min: 0, max: 31 },   // Non-Contributing Period days
    basicWage: { type: Number, required: true, min: 0 },
    hra: { type: Number, default: 0, min: 0 },
    otHours: { type: Number, default: 0, min: 0 },
    otAmount: { type: Number, default: 0, min: 0 },
    grossWages: { type: Number, required: true, min: 0 },
    pfWage: { type: Number, default: 0 },
    epsWage: { type: Number, default: 0 },
    edliWage: { type: Number, default: 0 },
    esicWage: { type: Number, default: 0 },
    pfEmployeeShare: { type: Number, default: 0 },
    pfEmployerShare: { type: Number, default: 0 },
    epsEmployerShare: { type: Number, default: 0 },
    edliEmployerShare: { type: Number, default: 0 },
    esicEmployeeShare: { type: Number, default: 0 },
    esicEmployerShare: { type: Number, default: 0 },
    advanceDeduction: { type: Number, default: 0, min: 0 },
    totalDeductions: { type: Number, default: 0 },
    netPay: { type: Number, required: true },
    status: { type: String, enum: ['DRAFT', 'FINALIZED'], default: 'DRAFT' }
}, { timestamps: true });

// Prevent duplicate payroll entries for the same employee in the same month/year
monthlyPayrollSchema.index({ employeeId: 1, month: 1, year: 1 }, { unique: true });

module.exports = mongoose.model('MonthlyPayrollRecord', monthlyPayrollSchema);