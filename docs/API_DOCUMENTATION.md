# Salary Enroll Pay System – REST API Documentation

Base URL: `http://localhost:5000/api`

This document covers all backend REST API endpoints for **Member 1** (Core Payroll, Statutory Compliance, Employee & Persistence Engine) and **Member 3** (Frontend/Dashboard & AI Summary Integration).

---

## 1. Authentication & Role-Based Permissions (RBAC)

All API endpoints (except `GET /api/health` and `POST /api/auth/token`) require authentication.

### Supported Authentication Methods
1. **Bearer JWT (Recommended for Integration)**
   ```http
   Authorization: Bearer <JWT_TOKEN>
   ```
   Tokens are HMAC-SHA256 signed using `JWT_SECRET` and carry `{ sub, role, employeeId, name, iat, exp }`.
2. **Environment API Key**
   ```http
   x-api-key: <CONFIGURED_API_KEY>
   ```
   (Matches `ADMIN_KEY`, `PAYROLL_API_KEY`, or `HR_API_KEY` configured in `.env` — never hardcoded or exposed.)
3. **Development/Test Role Headers** *(enabled only when `ALLOW_ROLE_HEADER_AUTH=true` in non-production environments)*
   ```http
   x-user-role: ADMIN | PAYROLL_ADMIN | HR | AUDITOR | EMPLOYEE
   x-employee-id: EMP001   # Required when x-user-role is EMPLOYEE
   ```

### Roles & Permission Matrix

| Role | Employees | Statutory Rules | Payroll Calculate / Preview / Process | Monthly Payroll & AI Summary | Finalize / Status Lock |
| :--- | :--- | :--- | :--- | :--- | :--- |
| `ADMIN` | Read / Create / Update / Delete | Read / Create / Update / Deactivate | Full access | Full access | Allowed |
| `PAYROLL_ADMIN` | Read / Create / Update | Read | Full access | Full access | Allowed |
| `HR` | Read / Create / Update | Read | Full access | Full access | Forbidden (`403`) |
| `AUDITOR` | Read | Read | Forbidden (`403`) | Read (`monthly`, `employee`, `ai-summary`) | Forbidden (`403`) |
| `EMPLOYEE` | Read **own** profile only (`:id`) | Read | Forbidden (`403`) | Read **own** payroll only | Forbidden (`403`) |

---

## 2. Standard JSON Envelope & Centralized Error Format

### Success Response
```json
{
  "success": true,
  "message": "Human-readable status message.",
  "data": {}
}
```

### Centralized Error Response
All `4xx` and `5xx` errors return a uniform JSON schema (credentials, tokens, and API keys are automatically redacted):
```json
{
  "success": false,
  "error": {
    "message": "Validation failed: Invalid or missing request parameters.",
    "status": 400,
    "code": "VALIDATION_ERROR",
    "details": [
      "month is required and must be an integer between 1 and 12."
    ],
    "timestamp": "2026-11-29T03:30:00.000Z",
    "path": "/api/payroll/monthly"
  }
}
```

### Common HTTP Status Codes
- `200 OK` – Request succeeded (retrieval, preview, recalculation, finalization, summary)
- `201 Created` – New resource created (employee enrollment, new rule version, new payroll record)
- `400 Bad Request` – `VALIDATION_ERROR`, `INVALID_JSON`, `INVALID_ID`, `INVALID_DATE`, `MISSING_SALARY_STRUCTURE`
- `401 Unauthorized` – `UNAUTHORIZED`, `INVALID_TOKEN`, `TOKEN_EXPIRED`, `INVALID_API_KEY`, `INVALID_CREDENTIALS`
- `403 Forbidden` – `FORBIDDEN`, `UNAUTHORIZED_ADMIN`, `INVALID_ROLE`
- `404 Not Found` – `NOT_FOUND`, `NO_ACTIVE_RULE`, `NO_APPLICABLE_STATUTORY_RULE`, `NO_PAYROLL_RECORDS`
- `409 Conflict` – `DUPLICATE_ENTITY`, `RECALCULATION_LOCKED`, `ALREADY_FINALIZED`
- `422 Unprocessable Entity` – `NO_APPLICABLE_STATUTORY_RULE` during payroll processing

---

## 3. Health & Authentication Endpoints

### `GET /api/health` (Public)
Returns service health, database mode (`live` vs `offline/mock`), and Groq AI readiness (`configured: true/false`, never exposes keys).

### `POST /api/auth/token`
Exchanges a configured API key (`ADMIN_KEY`, `PAYROLL_API_KEY`, or `HR_API_KEY`) for a signed Bearer JWT.
- **Request Body:**
```json
{
  "apiKey": "<CONFIGURED_API_KEY>",
  "role": "EMPLOYEE",
  "employeeId": "EMP001"
}
```
*(Note: `role` and `employeeId` overrides are only honored when authenticating with `ADMIN_KEY`.)*
- **Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Authentication token issued successfully.",
  "data": {
    "token": "<SIGNED_JWT>",
    "tokenType": "Bearer",
    "expiresIn": 3600,
    "user": {
      "id": "api-key-admin",
      "role": "EMPLOYEE",
      "employeeId": "EMP001",
      "name": "Admin API Client"
    }
  }
}
```

### `GET /api/auth/me`
Returns the authenticated caller's resolved role and identity (`200 OK`).

---

## 4. Employee Endpoints (`/api/employees`)

### `GET /api/employees`
Lists employees with their active salary structures.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`
- **Query Parameters:** `department` (string), `isActive` (`true`|`false`), `search` (string), `page` (int >= 1), `limit` (1–100)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "count": 1,
  "total": 1,
  "data": [
    {
      "_id": "EMP_DOC_1732800000",
      "employeeId": "EMP001",
      "firstName": "Aarav",
      "lastName": "Sharma",
      "email": "aarav.sharma@example.com",
      "department": "Engineering",
      "designation": "Software Engineer",
      "pfEligible": true,
      "capPfAtWageCeiling": true,
      "stateForPt": "KARNATAKA",
      "isActive": true,
      "salaryStructure": {
        "employeeId": "EMP001",
        "basic": 35000,
        "da": 0,
        "hra": 14000,
        "conveyance": 2000,
        "specialAllowance": 5000,
        "otherAllowances": 0,
        "nominalGrossFixed": 56000
      }
    }
  ]
}
```

### `GET /api/employees/:id`
Retrieves a single employee by `employeeId` or Mongo ObjectId.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`, or `EMPLOYEE` (own ID only)
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "data": {
    "employeeId": "EMP001",
    "firstName": "Aarav",
    "lastName": "Sharma",
    "email": "aarav.sharma@example.com",
    "department": "Engineering",
    "designation": "Software Engineer",
    "salaryStructure": {
      "basic": 35000,
      "hra": 14000,
      "conveyance": 2000,
      "specialAllowance": 5000,
      "nominalGrossFixed": 56000
    }
  }
}
```

### `POST /api/employees`
Enrolls a new employee with optional `salaryStructure` (`201 Created` / `409 DUPLICATE_ENTITY`).
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`

### `PUT /api/employees/:id`
Updates employee profile fields and/or active `salaryStructure` (`200 OK`).
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`

### `DELETE /api/employees/:id`
Removes an employee (`200 OK`).
- **Roles:** `ADMIN`

---

## 5. Statutory Rules Endpoints (`/api/statutory-rules`)

### `GET /api/statutory-rules`
Lists all statutory rules (supports `?ruleCode=` and `?isActive=true|false`).
- **Roles:** Any authenticated role

### `GET /api/statutory-rules/active`
Retrieves the currently active baseline rule (`200 OK`).
- **Roles:** Any authenticated role

### `GET /api/statutory-rules/applicable`
Resolves the rule applicable to `?date=YYYY-MM-DD` or `?month=5&year=2026`.
- **Roles:** Any authenticated role
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Statutory rule applicable for period (2026-05-15) resolved.",
  "data": {
    "_id": "RULE_DEFAULT_V1",
    "ruleCode": "STATUTORY_IN_STD",
    "name": "Statutory Standard Rules (EPFO & ESIC Baseline)",
    "version": 1,
    "effectiveFrom": "2019-07-01T00:00:00.000Z",
    "effectiveTo": null,
    "isActive": true,
    "pf": {
      "wageCeiling": 15000,
      "employeeRate": 0.12,
      "employerTotalRate": 0.12,
      "employerEpsRate": 0.0833,
      "employerEpfRate": 0.0367,
      "epsMaxCap": 1250
    },
    "esic": {
      "wageLimit": 21000,
      "disabilityWageLimit": 25000,
      "employeeRate": 0.0075,
      "employerRate": 0.0325
    }
  }
}
```

### `GET /api/statutory-rules/versions`
Returns version history and audit trail (`?ruleCode=`).

### `GET /api/statutory-rules/:id`
Retrieves a rule by `_id` or latest version by `ruleCode` (`404 NOT_FOUND` if missing).

### `POST /api/statutory-rules`
Creates a new statutory rule or auto-increments version for an existing `ruleCode`.
- **Roles:** `ADMIN` only (non-admin or missing credentials returns `403 UNAUTHORIZED_ADMIN`)
- **Sample Request:**
```json
{
  "ruleCode": "STATUTORY_FY26",
  "name": "FY 2026-27 Statutory Revision",
  "effectiveFrom": "2026-04-01",
  "pf": {
    "employeeRate": 0.12,
    "wageCeiling": 18000,
    "epsMaxCap": 1500
  },
  "esic": {
    "wageLimit": 25000,
    "employeeRate": 0.0075,
    "employerRate": 0.0325
  },
  "remarks": "Revised wage ceilings"
}
```
- **Sample Response (`201 Created`):**
```json
{
  "success": true,
  "message": "Statutory Rule STATUTORY_FY26 (Version 1) registered successfully.",
  "data": {
    "_id": "RULE_1732800000_ab12",
    "ruleCode": "STATUTORY_FY26",
    "version": 1,
    "isActive": true,
    "verifiedByAdmin": true
  }
}
```

### `PUT /api/statutory-rules/:id`
Updates an existing rule by ID or `ruleCode` (merges partial `pf`/`esic`/`pt` fields).
- **Roles:** `ADMIN` only (`403 UNAUTHORIZED_ADMIN`)
- **Sample Request:**
```json
{
  "pf": {
    "wageCeiling": 21000
  },
  "remarks": "Adjusted PF wage ceiling"
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Statutory rule updated successfully (In-Memory mode).",
  "data": {
    "_id": "RULE_1732800000_ab12",
    "ruleCode": "STATUTORY_FY26",
    "pf": {
      "wageCeiling": 21000,
      "employeeRate": 0.12
    },
    "remarks": "Adjusted PF wage ceiling"
  }
}
```

### `DELETE /api/statutory-rules/:id`
Deactivates a statutory rule (`ADMIN` only).

---

## 6. Payroll Processing, Preview, Retrieval, Finalize & AI Endpoints (`/api/payroll`)

### `POST /api/payroll/preview`
Non-persisting dry-run calculation preview. Accepts either an enrolled `employeeId` (optional `salaryStructure` override) or an inline `salaryStructure`.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`
- **Sample Request:**
```json
{
  "employeeId": "EMP001",
  "month": 5,
  "year": 2026,
  "workingDays": 31,
  "paidDays": 29,
  "ncpDays": 2,
  "overtimeHours": 4,
  "overtimeHourlyRate": 250,
  "bonus": 2000,
  "advanceRecovery": 1000
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Payroll calculation preview generated successfully (not persisted).",
  "data": {
    "isPreview": true,
    "persisted": false,
    "employeeId": "EMP001",
    "month": 5,
    "year": 2026,
    "attendance": {
      "workingDays": 31,
      "paidDays": 29,
      "ncpDays": 2,
      "prorationRatio": 0.94,
      "overtimeAmount": 1000
    },
    "earnings": {
      "basic": 32900,
      "hra": 13160,
      "conveyance": 1880,
      "specialAllowance": 4700,
      "overtimeAmount": 1000,
      "bonus": 2000,
      "grossEarnings": 55640
    },
    "deductions": {
      "employeePf": 1800,
      "employeeEsic": 0,
      "professionalTax": 200,
      "tds": 0,
      "advanceRecovery": 1000,
      "otherDeductions": 0,
      "totalDeductions": 3000
    },
    "netSalary": 52640,
    "costToCompany": {
      "monthlyCtc": 57590,
      "annualizedCtc": 691080
    },
    "status": "PREVIEW"
  }
}
```

### `POST /api/payroll/process` (and `POST /api/payroll/process/:employeeId`)
Processes and persists monthly payroll for a single employee (`201 Created` on new record, `200 OK` on `DRAFT` recalculation) or a batch array (`employees: [...]`, returns `200 OK` with `successful` and `failed` arrays). Locked `FINALIZED`/`PAID` records reject recalculation with `409 RECALCULATION_LOCKED`.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`
- **Sample Single Request:**
```json
{
  "employeeId": "EMP001",
  "month": 5,
  "year": 2026,
  "workingDays": 31,
  "paidDays": 31,
  "ncpDays": 0,
  "bonus": 2500,
  "remarks": "May 2026 payroll run"
}
```
- **Sample Batch Request:**
```json
{
  "month": 5,
  "year": 2026,
  "workingDays": 31,
  "employees": [
    { "employeeId": "EMP001", "paidDays": 31, "bonus": 2500 },
    { "employeeId": "EMP002", "paidDays": 29, "ncpDays": 2 }
  ]
}
```
- **Sample Response (`201 Created` for single):**
```json
{
  "success": true,
  "message": "Payroll for EMP001 for period 5/2026 processed and saved successfully.",
  "isRecalculation": false,
  "data": {
    "_id": "PAY_1732800001_xy98",
    "employeeId": "EMP001",
    "month": 5,
    "year": 2026,
    "earnings": { "grossEarnings": 58500 },
    "deductions": { "employeePf": 1800, "professionalTax": 200, "totalDeductions": 2000 },
    "netSalary": 56500,
    "status": "DRAFT",
    "version": 1
  }
}
```

### `GET /api/payroll/monthly` (and `GET /api/payroll/monthly/:year/:month`)
Retrieves aggregated monthly payroll summary and all matching employee payroll records.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`
- **Required Params:** `month` (1–12), `year` (>= 2000)
- **Optional Query:** `department`, `status` (`DRAFT`|`PROCESSED`|`FINALIZED`|`PAID`)
- **Sample Request:** `GET /api/payroll/monthly?month=5&year=2026`
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Monthly payroll summary for 5/2026 retrieved successfully.",
  "data": {
    "period": { "month": 5, "year": 2026 },
    "totalEmployees": 2,
    "statusCounts": { "DRAFT": 2, "PROCESSED": 0, "FINALIZED": 0, "PAID": 0 },
    "isPeriodFinalized": false,
    "totals": {
      "grossEarnings": 88500,
      "totalDeductions": 3600,
      "netSalary": 84900,
      "employeePf": 3240,
      "employeeEsic": 0,
      "professionalTax": 360,
      "tds": 0,
      "employerPf": 3510,
      "employerEsic": 0,
      "totalEmployerContributions": 3510,
      "monthlyCtc": 92010
    },
    "records": []
  }
}
```

### `GET /api/payroll/employee/:employeeId` (and `GET /api/employees/:id/payroll`)
Retrieves payroll history and aggregated summary for a specific employee.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`, or `EMPLOYEE` (own `employeeId` only)
- **Optional Query:** `month`, `year`, `status`
- **Sample Request:** `GET /api/payroll/employee/EMP001?year=2026`
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Payroll records for employee EMP001 retrieved successfully.",
  "data": {
    "employee": {
      "employeeId": "EMP001",
      "firstName": "Aarav",
      "lastName": "Sharma",
      "fullName": "Aarav Sharma",
      "department": "Engineering",
      "designation": "Software Engineer"
    },
    "count": 1,
    "statusCounts": { "DRAFT": 1, "PROCESSED": 0, "FINALIZED": 0, "PAID": 0 },
    "summary": {
      "grossEarnings": 58500,
      "totalDeductions": 2000,
      "netSalary": 56500
    },
    "records": []
  }
}
```

### `POST /api/payroll/monthly/verify` *(and `GET /api/payroll/monthly/verify`)*
Runs pre-finalization verification (employee existence/active status, active salary structure, duplicate period records, salary/accounting integrity, and statutory rule snapshot math) without locking records.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`

### `POST /api/payroll/monthly/finalize` *(and `POST /api/payroll/monthly/:year/:month/finalize`)*
Verifies and finalizes all `DRAFT` and `PROCESSED` payroll records for the period under an atomic lock, preserving `statutoryRuleSnapshot` and recording `finalizedBy`, `finalizedAt`, `lockVersion`, and audit logs. Rejects with `404 NO_PAYROLL_RECORDS`, `409 ALREADY_FINALIZED`, `409 CONCURRENT_MODIFICATION`, `409 DUPLICATE_PAYROLL_RECORD`, or `422 PRE_FINALIZATION_VERIFICATION_FAILED`.
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`

### `POST /api/payroll/monthly/reverse` *(and `POST /api/payroll/records/:id/reverse`)*
Controlled reversal (`FINALIZED` -> `REVERSED`) requiring `ADMIN` or `PAYROLL_ADMIN` authorization and a descriptive `reason` (>= 5 characters). Preserves `statutoryRuleSnapshot`, `finalizedBy`, `finalizedAt`, and appends immutable audit logs.
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`
- **Sample Request:**
```json
{
  "reason": "Attendance adjustment required for May 2026 overtime batch",
  "expectedLockVersion": 2
}
```

### `POST /api/payroll/records/:id/correct`
Controlled correction of a `FINALIZED` or `REVERSED` payroll record. Requires `ADMIN` or `PAYROLL_ADMIN` authorization and a mandatory `reason`. Archives the locked snapshot into `revisionHistory`, recalculates figures, unlocks the record to `DRAFT` (or `PROCESSED`) for re-verification & re-finalization, and records audit logs.
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`
- **Sample Request:**
```json
{
  "reason": "Approved correction for 2 additional paid days",
  "paidDays": 30,
  "ncpDays": 1,
  "targetStatus": "PROCESSED"
}
```

### `GET /api/payroll/audit-logs` *(and `GET /api/payroll/records/:id/audit-logs`)*
Retrieves immutable payroll audit log entries (supports `?month=&year=&employeeId=&action=`).
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`, `AUDITOR`
- **Sample Request:**
```json
{
  "month": 5,
  "year": 2026,
  "remarks": "Approved by Finance for May 2026 disbursement"
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "Monthly payroll for 5/2026 finalized (2 record(s) locked).",
  "data": {
    "period": { "month": 5, "year": 2026 },
    "finalizedCount": 2,
    "alreadyLockedCount": 0,
    "totalRecords": 2,
    "finalizedAt": "2026-11-29T03:35:00.000Z",
    "finalizedBy": "admin-header",
    "statusCounts": { "DRAFT": 0, "PROCESSED": 0, "FINALIZED": 2, "PAID": 0 },
    "totals": {
      "grossEarnings": 88500,
      "totalDeductions": 3600,
      "netSalary": 84900,
      "totalEmployerContributions": 3510,
      "monthlyCtc": 92010
    },
    "records": []
  }
}
```

### `POST /api/ai/summary` *(alias: `POST /api/payroll/ai-summary`)*
Generates an executive, month-over-month, statutory trend, and anomaly explanation in simple English using the official Groq API (`GROQ_API_KEY` + `GROQ_MODEL` + `GROQ_TIMEOUT_MS` from `.env`).
- **Deterministic Backend Math:** All totals (`grossSalary`, `netSalary`, `employeePf`, `employerEpf`, `employerEps`, `employerEdli`, `employerPfTotal`, `employeeEsic`, `employerEsic`, `overtimeAmount`, `ncpDays`, `monthlyCtc`) and month-over-month percentage changes are computed deterministically in the backend.
- **Strict Privacy & Governance:** Only aggregated non-PII metrics are sent to Groq (never UAN, ESIC/IP numbers, PAN, bank details, or personal info). AI cannot modify payroll, calculate statutory eligibility, or approve legal compliance.
- **Timeout & Fallback:** Enforces `GROQ_TIMEOUT_MS` (default `10000` ms) with automatic deterministic fallback if Groq is unconfigured, times out, or fails.
- **Roles:** `ADMIN`, `HR`, `PAYROLL_ADMIN`, `AUDITOR`
- **Sample Request (with explicit current & previous month aggregates, or omit aggregates to auto-load stored month & prior month records):**
```json
{
  "month": 8,
  "year": 2026,
  "employeeCount": 12,
  "grossSalary": 540000,
  "netSalary": 482400,
  "employeePf": 21600,
  "employerPf": 6600,
  "eps": 15000,
  "edli": 900,
  "employeeEsic": 1800,
  "employerEsic": 7800,
  "overtimeAmount": 25000,
  "ncpDays": 8,
  "previousMonth": {
    "month": 7,
    "year": 2026,
    "employeeCount": 12,
    "grossSalary": 500000,
    "netSalary": 448000,
    "employeePf": 21600,
    "employerPf": 6600,
    "eps": 15000,
    "edli": 900,
    "employeeEsic": 1600,
    "employerEsic": 6933,
    "overtimeAmount": 12000,
    "ncpDays": 4
  }
}
```
- **Sample Response (`200 OK`):**
```json
{
  "success": true,
  "message": "AI payroll summary generated successfully (live mode).",
  "data": {
    "period": { "month": 8, "year": 2026 },
    "scope": "ORGANIZATION",
    "employeeId": null,
    "focus": "executive",
    "mode": "live",
    "model": "llama-3.3-70b-versatile",
    "generatedAt": "2026-11-29T03:36:00.000Z",
    "governance": {
      "aiCanModifyPayroll": false,
      "aiCanCalculateEligibility": false,
      "aiCanApproveLegalCompliance": false,
      "disclaimer": "Informational summary only. All totals and percentage differences are computed deterministically by the backend. AI does not modify payroll, determine statutory eligibility, or grant legal compliance approval."
    },
    "metrics": {
      "totalEmployees": 12,
      "currentMonth": {
        "employeeCount": 12,
        "grossSalary": 540000,
        "netSalary": 482400,
        "pf": {
          "employeePf": 21600,
          "employerEpf": 6600,
          "employerEps": 15000,
          "employerEdli": 900,
          "employerPfTotal": 22500
        },
        "esic": {
          "employeeEsic": 1800,
          "employerEsic": 7800
        },
        "attendanceAndVariable": {
          "overtimeAmount": 25000,
          "ncpDays": 8
        },
        "monthlyCtc": 570300
      },
      "monthOverMonthChanges": {
        "grossSalary": { "previous": 500000, "current": 540000, "absoluteDifference": 40000, "percentageChange": 8 },
        "overtimeAmount": { "previous": 12000, "current": 25000, "absoluteDifference": 13000, "percentageChange": 108.33 },
        "ncpDays": { "previous": 4, "current": 8, "absoluteDifference": 4, "percentageChange": 100 }
      },
      "anomalies": [
        { "type": "MOM_VARIANCE_OVERTIMEAMOUNT", "severity": "HIGH", "detail": "Overtime cost increased by 108.33% compared to the previous month." },
        { "type": "MOM_VARIANCE_NCPDAYS", "severity": "HIGH", "detail": "NCP days increased by 100% compared to the previous month." }
      ]
    },
    "summary": {
      "headline": "August 2026 Payroll Summary: Gross INR 540,000 | Net INR 482,400",
      "monthlyPayrollOverview": "...",
      "monthToMonthChanges": "...",
      "overtimeAndNcpTrends": "...",
      "pfAndEsicTrends": "...",
      "unusualPatterns": ["Overtime cost more than doubled (+108.33%) compared to July 2026."],
      "managementRecommendations": ["Review overtime shift scheduling and verify NCP leave entries."]
    }
  }
}
```

### Pure Calculation & Legacy Record Endpoints
- `POST /api/payroll/calculate` – In-memory full payroll breakdown
- `POST /api/payroll/monthly-salary/calculate` – Reusable monthly salary engine
- `POST /api/payroll/statutory/calculate` – Statutory PF/ESIC breakdown engine
- `POST /api/payroll/pf/calculate` – EPFO calculation
- `POST /api/payroll/esic/calculate` – ESIC calculation
- `POST /api/payroll/tax/calculate` – Professional Tax & TDS estimator
- `POST /api/payroll/gratuity/calculate` – Payment of Gratuity Act estimator
- `GET /api/payroll/records` – Filter historical records (`?employeeId=&month=&year=&status=`)
- `GET /api/payroll/records/:id` – Fetch specific salary slip by ID
- `PATCH /api/payroll/records/:id/status` – Update single record status (`ADMIN`, `PAYROLL_ADMIN`)

---

## 7. Statutory PF & ESIC Export Endpoints (`/api/exports`) – Member 4 Integration

All export endpoints fetch **only `FINALIZED` payroll records** for the selected `month` and `year`, validate required identifiers (`uan` for PF, `esicIpNumber` for ESIC) and contribution values without ever inventing missing identifiers or modifying finalized records, log every attempt in `ExportBatch`, and include an explicit disclaimer that CSV generation does **not** constitute government portal submission.

### `GET /api/exports/pf` & `POST /api/exports/pf`
Generates a download-ready PF CSV dataset using the configured `EPFO_ECR_V2` specification.
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`
- **Parameters:** `month` (1–12), `year` (>= 2000), optional `format=csv|json` (GET defaults to `csv` attachment; POST defaults to `json` with `csvContent`, or `download=true` for attachment), optional `variant=csv|ecr_raw` (`#~#` delimiter), optional `employeeId`.
- **Rejection Codes:** `404 NO_PAYROLL_RECORDS`, `409 DRAFT_PAYROLL_EXPORT_REJECTED`, `422 NO_ELIGIBLE_RECORDS_FOR_EXPORT`, `422 EXPORT_VALIDATION_FAILED`.
- **Download Headers (`text/csv`):** `Content-Disposition: attachment; filename="pf_export_YYYY_MM.csv"`, `X-Export-Batch-Id`, `X-Export-Status`, `X-Export-Record-Count`, `X-Export-Notice`.
- **Sample JSON Response (`POST /api/exports/pf`):**
```json
{
  "success": true,
  "message": "PF CSV export generated for 2 finalized employee record(s). Not submitted to government portal.",
  "data": {
    "batch": {
      "batchId": "EXP_PF_2026_08_1732800000_a1b2c3",
      "type": "PF",
      "month": 8,
      "year": 2026,
      "generatedBy": "admin-1",
      "generatedAt": "2026-11-29T04:00:00.000Z",
      "recordCount": 2,
      "status": "GENERATED",
      "fileName": "pf_export_2026_08.csv",
      "submittedToGovernmentPortal": false
    },
    "fileName": "pf_export_2026_08.csv",
    "mimeType": "text/csv; charset=utf-8",
    "csvContent": "Employee ID,Member Name,UAN,Gross Wages,EPF Wages,EPS Wages,EDLI Wages,EPF Contribution Remitted,EPS Contribution Remitted,EPF-EPS Difference Remitted,EDLI Contribution,NCP Days,Refund of Advances\r\n...",
    "submittedToGovernmentPortal": false,
    "submissionNotice": "CSV export prepared locally for verification and manual upload. Generating this file does NOT constitute submission or filing to EPFO or ESIC government portals."
  }
}
```

### `GET /api/exports/esic` & `POST /api/exports/esic`
Generates a download-ready ESIC CSV dataset using the configured `ESIC_MC_V1` specification.
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`
- **Parameters:** `month` (1–12), `year` (>= 2000), optional `format=csv|json` (`GET`) or `download=true` (`POST`), optional `employeeId`.

### `GET /api/exports/batches` & `GET /api/exports/batches/:batchId`
Retrieves logged `ExportBatch` audit records (`?type=PF|ESIC&month=&year=&status=GENERATED|FAILED`).
- **Roles:** `ADMIN`, `PAYROLL_ADMIN`, `AUDITOR`
