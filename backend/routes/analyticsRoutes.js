const express = require('express');
const {
    getMonthlyTrends,
    getEmployeeHistory,
    getComplianceSummary
} = require('../services/analyticsService');

const router = express.Router();

function parsePositiveInt(value) {
    if (value === undefined || value === null || value === '') {
        return null;
    }
    const parsed = Number(value);
    return Number.isInteger(parsed) ? parsed : NaN;
}

// GET /api/analytics/trends?year=2026
router.get('/trends', async (req, res, next) => {
    try {
        const currentYear = new Date().getFullYear();
        const yearParam = parsePositiveInt(req.query.year);
        const year = yearParam === null ? currentYear : yearParam;

        if (!Number.isInteger(year) || year < 2000 || year > 2100) {
            return res.status(400).json({ error: 'Invalid year query parameter.' });
        }

        const trends = await getMonthlyTrends(year);
        return res.json({ year, trends });
    } catch (error) {
        return next(error);
    }
});

// GET /api/analytics/employee/:employeeId
router.get('/employee/:employeeId', async (req, res, next) => {
    try {
        const employeeId = (req.params.employeeId || '').trim();
        if (!employeeId) {
            return res.status(400).json({ error: 'employeeId parameter is required.' });
        }

        const history = await getEmployeeHistory(employeeId);
        if (!history) {
            return res.status(404).json({ error: `Employee '${employeeId}' not found.` });
        }

        return res.json(history);
    } catch (error) {
        return next(error);
    }
});

// GET /api/analytics/summary?month=9&year=2026
router.get('/summary', async (req, res, next) => {
    try {
        const now = new Date();
        const monthParam = parsePositiveInt(req.query.month);
        const yearParam = parsePositiveInt(req.query.year);

        const month = monthParam === null ? now.getMonth() + 1 : monthParam;
        const year = yearParam === null ? now.getFullYear() : yearParam;

        if (!Number.isInteger(month) || month < 1 || month > 12) {
            return res.status(400).json({ error: 'Invalid month query parameter. Must be between 1 and 12.' });
        }
        if (!Number.isInteger(year) || year < 2000 || year > 2100) {
            return res.status(400).json({ error: 'Invalid year query parameter.' });
        }

        const summary = await getComplianceSummary(month, year);
        return res.json(summary);
    } catch (error) {
        return next(error);
    }
});

module.exports = router;
