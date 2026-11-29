const mongoose = require('mongoose');

const statutoryRuleSchema = new mongoose.Schema({
    ruleName: { type: String, required: true, default: 'Default Indian Statutory Rules' },
    effectiveFrom: { type: Date, required: true },
    pfEmployeeRate: { type: Number, default: 12 },        // 12%
    pfEmployerShareRate: { type: Number, default: 3.67 }, // 3.67% EPF
    epsEmployerRate: { type: Number, default: 8.33 },     // 8.33% EPS
    edliRate: { type: Number, default: 0.5 },             // 0.50% EDLI
    pfAdminChargeRate: { type: Number, default: 0.5 },    // 0.50% Admin
    pfWageCeiling: { type: Number, default: 15000 },      // ₹15,000 ceiling
    esicEmployeeRate: { type: Number, default: 0.75 },    // 0.75%
    esicEmployerRate: { type: Number, default: 3.25 },    // 3.25%
    esicWageCeiling: { type: Number, default: 21000 },    // ₹21,000 ceiling
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('StatutoryRule', statutoryRuleSchema);