/**
 * Payroll Audit Log Mongoose Model
 * Append-only audit trail for payroll creation, processing, verification failures,
 * finalization, locking, reversals, and controlled corrections.
 */

const mongoose = require('mongoose');

const payrollAuditLogSchema = new mongoose.Schema(
  {
    eventId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    payrollRecordId: {
      type: String,
      default: null,
      index: true
    },
    employeeId: {
      type: String,
      required: true,
      uppercase: true,
      trim: true,
      index: true
    },
    month: {
      type: Number,
      required: true,
      min: 1,
      max: 12,
      index: true
    },
    year: {
      type: Number,
      required: true,
      min: 2000,
      index: true
    },
    action: {
      type: String,
      required: true,
      index: true
    },
    fromStatus: {
      type: String,
      default: null
    },
    toStatus: {
      type: String,
      default: null
    },
    actorId: {
      type: String,
      required: true
    },
    actorRole: {
      type: String,
      required: true
    },
    reason: {
      type: String,
      default: ''
    },
    lockVersion: {
      type: Number,
      default: 1
    },
    metadata: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    timestamp: {
      type: Date,
      default: Date.now,
      index: true
    }
  },
  {
    timestamps: false
  }
);

payrollAuditLogSchema.index({ year: -1, month: -1, timestamp: -1 });

module.exports = mongoose.model('PayrollAuditLog', payrollAuditLogSchema);
