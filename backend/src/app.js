/**
 * Express Application Setup
 * Configures middleware, security, routes, and centralized error handling.
 */

const express = require('express');
const cors = require('cors');
const healthRoutes = require('./routes/healthRoutes');
const authRoutes = require('./routes/authRoutes');
const aiRoutes = require('./routes/aiRoutes');
const exportRoutes = require('./routes/exportRoutes');
const payrollRoutes = require('./routes/payrollRoutes');
const employeeRoutes = require('./routes/employeeRoutes');
const statutoryRuleRoutes = require('./routes/statutoryRuleRoutes');
const { notFoundHandler, globalErrorHandler } = require('./middleware/errorHandler');

const app = express();

// Middleware
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
  allowedHeaders: [
    'Content-Type',
    'Authorization',
    'x-api-key',
    'x-admin-role',
    'x-admin-key',
    'x-user-role',
    'x-user-id',
    'x-employee-id'
  ],
  exposedHeaders: [
    'Content-Disposition',
    'X-Export-Batch-Id',
    'X-Export-Status',
    'X-Export-Record-Count',
    'X-Export-Notice'
  ]
}));

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// Health & Diagnostics Route
app.use('/api', healthRoutes);

// Authentication & Token Issuance Routes
app.use('/api/auth', authRoutes);

// Statutory Rules Management Routes
app.use('/api/statutory-rules', statutoryRuleRoutes);

// Employee Management Routes
app.use('/api/employees', employeeRoutes);

// Payroll & Statutory Calculation Routes
app.use('/api/payroll', payrollRoutes);

// AI Summary Routes
app.use('/api/ai', aiRoutes);

// Statutory PF & ESIC Export Routes (Member 4 Integration)
app.use('/api/exports', exportRoutes);

// 404 Handler for undefined routes
app.use(notFoundHandler);

// Centralized Global Error Handler
app.use(globalErrorHandler);

module.exports = app;
