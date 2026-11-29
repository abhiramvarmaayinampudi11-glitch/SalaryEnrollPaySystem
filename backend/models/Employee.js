const mongoose = require('mongoose');

const employeeSchema = new mongoose.Schema({
    employeeId: { type: String, required: true, unique: true, trim: true }, // e.g., EMP001
    fullName: { type: String, required: true, trim: true },
    department: { type: String, default: 'General' },
    designation: { type: String, default: 'Staff' },
    uan: { type: String, required: true, unique: true, match: /^\d{12}$/ }, // 12-digit UAN
    esicIp: { type: String, required: true, unique: true, match: /^\d{10}$/ }, // 10-digit ESIC IP
    ePehchanNumber: { type: String, default: '' },
    bankAccount: { type: String, default: '' },
    ifscCode: { type: String, default: '' },
    baseMonthlySalary: { type: Number, required: true, min: 0 },
    joiningDate: { type: Date, required: true },
    exitDate: { type: Date, default: null },
    isActive: { type: Boolean, default: true }
}, { timestamps: true });

module.exports = mongoose.model('Employee', employeeSchema);
