# Database Schemas & Analytics API Reference

Backend reference for the MongoDB/Mongoose collections and the Express analytics endpoints exposed under `/api/analytics`.

> **Note:** Mongoose uses default pluralized collection names (`employees`, `statutoryrules`, `monthlypayrollrecords`, `exportbatches`) corresponding to the `Employee`, `StatutoryRule`, `MonthlyPayrollRecord`, and `ExportBatch` models in `backend/models/`.

---

## 1. Mongoose Collection Schemas

### 1.1 `employees` (`Employee`)
Source: [Employee.js](../backend/models/Employee.js) · Timestamps: `createdAt`, `updatedAt`

| Field | Type | Constraints / Validation | Default |
| :--- | :--- | :--- | :--- |
| `employeeId` | `String` | `required`, `unique`, `trim` (e.g. `EMP001`) | — |
| `fullName` | `String` | `required`, `trim` | — |
| `department` | `String` | Optional | `'General'` |
| `designation` | `String` | Optional | `'Staff'` |
| `uan` | `String` | `required`, `unique`, regex `/^\d{12}$/` (12-digit UAN) | — |
| `esicIp` | `String` | `required`, `unique`, regex `/^\d{10}$/` (10-digit ESIC IP) | — |
| `ePehchanNumber` | `String` | Optional | `''` |
| `bankAccount` | `String` | Optional | `''` |
| `ifscCode` | `String` | Optional | `''` |
| `baseMonthlySalary` | `Number` | `required`, `min: 0` | — |
| `joiningDate` | `Date` | `required` | — |
| `exitDate` | `Date` | Optional | `null` |
| `isActive` | `Boolean` | Optional | `true` |

---

### 1.2 `statutory_rules` (`StatutoryRule`)
Source: [StatutoryRule.js](../backend/models/StatutoryRule.js) · Timestamps: `createdAt`, `updatedAt`

| Field | Type | Constraints / Validation | Default |
| :--- | :--- | :--- | :--- |
| `ruleName` | `String` | `required` | `'Default Indian Statutory Rules'` |
| `effectiveFrom` | `Date` | `required` | — |
| `pfEmployeeRate` | `Number` | Percentage (%) | `12` |
| `pfEmployerShareRate` | `Number` | Percentage (%) | `3.67` |
| `epsEmployerRate` | `Number` | Percentage (%) | `8.33` |
| `edliRate` | `Number` | Percentage (%) | `0.5` |
| `pfAdminChargeRate` | `Number` | Percentage (%) | `0.5` |
| `pfWageCeiling` | `Number` | Monthly PF/EPS/EDLI wage cap (INR) | `15000` |
| `esicEmployeeRate` | `Number` | Percentage (%) | `0.75` |
| `esicEmployerRate` | `Number` | Percentage (%) | `3.25` |
| `esicWageCeiling` | `Number` | Monthly ESIC eligibility ceiling (INR) | `21000` |
| `isActive` | `Boolean` | Optional | `true` |

---

### 1.3 `monthly_payroll_records` (`MonthlyPayrollRecord`)
Source: [MonthlyPayrollRecord.js](../backend/models/MonthlyPayrollRecord.js) · Timestamps: `createdAt`, `updatedAt`

**Compound Unique Index:** `{ employeeId: 1, month: 1, year: 1 }` (`unique: true`)

| Field | Type | Constraints / Validation | Default |
| :--- | :--- | :--- | :--- |
| `employeeId` | `String` | `required` | — |
| `employeeRef` | `ObjectId` | `required`, `ref: 'Employee'` | — |
| `month` | `Number` | `required`, `min: 1`, `max: 12` | — |
| `year` | `Number` | `required` (e.g. `2026`) | — |
| `totalDaysInMonth` | `Number` | Optional | `30` |
| `workingDays` | `Number` | `required`, `min: 0`, `max: 31` | — |
| `ncpDays` | `Number` | `min: 0`, `max: 31` | `0` |
| `basicWage` | `Number` | `required`, `min: 0` | — |
| `hra` | `Number` | `min: 0` | `0` |
| `otHours` | `Number` | `min: 0` | `0` |
| `otAmount` | `Number` | `min: 0` | `0` |
| `grossWages` | `Number` | `required`, `min: 0` | — |
| `pfWage` | `Number` | Capped at `pfWageCeiling` (₹15,000) | `0` |
| `epsWage` | `Number` | Capped at `pfWageCeiling` (₹15,000) | `0` |
| `edliWage` | `Number` | Capped at `pfWageCeiling` (₹15,000) | `0` |
| `esicWage` | `Number` | `grossWages` if ESIC-eligible (<= ₹21,000), else `0` | `0` |
| `pfEmployeeShare` | `Number` | Optional | `0` |
| `pfEmployerShare` | `Number` | Optional | `0` |
| `epsEmployerShare` | `Number` | Optional | `0` |
| `edliEmployerShare` | `Number` | Optional | `0` |
| `esicEmployeeShare` | `Number` | Optional | `0` |
| `esicEmployerShare` | `Number` | Optional | `0` |
| `advanceDeduction` | `Number` | `min: 0` | `0` |
| `totalDeductions` | `Number` | Optional | `0` |
| `netPay` | `Number` | `required` | — |
| `status` | `String` | `enum: ['DRAFT', 'FINALIZED']` | `'DRAFT'` |

---

### 1.4 `export_batches` (`ExportBatch`)
Source: [ExportBatch.js](../backend/models/ExportBatch.js) · Timestamps: `createdAt`, `updatedAt`

| Field | Type | Constraints / Validation | Default |
| :--- | :--- | :--- | :--- |
| `exportType` | `String` | `required`, `enum: ['PF_ECR', 'ESIC_RETURN', 'PAYROLL_CSV']` | — |
| `month` | `Number` | `required` | — |
| `year` | `Number` | `required` | — |
| `employeeCount` | `Number` | `required` | — |
| `totalContribution` | `Number` | `required` | — |
| `fileName` | `String` | `required` | — |
| `generatedBy` | `String` | Optional | `'Admin'` |

---

## 2. Analytics API Endpoints

Base URL (local default): `http://localhost:5000`  
Health check: `GET /api/health` -> `{ "status": "ok", "timestamp": "..." }`

### 2.1 `GET /api/analytics/trends`

Aggregates `MonthlyPayrollRecord` totals per month (sorted `1` to `12`) for a given year.

- **Query Parameters:** `year` (optional integer `2000–2100`; defaults to current year)
- **Sample Request:**
  ```http
  GET /api/analytics/trends?year=2026
  ```
- **Sample Response (`200 OK`):**
  ```json
  {
    "year": 2026,
    "trends": [
      {
        "month": 6,
        "year": 2026,
        "headcount": 10,
        "totalGrossWages": 186775,
        "totalNetPay": 168942,
        "totalPfEmployee": 16868,
        "totalPfEmployer": 5156,
        "totalEpsEmployer": 11712,
        "totalEdliEmployer": 704,
        "totalEsicEmployee": 965,
        "totalEsicEmployer": 4176,
        "totalNcpDays": 5,
        "totalOtAmount": 6791
      }
    ]
  }
  ```
- **Error Responses:** `400 Bad Request` if `year` is invalid.

---

### 2.2 `GET /api/analytics/summary`

Returns a compliance and payroll summary for a given month/year, including DRAFT vs FINALIZED counts, PF & ESIC liabilities, NCP employee list, statutory ceiling counts, month-over-month gross payroll delta, and `ExportBatch` filing status (also structured for direct Groq LLM executive-summary prompts).

- **Query Parameters:**
  - `month` (optional integer `1–12`; defaults to current month)
  - `year` (optional integer `2000–2100`; defaults to current year)
- **Sample Request:**
  ```http
  GET /api/analytics/summary?month=9&year=2026
  ```
- **Sample Response (`200 OK`):**
  ```json
  {
    "period": {
      "month": 9,
      "year": 2026,
      "label": "Sep 2026",
      "previousPeriod": {
        "month": 8,
        "year": 2026,
        "label": "Aug 2026"
      }
    },
    "headcount": {
      "activeEmployees": 10,
      "payrollRecords": 10,
      "draftCount": 0,
      "finalizedCount": 10
    },
    "payrollOverview": {
      "totalGrossWages": 190312,
      "previousMonthGrossWages": 185576,
      "monthOverMonthGrossChangePct": 2.55,
      "totalNetPay": 169044,
      "totalOtAmount": 8972,
      "totalAdvanceDeduction": 3250,
      "totalNcpDays": 2
    },
    "statutoryLiabilities": {
      "pf": {
        "employeeShare": 17025,
        "employerEpfShare": 5203,
        "employerEpsShare": 11822,
        "employerEdliShare": 711,
        "totalPfLiability": 34761
      },
      "esic": {
        "employeeShare": 993,
        "employerShare": 4290,
        "totalEsicLiability": 5283
      },
      "combinedStatutoryLiability": 40044
    },
    "complianceMetrics": {
      "pfWageCeiling": 15000,
      "esicWageCeiling": 21000,
      "pfCappedEmployeesCount": 6,
      "esicEligibleEmployeesCount": 8,
      "ncpEmployeesCount": 2,
      "ncpEmployees": [
        {
          "employeeId": "EMP002",
          "fullName": "Sunita Devi",
          "department": "Warehouse",
          "ncpDays": 1,
          "workingDays": 29
        },
        {
          "employeeId": "EMP005",
          "fullName": "Suresh Babu Nair",
          "department": "Production",
          "ncpDays": 1,
          "workingDays": 29
        }
      ]
    },
    "exportFilings": {
      "batchesCount": 2,
      "pfEcrFiled": true,
      "esicReturnFiled": true,
      "batches": [
        {
          "exportType": "PF_ECR",
          "month": 9,
          "year": 2026,
          "employeeCount": 10,
          "totalContribution": 34050,
          "fileName": "PF_ECR_2026_09.txt",
          "generatedBy": "Admin",
          "createdAt": "2026-11-29T17:00:00.000Z"
        },
        {
          "exportType": "ESIC_RETURN",
          "month": 9,
          "year": 2026,
          "employeeCount": 8,
          "totalContribution": 5283,
          "fileName": "ESIC_RETURN_2026_09.csv",
          "generatedBy": "Admin",
          "createdAt": "2026-11-29T17:00:00.000Z"
        }
      ]
    }
  }
  ```
- **Error Responses:** `400 Bad Request` if `month` or `year` is out of range.

---

### 2.3 `GET /api/analytics/employee/:employeeId`

Fetches the employee profile, chronological `MonthlyPayrollRecord` history (`year` asc, `month` asc), and lifetime totals.

- **Path Parameter:** `employeeId` (e.g. `EMP001`)
- **Sample Request:**
  ```http
  GET /api/analytics/employee/EMP001
  ```
- **Sample Response (`200 OK`):**
  ```json
  {
    "employee": {
      "_id": "6749c1a2e4b0123456789001",
      "employeeId": "EMP001",
      "fullName": "Rajesh Kumar Verma",
      "department": "Production",
      "designation": "Machine Helper",
      "uan": "100452819301",
      "esicIp": "3108472901",
      "ePehchanNumber": "EPN20260001",
      "bankAccount": "309184720011",
      "ifscCode": "SBIN0001425",
      "baseMonthlySalary": 11500,
      "joiningDate": "2024-02-10T00:00:00.000Z",
      "exitDate": null,
      "isActive": true
    },
    "records": [
      {
        "_id": "6749c1a3e4b0123456789101",
        "employeeId": "EMP001",
        "employeeRef": "6749c1a2e4b0123456789001",
        "month": 6,
        "year": 2026,
        "totalDaysInMonth": 30,
        "workingDays": 29,
        "ncpDays": 1,
        "basicWage": 11117,
        "hra": 0,
        "otHours": 8,
        "otAmount": 885,
        "grossWages": 12002,
        "pfWage": 11117,
        "epsWage": 11117,
        "edliWage": 11117,
        "esicWage": 12002,
        "pfEmployeeShare": 1334,
        "pfEmployerShare": 408,
        "epsEmployerShare": 926,
        "edliEmployerShare": 56,
        "esicEmployeeShare": 91,
        "esicEmployerShare": 391,
        "advanceDeduction": 0,
        "totalDeductions": 1425,
        "netPay": 10577,
        "status": "FINALIZED"
      }
    ],
    "lifetimeTotals": {
      "monthsRecorded": 6,
      "totalGrossPay": 73033,
      "totalNetPay": 62881,
      "totalPfContribution": 16200,
      "totalPfEmployee": 8100,
      "totalPfEmployer": 2477,
      "totalEpsEmployer": 5623,
      "totalEdliEmployer": 340,
      "totalEsicContribution": 2929,
      "totalEsicEmployee": 552,
      "totalEsicEmployer": 2377,
      "totalNcpDays": 4,
      "totalOtAmount": 5529,
      "totalAdvanceDeduction": 1500
    }
  }
  ```
- **Error Responses:** `404 Not Found` (`{ "error": "Employee 'EMP999' not found." }`) when the employee does not exist.
