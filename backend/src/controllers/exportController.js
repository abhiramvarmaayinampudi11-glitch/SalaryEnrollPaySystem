/**
 * Statutory Export Controller (Member 4 Integration)
 * Handles PF and ESIC download-ready CSV exports and ExportBatch log retrieval.
 */

const {
  generateStatutoryExport,
  listExportBatches,
  getExportBatchById
} = require('../services/exportService');

async function handleExport(req, res, next, type) {
  try {
    const month = req.body?.month ?? req.query.month;
    const year = req.body?.year ?? req.query.year;
    const employeeId = req.body?.employeeId ?? req.query.employeeId ?? null;
    const variant = req.body?.variant ?? req.query.variant ?? 'csv';

    const wantsJson =
      req.method === 'POST'
        ? String(req.query.download || req.body?.download || 'false').toLowerCase() !== 'true'
        : String(req.query.format || 'csv').toLowerCase() === 'json';

    const result = await generateStatutoryExport({
      type,
      month,
      year,
      actor: req.user,
      employeeId,
      variant
    });

    if (!wantsJson) {
      res.setHeader('Content-Type', result.mimeType);
      res.setHeader('Content-Disposition', `attachment; filename="${result.fileName}"`);
      res.setHeader('X-Export-Batch-Id', result.batch.batchId);
      res.setHeader('X-Export-Status', result.batch.status);
      res.setHeader('X-Export-Record-Count', String(result.batch.recordCount));
      res.setHeader('X-Export-Notice', result.submissionNotice);
      return res.status(200).send(result.csvContent);
    }

    return res.status(200).json({
      success: true,
      message: `${type} CSV export generated for ${result.batch.recordCount} finalized employee record(s). Not submitted to government portal.`,
      data: result
    });
  } catch (error) {
    return next(error);
  }
}

async function exportPfEndpoint(req, res, next) {
  return handleExport(req, res, next, 'PF');
}

async function exportEsicEndpoint(req, res, next) {
  return handleExport(req, res, next, 'ESIC');
}

async function getExportBatchesEndpoint(req, res, next) {
  try {
    const { type, month, year, status } = req.query;
    const batches = await listExportBatches({ type, month, year, status });

    return res.status(200).json({
      success: true,
      count: batches.length,
      data: batches
    });
  } catch (error) {
    return next(error);
  }
}

async function getExportBatchByIdEndpoint(req, res, next) {
  try {
    const { batchId } = req.params;
    const batch = await getExportBatchById(batchId);

    return res.status(200).json({
      success: true,
      data: batch
    });
  } catch (error) {
    return next(error);
  }
}

module.exports = {
  exportPfEndpoint,
  exportEsicEndpoint,
  getExportBatchesEndpoint,
  getExportBatchByIdEndpoint
};
