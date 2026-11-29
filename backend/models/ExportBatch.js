const mongoose = require('mongoose');

const exportBatchSchema = new mongoose.Schema({
    exportType: { type: String, enum: ['PF_ECR', 'ESIC_RETURN', 'PAYROLL_CSV'], required: true },
    month: { type: Number, required: true },
    year: { type: Number, required: true },
    employeeCount: { type: Number, required: true },
    totalContribution: { type: Number, required: true },
    fileName: { type: String, required: true },
    generatedBy: { type: String, default: 'Admin' }
}, { timestamps: true });

module.exports = mongoose.model('ExportBatch', exportBatchSchema);