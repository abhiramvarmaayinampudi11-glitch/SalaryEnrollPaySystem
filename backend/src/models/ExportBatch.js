/**
 * ExportBatch Mongoose Model
 * Logs every PF and ESIC statutory export attempt (successful or failed)
 * with type, period (month/year), generator identity, timestamp, record count, and status.
 * Note: Generating an export batch prepares a local CSV dataset and does NOT constitute government portal submission.
 */

const mongoose = require('mongoose');

const exportBatchSchema = new mongoose.Schema(
  {
    batchId: {
      type: String,
      required: true,
      unique: true,
      index: true
    },
    type: {
      type: String,
      enum: ['PF', 'ESIC'],
      required: [true, 'Export type (PF or ESIC) is required.'],
      index: true
    },
    month: {
      type: Number,
      required: [true, 'Export month is required (1-12).'],
      min: 1,
      max: 12,
      index: true
    },
    year: {
      type: Number,
      required: [true, 'Export year is required.'],
      min: 2000,
      index: true
    },
    generatedBy: {
      type: String,
      required: [true, 'generatedBy is required.'],
      trim: true
    },
    generatedByRole: {
      type: String,
      default: 'SYSTEM'
    },
    generatedAt: {
      type: Date,
      default: Date.now,
      index: true
    },
    recordCount: {
      type: Number,
      required: true,
      min: 0,
      default: 0
    },
    status: {
      type: String,
      enum: ['GENERATED', 'FAILED'],
      required: true,
      index: true
    },
    format: {
      type: String,
      default: 'CSV'
    },
    fileName: {
      type: String,
      default: null
    },
    specification: {
      code: { type: String, default: '' },
      name: { type: String, default: '' },
      version: { type: String, default: '' },
      delimiter: { type: String, default: ',' }
    },
    totals: {
      type: mongoose.Schema.Types.Mixed,
      default: {}
    },
    errorMessage: {
      type: String,
      default: null
    },
    validationErrors: {
      type: [mongoose.Schema.Types.Mixed],
      default: []
    },
    submittedToGovernmentPortal: {
      type: Boolean,
      default: false
    },
    submissionNotice: {
      type: String,
      default:
        'CSV export prepared for internal review and manual portal upload only. This does not represent government portal submission.'
    }
  },
  {
    timestamps: false
  }
);

exportBatchSchema.index({ type: 1, year: -1, month: -1, generatedAt: -1 });

module.exports = mongoose.model('ExportBatch', exportBatchSchema);
