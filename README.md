# SalaryEnrollPaySystem

Backend payroll calculation engine, statutory compliance (EPF, EPS, EDLI, ESIC, PT, TDS, Gratuity), employee enrollment, monthly payroll processing/finalization, and AI summary REST APIs.

## Quick Start

1. Copy `.env.example` to `.env` and configure any optional environment variables (`MONGODB_URI`, `GROQ_API_KEY`, `JWT_SECRET`, `ADMIN_KEY`, `PAYROLL_API_KEY`, `HR_API_KEY`).
   - When `MONGODB_URI` is omitted, the backend runs cleanly in in-memory fallback mode.
   - When `GROQ_API_KEY` is omitted, `POST /api/payroll/ai-summary` runs cleanly in deterministic `offline/mock` mode.
2. Start the backend server:
   ```bash
   cd backend
   npm install
   npm start
   ```
3. Run the automated test suite:
   ```bash
   cd backend
   npm test
   ```

## API Documentation

See [docs/API_DOCUMENTATION.md](docs/API_DOCUMENTATION.md) for the full REST API reference, authentication & RBAC rules, centralized error format, and sample request/response JSON payloads.
